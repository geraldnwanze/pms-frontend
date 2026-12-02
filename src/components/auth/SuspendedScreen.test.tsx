import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SuspendedScreen } from './SuspendedScreen';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { blocked, login } from '@/store/authSlice';
import { makePaying } from '@/test/plan';

let params = new URLSearchParams();
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { billing: vi.fn(), updateCard: vi.fn(), verifyBilling: vi.fn() } }));
vi.mock('@/lib/external', () => ({ goTo: vi.fn() }));
vi.mock('@/store/thunks', async (orig) => ({ ...(await orig<typeof import('@/store/thunks')>()), bootstrap: vi.fn(() => async () => true), signOut: vi.fn(() => async () => undefined) }));
import { api, ApiError } from '@/lib/api';
import { goTo } from '@/lib/external';
import { bootstrap, signOut } from '@/store/thunks';

function show(kind: 'payment' | 'account', message = 'Your account is suspended because its subscription is unpaid.') {
  const store = makeTestStore();
  store.dispatch(login({ userId: 'u1', token: 't' }));
  store.dispatch(blocked({ kind, message }));
  return renderWithStore(<SuspendedScreen />, store);
}

beforeEach(() => {
  vi.clearAllMocks();
  params = new URLSearchParams();
  vi.mocked(api.billing).mockResolvedValue({ current: makePaying({ state: 'lapsed', daysOverdue: 14, paidUntil: '2027-01-01T10:00:00Z', suspended: true }), plans: [], charges: [] });
});

describe('SuspendedScreen: an unpaid subscription', () => {
  it('says why, what the account has, that nothing is deleted, and offers to pay', async () => {
    show('payment');

    expect(screen.getByRole('alert')).toHaveTextContent('Your account is suspended');
    expect(screen.getByRole('alert')).toHaveTextContent('subscription is unpaid');
    const detail = await screen.findByTestId('suspended-detail');
    expect(detail).toHaveTextContent('Growth plan · ₦30,000 a month');
    expect(detail).toHaveTextContent('paid until 01 Jan 2027');
    expect(detail).toHaveTextContent('Nothing has been deleted');
    expect(screen.getByRole('button', { name: 'Update card and pay' })).toBeEnabled();
  });

  it('sends the owner to Paystack to replace the card (which also pays what is overdue)', async () => {
    vi.mocked(api.updateCard).mockResolvedValue({ authorizationUrl: 'https://checkout.paystack.test/SBC-1', reference: 'SBC-1' });
    show('payment');

    await userEvent.click(screen.getByRole('button', { name: 'Update card and pay' }));

    await waitFor(() => expect(goTo).toHaveBeenCalledWith('https://checkout.paystack.test/SBC-1'));
  });

  it('shows why when the payment cannot be started, and lets the owner try again', async () => {
    vi.mocked(api.updateCard).mockRejectedValue(new ApiError('Online payments are not configured.', 503));
    show('payment');

    await userEvent.click(screen.getByRole('button', { name: 'Update card and pay' }));

    expect(await screen.findByText('Online payments are not configured.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update card and pay' })).toBeEnabled();
    expect(goTo).not.toHaveBeenCalled();
  });

  it('confirms a payment on the way back from Paystack and loads the app if it restored the account', async () => {
    params = new URLSearchParams('reference=SBC-7');
    vi.mocked(api.verifyBilling).mockResolvedValue({ result: { status: 'approved', message: 'Your card has been updated.' } } as never);

    show('payment');

    await waitFor(() => expect(api.verifyBilling).toHaveBeenCalledWith('SBC-7'));
    await waitFor(() => expect(bootstrap).toHaveBeenCalled());
  });

  it('stays put and says why if the payment on the way back did not go through', async () => {
    params = new URLSearchParams('reference=SBC-8');
    vi.mocked(api.verifyBilling).mockResolvedValue({ result: { status: 'failed', message: 'That card cannot be charged automatically. Try a different card.' } } as never);

    show('payment');

    expect(await screen.findByText('That card cannot be charged automatically. Try a different card.')).toBeInTheDocument();
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it('can always sign out', async () => {
    show('payment');

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(signOut).toHaveBeenCalled();
  });
});

describe('SuspendedScreen: everyone else', () => {
  it('tells them to ask their account owner, with no way to pay and no plan details', async () => {
    show('account', 'This account is suspended because its subscription is unpaid. Ask your account owner to update the payment.');

    expect(screen.getByRole('alert')).toHaveTextContent('This account is suspended');
    expect(screen.getByRole('alert')).toHaveTextContent('Ask your account owner');
    expect(screen.queryByRole('button', { name: 'Update card and pay' })).toBeNull();
    expect(api.billing).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });
});
