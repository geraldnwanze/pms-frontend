import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlatformCustomer } from './PlatformCustomer';
import { renderWithStore } from '@/test/utils';
import { makeCustomer } from '@/test/platform';
import { makePaying, makePlan, makeSubscription, OPTIONS } from '@/test/plan';

vi.mock('@/lib/router', async (orig) => ({ ...(await orig<typeof import('@/lib/router')>()), useParams: () => ({ id: 'org_a' }) }));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: {
    platformCustomer: vi.fn(), plans: vi.fn(), platformSuspend: vi.fn(), platformRestore: vi.fn(), platformExtendTrial: vi.fn(), platformExtendPaid: vi.fn(), platformSetPlan: vi.fn(),
  },
}));
import { api, ApiError } from '@/lib/api';

const trialing = () => makeCustomer({ plan: makePlan({ units: { used: 12, limit: 50 } }) });
const expired = () => makeCustomer({ plan: makePlan({ state: 'expired', trialDaysLeft: null, canChoose: false, trialEnded: true }) });
const suspended = (over = {}) => makeCustomer({ status: 'suspended', suspendedReason: 'operator', suspendedAt: '2026-12-02T09:00:00Z', suspensionNote: 'Chargeback dispute', ...over });

function show(customer = makeCustomer()) {
  vi.mocked(api.platformCustomer).mockResolvedValue(customer);
  vi.mocked(api.plans).mockResolvedValue({ plans: OPTIONS, trialDays: 14, currency: 'NGN' });
  return renderWithStore(<PlatformCustomer />);
}
const button = (name: string) => screen.findByRole('button', { name });
const dialog = () => screen.findByRole('dialog');

beforeEach(() => vi.clearAllMocks());

describe('PlatformCustomer: what an operator sees', () => {
  it('shows the business: plan and state, owners, Paystack, size and the subscription, but not any of the customer\'s own data', async () => {
    show();

    const business = await screen.findByTestId('business');
    expect(business).toHaveTextContent('Growth · Paying');
    expect(business).toHaveTextContent(/Paid until\s*01 Jan 2027/);
    expect(business).toHaveTextContent('Connected (test mode)');
    expect(business).toHaveTextContent('Ada Owner');
    expect(within(business).getByRole('link', { name: 'ada@alpha.test' })).toHaveAttribute('href', 'mailto:ada@alpha.test');
    const counts = screen.getByTestId('counts');
    expect(counts).toHaveTextContent('3');
    expect(counts).toHaveTextContent('14');
    expect(screen.getByText('12 of 50 units on the plan.')).toBeInTheDocument();
    expect(screen.getByTestId('subscription')).toHaveTextContent('₦30,000 a month');
    expect(screen.getByTestId('subscription')).toHaveTextContent('Visa •••• 4081');
    expect(screen.getByTestId('subscription')).toHaveTextContent('Next charge');
  });

  it('shows the billing history, what operators did, and the customer\'s recent activity', async () => {
    show();

    expect(await screen.findByTestId('charges')).toHaveTextContent('First month · growth');
    expect(screen.getByTestId('charges')).toHaveTextContent('Paid');
    expect(screen.getByTestId('actions-log')).toHaveTextContent('Extended the trial of Alpha Homes by 7 days');
    expect(screen.getByTestId('actions-log')).toHaveTextContent('Ola Operator');
    expect(screen.getByTestId('audit')).toHaveTextContent('Generated 5 invoices');
  });

  it('says a customer on a trial is on one, and one paid by arrangement has no card', async () => {
    show(trialing());
    expect(await screen.findByTestId('business')).toHaveTextContent('9 days left');
    expect(screen.getByTestId('no-subscription')).toHaveTextContent('No card subscription.');
  });

  it('says a customer paid by arrangement never expires', async () => {
    show(makeCustomer({ plan: makePaying({ paidUntil: null, subscription: null, canChange: false }) }));

    expect(await screen.findByTestId('business')).toHaveTextContent('By arrangement (never expires)');
    expect(screen.getByTestId('no-subscription')).toHaveTextContent('paid by arrangement');
  });

  it('shows how late an overdue customer is, and a failed last charge', async () => {
    show(makeCustomer({ plan: makePaying({ state: 'past_due', daysOverdue: 4 }, { status: 'past_due' }) }));

    expect(await screen.findByTestId('business')).toHaveTextContent('4 days late');
    expect(screen.getByTestId('subscription')).toHaveTextContent('last charge failed');
  });

  it('shows why a customer is suspended, the operator\'s private note, and what happens next if it is unpaid', async () => {
    show(suspended());
    const box = await screen.findByTestId('suspension');
    expect(box).toHaveTextContent('Suspended by support');
    expect(box).toHaveTextContent('Chargeback dispute');
    expect(box).not.toHaveTextContent('restored automatically');
  });

  it('says an unpaid suspension lifts itself when the owner pays', async () => {
    show(suspended({ suspendedReason: 'non-payment', suspensionNote: null }));

    expect(await screen.findByTestId('suspension')).toHaveTextContent('restored automatically when its owner pays');
  });

  it('says so when the customer cannot be loaded', async () => {
    vi.mocked(api.platformCustomer).mockRejectedValue(new Error('gone'));
    vi.mocked(api.plans).mockResolvedValue({ plans: OPTIONS, trialDays: 14, currency: 'NGN' });
    renderWithStore(<PlatformCustomer />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load this customer');
  });
});

describe('PlatformCustomer: which actions are offered', () => {
  it('offers suspend and set plan to anyone, trial extension on a trial, and paid-period extension to a payer', async () => {
    show(trialing());
    const trial = await screen.findByTestId('actions');
    expect(within(trial).getByRole('button', { name: 'Suspend' })).toBeInTheDocument();
    expect(within(trial).getByRole('button', { name: 'Extend trial' })).toBeInTheDocument();
    expect(within(trial).queryByRole('button', { name: 'Extend paid period' })).toBeNull();
    expect(within(trial).getByRole('button', { name: 'Set plan' })).toBeInTheDocument();
  });

  it('offers paid-period extension, not trial extension, to a paying customer', async () => {
    show();
    const a = await screen.findByTestId('actions');
    expect(within(a).getByRole('button', { name: 'Extend paid period' })).toBeInTheDocument();
    expect(within(a).queryByRole('button', { name: 'Extend trial' })).toBeNull();
  });

  it('offers no paid-period extension to one with no paid period (by arrangement)', async () => {
    show(makeCustomer({ plan: makePaying({ paidUntil: null, subscription: null, canChange: false }) }));
    const a = await screen.findByTestId('actions');
    expect(within(a).queryByRole('button', { name: 'Extend paid period' })).toBeNull();
  });

  it('offers a fresh start to a customer whose trial ran out', async () => {
    show(expired());
    expect(await button('Extend trial')).toBeInTheDocument();
  });

  it('offers restore instead of suspend to a suspended customer', async () => {
    show(suspended());
    const a = await screen.findByTestId('actions');
    expect(within(a).getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(within(a).queryByRole('button', { name: 'Suspend' })).toBeNull();
  });
});

describe('PlatformCustomer: acting', () => {
  it('will not suspend without a reason, then suspends with it and shows the result', async () => {
    vi.mocked(api.platformSuspend).mockResolvedValue(suspended());
    show();

    await userEvent.click(await button('Suspend'));
    const d = await dialog();
    expect(within(d).getByRole('button', { name: 'Suspend customer' })).toBeDisabled();
    await userEvent.type(within(d).getByPlaceholderText(/Chargeback dispute/), '  Chargeback dispute  ');
    await userEvent.click(within(d).getByRole('button', { name: 'Suspend customer' }));

    await waitFor(() => expect(api.platformSuspend).toHaveBeenCalledWith('org_a', 'Chargeback dispute'));
    expect(await screen.findByTestId('suspension')).toHaveTextContent('Suspended by support');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says what suspending does before it is confirmed, and can be backed out of', async () => {
    show();

    await userEvent.click(await button('Suspend'));
    const d = await dialog();
    expect(d).toHaveTextContent('locked out at once, the owner included');
    expect(d).toHaveTextContent('stops being charged');
    await userEvent.click(within(d).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.platformSuspend).not.toHaveBeenCalled();
  });

  it('shows the server\'s reason when an action is refused, and keeps the dialog open', async () => {
    vi.mocked(api.platformExtendTrial).mockRejectedValue(new ApiError('This customer is paying, so extend its paid period instead of its trial.', 409));
    show(trialing());

    await userEvent.click(await button('Extend trial'));
    const d = await dialog();
    await userEvent.type(within(d).getByPlaceholderText('1 to 365'), '7');
    await userEvent.click(within(d).getByRole('button', { name: 'Extend trial' }));

    expect(await within(d).findByRole('alert')).toHaveTextContent('so extend its paid period instead of its trial');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('extends a trial by the days typed, and only accepts whole days from 1 to 365', async () => {
    vi.mocked(api.platformExtendTrial).mockResolvedValue(trialing());
    show(trialing());

    await userEvent.click(await button('Extend trial'));
    const d = await dialog();
    const go = within(d).getByRole('button', { name: 'Extend trial' });
    const field = within(d).getByPlaceholderText('1 to 365');
    expect(go).toBeDisabled();
    for (const bad of ['0', '366', '2.5', '-4']) {
      await userEvent.clear(field);
      await userEvent.type(field, bad);
      expect(go, bad).toBeDisabled();
    }
    await userEvent.clear(field);
    await userEvent.type(field, '14');
    await userEvent.click(go);

    await waitFor(() => expect(api.platformExtendTrial).toHaveBeenCalledWith('org_a', 14));
  });

  it('extends the paid period, saying the next charge moves with it', async () => {
    vi.mocked(api.platformExtendPaid).mockResolvedValue(makeCustomer());
    show();

    await userEvent.click(await button('Extend paid period'));
    const d = await dialog();
    expect(d).toHaveTextContent('The next charge moves with it, and any chasing stops.');
    await userEvent.type(within(d).getByPlaceholderText('1 to 365'), '10');
    await userEvent.click(within(d).getByRole('button', { name: 'Extend paid period' }));

    await waitFor(() => expect(api.platformExtendPaid).toHaveBeenCalledWith('org_a', 10));
  });

  it('restores a suspended customer, with no extension unless asked', async () => {
    vi.mocked(api.platformRestore).mockResolvedValue({ customer: makeCustomer(), warning: null });
    show(suspended());

    await userEvent.click(await button('Restore'));
    await userEvent.click(within(await dialog()).getByRole('button', { name: 'Restore customer' }));

    await waitFor(() => expect(api.platformRestore).toHaveBeenCalledWith('org_a', undefined));
    await waitFor(() => expect(screen.queryByTestId('suspension')).toBeNull());
  });

  it('restores with more time to pay when the customer is overdue, and passes on the server\'s warning', async () => {
    vi.mocked(api.platformRestore).mockResolvedValue({ customer: makeCustomer(), warning: 'This customer is still overdue, so it will be suspended again at the next daily run.' });
    const overdue = suspended({ suspendedReason: 'non-payment', plan: makePaying({ state: 'lapsed', daysOverdue: 20 }) });
    const { store } = show(overdue);

    await userEvent.click(await button('Restore'));
    const d = await dialog();
    expect(d).toHaveTextContent('the daily run will suspend it again until it pays');
    await userEvent.type(within(d).getByPlaceholderText('e.g. 7'), '7');
    await userEvent.click(within(d).getByRole('button', { name: 'Restore customer' }));

    await waitFor(() => expect(api.platformRestore).toHaveBeenCalledWith('org_a', 7));
    await waitFor(() => expect(store.getState().ui.toasts.some((t) => t.message.includes('suspended again at the next daily run'))).toBe(true));
  });

  it('sets a plan in each mode, asking for days only for a trial', async () => {
    vi.mocked(api.platformSetPlan).mockResolvedValue(trialing());
    show(trialing());

    await userEvent.click(await button('Set plan'));
    let d = await dialog();
    await userEvent.selectOptions(within(d).getAllByRole('combobox')[0], 'scale');
    await userEvent.selectOptions(within(d).getAllByRole('combobox')[1], 'paid');
    expect(within(d).queryByText('Trial length (days)')).toBeNull();
    await userEvent.click(within(d).getByRole('button', { name: 'Set plan' }));
    await waitFor(() => expect(api.platformSetPlan).toHaveBeenLastCalledWith('org_a', 'scale', 'paid', undefined));

    await userEvent.click(await button('Set plan'));
    d = await dialog();
    await userEvent.selectOptions(within(d).getAllByRole('combobox')[1], 'trial');
    const go = within(d).getByRole('button', { name: 'Set plan' });
    expect(go).toBeDisabled();
    await userEvent.type(within(d).getByRole('spinbutton'), '21');
    await userEvent.click(go);
    await waitFor(() => expect(api.platformSetPlan).toHaveBeenLastCalledWith('org_a', 'growth', 'trial', 21));
  });

  it('warns that a customer paying by card cannot have its plan overwritten', async () => {
    show(makeCustomer({ plan: makePaying({}, makeSubscription()) }));

    await userEvent.click(await button('Set plan'));

    expect(await dialog()).toHaveTextContent('pays by card, so the server will refuse');
  });
});
