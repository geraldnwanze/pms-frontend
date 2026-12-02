import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlatformOverview } from './PlatformOverview';
import { renderWithStore } from '@/test/utils';
import { makeOverview } from '@/test/platform';

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { platformOverview: vi.fn() } }));
import { api } from '@/lib/api';

beforeEach(() => vi.clearAllMocks());

describe('PlatformOverview', () => {
  it('shows the size of the business: customers, who pays, what comes in and what is at risk', async () => {
    vi.mocked(api.platformOverview).mockResolvedValue(makeOverview());
    renderWithStore(<PlatformOverview />);

    const stats = await screen.findByTestId('overview-stats');
    expect(stats).toHaveTextContent('Customers');
    expect(stats).toHaveTextContent('12');
    expect(stats).toHaveTextContent('1 suspended');
    expect(stats).toHaveTextContent('8');                         // 6 paying + 1 past due + 1 lapsed
    expect(stats).toHaveTextContent('5 by card');
    expect(stats).toHaveTextContent('On trial');
    expect(stats).toHaveTextContent('1 ending soon');
    expect(stats).toHaveTextContent('₦30,000 a month');
  });

  it('counts customers by state, each linking to the filtered list', async () => {
    vi.mocked(api.platformOverview).mockResolvedValue(makeOverview());
    renderWithStore(<PlatformOverview />);

    const counts = await screen.findByTestId('state-counts');
    expect(within(counts).getByRole('link', { name: /Trial\s*3/ })).toHaveAttribute('href', '/platform/customers?state=trialing');
    expect(within(counts).getByRole('link', { name: /Paying\s*6/ })).toHaveAttribute('href', '/platform/customers?state=subscribed');
    expect(within(counts).getByRole('link', { name: /Overdue, restricted\s*1/ })).toBeInTheDocument();
    expect(screen.getByText(/2 new in the last 7 days, 7 in the last 30/)).toBeInTheDocument();
  });

  it('lists who is behind on payments and whose trial is about to end, each linking to the customer', async () => {
    vi.mocked(api.platformOverview).mockResolvedValue(makeOverview());
    renderWithStore(<PlatformOverview />);

    const risk = await screen.findByTestId('at-risk');
    expect(within(risk).getByRole('link', { name: 'Late Co' })).toHaveAttribute('href', '/platform/customers/org_l');
    expect(risk).toHaveTextContent('3 days late');
    expect(risk).toHaveTextContent('9 days late');
    const trials = screen.getByTestId('trials-ending');
    expect(within(trials).getByRole('link', { name: 'Trial Co' })).toHaveAttribute('href', '/platform/customers/org_t');
    expect(trials).toHaveTextContent('1 day left');
  });

  it('says so when nobody needs attention', async () => {
    vi.mocked(api.platformOverview).mockResolvedValue(makeOverview({ atRisk: [], trialsEnding: [], atRiskAmount: 0 }));
    renderWithStore(<PlatformOverview />);

    expect(await screen.findByTestId('no-risk')).toHaveTextContent('Nobody is behind on payments.');
    expect(screen.getByTestId('no-trials')).toHaveTextContent('No trial ends in the next three days.');
  });

  it('says so when the overview cannot be loaded', async () => {
    vi.mocked(api.platformOverview).mockRejectedValue(new Error('down'));
    renderWithStore(<PlatformOverview />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the overview');
  });
});
