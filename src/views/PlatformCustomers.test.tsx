import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlatformCustomers } from './PlatformCustomers';
import { renderWithStore } from '@/test/utils';
import { makeRow } from '@/test/platform';

let params = new URLSearchParams();
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { platformCustomers: vi.fn() } }));
import { api } from '@/lib/api';

const META = { total: 2, page: 1, perPage: 25, pages: 1 };
const reply = (rows = [makeRow(), makeRow({ id: 'org_b', name: 'Bravo Lets', state: 'trialing', trialDaysLeft: 4, planName: 'Starter', ownerEmail: 'b@bravo.test', units: 3, paidUntil: null })], meta = META) =>
  vi.mocked(api.platformCustomers).mockResolvedValue({ rows, meta });

beforeEach(() => { vi.clearAllMocks(); params = new URLSearchParams(); });

describe('PlatformCustomers', () => {
  it('lists every customer with its owner, plan, state and size, each linking to its page', async () => {
    reply();
    renderWithStore(<PlatformCustomers />);

    const rows = await screen.findAllByTestId('customer-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByRole('link', { name: 'Alpha Homes' })).toHaveAttribute('href', '/platform/customers/org_a');
    expect(rows[0]).toHaveTextContent('ada@alpha.test');
    expect(rows[0]).toHaveTextContent('Growth');
    expect(rows[0]).toHaveTextContent('Paying');
    expect(rows[1]).toHaveTextContent('Trial');
    expect(rows[1]).toHaveTextContent('4d left');
  });

  it('marks a suspended customer and why', async () => {
    reply([makeRow({ status: 'suspended', suspendedReason: 'non-payment' }), makeRow({ id: 'org_c', name: 'Gamma', status: 'suspended', suspendedReason: 'operator' })]);
    renderWithStore(<PlatformCustomers />);

    const rows = await screen.findAllByTestId('customer-row');
    expect(rows[0]).toHaveTextContent('Suspended: unpaid');
    expect(rows[1]).toHaveTextContent('Suspended by support');
  });

  it('shows how late an overdue customer is', async () => {
    reply([makeRow({ state: 'past_due', daysOverdue: 3 })]);
    renderWithStore(<PlatformCustomers />);

    expect(await screen.findByTestId('customer-row')).toHaveTextContent('3d late');
  });

  it('asks the server for a search after a short pause, and for a state or status when chosen', async () => {
    reply();
    renderWithStore(<PlatformCustomers />);
    await screen.findAllByTestId('customer-row');

    await userEvent.type(screen.getByLabelText('Search customers'), 'bravo');
    await waitFor(() => expect(api.platformCustomers).toHaveBeenLastCalledWith({ search: 'bravo', state: '', status: '', page: 1 }));

    await userEvent.selectOptions(screen.getByLabelText('State'), 'past_due');
    await waitFor(() => expect(api.platformCustomers).toHaveBeenLastCalledWith({ search: 'bravo', state: 'past_due', status: '', page: 1 }));

    await userEvent.selectOptions(screen.getByLabelText('Account'), 'suspended');
    await waitFor(() => expect(api.platformCustomers).toHaveBeenLastCalledWith({ search: 'bravo', state: 'past_due', status: 'suspended', page: 1 }));
  });

  it('starts from the filter a link carries (the overview links to a state)', async () => {
    params = new URLSearchParams('state=trialing');
    reply();
    renderWithStore(<PlatformCustomers />);

    await waitFor(() => expect(api.platformCustomers).toHaveBeenCalledWith({ search: '', state: 'trialing', status: '', page: 1 }));
    expect(screen.getByLabelText('State')).toHaveValue('trialing');
  });

  it('pages through a long list and goes back to the first page when a filter changes', async () => {
    reply([makeRow()], { total: 60, page: 1, perPage: 25, pages: 3 });
    renderWithStore(<PlatformCustomers />);

    const pager = await screen.findByTestId('pager');
    expect(pager).toHaveTextContent('60 customers · page 1 of 3');
    expect(within(pager).getByRole('button', { name: 'Previous' })).toBeDisabled();
    await userEvent.click(within(pager).getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(api.platformCustomers).toHaveBeenLastCalledWith({ search: '', state: '', status: '', page: 2 }));

    await userEvent.selectOptions(screen.getByLabelText('Account'), 'active');
    await waitFor(() => expect(api.platformCustomers).toHaveBeenLastCalledWith({ search: '', state: '', status: 'active', page: 1 }));
  });

  it('says so when nothing matches, and shows no pager for a single page', async () => {
    reply([], { total: 0, page: 1, perPage: 25, pages: 1 });
    renderWithStore(<PlatformCustomers />);

    expect(await screen.findByTestId('no-customers')).toHaveTextContent('No customer matches.');
    expect(screen.queryByTestId('pager')).toBeNull();
  });

  it('says so when the list cannot be loaded', async () => {
    vi.mocked(api.platformCustomers).mockRejectedValue(new Error('down'));
    renderWithStore(<PlatformCustomers />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the customers');
  });
});
