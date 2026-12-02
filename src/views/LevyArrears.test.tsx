import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LevyArrearsPanel } from './LevyArrears';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';
import type { ArrearsRow, LevyArrears, LevyCharge, LevyStatement } from '@/config/levies';

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { levyArrears: vi.fn(), levyStatement: vi.fn(), demandNotices: vi.fn(), sendDemandNotices: vi.fn(), auditLog: vi.fn() },
}));
import { api, ApiError } from '@/lib/api';

const none = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
const row = (over: Partial<ArrearsRow> = {}): ArrearsRow => ({
  unitId: 'u1', unit: 'A01', propertyId: 'p1', property: 'Palm Estate', payerId: 't1', payer: 'Ada Obi', outstanding: 170000, overdue: 130000, invoices: 3,
  oldestDue: '2026-09-01', daysOverdue: 80, ageing: { ...none, current: 40000, d1_30: 100000, d61_90: 30000 }, lastNotice: null, notices: 0, ...over,
});
const report = (over: Partial<LevyArrears> = {}): LevyArrears => ({
  asOf: '2026-11-20',
  summary: { billed: 190000, collected: 20000, outstanding: 170000, overdue: 130000, collectionRate: 13.3, ageing: { ...none, current: 40000, d1_30: 100000, d61_90: 30000 }, unitsOwing: 1 },
  byCharge: [{ chargeId: 'c1', name: 'Service charge', billed: 190000, collected: 20000, outstanding: 170000 }],
  units: [row()], ...over,
});
const charge = (over: Partial<LevyCharge> = {}): LevyCharge => ({ id: 'c1', propertyId: 'p1', name: 'Service charge', basis: 'flat', amount: 1, typeRates: null, cycle: 'monthly', startDate: '2026-01-01', endDate: null, active: true, replacesServiceCharge: false, ...over });

function storeAs(role: string) {
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({
    users: [{ id: 'me', role, name: 'Me', email: 'me@x.test' }],
    properties: [{ id: 'p1', name: 'Palm Estate', owners: [] }, { id: 'p2', name: 'Elsewhere', owners: [] }],
  } as never));
  store.dispatch(login({ userId: 'me', token: 't' }));
  return store;
}
const lastToast = (s: ReturnType<typeof makeTestStore>) => s.getState().ui.toasts.at(-1);
const open = (role = 'manager', charges: LevyCharge[] = [charge(), charge({ id: 'c2', propertyId: 'p2', name: 'Security' })]) => {
  return renderWithStore(<LevyArrearsPanel charges={charges} />, storeAs(role));
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.levyArrears).mockResolvedValue(report());
  vi.mocked(api.demandNotices).mockResolvedValue([]);
});

describe('LevyArrearsPanel', () => {
  it('shows the position: billed, collected, owing, overdue and the collection rate of what is due', async () => {
    open();

    const cards = await screen.findByTestId('arrears-summary');
    expect(cards).toHaveTextContent('₦190,000');
    expect(cards).toHaveTextContent('₦20,000');
    expect(cards).toHaveTextContent('₦170,000');
    expect(cards).toHaveTextContent('1 unit');
    expect(cards).toHaveTextContent('₦130,000');
    expect(cards).toHaveTextContent('13.3%');
  });

  it('shows a dash for the rate before anything has fallen due', async () => {
    vi.mocked(api.levyArrears).mockResolvedValue(report({ summary: { ...report().summary, collectionRate: null } }));
    open();

    expect(await screen.findByTestId('arrears-summary')).toHaveTextContent('Collected of what is due—');
  });

  it('breaks what is owed down by how late it is', async () => {
    open();

    await screen.findByTestId('ageing');
    expect(screen.getByTestId('ageing-current')).toHaveTextContent('₦40,000');
    expect(screen.getByTestId('ageing-d1_30')).toHaveTextContent('₦100,000');
    expect(screen.getByTestId('ageing-d31_60')).toHaveTextContent('₦0');
    expect(screen.getByTestId('ageing-d61_90')).toHaveTextContent('₦30,000');
    expect(screen.getByTestId('ageing-d90plus')).toHaveTextContent('₦0');
  });

  it('lists each unit with who is billed, what is overdue, how late and whether a notice has gone', async () => {
    open();

    const r = await screen.findByTestId('arrears-row');
    expect(r).toHaveTextContent('A01');
    expect(r).toHaveTextContent('Palm Estate');
    expect(r).toHaveTextContent('Ada Obi');
    expect(r).toHaveTextContent('₦130,000');
    expect(r).toHaveTextContent('₦170,000');
    expect(r).toHaveTextContent('80 days');
    expect(r).toHaveTextContent('61–90 days late');
    expect(r).toHaveTextContent('None sent');
  });

  it('shows how many notices have gone and when the last one did', async () => {
    vi.mocked(api.levyArrears).mockResolvedValue(report({ units: [row({ notices: 2, lastNotice: '2026-11-13' })] }));
    open();

    expect(await screen.findByTestId('arrears-row')).toHaveTextContent('2last 13 Nov 2026');
  });

  it('shows a unit with no payer as a dash, and no lateness for one that only owes what is not yet due', async () => {
    vi.mocked(api.levyArrears).mockResolvedValue(report({ units: [row({ payer: null, overdue: 0, daysOverdue: 0, ageing: { ...none, current: 5 } })] }));
    open();

    const r = await screen.findByTestId('arrears-row');
    expect(r).not.toHaveTextContent('days');
    expect(within(r).getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });

  it('breaks the figures down by charge only when there is more than one', async () => {
    open();
    await screen.findByTestId('arrears-row');
    expect(screen.queryByTestId('by-charge')).not.toBeInTheDocument();
  });

  it('lists each charge’s billed, collected and outstanding when there are several', async () => {
    vi.mocked(api.levyArrears).mockResolvedValue(report({ byCharge: [
      { chargeId: 'c1', name: 'Service charge', billed: 100, collected: 40, outstanding: 60 }, { chargeId: 'c2', name: 'Security', billed: 50, collected: 50, outstanding: 0 },
    ] }));
    open();

    const table = await screen.findByTestId('by-charge');
    expect(table).toHaveTextContent('Service charge');
    expect(table).toHaveTextContent('Security');
  });

  it('says so when nothing is overdue, and when nothing is owed at all', async () => {
    vi.mocked(api.levyArrears).mockResolvedValue(report({ units: [] }));
    open();
    expect(await screen.findByText('Nothing is overdue')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: /Only units with something overdue/ }));
    expect(await screen.findByText('Nothing is owed')).toBeInTheDocument();
    expect(api.levyArrears).toHaveBeenLastCalledWith({ propertyId: undefined, chargeId: undefined, overdue: false });
  });

  it('says so when the arrears cannot be loaded', async () => {
    vi.mocked(api.levyArrears).mockRejectedValue(new Error('down'));
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the arrears');
  });

  it('narrows to a property, which also narrows the charges offered, and to a charge', async () => {
    open();
    await screen.findByTestId('arrears-row');

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Property' }), 'p2');
    await waitFor(() => expect(api.levyArrears).toHaveBeenLastCalledWith({ propertyId: 'p2', chargeId: undefined, overdue: true }));
    expect([...screen.getByRole('combobox', { name: 'Charge' }).querySelectorAll('option')].map((o) => o.textContent)).toEqual(['All charges', 'Security']);
    expect(api.demandNotices).toHaveBeenLastCalledWith('p2');

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Charge' }), 'c2');
    await waitFor(() => expect(api.levyArrears).toHaveBeenLastCalledWith({ propertyId: 'p2', chargeId: 'c2', overdue: true }));

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Property' }), '');
    await waitFor(() => expect(api.levyArrears).toHaveBeenLastCalledWith({ propertyId: undefined, chargeId: undefined, overdue: true }));
  });

  it('lists the demand notices already sent', async () => {
    vi.mocked(api.demandNotices).mockResolvedValue([{ id: 'n1', code: 'DN-AB123', propertyId: 'p1', unitId: 'u1', unit: 'A01', payer: 'Ada Obi', issuedOn: '2026-11-13', amount: 130000, oldestDueDate: '2026-09-01', invoices: 2, note: null }]);
    open();

    const n = await screen.findByTestId('notice-row');
    expect(n).toHaveTextContent('DN-AB123');
    expect(n).toHaveTextContent('A01 · Ada Obi');
    expect(n).toHaveTextContent('₦130,000');
  });

  it('shows no notice list while none has been sent', async () => {
    open();
    await screen.findByTestId('arrears-row');
    expect(screen.queryByTestId('notices')).not.toBeInTheDocument();
  });
});

describe('LevyArrearsPanel: demand notices', () => {
  const two = () => vi.mocked(api.levyArrears).mockResolvedValue(report({ units: [row(), row({ unitId: 'u2', unit: 'A02', payerId: 't2', payer: 'Bee Okoro', overdue: 5000 })] }));

  it('sends nothing until a unit is chosen, then sends to the chosen units', async () => {
    two();
    vi.mocked(api.sendDemandNotices).mockResolvedValue({ issued: 1, skipped: 0, results: [{ unitId: 'u1', unit: 'A01', status: 'issued', amount: 130000 }] });
    const { store } = open();
    const send = await screen.findByRole('button', { name: /Send demand notice/ });
    expect(send).toBeDisabled();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select A01' }));
    expect(send).toBeEnabled();
    await userEvent.click(send);

    await waitFor(() => expect(api.sendDemandNotices).toHaveBeenCalledWith(['u1'], undefined));
    expect(lastToast(store)).toMatchObject({ kind: 'success', message: '1 demand notice sent.' });
    expect(await screen.findByTestId('outcome-summary')).toHaveTextContent('1 sent, 0 skipped');
    expect(screen.getByTestId('outcome')).toHaveTextContent('A01');
    expect(api.levyArrears).toHaveBeenCalledTimes(2);                     // the list is read again
  });

  it('selects every unit at once, and sends each unit once even when it has two payers', async () => {
    vi.mocked(api.levyArrears).mockResolvedValue(report({ units: [row(), row({ payerId: 't9', payer: 'Zed' }), row({ unitId: 'u2', unit: 'A02', payerId: 't2', payer: 'Bee' })] }));
    vi.mocked(api.sendDemandNotices).mockResolvedValue({ issued: 3, skipped: 0, results: [] });
    open();
    await screen.findAllByTestId('arrears-row');

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.getByRole('button', { name: /Send demand notices/ })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: /Send demand notices/ }));

    await waitFor(() => expect(api.sendDemandNotices).toHaveBeenCalledWith(['u1', 'u2'], undefined));
    await userEvent.click(await screen.findByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('clears the selection when everything is deselected', async () => {
    two();
    open();
    await screen.findAllByTestId('arrears-row');

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.getByRole('button', { name: /Send demand notice/ })).toBeDisabled();
  });

  it('says which units were skipped and why, and offers to send again where one went this week', async () => {
    two();
    vi.mocked(api.sendDemandNotices)
      .mockResolvedValueOnce({ issued: 0, skipped: 2, results: [{ unitId: 'u1', unit: 'A01', status: 'skipped', reason: 'already sent this week' }, { unitId: 'u2', unit: 'A02', status: 'skipped', reason: 'nothing overdue' }] })
      .mockResolvedValueOnce({ issued: 1, skipped: 0, results: [{ unitId: 'u1', unit: 'A01', status: 'issued', amount: 130000 }] });
    const { store } = open();
    await screen.findAllByTestId('arrears-row');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    await userEvent.click(screen.getByRole('button', { name: /Send demand notices/ }));

    expect(await screen.findByTestId('outcome')).toHaveTextContent('already sent this week');
    expect(screen.getByTestId('outcome')).toHaveTextContent('nothing overdue');
    expect(lastToast(store)).toMatchObject({ kind: 'error', message: 'No notice was sent.' });

    await userEvent.click(screen.getByRole('button', { name: 'Send again anyway (1)' }));
    await waitFor(() => expect(api.sendDemandNotices).toHaveBeenLastCalledWith(['u1'], undefined, true));
    expect(await screen.findByTestId('outcome-summary')).toHaveTextContent('1 sent');
  });

  it('shows the server’s reason when sending fails', async () => {
    two();
    vi.mocked(api.sendDemandNotices).mockRejectedValue(new ApiError('This action is unauthorized.', 403, null));
    const { store } = open();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select A01' }));
    await userEvent.click(screen.getByRole('button', { name: /Send demand notice/ }));

    await waitFor(() => expect(lastToast(store)).toMatchObject({ kind: 'error', message: 'This action is unauthorized.' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lets an administrator, a manager and finance send notices, and an owner only look', async () => {
    for (const role of ['admin', 'manager', 'finance']) {
      const { unmount } = open(role);
      expect(await screen.findByRole('button', { name: /Send demand notice/ })).toBeInTheDocument();
      unmount();
    }

    open('owner');
    await screen.findByTestId('arrears-row');
    expect(screen.queryByRole('button', { name: /Send demand notice/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Select all' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Statement' })).toBeInTheDocument();
  });
});

describe('LevyArrearsPanel: statement', () => {
  const statement: LevyStatement = {
    asOf: '2026-11-20', unit: { id: 'u1', code: 'A01', propertyId: 'p1', property: 'Palm Estate' }, payer: { id: 't1', name: 'Ada Obi' },
    invoices: [
      { id: 'i1', code: 'INV-OLD', charge: 'Service charge', periodStart: null, periodEnd: null, dueDate: '2026-09-01', total: 50000, penalty: 0, paid: 20000, owing: 30000, status: 'partially-paid', daysOverdue: 80, payer: 'Ada Obi' },
      { id: 'i2', code: 'INV-NEXT', charge: 'Security', periodStart: null, periodEnd: null, dueDate: '2026-12-01', total: 40000, penalty: 0, paid: 0, owing: 40000, status: 'unpaid', daysOverdue: 0, payer: 'Ada Obi' },
    ],
    payments: [], totals: { billed: 90000, paid: 20000, owing: 70000, overdue: 30000 }, ageing: { ...none, d61_90: 30000, current: 40000 },
    notices: [{ id: 'n1', code: 'DN-1', propertyId: 'p1', unitId: 'u1', unit: 'A01', payer: 'Ada Obi', issuedOn: '2026-11-13', amount: 30000, oldestDueDate: '2026-09-01', invoices: 1, note: null }],
  };

  it('opens a unit’s statement: who, as of when, the totals, each invoice and how late, and the last notice', async () => {
    vi.mocked(api.levyStatement).mockResolvedValue(statement);
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Statement' }));

    expect(await screen.findByText('Statement: unit A01')).toBeInTheDocument();
    expect(api.levyStatement).toHaveBeenCalledWith('u1');
    expect(screen.getByText(/Palm Estate · Ada Obi · as of 20 Nov 2026/)).toBeInTheDocument();
    const totals = screen.getByTestId('statement-totals');
    expect(totals).toHaveTextContent('Billed₦90,000');
    expect(totals).toHaveTextContent('Paid₦20,000');
    expect(totals).toHaveTextContent('Owing₦70,000');
    expect(totals).toHaveTextContent('Overdue₦30,000');
    const rows = screen.getAllByTestId('statement-invoice');
    expect(rows[0]).toHaveTextContent('INV-OLD');
    expect(rows[0]).toHaveTextContent('80 days late');
    expect(rows[0]).toHaveTextContent('₦30,000');
    expect(rows[1]).toHaveTextContent('Security');
    expect(rows[1]).not.toHaveTextContent('late');
    expect(screen.getByTestId('statement-notices')).toHaveTextContent('1 demand notice sent; the last on 13 Nov 2026 for ₦30,000');
  });

  it('says so when the statement cannot be loaded, and closes', async () => {
    vi.mocked(api.levyStatement).mockRejectedValue(new Error('down'));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Statement' }));

    expect(await screen.findByText('Couldn’t load the statement.')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
