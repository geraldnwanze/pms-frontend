import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Levies } from './Levies';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';
import type { LevyCharge, LevyPreview } from '@/config/levies';

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { levyCharges: vi.fn(), createLevyCharge: vi.fn(), updateLevyCharge: vi.fn(), deleteLevyCharge: vi.fn(), levyPreview: vi.fn(), levyArrears: vi.fn(), demandNotices: vi.fn() },
}));
import { api, ApiError } from '@/lib/api';

const charge = (over: Partial<LevyCharge> = {}): LevyCharge => ({
  id: 'chg_1', propertyId: 'p1', name: 'Service charge', basis: 'flat', amount: 120000, typeRates: null, cycle: 'monthly',
  startDate: '2026-11-01', endDate: null, active: true, replacesServiceCharge: false, ...over,
});

function storeAs(role: string) {
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({
    users: [{ id: 'me', role, name: 'Me', email: 'me@x.test' }],
    properties: [{ id: 'p1', name: 'Palm Estate', owners: [{ ownerId: 'me' }] }, { id: 'p2', name: 'Elsewhere', owners: [{ ownerId: 'other' }] }],
    units: [{ id: 'u1', propertyId: 'p1', type: '2-Bedroom Flat' }, { id: 'u2', propertyId: 'p1', type: 'Studio' }, { id: 'u3', propertyId: 'p2', type: 'Penthouse' }],
  } as never));
  store.dispatch(login({ userId: 'me', token: 't' }));
  return store;
}
const lastToast = (s: ReturnType<typeof makeTestStore>) => s.getState().ui.toasts.at(-1);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.levyCharges).mockResolvedValue([charge()]);
});

describe('Levies', () => {
  it('lists each charge with its property, how it is worked out, how often, and whether it is on', async () => {
    renderWithStore(<Levies />, storeAs('manager'));

    const row = await screen.findByTestId('charge-row');
    expect(row).toHaveTextContent('Service charge');
    expect(row).toHaveTextContent('Palm Estate');
    expect(row).toHaveTextContent('Same for every unit');
    expect(row).toHaveTextContent('₦120,000 a year per unit');
    expect(row).toHaveTextContent('Monthly');
    expect(row).toHaveTextContent('On');
  });

  it('leaves out a charge on a property the person cannot see, except for an administrator', async () => {
    vi.mocked(api.levyCharges).mockResolvedValue([charge(), charge({ id: 'chg_9', name: 'Hidden levy', propertyId: 'p9' })]);
    const { unmount } = renderWithStore(<Levies />, storeAs('manager'));
    await screen.findByText('Service charge');
    expect(screen.queryByText('Hidden levy')).not.toBeInTheDocument();
    unmount();

    renderWithStore(<Levies />, storeAs('admin'));
    expect(await screen.findByText('Hidden levy')).toBeInTheDocument();
  });

  it('marks a switched-off charge', async () => {
    vi.mocked(api.levyCharges).mockResolvedValue([charge({ active: false })]);
    renderWithStore(<Levies />, storeAs('manager'));

    expect(await screen.findByTestId('charge-row')).toHaveTextContent('Off');
  });

  it('invites a manager to add the first charge, and an owner only to look', async () => {
    vi.mocked(api.levyCharges).mockResolvedValue([]);
    const { unmount } = renderWithStore(<Levies />, storeAs('manager'));
    expect(await screen.findByText('No charges yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Add charge/ }).length).toBeGreaterThan(0);
    unmount();

    renderWithStore(<Levies />, storeAs('owner'));
    expect(await screen.findByText('No charges yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add charge/ })).not.toBeInTheDocument();
  });

  it('gives an owner the preview and nothing that changes a charge', async () => {
    renderWithStore(<Levies />, storeAs('owner'));

    await screen.findByTestId('charge-row');
    expect(screen.getByRole('button', { name: 'Preview Service charge' })).toBeInTheDocument();
    for (const verb of ['Edit', 'Switch off', 'Delete']) expect(screen.queryByRole('button', { name: new RegExp(`^${verb}`) })).not.toBeInTheDocument();
  });

  it('says so when the charges cannot be loaded', async () => {
    vi.mocked(api.levyCharges).mockRejectedValue(new Error('down'));
    renderWithStore(<Levies />, storeAs('manager'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the charges');
  });

  it('adds a charge: checks the form, sends only what the kind needs, then lists again', async () => {
    vi.mocked(api.createLevyCharge).mockResolvedValue(charge());
    const store = storeAs('manager');
    renderWithStore(<Levies />, store);
    await screen.findByTestId('charge-row');

    await userEvent.click(screen.getByRole('button', { name: /Add charge/ }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add charge' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Give the yearly amount.');
    expect(api.createLevyCharge).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText('Yearly amount per unit (₦)'), '240000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add charge' }));

    await waitFor(() => expect(api.createLevyCharge).toHaveBeenCalledWith(expect.objectContaining({
      propertyId: 'p1', name: 'Service charge', basis: 'flat', amount: 240000, typeRates: null, cycle: 'monthly', endDate: null,
    })));
    await waitFor(() => expect(api.levyCharges).toHaveBeenCalledTimes(2));
    expect(lastToast(store)).toMatchObject({ kind: 'success' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('prices a charge by unit type from the types actually on the chosen property', async () => {
    vi.mocked(api.createLevyCharge).mockResolvedValue(charge());
    renderWithStore(<Levies />, storeAs('manager'));
    await screen.findByTestId('charge-row');

    await userEvent.click(screen.getByRole('button', { name: /Add charge/ }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: /How it is worked out/ }), 'by-type');
    expect(within(dialog).getByLabelText('2-Bedroom Flat')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Studio')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Penthouse')).not.toBeInTheDocument();      // another property's type

    await userEvent.type(within(dialog).getByLabelText('Studio'), '50000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add charge' }));

    await waitFor(() => expect(api.createLevyCharge).toHaveBeenCalledWith(expect.objectContaining({ basis: 'by-type', amount: null, typeRates: { Studio: 50000 } })));
  });

  it('offers the unit types of whichever property is chosen', async () => {
    renderWithStore(<Levies />, storeAs('manager'));
    await screen.findByTestId('charge-row');

    await userEvent.click(screen.getByRole('button', { name: /Add charge/ }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'How it is worked out' }), 'by-type');
    expect(within(dialog).queryByLabelText('Penthouse')).not.toBeInTheDocument();

    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Property' }), 'p2');
    expect(within(dialog).getByLabelText('Penthouse')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Studio')).not.toBeInTheDocument();
  });

  it('shows the server’s reason when a charge is refused and keeps the form open', async () => {
    vi.mocked(api.createLevyCharge).mockRejectedValue(new ApiError('Refused', 422, { amount: ['Give the yearly amount for this kind of charge.'] }));
    renderWithStore(<Levies />, storeAs('manager'));
    await screen.findByTestId('charge-row');

    await userEvent.click(screen.getByRole('button', { name: /Add charge/ }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Yearly amount per unit (₦)'), '1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add charge' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Give the yearly amount for this kind of charge.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('edits a charge with its property fixed', async () => {
    vi.mocked(api.updateLevyCharge).mockResolvedValue(charge());
    renderWithStore(<Levies />, storeAs('manager'));
    await screen.findByTestId('charge-row');

    await userEvent.click(screen.getByRole('button', { name: 'Edit Service charge' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('combobox', { name: 'Property' })).toBeDisabled();
    const name = within(dialog).getByDisplayValue('Service charge');
    await userEvent.clear(name);
    await userEvent.type(name, 'Estate dues');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(api.updateLevyCharge).toHaveBeenCalledWith('chg_1', expect.objectContaining({ name: 'Estate dues', amount: 120000 })));
  });

  it('switches a charge off and on', async () => {
    vi.mocked(api.updateLevyCharge).mockResolvedValue(charge());
    const store = storeAs('manager');
    renderWithStore(<Levies />, store);
    await screen.findByTestId('charge-row');

    vi.mocked(api.levyCharges).mockResolvedValue([charge({ active: false })]);          // what the list says once it is off
    await userEvent.click(screen.getByRole('button', { name: 'Switch off Service charge' }));
    await waitFor(() => expect(api.updateLevyCharge).toHaveBeenCalledWith('chg_1', { active: false }));
    expect(lastToast(store)?.message).toMatch(/switched off/);

    await userEvent.click(await screen.findByRole('button', { name: 'Switch on Service charge' }));
    await waitFor(() => expect(api.updateLevyCharge).toHaveBeenCalledWith('chg_1', { active: true }));
  });

  it('asks before deleting, and says why when the server refuses', async () => {
    vi.mocked(api.deleteLevyCharge).mockRejectedValue(new ApiError('This charge has invoices on record. Switch it off instead.', 422, null));
    const store = storeAs('manager');
    renderWithStore(<Levies />, store);
    await screen.findByTestId('charge-row');

    await userEvent.click(screen.getByRole('button', { name: 'Delete Service charge' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(api.deleteLevyCharge).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Delete Service charge' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.deleteLevyCharge).toHaveBeenCalledWith('chg_1'));
    expect(lastToast(store)).toMatchObject({ kind: 'error', message: 'This charge has invoices on record. Switch it off instead.' });
  });

  it('deletes a charge that has no invoices', async () => {
    vi.mocked(api.deleteLevyCharge).mockResolvedValue({} as never);
    renderWithStore(<Levies />, storeAs('manager'));
    await screen.findByTestId('charge-row');

    await userEvent.click(screen.getByRole('button', { name: 'Delete Service charge' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.levyCharges).toHaveBeenCalledTimes(2));
  });
});

describe('Levies tabs', () => {
  it('opens on the charges and moves to the arrears, where adding a charge no longer applies', async () => {
    vi.mocked(api.levyArrears).mockResolvedValue({
      asOf: '2026-11-20', byCharge: [], units: [],
      summary: { billed: 0, collected: 0, outstanding: 0, overdue: 0, collectionRate: null, ageing: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 }, unitsOwing: 0 },
    });
    vi.mocked(api.demandNotices).mockResolvedValue([]);
    renderWithStore(<Levies />, storeAs('manager'));

    await screen.findByTestId('charge-row');
    expect(screen.getByRole('button', { name: /Add charge/ })).toBeInTheDocument();
    expect(api.levyArrears).not.toHaveBeenCalled();                      // not loaded until asked for

    await userEvent.click(screen.getByRole('button', { name: 'Arrears' }));
    expect(await screen.findByTestId('arrears-summary')).toBeInTheDocument();
    expect(screen.queryByTestId('charge-row')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add charge/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Charges' }));
    expect(await screen.findByTestId('charge-row')).toBeInTheDocument();
  });
});

describe('Levies preview', () => {
  const preview: LevyPreview = {
    period: { start: '2026-11-01', end: '2026-11-30' },
    units: [
      { unitId: 'u1', unit: 'A01', annual: 1200000, amount: 100000, payer: { id: 't1', name: 'Ada Obi' }, problem: null },
      { unitId: 'u2', unit: 'A02', annual: 1200000, amount: 100000, payer: null, problem: 'no payer' },
      { unitId: 'u3', unit: 'A03', annual: 0, amount: 0, payer: null, problem: 'exempt' },
    ],
    totals: { billable: 1, unbillable: 1, amount: 100000 },
  };

  it('shows who would be billed what, which units have no one to bill, and that nothing is sent from here', async () => {
    vi.mocked(api.levyPreview).mockResolvedValue(preview);
    renderWithStore(<Levies />, storeAs('owner'));
    await screen.findByTestId('charge-row');

    await userEvent.click(screen.getByRole('button', { name: 'Preview Service charge' }));

    const totals = await screen.findByTestId('preview-totals');
    expect(totals).toHaveTextContent('1 unit would be billed');
    expect(totals).toHaveTextContent('₦100,000 in all');
    expect(totals).toHaveTextContent('1 with no one to bill');
    expect(totals).toHaveTextContent('Nothing is billed from here');
    const rows = screen.getAllByTestId('preview-row');
    expect(rows[0]).toHaveTextContent('A01');
    expect(rows[0]).toHaveTextContent('Ada Obi');
    expect(rows[0]).toHaveTextContent('₦100,000');
    expect(rows[1]).toHaveTextContent('No one to bill');
    expect(rows[1]).toHaveTextContent('—');
    expect(rows[2]).toHaveTextContent('Exempt');
    expect(screen.getByText(/name who pays its levies/)).toBeInTheDocument();
    expect(api.levyPreview).toHaveBeenCalledWith('chg_1');
  });

  it('says so when the charge has ended, and when the preview cannot be loaded', async () => {
    vi.mocked(api.levyPreview).mockResolvedValueOnce({ period: null, units: [], totals: { billable: 0, unbillable: 0, amount: 0 } });
    renderWithStore(<Levies />, storeAs('manager'));
    await screen.findByTestId('charge-row');

    await userEvent.click(screen.getByRole('button', { name: 'Preview Service charge' }));
    expect(await screen.findByText(/has ended, so nothing more will be billed/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);

    vi.mocked(api.levyPreview).mockRejectedValueOnce(new Error('down'));
    await userEvent.click(screen.getByRole('button', { name: 'Preview Service charge' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the preview');
  });
});
