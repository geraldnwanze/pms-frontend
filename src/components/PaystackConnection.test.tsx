import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PaystackConnection } from './PaystackConnection';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';
import type { PaystackConnection as Connection } from '@/config/paystack';
import type { Role, User } from '@/types';

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { paystackAccount: vi.fn(), connectPaystack: vi.fn(), disconnectPaystack: vi.fn() } }));
vi.mock('@/store/thunks', async (orig) => ({ ...(await orig<typeof import('@/store/thunks')>()), bootstrap: vi.fn(() => async () => true) }));
import { api, ApiError } from '@/lib/api';
import { bootstrap } from '@/store/thunks';

const NONE: Connection = { connected: false, mode: null, publicKey: null, secretHint: null, webhookUrl: null, connectedAt: null };
const LIVE: Connection = { connected: true, mode: 'live', publicKey: 'pk_live_abcdefgh1234', secretHint: 'sk_live_••••5678', webhookUrl: 'https://api.pms.test/api/v1/webhooks/paystack/tok123', connectedAt: '2026-12-02T10:00:00Z' };
const TEST: Connection = { ...LIVE, mode: 'test', publicKey: 'pk_test_abcdefgh1234', secretHint: 'sk_test_••••5678' };

function show(account: Connection, role: Role = 'superadmin') {
  vi.mocked(api.paystackAccount).mockResolvedValue(account);
  const user = { id: 'u1', name: 'U', email: 'u@x.test', role, avatarColor: '#000', twoFactorEnabled: false, status: 'active' } as User;
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({ users: [user] } as never));
  store.dispatch(login({ userId: 'u1', token: 't' }));
  return renderWithStore(<PaystackConnection />, store);
}
const panel = () => screen.findByTestId('paystack-connection');

beforeEach(() => vi.clearAllMocks());

describe('PaystackConnection: connecting', () => {
  it('explains that rent goes straight into the customer\'s own account and asks for the two keys', async () => {
    show(NONE);

    const p = await panel();
    await within(p).findByText('Not connected');
    expect(p).toHaveTextContent('straight into your Paystack account');
    expect(p).toHaveTextContent('We never hold your money');
    expect(screen.getByPlaceholderText('pk_live_…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Connect Paystack/ })).toBeInTheDocument();
  });

  it('keeps the secret key out of sight while it is typed', async () => {
    show(NONE);
    await panel();

    const secret = await screen.findByPlaceholderText('sk_live_…');

    expect(secret).toHaveAttribute('type', 'password');
    expect(secret).toHaveAttribute('autocomplete', 'new-password');
  });

  it('sends both keys (trimmed), clears the secret from the page, says so and reloads the app', async () => {
    vi.mocked(api.connectPaystack).mockResolvedValue(LIVE);
    show(NONE);
    await screen.findByPlaceholderText('sk_live_…');

    await userEvent.type(screen.getByPlaceholderText('pk_live_…'), '  pk_live_abcdefgh1234 ');
    await userEvent.type(screen.getByPlaceholderText('sk_live_…'), 'sk_live_abcdefgh5678');
    await userEvent.click(screen.getByRole('button', { name: /Connect Paystack/ }));

    await waitFor(() => expect(api.connectPaystack).toHaveBeenCalledWith('pk_live_abcdefgh1234', 'sk_live_abcdefgh5678'));
    expect(await screen.findByText('Connected', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByTestId('secret-hint')).toHaveTextContent('sk_live_••••5678');
    expect(screen.queryByPlaceholderText('sk_live_…')).toBeNull();
    expect(document.body.textContent).not.toContain('sk_live_abcdefgh5678');          // never shown again
    expect(bootstrap).toHaveBeenCalled();
  });

  it('shows what Paystack or the server objected to beside the right field, and empties the secret box', async () => {
    vi.mocked(api.connectPaystack).mockRejectedValue(new ApiError('no', 422, { secretKey: ['Paystack did not accept that secret key.'] }));
    show(NONE);
    await screen.findByPlaceholderText('sk_live_…');

    await userEvent.type(screen.getByPlaceholderText('pk_live_…'), 'pk_live_abcdefgh1234');
    await userEvent.type(screen.getByPlaceholderText('sk_live_…'), 'sk_live_wrongwrong99');
    await userEvent.click(screen.getByRole('button', { name: /Connect Paystack/ }));

    expect(await screen.findByText('Paystack did not accept that secret key.')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('sk_live_…')).toHaveValue('');
    expect(screen.getByRole('button', { name: /Connect Paystack/ })).toBeEnabled();
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it('shows a public-key complaint under the public key', async () => {
    vi.mocked(api.connectPaystack).mockRejectedValue(new ApiError('no', 422, { publicKey: ['The public key and the secret key must both be live keys, or both be test keys.'] }));
    show(NONE);
    await screen.findByPlaceholderText('sk_live_…');

    await userEvent.type(screen.getByPlaceholderText('pk_live_…'), 'pk_live_abcdefgh1234');
    await userEvent.type(screen.getByPlaceholderText('sk_live_…'), 'sk_test_abcdefgh5678');
    await userEvent.click(screen.getByRole('button', { name: /Connect Paystack/ }));

    expect(await screen.findByText(/both be live keys, or both be test keys/)).toBeInTheDocument();
  });

  it('says so when the server cannot be reached for the connection itself', async () => {
    vi.mocked(api.connectPaystack).mockRejectedValue(new ApiError('Too Many Attempts.', 429));
    const { store } = show(NONE);
    await screen.findByPlaceholderText('sk_live_…');

    await userEvent.type(screen.getByPlaceholderText('pk_live_…'), 'pk_live_abcdefgh1234');
    await userEvent.type(screen.getByPlaceholderText('sk_live_…'), 'sk_live_abcdefgh5678');
    await userEvent.click(screen.getByRole('button', { name: /Connect Paystack/ }));

    await waitFor(() => expect(store.getState().ui.toasts.some((t) => t.message === 'Too Many Attempts.')).toBe(true));
  });
});

describe('PaystackConnection: once connected', () => {
  it('shows the mode, the public key and only a hint of the secret, never the secret', async () => {
    show(LIVE);

    expect(await screen.findByText('Connected', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByTestId('public-key')).toHaveTextContent('pk_live_abcdefgh1234');
    expect(screen.getByTestId('secret-hint')).toHaveTextContent('sk_live_••••5678');
        expect(screen.queryByPlaceholderText('sk_live_…')).toBeNull();
  });

  it('warns that test keys move no real money', async () => {
    show(TEST);

    expect(await screen.findByText('Test mode')).toBeInTheDocument();
    expect(screen.getByTestId('paystack-connection')).toHaveTextContent('no real money moves');
  });

  it('gives the webhook address to paste into Paystack, and copies it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { store } = show(LIVE);

    const field = await screen.findByLabelText('Webhook address');
    expect(field).toHaveValue('https://api.pms.test/api/v1/webhooks/paystack/tok123');
    expect(field).toHaveAttribute('readonly');
    expect(screen.getByTestId('paystack-connection')).toHaveTextContent('Settings → API Keys & Webhooks');
    await userEvent.click(screen.getByRole('button', { name: /Copy/ }));

    expect(writeText).toHaveBeenCalledWith('https://api.pms.test/api/v1/webhooks/paystack/tok123');
    await waitFor(() => expect(store.getState().ui.toasts.some((t) => t.message === 'Webhook address copied.')).toBe(true));
  });

  it('lets the owner replace the keys, warning what that does to saved cards', async () => {
    vi.mocked(api.connectPaystack).mockResolvedValue({ ...LIVE, secretHint: 'sk_live_••••9999' });
    show(LIVE);

    await userEvent.click(await screen.findByRole('button', { name: 'Replace keys' }));
    expect(screen.getByText(/turns off any saved cards/)).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText('pk_live_…'), 'pk_live_newnewnew1234');
    await userEvent.type(screen.getByPlaceholderText('sk_live_…'), 'sk_live_newnewnew9999');
    await userEvent.click(screen.getAllByRole('button', { name: 'Replace keys' }).at(-1)!);

    await waitFor(() => expect(api.connectPaystack).toHaveBeenCalledWith('pk_live_newnewnew1234', 'sk_live_newnewnew9999'));
    expect(await screen.findByText('sk_live_••••9999')).toBeInTheDocument();
  });

  it('can back out of replacing the keys without sending anything', async () => {
    show(LIVE);

    await userEvent.click(await screen.findByRole('button', { name: 'Replace keys' }));
    await userEvent.type(screen.getByPlaceholderText('sk_live_…'), 'sk_live_halfwaythere');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByPlaceholderText('sk_live_…')).toBeNull();
    expect(api.connectPaystack).not.toHaveBeenCalled();
  });

  it('asks before disconnecting, explains the consequences, then disconnects and reloads the app', async () => {
    vi.mocked(api.disconnectPaystack).mockResolvedValue(NONE);
    show(LIVE);

    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Tenants will no longer be able to pay online');
    expect(dialog).toHaveTextContent('every saved card (auto-debit) is turned off');
    expect(api.disconnectPaystack).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(api.disconnectPaystack).toHaveBeenCalled());
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(bootstrap).toHaveBeenCalled();
  });
});

describe('PaystackConnection: who can do what', () => {
  it('lets an administrator see that an account is connected but not the webhook address or any buttons', async () => {
    show(LIVE, 'admin');

    expect(await screen.findByText('Connected', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Webhook address')).toBeNull();
    expect(screen.queryByRole('button', { name: /Replace keys|Disconnect|Connect Paystack/ })).toBeNull();
  });

  it('tells an administrator, not asks them for keys, when the owner has not connected yet', async () => {
    show(NONE, 'admin');

    expect(await screen.findByText(/Your account owner has not connected Paystack yet/)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('sk_live_…')).toBeNull();
  });

  it('says so when the status cannot be loaded', async () => {
    vi.mocked(api.paystackAccount).mockRejectedValue(new Error('down'));
    renderWithStore(<PaystackConnection />, makeTestStore());

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the Paystack settings');
  });
});
