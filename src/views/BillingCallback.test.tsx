import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingCallback } from './BillingCallback';
import { Provider } from 'react-redux';
import { makeTestStore, renderWithStore } from '@/test/utils';

let params = new URLSearchParams();
const navigate = vi.fn();
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));
vi.mock('@/lib/router', () => ({ useNavigate: () => navigate }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { verifyBilling: vi.fn() } }));
vi.mock('@/store/thunks', async (orig) => ({ ...(await orig<typeof import('@/store/thunks')>()), bootstrap: vi.fn(() => async () => true) }));
import { api, ApiError } from '@/lib/api';
import { bootstrap } from '@/store/thunks';

beforeEach(() => { vi.clearAllMocks(); params = new URLSearchParams(); });

describe('BillingCallback', () => {
  it('confirms the payment with the server, says so, reloads the app and links back to the plan', async () => {
    params = new URLSearchParams('reference=SBN-1');
    vi.mocked(api.verifyBilling).mockResolvedValue({ result: { status: 'approved', message: 'Payment received.' } } as never);

    renderWithStore(<BillingCallback />);

    expect(await screen.findByText('All set')).toBeInTheDocument();
    expect(api.verifyBilling).toHaveBeenCalledWith('SBN-1');
    expect(screen.getByText('Payment received.')).toBeInTheDocument();
    expect(bootstrap).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Back to your plan' }));
    expect(navigate).toHaveBeenCalledWith('/plan');
  });

  it('accepts the reference under Paystack\'s other name', async () => {
    params = new URLSearchParams('trxref=SBC-9');
    vi.mocked(api.verifyBilling).mockResolvedValue({ result: { status: 'approved', message: 'Your card has been updated.' } } as never);

    renderWithStore(<BillingCallback />);

    await screen.findByText('All set');
    expect(api.verifyBilling).toHaveBeenCalledWith('SBC-9');
  });

  it('says a payment that was not completed was not completed, and does not reload the app', async () => {
    params = new URLSearchParams('reference=SBN-2');
    vi.mocked(api.verifyBilling).mockResolvedValue({ result: { status: 'failed', message: 'The amount paid did not match.' } } as never);

    renderWithStore(<BillingCallback />);

    expect(await screen.findByText('Not completed')).toBeInTheDocument();
    expect(screen.getByText('The amount paid did not match.')).toBeInTheDocument();
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it('tells the owner to check again shortly when Paystack has not confirmed yet', async () => {
    params = new URLSearchParams('reference=SBN-3');
    vi.mocked(api.verifyBilling).mockResolvedValue({ result: { status: 'pending', message: 'x' } } as never);

    renderWithStore(<BillingCallback />);

    expect(await screen.findByText(/has not confirmed this payment yet/)).toBeInTheDocument();
  });

  it('shows the server\'s words when confirming fails', async () => {
    params = new URLSearchParams('reference=SBN-4');
    vi.mocked(api.verifyBilling).mockRejectedValue(new ApiError('Only the account\'s superadmin can do this.', 403));

    renderWithStore(<BillingCallback />);

    expect(await screen.findByText('Only the account\'s superadmin can do this.')).toBeInTheDocument();
  });

  it('does not call the server when nothing came back from Paystack', async () => {
    renderWithStore(<BillingCallback />);

    expect(await screen.findByText('No payment reference was returned.')).toBeInTheDocument();
    expect(api.verifyBilling).not.toHaveBeenCalled();
  });

  it('confirms only once however many times it renders', async () => {
    params = new URLSearchParams('reference=SBN-5');
    vi.mocked(api.verifyBilling).mockResolvedValue({ result: { status: 'approved', message: 'ok' } } as never);

    const store = makeTestStore();
    const { rerender } = renderWithStore(<BillingCallback />, store);
    rerender(<Provider store={store}><BillingCallback /></Provider>);

    await waitFor(() => expect(api.verifyBilling).toHaveBeenCalledTimes(1));
  });
});
