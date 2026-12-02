import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Plan } from './Plan';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';
import { CHARGES, makePaying, makePlan, makeSubscription, OPTIONS } from '@/test/plan';
import type { PlanSummary } from '@/config/plans';
import type { Role, User } from '@/types';

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { billing: vi.fn(), subscribe: vi.fn(), updateCard: vi.fn(), choosePlan: vi.fn(), cancelSubscription: vi.fn(), resumeSubscription: vi.fn() },
}));
vi.mock('@/lib/external', () => ({ goTo: vi.fn() }));
vi.mock('@/store/thunks', async (orig) => ({ ...(await orig<typeof import('@/store/thunks')>()), choosePlan: vi.fn(() => async () => true), bootstrap: vi.fn(() => async () => true) }));
import { api, ApiError } from '@/lib/api';
import { goTo } from '@/lib/external';
import { bootstrap, choosePlan } from '@/store/thunks';

function setup(current: PlanSummary, role: Role = 'superadmin', charges = CHARGES) {
  vi.mocked(api.billing).mockResolvedValue({ current, plans: OPTIONS, charges });
  const user = { id: 'u1', name: 'U', email: 'u@x.test', role, avatarColor: '#000', twoFactorEnabled: false, status: 'active' } as User;
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({ users: [user], plan: current } as never));
  store.dispatch(login({ userId: 'u1', token: 't' }));
  return renderWithStore(<Plan />, store);
}
const card = async (name: string) => (await screen.findAllByTestId('plan-card')).find((c) => within(c).queryByText(name, { selector: 'p' }))!;
const ready = () => screen.findAllByTestId('plan-card');

beforeEach(() => vi.clearAllMocks());

describe('Plan screen: the plan and what it includes', () => {
  it('shows the current plan, the trial and the units in use', async () => {
    setup(makePlan());

    const current = await screen.findByTestId('current-plan');
    expect(current).toHaveTextContent('Growth');
    expect(current).toHaveTextContent('Free trial');
    expect(current).toHaveTextContent('9 days left of your free trial');
    expect(current).toHaveTextContent('3 of 50 units');
    expect(within(current).getByRole('progressbar', { name: 'Units used' })).toHaveAttribute('aria-valuenow', '6');
  });

  it('lists every plan with its cap, its price and what it includes, and marks the one you are on', async () => {
    setup(makePlan());

    expect(await ready()).toHaveLength(4);
    const growth = await card('Growth');
    expect(growth).toHaveTextContent('Your plan');
    expect(growth).toHaveTextContent('Up to 50 units');
    expect(growth).toHaveTextContent('Reports & analytics');
    expect(await card('Enterprise')).toHaveTextContent('Unlimited units');
    expect(await card('Enterprise')).toHaveTextContent('Let’s talk');
  });

  it('shows an admin the plans but no buttons that spend or change anything', async () => {
    setup(makePlan(), 'admin');
    await ready();

    expect(screen.queryByRole('button', { name: /^(Choose|Subscribe|Upgrade|Switch)/ })).toBeNull();
  });

  it('says so when the plan cannot be loaded', async () => {
    vi.mocked(api.billing).mockRejectedValue(new Error('down'));
    renderWithStore(<Plan />, makeTestStore());

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your plan');
  });

  it('shows no bar for an uncapped plan', async () => {
    setup(makePaying({ plan: 'enterprise', name: 'Enterprise', units: { used: 400, limit: null }, subscription: null, canChange: false }));

    expect(await screen.findByTestId('current-plan')).toHaveTextContent('400 units');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});

describe('Plan screen: before paying', () => {
  it('sends the superadmin to Paystack to subscribe', async () => {
    vi.mocked(api.subscribe).mockResolvedValue({ authorizationUrl: 'https://checkout.paystack.test/SBN-1', reference: 'SBN-1' });
    setup(makePlan());
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Subscribe to Starter' }));

    await waitFor(() => expect(api.subscribe).toHaveBeenCalledWith('starter'));
    expect(goTo).toHaveBeenCalledWith('https://checkout.paystack.test/SBN-1');
  });

  it('still lets the trial use another plan for free', async () => {
    setup(makePlan());
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Choose Starter' }));

    await waitFor(() => expect(choosePlan).toHaveBeenCalledWith('starter'));
  });

  it('shows the reason when the checkout cannot start, and stays put', async () => {
    vi.mocked(api.subscribe).mockRejectedValue(new ApiError('no', 422, { plan: ['You have 12 units, more than Starter allows (10).'] }));
    const { store } = setup(makePlan());
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Subscribe to Starter' }));

    await waitFor(() => expect(store.getState().ui.toasts.some((t) => t.message.includes('12 units'))).toBe(true));
    expect(goTo).not.toHaveBeenCalled();
  });

  it('will not offer a plan too small for the units you already have', async () => {
    setup(makePlan({ units: { used: 25, limit: 50 } }));
    await ready();

    const button = screen.getByRole('button', { name: 'Choose Starter' });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Too small for 25 units');
    expect(screen.queryByRole('button', { name: 'Subscribe to Starter' })).toBeNull();
  });

  it('sends Enterprise to "Contact us" rather than selling it', async () => {
    setup(makePlan());
    await ready();

    const button = screen.getByRole('button', { name: 'Choose Enterprise' });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Contact us');
  });

  it('says payments are not set up when Paystack is not configured', async () => {
    setup(makePlan({ billingAvailable: false }));
    await ready();

    const button = screen.getByRole('button', { name: 'Subscribe to Starter' });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Payments are not set up');
  });

  it('says what a lapsed trial or cancelled subscription means, and that nothing is lost', async () => {
    setup(makePlan({ state: 'expired', trialDaysLeft: null, canChoose: false, trialEnded: true }));
    expect(await screen.findByTestId('current-plan')).toHaveTextContent('Your free trial has ended');
    expect(screen.getByTestId('current-plan')).toHaveTextContent('Everything you have is still here');
  });

  it('says a cancelled subscription is not a trial', async () => {
    setup(makePlan({ state: 'expired', trialDaysLeft: null, canChoose: false, trialEnded: false }));

    expect(await screen.findByTestId('current-plan')).toHaveTextContent('You are not subscribed');
  });
});

describe('Plan screen: paying', () => {
  it('shows the subscription: price, card, next charge and the history', async () => {
    setup(makePaying());

    const sub = await screen.findByTestId('subscription');
    expect(sub).toHaveTextContent('Growth · ₦30,000 a month');
    expect(sub).toHaveTextContent('Visa •••• 4081 (expires 12/2030)');
    expect(sub).toHaveTextContent('Next charge: 01 Jan 2027');
    const history = screen.getByTestId('billing-history');
    expect(within(history).getAllByRole('row')).toHaveLength(4);
    expect(history).toHaveTextContent('Monthly renewal · Growth');
    expect(history).toHaveTextContent('First month · Growth');
    expect(history).toHaveTextContent('Insufficient Funds');
  });

  it('takes the superadmin to Paystack to replace the card', async () => {
    vi.mocked(api.updateCard).mockResolvedValue({ authorizationUrl: 'https://checkout.paystack.test/SBC-1', reference: 'SBC-1' });
    setup(makePaying());
    await screen.findByTestId('subscription');

    await userEvent.click(screen.getByRole('button', { name: 'Update card' }));

    await waitFor(() => expect(goTo).toHaveBeenCalledWith('https://checkout.paystack.test/SBC-1'));
  });

  it('asks before upgrading, saying what will be charged today, then does it', async () => {
    vi.mocked(api.choosePlan).mockResolvedValue({ current: makePaying({ plan: 'scale' }), plans: OPTIONS, charges: CHARGES, change: { change: 'upgraded' } });
    setup(makePaying());
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Upgrade to Scale' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Upgrade to Scale?');
    expect(dialog).toHaveTextContent('Visa •••• 4081');
    expect(dialog).toHaveTextContent('₦80,000');
    expect(dialog).toHaveTextContent('not credited');
    expect(api.choosePlan).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: /Pay ₦80,000 and upgrade/ }));

    await waitFor(() => expect(api.choosePlan).toHaveBeenCalledWith('scale'));
    await waitFor(() => expect(bootstrap).toHaveBeenCalled());
  });

  it('schedules a smaller plan for the renewal rather than switching at once', async () => {
    vi.mocked(api.choosePlan).mockResolvedValue({ current: makePaying({}, { pendingPlan: 'starter' }), plans: OPTIONS, charges: CHARGES, change: { change: 'scheduled' } });
    setup(makePaying());
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Switch to Starter at renewal' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('You stay on Growth until 01 Jan 2027, then move to Starter at ₦10,000 a month.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Schedule the change' }));

    await waitFor(() => expect(api.choosePlan).toHaveBeenCalledWith('starter'));
  });

  it('shows a scheduled change, and lets it be withdrawn', async () => {
    vi.mocked(api.choosePlan).mockResolvedValue({ current: makePaying(), plans: OPTIONS, charges: CHARGES, change: { change: 'cleared' } });
    setup(makePaying({}, { pendingPlan: 'starter' }));
    await ready();

    expect(screen.getByTestId('subscription')).toHaveTextContent('Changes to Starter on 01 Jan 2027');
    expect(screen.getByRole('button', { name: 'Switch to Starter at renewal' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Stay on Growth' }));

    await waitFor(() => expect(api.choosePlan).toHaveBeenCalledWith('growth'));
  });

  it('shows the reason when an upgrade is declined', async () => {
    vi.mocked(api.choosePlan).mockRejectedValue(new ApiError('no', 422, { plan: ['Insufficient Funds Your plan has not changed.'] }));
    const { store } = setup(makePaying());
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Upgrade to Scale' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /upgrade/i }));

    await waitFor(() => expect(store.getState().ui.toasts.some((t) => t.message === 'Insufficient Funds Your plan has not changed.')).toBe(true));
  });

  it('asks before cancelling, explains what happens, then cancels', async () => {
    vi.mocked(api.cancelSubscription).mockResolvedValue({ current: makePaying({}, { cancelAtPeriodEnd: true }), plans: OPTIONS, charges: CHARGES });
    setup(makePaying());
    await screen.findByTestId('subscription');

    await userEvent.click(screen.getByRole('button', { name: 'Cancel subscription' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('You keep everything until 01 Jan 2027');
    expect(dialog).toHaveTextContent('nothing is deleted');
    expect(api.cancelSubscription).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel subscription' }));

    await waitFor(() => expect(api.cancelSubscription).toHaveBeenCalled());
  });

  it('says when it will end, and lets it be resumed', async () => {
    vi.mocked(api.resumeSubscription).mockResolvedValue({ current: makePaying(), plans: OPTIONS, charges: CHARGES });
    setup(makePaying({}, { cancelAtPeriodEnd: true }));

    const sub = await screen.findByTestId('subscription');
    expect(sub).toHaveTextContent('Ends on 01 Jan 2027; you will not be charged again.');
    expect(sub).not.toHaveTextContent('Next charge');
    await userEvent.click(screen.getByRole('button', { name: 'Keep my subscription' }));

    await waitFor(() => expect(api.resumeSubscription).toHaveBeenCalled());
  });

  it('shows an account behind on payments what has happened and what to do', async () => {
    setup(makePaying({ state: 'past_due', daysOverdue: 3, restrictsOn: '2027-01-08', suspendsOn: '2027-01-15' }, { status: 'past_due', failedAttempts: 1, nextChargeAt: '2027-01-03T00:00:00Z' }));

    expect(await screen.findByTestId('current-plan')).toHaveTextContent('Payment overdue');
    expect(screen.getByTestId('current-plan')).toHaveTextContent('update your card before 08 Jan 2027');
    expect(screen.getByTestId('subscription')).toHaveTextContent('Next attempt: 03 Jan 2027');
    expect(screen.getByTestId('subscription')).toHaveTextContent('The last charge failed. Update your card');
  });

  it('says a restricted account cannot add units and when it will be suspended', async () => {
    setup(makePaying({ state: 'lapsed', daysOverdue: 8, restrictsOn: '2027-01-08', suspendsOn: '2027-01-15' }, { status: 'past_due' }));

    expect(await screen.findByTestId('current-plan')).toHaveTextContent('the account is suspended on 15 Jan 2027');
  });

  it('says so when no card on file can be charged', async () => {
    setup(makePaying({}, { card: null }));

    expect(await screen.findByTestId('subscription')).toHaveTextContent('No card on file that can be charged automatically');
  });

  it('gives an administrator the subscription to read and nothing to press', async () => {
    setup(makePaying(), 'admin');
    await screen.findByTestId('subscription');

    expect(screen.queryByRole('button', { name: /Update card|Cancel subscription|Upgrade|Switch/ })).toBeNull();
  });

  it('points a paying-by-arrangement account to support', async () => {
    setup(makePaying({ canChange: false, subscription: null }));

    expect(await screen.findByTestId('current-plan')).toHaveTextContent('contact support');
    expect(screen.queryByTestId('subscription')).toBeNull();
  });
});

describe('Plan screen: fixtures stay honest', () => {
  it('makeSubscription describes an active monthly card subscription', () => {
    expect(makeSubscription()).toMatchObject({ status: 'active', amount: 30000, cancelAtPeriodEnd: false });
  });
});
