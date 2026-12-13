import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadingModal, Utilities } from './Utilities';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';
import type { CreditEntry } from '@/config/credit';

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: {
    billRuns: vi.fn().mockResolvedValue([]), previewMeterBill: vi.fn(), billAllMeters: vi.fn(), meterCredit: vi.fn(),
    topUpMeter: vi.fn(), adjustMeterCredit: vi.fn(), makeMeterPrepaid: vi.fn(), refundMeterCredit: vi.fn(),
  },
}));
vi.mock('@/store/thunks', () => ({ bootstrap: vi.fn(() => () => Promise.resolve(true)) }));
let params = new URLSearchParams();
vi.mock('next/navigation', () => ({ useSearchParams: () => params, useRouter: () => ({ push: vi.fn() }), usePathname: () => '/utilities' }));
import { api, ApiError } from '@/lib/api';
import { bootstrap } from '@/store/thunks';

const RBAC = {
  roles: ['admin', 'owner', 'manager', 'agent', 'finance', 'maintenance', 'tenant', 'user'],
  permissions: { admin: ['view', 'create', 'edit', 'delete'], owner: ['view', 'export'], manager: ['view', 'create', 'edit'], finance: ['view', 'create', 'edit'], tenant: ['view', 'create'] },
  resources: { meters: { view: ['admin', 'owner', 'manager', 'finance', 'tenant'], manage: ['admin', 'owner', 'manager'] } },
};

const meter = (over: object = {}) => ({
  id: 'm1', propertyId: 'p1', unitId: 'u1', type: 'electricity', meterNumber: 'E-OK', unitOfMeasure: 'kWh', previousReading: 90, currentReading: 100, billedReading: 100,
  ratePerUnit: 60, history: [{ date: '2026-11-20', value: 100 }], prepaid: true, creditBalance: 9000, remainingUnits: 150, dailyUse: 30, daysLeft: 5, creditState: 'ok', creditAsOf: '2026-11-20', ...over,
});

function hydrate(role: string, meters: object[]) {
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({
    users: [{ id: 'u', role, name: 'Staff', email: 's@x.test', propertyIds: ['p1'] }],
    properties: [{ id: 'p1', name: 'Alpha', owners: [], amenities: [] }],
    units: [{ id: 'u1', propertyId: 'p1', code: 'A01' }],
    tenants: [{ id: 't1', name: 'Ada Obi' }],
    leases: [{ id: 'l1', code: 'LSE-1', propertyId: 'p1', unitId: 'u1', tenantId: 't1', status: 'active', startDate: '2000-01-01', endDate: '2999-12-31' }],
    meters, rbac: RBAC,
  } as never));
  store.dispatch(login({ userId: 'u', token: 't' }));
  return store;
}
const lastToast = (s: ReturnType<typeof makeTestStore>) => s.getState().ui.toasts.at(-1);
const entry = (over: Partial<CreditEntry> = {}): CreditEntry => ({ id: 'e1', kind: 'topup', amount: 5000, balanceAfter: 5000, units: null, rate: null, fromReading: null, reading: null, date: '2026-11-19', method: 'cash', reference: null, note: null, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  params = new URLSearchParams();
  vi.mocked(api.billRuns).mockResolvedValue([]);
  vi.mocked(api.billAllMeters).mockResolvedValue({ dryRun: true, invoices: 0, meters: 0, total: 0, units: [], skipped: [] } as never);
  vi.mocked(api.meterCredit).mockResolvedValue([entry()]);
});

describe('Utilities list: prepaid meters', () => {
  const set = [
    meter({ id: 'a', meterNumber: 'E-OK' }),
    meter({ id: 'b', meterNumber: 'E-LOW', creditBalance: 100, remainingUnits: 1.67, daysLeft: 0, creditState: 'low' }),
    meter({ id: 'c', meterNumber: 'E-OUT', creditBalance: -250, remainingUnits: 0, daysLeft: 0, creditState: 'out' }),
  ];

  it('counts the credit held and how many meters are running low or out', () => {
    renderWithStore(<Utilities />, hydrate('manager', set));

    const stats = screen.getByTestId('meter-stats');
    expect(within(stats).getByText('Meters').closest('.card')).toHaveTextContent('3');
    expect(within(stats).getByText('Credit held').closest('.card')).toHaveTextContent('₦9,100');         // 9,000 + 100; the overdrawn meter holds none
    expect(within(stats).getByText('Running low').closest('.card')).toHaveTextContent('1');
    expect(within(stats).getByText('Out of credit').closest('.card')).toHaveTextContent('1');
    expect(within(stats).queryByText('Still postpaid')).not.toBeInTheDocument();
  });

  it('shows each meter’s credit, what that buys, and its state', () => {
    renderWithStore(<Utilities />, hydrate('manager', set));

    const cells = screen.getAllByTestId('credit-cell');
    expect(cells).toHaveLength(3);
    const text = cells.map((c) => c.textContent).join(' | ');
    expect(text).toContain('₦9,000150 kWh left');
    expect(text).toContain('₦100');
    expect(text).toContain('Running low');
    expect(text).toContain('−₦250Overdrawn by ₦250Out of credit');
  });

  it('narrows to the meters running low, or out of credit, and back', async () => {
    renderWithStore(<Utilities />, hydrate('manager', set));
    const filters = screen.getByTestId('credit-filters');

    await userEvent.click(within(filters).getByRole('button', { name: /Running low/ }));
    expect(screen.getByText('E-LOW')).toBeInTheDocument();
    expect(screen.queryByText('E-OK')).not.toBeInTheDocument();
    expect(screen.queryByText('E-OUT')).not.toBeInTheDocument();

    await userEvent.click(within(filters).getByRole('button', { name: /Out of credit/ }));
    expect(screen.getByText('E-OUT')).toBeInTheDocument();
    expect(screen.queryByText('E-LOW')).not.toBeInTheDocument();

    await userEvent.click(within(filters).getByRole('button', { name: /All meters/ }));
    for (const n of ['E-OK', 'E-LOW', 'E-OUT']) expect(screen.getByText(n)).toBeInTheDocument();
  });

  it('keeps a meter still billed by invoice visible and marked, with its own filter and count', async () => {
    renderWithStore(<Utilities />, hydrate('manager', [...set, meter({ id: 'd', meterNumber: 'E-POST', prepaid: false, creditBalance: 0, creditState: null, remainingUnits: null, daysLeft: null, creditAsOf: null, currentReading: 250, billedReading: 100 })]));

    expect(within(screen.getByTestId('meter-stats')).getByText('Still postpaid').closest('.card')).toHaveTextContent('1');
    const post = screen.getByText('E-POST').closest('tr')!;
    expect(within(post).getByText('Postpaid')).toBeInTheDocument();
    expect(post).toHaveTextContent('150 kWh unbilled');

    await userEvent.click(within(screen.getByTestId('credit-filters')).getByRole('button', { name: /Still postpaid/ }));
    expect(screen.getByText('E-POST')).toBeInTheDocument();
    expect(screen.queryByText('E-OK')).not.toBeInTheDocument();
  });

  it('shows when each prepaid meter was last read', () => {
    renderWithStore(<Utilities />, hydrate('manager', [meter({ id: 'a', meterNumber: 'E-OK' })]));

    expect(screen.getByText('E-OK').closest('tr')).toHaveTextContent('20 Nov 2026');
  });

  it('says the meter was charged up to, not billed up to, for a prepaid meter', () => {
    renderWithStore(<Utilities />, hydrate('manager', [meter({ id: 'a', meterNumber: 'E-OK', billedReading: 95 })]));

    expect(screen.getByText('E-OK').closest('tr')).toHaveTextContent('charged to 95');
  });
});

describe('Utilities reading dialog: prepaid meter', () => {
  const open = (role = 'manager', over: object = {}) => {
    const store = hydrate(role, [meter(over)]);
    renderWithStore(<ReadingModal meterId="m1" onClose={vi.fn()} />, store);
    return store;
  };

  it('shows what is left and the history, and never asks the server what an invoice would raise', async () => {
    open();

    expect(screen.getByTestId('credit-left')).toHaveTextContent('150 kWh left');
    expect(await screen.findByTestId('credit-row')).toHaveTextContent('Top-up (cash)');
    expect(api.previewMeterBill).not.toHaveBeenCalled();
    expect(screen.queryByTestId('bill-preview')).not.toBeInTheDocument();
    expect(screen.queryByTestId('make-prepaid')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Bill/ })).not.toBeInTheDocument();
  });

  it('shows what a typed reading will take off the credit, and what the meter will hold after', async () => {
    open();

    const input = screen.getByLabelText(/New reading/);
    await userEvent.clear(input);
    await userEvent.type(input, '120');

    const takes = screen.getByTestId('reading-takes');
    expect(takes).toHaveTextContent('20 kWh × ₦60');
    expect(takes).toHaveTextContent('₦1,200');
    expect(screen.getByTestId('reading-after')).toHaveTextContent('It will hold ₦7,800 afterwards.');
  });

  it('prices from the reading the meter was last charged up to, not the latest reading', async () => {
    open('manager', { currentReading: 130, billedReading: 110 });

    const input = screen.getByLabelText(/New reading/);
    await userEvent.clear(input);
    await userEvent.type(input, '140');

    expect(screen.getByTestId('reading-takes')).toHaveTextContent('30 kWh × ₦60');
    expect(screen.getByTestId('reading-takes')).toHaveTextContent('₦1,800');
  });

  it('warns when a reading would use more than the credit left', async () => {
    open('manager', { creditBalance: 300 });

    const input = screen.getByLabelText(/New reading/);
    await userEvent.clear(input);
    await userEvent.type(input, '110');

    expect(screen.getByTestId('reading-after')).toHaveTextContent('More than the credit left: the meter will be overdrawn by ₦300.');
  });

  it('shows nothing about cost for a reading that is not above the last one', () => {
    open();

    expect(screen.queryByTestId('reading-takes')).not.toBeInTheDocument();
  });

  it('will not log a reading on a prepaid meter that has no rate, and says why', () => {
    open('manager', { ratePerUnit: 0, remainingUnits: null });

    expect(screen.getByTestId('no-rate')).toHaveTextContent('Set a rate per unit');
    expect(screen.getByRole('button', { name: 'Log reading' })).toBeDisabled();
  });

  it('adds credit from here and reads the history again', async () => {
    vi.mocked(api.topUpMeter).mockResolvedValue(meter({ creditBalance: 14000 }) as never);
    const store = open();
    await screen.findByTestId('credit-row');
    expect(api.meterCredit).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Add credit' }));
    await userEvent.type(screen.getByLabelText('Amount received (₦)'), '5000');
    await userEvent.click(within(screen.getAllByRole('dialog').at(-1)!).getByRole('button', { name: 'Add credit' }));

    await waitFor(() => expect(api.topUpMeter).toHaveBeenCalledWith('m1', expect.objectContaining({ amount: 5000, method: 'cash' })));
    await waitFor(() => expect(api.meterCredit).toHaveBeenCalledTimes(2));
    expect(lastToast(store)).toMatchObject({ kind: 'success' });
    expect(bootstrap).toHaveBeenCalled();
  });

  it('adjusts credit from here', async () => {
    vi.mocked(api.adjustMeterCredit).mockResolvedValue(meter() as never);
    open();

    await userEvent.click(screen.getByRole('button', { name: 'Adjust credit' }));
    await userEvent.type(screen.getByLabelText('Amount (₦)'), '-200');
    await userEvent.type(screen.getByLabelText('Reason'), 'Fix');
    await userEvent.click(within(screen.getAllByRole('dialog').at(-1)!).getByRole('button', { name: 'Adjust credit' }));

    await waitFor(() => expect(api.adjustMeterCredit).toHaveBeenCalledWith('m1', -200, 'Fix'));
  });

  it('lets someone who may only look see the credit and history but change none of it', async () => {
    open('finance');

    expect(screen.getByTestId('credit-left')).toHaveTextContent('150 kWh left');
    await screen.findByTestId('credit-row');
    for (const name of ['Add credit', 'Adjust credit', 'Log reading']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/New reading/)).not.toBeInTheDocument();
  });
});

describe('Utilities reading dialog: postpaid meter', () => {
  const open = (role = 'manager') => {
    const store = hydrate(role, [meter({ prepaid: false, creditBalance: 0, creditState: null, remainingUnits: null, daysLeft: null, creditAsOf: null, currentReading: 100, billedReading: 100 })]);
    vi.mocked(api.previewMeterBill).mockResolvedValue({ ok: false, reason: 'Nothing to bill' } as never);
    renderWithStore(<ReadingModal meterId="m1" onClose={vi.fn()} />, store);
    return store;
  };

  it('has no credit to show, and offers to switch the meter over', async () => {
    open();

    expect(screen.queryByTestId('credit-panel')).not.toBeInTheDocument();
    expect(await screen.findByTestId('bill-preview')).toBeInTheDocument();
    expect(screen.getByTestId('make-prepaid')).toHaveTextContent('Switch this meter to prepaid');
    expect(api.meterCredit).not.toHaveBeenCalled();
  });

  it('switches the meter and refreshes', async () => {
    vi.mocked(api.makeMeterPrepaid).mockResolvedValue(meter() as never);
    const store = open();

    await userEvent.click(screen.getByTestId('make-prepaid'));

    await waitFor(() => expect(api.makeMeterPrepaid).toHaveBeenCalledWith('m1'));
    expect(lastToast(store)).toMatchObject({ kind: 'success', message: 'E-OK is now prepaid.' });
    expect(bootstrap).toHaveBeenCalled();
  });

  it('shows the server’s reason when it cannot be switched (use still unbilled)', async () => {
    vi.mocked(api.makeMeterPrepaid).mockRejectedValue(new ApiError('Refused', 422, { meter: ['Meter E-OK has 50 units read but not yet billed. Bill them first, then switch it.'] }));
    const store = open();

    await userEvent.click(screen.getByTestId('make-prepaid'));

    await waitFor(() => expect(lastToast(store)).toMatchObject({ kind: 'error', message: 'Meter E-OK has 50 units read but not yet billed. Bill them first, then switch it.' }));
    expect(screen.getByTestId('make-prepaid')).toBeEnabled();
  });

  it('does not offer the switch to someone who may not change meters', () => {
    open('finance');

    expect(screen.queryByTestId('make-prepaid')).not.toBeInTheDocument();
  });
});

describe('Utilities list: arriving from an alert', () => {
  const set = [
    meter({ id: 'a', meterNumber: 'E-OK' }),
    meter({ id: 'b', meterNumber: 'E-LOW', creditBalance: 100, remainingUnits: 1.67, daysLeft: 0, creditState: 'low' }),
    meter({ id: 'c', meterNumber: 'E-OUT', creditBalance: 0, remainingUnits: 0, daysLeft: 0, creditState: 'out' }),
  ];

  it('opens already narrowed to the meters out of credit when the link says so', () => {
    params = new URLSearchParams('credit=out');
    renderWithStore(<Utilities />, hydrate('manager', set));

    expect(screen.getByText('E-OUT')).toBeInTheDocument();
    expect(screen.queryByText('E-OK')).not.toBeInTheDocument();
    expect(screen.queryByText('E-LOW')).not.toBeInTheDocument();
  });

  it('can start on the meters running low', () => {
    params = new URLSearchParams('credit=low');
    renderWithStore(<Utilities />, hydrate('manager', set));

    expect(screen.getByText('E-LOW')).toBeInTheDocument();
    expect(screen.queryByText('E-OUT')).not.toBeInTheDocument();
  });

  it('shows everything for no filter or one it does not know', () => {
    params = new URLSearchParams('credit=banana');
    renderWithStore(<Utilities />, hydrate('manager', set));

    for (const n of ['E-OK', 'E-LOW', 'E-OUT']) expect(screen.getByText(n)).toBeInTheDocument();
  });
});

describe('Utilities reading dialog: giving credit back', () => {
  const open = (role = 'manager', over: object = {}) => {
    const store = hydrate(role, [meter(over)]);
    renderWithStore(<ReadingModal meterId="m1" onClose={vi.fn()} />, store);
    return store;
  };

  it('offers to give credit back while the meter holds some, and opens the refund dialog', async () => {
    open();

    await userEvent.click(screen.getByRole('button', { name: 'Give credit back' }));

    expect(screen.getAllByRole('dialog').at(-1)).toHaveTextContent('Give credit back · E-OK');
    expect(screen.getByText('₦9,000 is on the meter')).toBeInTheDocument();
  });

  it('refunds from here and reads the history again', async () => {
    vi.mocked(api.refundMeterCredit).mockResolvedValue(meter({ creditBalance: 0 }) as never);
    open();
    await screen.findByTestId('credit-row');
    expect(api.meterCredit).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Give credit back' }));
    await userEvent.click(within(screen.getAllByRole('dialog').at(-1)!).getByRole('button', { name: 'Give credit back' }));

    await waitFor(() => expect(api.refundMeterCredit).toHaveBeenCalledWith('m1', expect.objectContaining({ amount: 9000, method: 'cash' })));
    await waitFor(() => expect(api.meterCredit).toHaveBeenCalledTimes(2));
  });

  it('does not offer it when there is no credit to give back', () => {
    open('manager', { creditBalance: 0, remainingUnits: 0, creditState: 'out' });
    expect(screen.queryByRole('button', { name: 'Give credit back' })).not.toBeInTheDocument();
  });

  it('does not offer it when the meter is overdrawn', () => {
    open('manager', { creditBalance: -200, remainingUnits: 0, creditState: 'out' });
    expect(screen.queryByRole('button', { name: 'Give credit back' })).not.toBeInTheDocument();
  });

  it('does not offer it to someone who may not change meters', () => {
    open('finance');
    expect(screen.queryByRole('button', { name: 'Give credit back' })).not.toBeInTheDocument();
  });
});
