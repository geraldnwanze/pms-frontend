import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlatformActivity } from './PlatformActivity';
import { renderWithStore } from '@/test/utils';
import { ACTION } from '@/test/platform';

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { platformActivity: vi.fn() } }));
import { api } from '@/lib/api';

beforeEach(() => vi.clearAllMocks());

describe('PlatformActivity', () => {
  it('lists what operators did, by whom and to which customer', async () => {
    vi.mocked(api.platformActivity).mockResolvedValue([ACTION, { ...ACTION, id: 'pla_2', organizationId: null, organizationName: null, operatorName: 'Command line', summary: 'Created operator ola@platform.test' }]);
    renderWithStore(<PlatformActivity />);

    const list = await screen.findByTestId('activity');
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Extended the trial of Alpha Homes by 7 days');
    expect(rows[0]).toHaveTextContent('Ola Operator');
    expect(within(rows[0]).getByRole('link', { name: 'Alpha Homes' })).toHaveAttribute('href', '/platform/customers/org_a');
    expect(rows[1]).toHaveTextContent('Command line');
    expect(within(rows[1]).queryByRole('link')).toBeNull();                   // not about a customer
  });

  it('says so when nothing has been done', async () => {
    vi.mocked(api.platformActivity).mockResolvedValue([]);
    renderWithStore(<PlatformActivity />);

    expect(await screen.findByTestId('no-activity')).toHaveTextContent('Nothing has been done yet.');
  });

  it('says so when the log cannot be loaded', async () => {
    vi.mocked(api.platformActivity).mockRejectedValue(new Error('down'));
    renderWithStore(<PlatformActivity />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the activity');
  });
});
