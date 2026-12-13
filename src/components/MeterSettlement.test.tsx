import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MeterSettlementCard, RefundCreditModal } from './MeterCredit';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';
import type { SettlementRow } from '@/config/credit';
import type { Meter } from '@/types';

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { refundMeterCredit: vi.fn(), leaseMeterSettlement: vi.fn(), meterCredit: vi.fn() } }));
vi.mock('@/store/thunks', () => ({ bootstrap: vi.fn(() => () => Promise.resolve(true)) }));
import { api, ApiError } from '@/lib/api';
import { bootstrap } from '@/store/thunks';

const RBAC = {
  roles: ['admin', 'owner', 'manager', 'finance', 'tenant'],
  permissions: { admin: ['view', 'create', 'edit', 'delete'], owner: ['view', 'export'], manager: ['view', 'create', 'edit'], finance: ['view', 'create', 'edit'], tenant: ['view', 'create'] },
  resources: { meters: { view: ['admin', 'owner', 'manager', 'finance', 'tenant'], manage: ['admin', 'owner', 'manager'] } },
};
const meter = (over: Partial<Meter> = {}): Meter => ({
  id: 'm1', propertyId: 'p1', unitId: 'u1', type: 'electricity', meterNumber: 'E-100', unitOfMeasure: 'kWh', previousReading: 90, currentReading: 100, ratePerUnit: 60,
  history: [], prepaid: true, creditBalance: 9_400, ...over,
}) as Meter;
const row = (over: Partial<SettlementRow> = {}): SettlementRow => ({ meterId: 'm1', meterNumber: 'E-100', type: 'electricity', unitOfMeasure: 'kWh', balance: 9_400, state: 'surplus', ...over });
const lastToast = (s: ReturnType<typeof makeTestStore>) => s.getState().ui.toasts.at(-1);

function setup(role: string, ui: React.ReactElement, extra: object = {}) {
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({ users: [{ id: 'u', role, name: 'Staff', email: 's@x.test' }], meters: [meter()], rbac: RBAC, ...extra } as never));
  store.dispatch(login({ userId: 'u', token: 't' }));
  renderWithStore(ui, store);
  return store;
}

beforeEach(() => { vi.clearAllMocks(); });

describe('RefundCreditModal', () => {
  it('starts with everything that is on the meter, and says so', () => {
    setup('manager', <RefundCreditModal meter={meter()} onClose={vi.fn()} />);

    expect(screen.getByText('₦9,400 is on the meter')).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (₦)')).toHaveValue(9400);
  });

  it('refuses more than the meter holds, or nothing, before anything is sent', async () => {
    setup('manager', <RefundCreditModal meter={meter()} onClose={vi.fn()} />);
    const amount = screen.getByLabelText('Amount (₦)');

    await userEvent.clear(amount);
    await userEvent.type(amount, '9401');
    await userEvent.click(screen.getByRole('button', { name: 'Give credit back' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Only ₦9,400 is left on this meter to give back.');

    await userEvent.clear(amount);
    await userEvent.type(amount, '0');
    await userEvent.click(screen.getByRole('button', { name: 'Give credit back' }));
    expect(screen.getByRole('alert')).toHaveTextContent('whole number');
    expect(api.refundMeterCredit).not.toHaveBeenCalled();
  });

  it('records how much, how it was paid back, the reference and a note, then refreshes and closes', async () => {
    vi.mocked(api.refundMeterCredit).mockResolvedValue(meter({ creditBalance: 400 }));
    const onClose = vi.fn();
    const onDone = vi.fn();
    const store = setup('manager', <RefundCreditModal meter={meter()} onClose={onClose} onDone={onDone} />);

    const amount = screen.getByLabelText('Amount (₦)');
    await userEvent.clear(amount);
    await userEvent.type(amount, '9000');
    await userEvent.selectOptions(screen.getByLabelText('How it was paid back'), 'transfer');
    await userEvent.type(screen.getByLabelText('Reference (optional)'), 'TRF-9');
    await userEvent.type(screen.getByLabelText('Note (optional)'), 'To their account');
    await userEvent.click(screen.getByRole('button', { name: 'Give credit back' }));

    await waitFor(() => expect(api.refundMeterCredit).toHaveBeenCalledWith('m1', { amount: 9000, method: 'transfer', reference: 'TRF-9', note: 'To their account' }));
    expect(lastToast(store)).toMatchObject({ kind: 'success', message: '₦9,000 given back from E-100.' });
    expect(bootstrap).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('leaves out an empty reference and note', async () => {
    vi.mocked(api.refundMeterCredit).mockResolvedValue(meter());
    setup('manager', <RefundCreditModal meter={meter()} onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Give credit back' }));

    await waitFor(() => expect(api.refundMeterCredit).toHaveBeenCalledWith('m1', { amount: 9400, method: 'cash', reference: undefined, note: undefined }));
  });

  it('shows the server’s reason and stays open when it is refused', async () => {
    vi.mocked(api.refundMeterCredit).mockRejectedValue(new ApiError('Refused', 422, { amount: ['There is only ₦100 on this meter to give back.'] }));
    const onClose = vi.fn();
    setup('manager', <RefundCreditModal meter={meter()} onClose={onClose} />);

    await userEvent.click(screen.getByRole('button', { name: 'Give credit back' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('There is only ₦100 on this meter to give back.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('clears the message when the amount is changed', async () => {
    setup('manager', <RefundCreditModal meter={meter()} onClose={vi.fn()} />);
    await userEvent.clear(screen.getByLabelText('Amount (₦)'));
    await userEvent.click(screen.getByRole('button', { name: 'Give credit back' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Amount (₦)'), '5');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('MeterSettlementCard', () => {
  it('lists each prepaid meter with what to do about it', async () => {
    vi.mocked(api.leaseMeterSettlement).mockResolvedValue([
      row(),
      row({ meterId: 'm2', meterNumber: 'W-1', type: 'water', balance: -250, state: 'shortfall' }),
      row({ meterId: 'm3', meterNumber: 'G-1', type: 'gas', balance: 0, state: 'settled' }),
    ]);
    setup('manager', <MeterSettlementCard leaseId="l1" ended />);

    const rows = await screen.findAllByTestId('settlement-row');
    expect(api.leaseMeterSettlement).toHaveBeenCalledWith('l1');
    expect(rows[0]).toHaveTextContent('₦9,400 left: it is the tenant’s, so give it back');
    expect(within(rows[0]).getByRole('button', { name: 'Give back' })).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Used ₦250 past its credit and not billed.');
    expect(within(rows[1]).queryByRole('button')).not.toBeInTheDocument();
    expect(rows[2]).toHaveTextContent('Nothing left, nothing owing.');
  });

  it('opens the refund dialog for that meter, and reads the list again once it is done', async () => {
    vi.mocked(api.leaseMeterSettlement).mockResolvedValue([row()]);
    vi.mocked(api.refundMeterCredit).mockResolvedValue(meter({ creditBalance: 0 }));
    setup('manager', <MeterSettlementCard leaseId="l1" ended />);

    await userEvent.click(await screen.findByRole('button', { name: 'Give back' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Give credit back · E-100');
    vi.mocked(api.leaseMeterSettlement).mockResolvedValue([row({ balance: 0, state: 'settled' })]);
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Give credit back' }));

    await waitFor(() => expect(api.refundMeterCredit).toHaveBeenCalledWith('m1', expect.objectContaining({ amount: 9400 })));
    await waitFor(() => expect(api.leaseMeterSettlement).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Nothing left, nothing owing.')).toBeInTheDocument();
  });

  it('shows nothing for a lease that has not ended, and does not even ask', () => {
    setup('manager', <MeterSettlementCard leaseId="l1" ended={false} />);

    expect(screen.queryByTestId('meter-settlement')).not.toBeInTheDocument();
    expect(api.leaseMeterSettlement).not.toHaveBeenCalled();
  });

  it('shows nothing when the unit has no prepaid meters', async () => {
    vi.mocked(api.leaseMeterSettlement).mockResolvedValue([]);
    setup('manager', <MeterSettlementCard leaseId="l1" ended />);

    await waitFor(() => expect(api.leaseMeterSettlement).toHaveBeenCalled());
    expect(screen.queryByTestId('meter-settlement')).not.toBeInTheDocument();
  });

  it('shows nothing, and does not ask, for someone who may not manage meters or when utilities are off', async () => {
    const { unmount } = renderWithStore(<div />);
    unmount();
    setup('finance', <MeterSettlementCard leaseId="l1" ended />);
    expect(screen.queryByTestId('meter-settlement')).not.toBeInTheDocument();
    expect(api.leaseMeterSettlement).not.toHaveBeenCalled();
  });

  it('is hidden while the Utilities module is off', () => {
    setup('manager', <MeterSettlementCard leaseId="l1" ended />, { modules: { utilities: false } });

    expect(screen.queryByTestId('meter-settlement')).not.toBeInTheDocument();
    expect(api.leaseMeterSettlement).not.toHaveBeenCalled();
  });

  it('shows nothing when the list cannot be loaded', async () => {
    vi.mocked(api.leaseMeterSettlement).mockRejectedValue(new Error('down'));
    setup('manager', <MeterSettlementCard leaseId="l1" ended />);

    await waitFor(() => expect(api.leaseMeterSettlement).toHaveBeenCalled());
    expect(screen.queryByTestId('meter-settlement')).not.toBeInTheDocument();
  });
});
