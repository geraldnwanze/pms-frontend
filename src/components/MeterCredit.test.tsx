import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AddCreditModal, AdjustCreditModal, CreditBadge, CreditHistory, CreditPanel, TopUpModal } from './MeterCredit';
import { makeTestStore, renderWithStore } from '@/test/utils';
import type { CreditEntry } from '@/config/credit';
import type { Meter } from '@/types';

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { meterCredit: vi.fn(), topUpMeter: vi.fn(), adjustMeterCredit: vi.fn(), topUpMeterOnline: vi.fn() },
}));
vi.mock('@/store/thunks', () => ({ bootstrap: vi.fn(() => () => Promise.resolve(true)) }));
import { api, ApiError } from '@/lib/api';
import { bootstrap } from '@/store/thunks';

const meter = (over: Partial<Meter> = {}): Meter => ({
  id: 'm1', propertyId: 'p1', unitId: 'u1', type: 'electricity', meterNumber: 'E-100', unitOfMeasure: 'kWh', previousReading: 90, currentReading: 100,
  ratePerUnit: 60, history: [], prepaid: true, creditBalance: 9000, remainingUnits: 150, dailyUse: 30, daysLeft: 5, creditState: 'ok', creditAsOf: '2026-11-20', ...over,
}) as Meter;

const entry = (over: Partial<CreditEntry> = {}): CreditEntry => ({
  id: 'e1', kind: 'topup', amount: 5000, balanceAfter: 5000, units: null, rate: null, fromReading: null, reading: null, date: '2026-11-19', method: 'cash', reference: null, note: null, ...over,
});

const lastToast = (s: ReturnType<typeof makeTestStore>) => s.getState().ui.toasts.at(-1);

beforeEach(() => { vi.clearAllMocks(); });

describe('CreditBadge', () => {
  it('says when credit is running low or gone, and nothing while it is fine', () => {
    const { rerender, container } = renderWithStore(<CreditBadge meter={meter({ creditState: 'low' })} />);
    expect(screen.getByText('Running low')).toBeInTheDocument();
    rerender(<CreditBadge meter={meter({ creditState: 'out' })} />);
    expect(screen.getByText('Out of credit')).toBeInTheDocument();
    rerender(<CreditBadge meter={meter({ creditState: 'ok' })} />);
    expect(container).toBeEmptyDOMElement();                       // nothing at all, not even an "OK" badge
  });

  it('shows nothing for a postpaid meter', () => {
    const { container } = renderWithStore(<CreditBadge meter={meter({ prepaid: false, creditState: null })} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('CreditPanel', () => {
  it('shows what is left in units, the naira, the rate, about how long, and when it was last read', () => {
    renderWithStore(<CreditPanel meter={meter()} />);

    expect(screen.getByTestId('credit-left')).toHaveTextContent('150 kWh left');
    expect(screen.getByTestId('credit-naira')).toHaveTextContent('₦9,000');
    expect(screen.getByTestId('credit-naira')).toHaveTextContent('₦60 per kWh');
    expect(screen.getByTestId('credit-days')).toHaveTextContent('About 5 days at your recent use');
    expect(screen.getByTestId('credit-asof')).toHaveTextContent('As of the reading on 20 Nov 2026');
    expect(screen.getByTestId('credit-asof')).toHaveTextContent('Use since then is not counted until the next reading');
    expect(screen.queryByTestId('credit-overdrawn')).not.toBeInTheDocument();
  });

  it('flags low credit with its badge', () => {
    renderWithStore(<CreditPanel meter={meter({ creditBalance: 100, remainingUnits: 1.67, daysLeft: 0, creditState: 'low' })} />);

    expect(screen.getByText('Running low')).toBeInTheDocument();
    expect(screen.getByTestId('credit-days')).toHaveTextContent('Less than a day');
  });

  it('says when the credit has run out, with no estimate of days', () => {
    renderWithStore(<CreditPanel meter={meter({ creditBalance: 0, remainingUnits: 0, daysLeft: 0, creditState: 'out' })} />);

    expect(screen.getByTestId('credit-left')).toHaveTextContent('No credit left');
    expect(screen.getByText('Out of credit')).toBeInTheDocument();
    expect(screen.queryByTestId('credit-days')).not.toBeInTheDocument();
  });

  it('says how much is owed when the meter was used past its credit, and that the next top-up pays it first', () => {
    renderWithStore(<CreditPanel meter={meter({ creditBalance: -300, remainingUnits: 0, daysLeft: 0, creditState: 'out' })} />);

    expect(screen.getByTestId('credit-left')).toHaveTextContent('Overdrawn by ₦300');
    expect(screen.getByTestId('credit-naira')).toHaveTextContent('You owe ₦300');
    expect(screen.getByTestId('credit-overdrawn')).toHaveTextContent('pays this off first');
  });

  it('does not guess a duration when it cannot be told, and says so when nothing has been read', () => {
    renderWithStore(<CreditPanel meter={meter({ daysLeft: null, creditAsOf: null })} />);

    expect(screen.queryByTestId('credit-days')).not.toBeInTheDocument();
    expect(screen.getByTestId('credit-asof')).toHaveTextContent('No reading has been taken yet');
  });
});

describe('CreditHistory', () => {
  it('lists top-ups and use, newest first, each with the balance after it', async () => {
    vi.mocked(api.meterCredit).mockResolvedValue([
      entry({ id: 'e2', kind: 'usage', amount: -1200, balanceAfter: 3800, units: 20, rate: 60, date: '2026-11-20' }),
      entry({ id: 'e1', reference: 'TRF-77', note: 'At the office' }),
    ]);
    renderWithStore(<CreditHistory meter={meter()} />);

    const rows = await screen.findAllByTestId('credit-row');
    expect(rows[0]).toHaveTextContent('Used 20 kWh');
    expect(rows[0]).toHaveTextContent('−₦1,200');
    expect(rows[0]).toHaveTextContent('Balance ₦3,800');
    expect(rows[1]).toHaveTextContent('Top-up (cash)');
    expect(rows[1]).toHaveTextContent('+₦5,000');
    expect(rows[1]).toHaveTextContent('19 Nov 2026 · TRF-77 · At the office');
    expect(api.meterCredit).toHaveBeenCalledWith('m1', 8);
  });

  it('shows a negative balance with its sign', async () => {
    vi.mocked(api.meterCredit).mockResolvedValue([entry({ kind: 'usage', amount: -600, balanceAfter: -300 })]);
    renderWithStore(<CreditHistory meter={meter()} />);

    expect(await screen.findByTestId('credit-row')).toHaveTextContent('Balance −₦300');
  });

  it('says so when nothing has happened yet, and when it cannot be loaded', async () => {
    vi.mocked(api.meterCredit).mockResolvedValueOnce([]);
    const { unmount } = renderWithStore(<CreditHistory meter={meter()} />);
    expect(await screen.findByTestId('credit-empty')).toBeInTheDocument();
    unmount();

    vi.mocked(api.meterCredit).mockRejectedValueOnce(new Error('down'));
    renderWithStore(<CreditHistory meter={meter()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the credit history');
  });

  it('reads again when told something changed, and honours the limit asked for', async () => {
    vi.mocked(api.meterCredit).mockResolvedValue([entry()]);
    const { rerender } = renderWithStore(<CreditHistory meter={meter()} refreshKey={0} limit={3} />);
    await screen.findByTestId('credit-row');

    rerender(<CreditHistory meter={meter()} refreshKey={1} limit={3} />);

    await waitFor(() => expect(api.meterCredit).toHaveBeenCalledTimes(2));
    expect(api.meterCredit).toHaveBeenLastCalledWith('m1', 3);
  });
});

describe('AddCreditModal', () => {
  const open = (m = meter(), onDone = vi.fn(), onClose = vi.fn()) => {
    const store = makeTestStore();
    renderWithStore(<AddCreditModal meter={m} onClose={onClose} onDone={onDone} />, store);
    return { store, onDone, onClose };
  };

  it('checks the amount before anything is sent', async () => {
    open();

    await userEvent.click(screen.getByRole('button', { name: 'Add credit' }));
    expect(screen.getByRole('alert')).toHaveTextContent('whole number of naira');
    await userEvent.type(screen.getByLabelText('Amount received (₦)'), '99999999');
    await userEvent.click(screen.getByRole('button', { name: 'Add credit' }));
    expect(screen.getByRole('alert')).toHaveTextContent('cannot be more than ₦10,000,000');
    expect(api.topUpMeter).not.toHaveBeenCalled();
  });

  it('shows what the meter will hold before it is confirmed', async () => {
    open(meter({ creditBalance: 1000 }));

    await userEvent.type(screen.getByLabelText('Amount received (₦)'), '5000');

    expect(screen.getByTestId('credit-after')).toHaveTextContent('The meter will hold ₦6,000, about 100 kWh');
  });

  it('sends the amount, how it was paid, the reference, note and date, then refreshes and closes', async () => {
    vi.mocked(api.topUpMeter).mockResolvedValue(meter({ creditBalance: 14000 }));
    const { store, onDone, onClose } = open();

    await userEvent.type(screen.getByLabelText('Amount received (₦)'), '5000');
    await userEvent.selectOptions(screen.getByLabelText('How it was paid'), 'transfer');
    await userEvent.type(screen.getByLabelText('Reference (optional)'), 'TRF-77');
    await userEvent.type(screen.getByLabelText('Note (optional)'), 'At the office');
    await userEvent.click(screen.getByRole('button', { name: 'Add credit' }));

    await waitFor(() => expect(api.topUpMeter).toHaveBeenCalledWith('m1', expect.objectContaining({ amount: 5000, method: 'transfer', reference: 'TRF-77', note: 'At the office' })));
    expect(vi.mocked(api.topUpMeter).mock.calls[0][1].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(lastToast(store)).toMatchObject({ kind: 'success', message: '₦5,000 added. E-100 now holds ₦14,000.' });
    expect(bootstrap).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('leaves out an empty reference and note', async () => {
    vi.mocked(api.topUpMeter).mockResolvedValue(meter());
    open();

    await userEvent.type(screen.getByLabelText('Amount received (₦)'), '100');
    await userEvent.click(screen.getByRole('button', { name: 'Add credit' }));

    await waitFor(() => expect(api.topUpMeter).toHaveBeenCalled());
    const body = vi.mocked(api.topUpMeter).mock.calls[0][1];
    expect(body.reference).toBeUndefined();
    expect(body.note).toBeUndefined();
    expect(body.method).toBe('cash');
  });

  it('shows the server’s reason and stays open when it is refused', async () => {
    vi.mocked(api.topUpMeter).mockRejectedValue(new ApiError('Refused', 422, { amount: ['This meter is not prepaid.'] }));
    const { onClose } = open();

    await userEvent.type(screen.getByLabelText('Amount received (₦)'), '100');
    await userEvent.click(screen.getByRole('button', { name: 'Add credit' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This meter is not prepaid.');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add credit' })).toBeEnabled();
  });
});

describe('AdjustCreditModal', () => {
  const open = (onDone = vi.fn(), onClose = vi.fn()) => {
    const store = makeTestStore();
    renderWithStore(<AdjustCreditModal meter={meter()} onClose={onClose} onDone={onDone} />, store);
    return { store, onDone, onClose };
  };

  it('needs an amount and a reason', async () => {
    open();

    await userEvent.click(screen.getByRole('button', { name: 'Adjust credit' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the amount');
    await userEvent.type(screen.getByLabelText('Amount (₦)'), '-300');
    await userEvent.click(screen.getByRole('button', { name: 'Adjust credit' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Say why the credit is being adjusted.');
    expect(api.adjustMeterCredit).not.toHaveBeenCalled();
  });

  it('takes credit away, with the reason, and refreshes', async () => {
    vi.mocked(api.adjustMeterCredit).mockResolvedValue(meter());
    const { store, onDone, onClose } = open();

    await userEvent.type(screen.getByLabelText('Amount (₦)'), '-300');
    await userEvent.type(screen.getByLabelText('Reason'), '  Charged twice by mistake ');
    await userEvent.click(screen.getByRole('button', { name: 'Adjust credit' }));

    await waitFor(() => expect(api.adjustMeterCredit).toHaveBeenCalledWith('m1', -300, 'Charged twice by mistake'));
    expect(lastToast(store)).toMatchObject({ kind: 'success', message: 'Credit on E-100 adjusted.' });
    expect(bootstrap).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the server’s reason and stays open when it is refused', async () => {
    vi.mocked(api.adjustMeterCredit).mockRejectedValue(new ApiError('This action is unauthorized.', 403, null));
    const { onClose } = open();

    await userEvent.type(screen.getByLabelText('Amount (₦)'), '50');
    await userEvent.type(screen.getByLabelText('Reason'), 'Goodwill');
    await userEvent.click(screen.getByRole('button', { name: 'Adjust credit' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This action is unauthorized.');
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('TopUpModal', () => {
  const open = (m = meter({ creditBalance: 1000 }), onClose = vi.fn()) => {
    renderWithStore(<TopUpModal meter={m} onClose={onClose} />);
    return { onClose };
  };
  const loc = { href: '' };
  beforeEach(() => { loc.href = ''; vi.stubGlobal('location', loc); });

  it('shows what the meter holds now and offers amounts in one tap', () => {
    open();

    expect(screen.getByText('Now holds ₦1,000')).toBeInTheDocument();
    const presets = screen.getByTestId('topup-presets');
    for (const label of ['₦1,000', '₦2,000', '₦5,000', '₦10,000']) expect(within(presets).getByRole('button', { name: label })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay with Paystack' })).toBeDisabled();
  });

  it('fills in the amount from a preset and says what it buys and what the meter will hold', async () => {
    open();

    await userEvent.click(within(screen.getByTestId('topup-presets')).getByRole('button', { name: '₦5,000' }));

    expect(screen.getByLabelText('Amount (₦)')).toHaveValue(5000);
    expect(screen.getByTestId('topup-buys')).toHaveTextContent('about 83.33 kWh, taking the meter to ₦6,000');
    expect(screen.getByRole('button', { name: 'Pay ₦5,000 with Paystack' })).toBeEnabled();
  });

  it('takes a typed amount too, and marks only the chosen preset', async () => {
    open();

    await userEvent.type(screen.getByLabelText('Amount (₦)'), '2000');

    expect(within(screen.getByTestId('topup-presets')).getByRole('button', { name: '₦2,000' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByTestId('topup-presets')).getByRole('button', { name: '₦1,000' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('says nothing about units when the meter has no rate', async () => {
    open(meter({ ratePerUnit: 0 }));

    await userEvent.type(screen.getByLabelText('Amount (₦)'), '2000');

    expect(screen.queryByTestId('topup-buys')).not.toBeInTheDocument();
  });

  it('refuses an amount that is too small or too large before anything is sent', async () => {
    open();
    const pay = () => userEvent.click(screen.getByRole('button', { name: /^Pay/ }));

    await userEvent.type(screen.getByLabelText('Amount (₦)'), '50');
    await pay();
    expect(screen.getByRole('alert')).toHaveTextContent('The least you can top up online is ₦100.');

    await userEvent.clear(screen.getByLabelText('Amount (₦)'));
    await userEvent.type(screen.getByLabelText('Amount (₦)'), '99999999');
    await pay();
    expect(screen.getByRole('alert')).toHaveTextContent('The most you can top up in one go is ₦10,000,000.');
    expect(api.topUpMeterOnline).not.toHaveBeenCalled();
  });

  it('clears the message as soon as the amount changes', async () => {
    open();
    await userEvent.type(screen.getByLabelText('Amount (₦)'), '50');
    await userEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await userEvent.click(within(screen.getByTestId('topup-presets')).getByRole('button', { name: '₦1,000' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clears the message as soon as they type again', async () => {
    open();
    await userEvent.type(screen.getByLabelText('Amount (₦)'), '50');
    await userEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Amount (₦)'), '0');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('starts the payment and sends the browser to Paystack', async () => {
    vi.mocked(api.topUpMeterOnline).mockResolvedValue({ authorizationUrl: 'https://checkout.paystack.test/PSK-1', reference: 'PSK-1', payment: {} });
    open();

    await userEvent.click(within(screen.getByTestId('topup-presets')).getByRole('button', { name: '₦5,000' }));
    await userEvent.click(screen.getByRole('button', { name: 'Pay ₦5,000 with Paystack' }));

    await waitFor(() => expect(api.topUpMeterOnline).toHaveBeenCalledWith('m1', 5000));
    expect(loc.href).toBe('https://checkout.paystack.test/PSK-1');
    expect(screen.getByRole('button', { name: 'Taking you to Paystack…' })).toBeDisabled();
  });

  it('shows the server’s reason and lets them try again when it cannot start', async () => {
    vi.mocked(api.topUpMeterOnline).mockRejectedValue(new ApiError('We could not start the payment. Please try again in a moment.', 502, null));
    open();

    await userEvent.click(within(screen.getByTestId('topup-presets')).getByRole('button', { name: '₦1,000' }));
    await userEvent.click(screen.getByRole('button', { name: /^Pay/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('We could not start the payment');
    expect(loc.href).toBe('');
    expect(screen.getByRole('button', { name: 'Pay ₦1,000 with Paystack' })).toBeEnabled();
  });
});
