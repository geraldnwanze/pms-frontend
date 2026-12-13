import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalPayCallback } from './PortalPayCallback';
import { makeTestStore, renderWithStore } from '@/test/utils';

let params = new URLSearchParams('reference=PSK-1&trxref=PSK-1');
const navigate = vi.fn();
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));
vi.mock('@/lib/router', () => ({ useNavigate: () => navigate, Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { paystackVerify: vi.fn() } }));
vi.mock('@/store/thunks', () => ({ bootstrap: vi.fn(() => () => Promise.resolve(true)) }));
import { api, ApiError } from '@/lib/api';
import { bootstrap } from '@/store/thunks';
import userEvent from '@testing-library/user-event';

const verify = vi.mocked(api.paystackVerify);
const open = () => renderWithStore(<PortalPayCallback />, makeTestStore());

beforeEach(() => { vi.clearAllMocks(); params = new URLSearchParams('reference=PSK-1&trxref=PSK-1'); });

describe('coming back from Paystack: a meter top-up', () => {
  it('says how much was added and what the meter now holds, and refreshes the app', async () => {
    verify.mockResolvedValue({ status: 'approved', payment: { type: 'meter-topup', amount: 6000, balanceAfter: 6600 } });
    open();

    expect(await screen.findByText('Credit added')).toBeInTheDocument();
    expect(screen.getByText('₦6,000 was added to your meter, which now holds ₦6,600.')).toBeInTheDocument();
    expect(bootstrap).toHaveBeenCalled();
  });

  it('still confirms an amount when the new balance is not given', async () => {
    verify.mockResolvedValue({ status: 'approved', payment: { type: 'meter-topup', amount: 4000 } });
    open();

    expect(await screen.findByText('₦4,000 was added to your meter.')).toBeInTheDocument();
  });

  it('sends them back to their meters, not to their bills', async () => {
    verify.mockResolvedValue({ status: 'approved', payment: { type: 'meter-topup', amount: 6000, balanceAfter: 6000 } });
    open();

    await userEvent.click(await screen.findByRole('button', { name: 'Back to my meters' }));

    expect(navigate).toHaveBeenCalledWith('/portal/utilities');
    expect(screen.queryByRole('button', { name: 'Back to bills' })).not.toBeInTheDocument();
  });

  it('says nothing was added when the payment was not completed', async () => {
    verify.mockResolvedValue({ status: 'failed', payment: { type: 'meter-topup', amount: 6000 } });
    open();

    expect(await screen.findByText('Top-up not complete')).toBeInTheDocument();
    expect(screen.getByText(/nothing was added/)).toBeInTheDocument();
    expect(bootstrap).not.toHaveBeenCalled();
  });
});

describe('coming back from Paystack: everything else is as it was', () => {
  it('confirms an invoice payment as before', async () => {
    verify.mockResolvedValue({ status: 'approved', payment: { type: 'rent', amount: 5000 } });
    open();

    expect(await screen.findByText('Payment successful')).toBeInTheDocument();
    expect(screen.getByText('Payment received — your balance has been updated.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to bills' })).toBeInTheDocument();
  });

  it('says an invoice payment was not completed', async () => {
    verify.mockResolvedValue({ status: 'failed', payment: { type: 'rent' } });
    open();

    expect(await screen.findByText('Payment not completed')).toBeInTheDocument();
  });

  it('confirms an auto-debit card setup as before', async () => {
    verify.mockResolvedValue({ status: 'approved', payment: null, autoDebit: { status: 'approved', message: '', card: { label: 'Visa ••4081' } } });
    open();

    expect(await screen.findByText('Auto-debit is on')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to payments' })).toBeInTheDocument();
  });

  it('copes with a reply that has no payment at all', async () => {
    verify.mockResolvedValue({ status: 'approved', payment: null });
    open();

    expect(await screen.findByText('Payment successful')).toBeInTheDocument();
  });

  it('says so when there is no reference, without asking the server', () => {
    params = new URLSearchParams('');
    open();

    expect(screen.getByText('No payment reference was returned.')).toBeInTheDocument();
    expect(verify).not.toHaveBeenCalled();
  });

  it('shows the server’s reason when it cannot confirm', async () => {
    verify.mockRejectedValue(new ApiError('Payment not found.', 404, null));
    open();

    await waitFor(() => expect(screen.getByText('Payment not found.')).toBeInTheDocument());
  });
});
