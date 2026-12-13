import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LeaseDetail } from './LeaseDetail';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/leases/l1' }));
vi.mock('@/lib/router', () => ({ Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>, useNavigate: () => vi.fn(), useParams: () => ({ id: 'l1' }) }));
vi.mock('@/components/DepositCard', () => ({ DepositCard: () => null }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { leaseMeterSettlement: vi.fn() } }));
import { api } from '@/lib/api';

const RBAC = {
  roles: ['admin', 'manager', 'finance', 'tenant'],
  permissions: { admin: ['view', 'create', 'edit', 'delete'], manager: ['view', 'create', 'edit'], finance: ['view', 'create', 'edit'], tenant: ['view', 'create'] },
  resources: { meters: { view: ['admin', 'manager', 'finance', 'tenant'], manage: ['admin', 'manager'] } },
};

function open(status: string, role = 'manager') {
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({
    users: [{ id: 'u', role, name: 'Staff', email: 's@x.test', propertyIds: ['p1'] }],
    properties: [{ id: 'p1', name: 'Alpha', owners: [], amenities: [] }],
    units: [{ id: 'u1', propertyId: 'p1', code: 'A01', status: 'available' }],
    tenants: [{ id: 't1', name: 'Ada Obi', email: 'a@x.test' }],
    leases: [{ id: 'l1', code: 'LSE-1', propertyId: 'p1', unitId: 'u1', tenantId: 't1', status, billingCycle: 'monthly', rent: 1_200_000, securityDeposit: 0, startDate: '2020-01-01', endDate: '2999-12-31', terminatedOn: '2026-11-20', noticePeriodDays: 90 }],
    meters: [], rbac: RBAC,
  } as never));
  store.dispatch(login({ userId: 'u', token: 't' }));
  renderWithStore(<LeaseDetail />, store);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.leaseMeterSettlement).mockResolvedValue([{ meterId: 'm1', meterNumber: 'E-100', type: 'electricity', unitOfMeasure: 'kWh', balance: 9_400, state: 'surplus' }]);
});

describe('the lease page: prepaid meter credit', () => {
  it.each(['terminated', 'expired'])('shows what is left on the prepaid meters of a %s lease', async (status) => {
    open(status);

    expect(await screen.findByTestId('meter-settlement')).toHaveTextContent('E-100');
    expect(api.leaseMeterSettlement).toHaveBeenCalledWith('l1');
  });

  it.each(['active', 'expiring'])('shows nothing on a lease that is still %s, and does not ask', async (status) => {
    open(status);

    expect(screen.queryByTestId('meter-settlement')).not.toBeInTheDocument();
    await waitFor(() => expect(api.leaseMeterSettlement).not.toHaveBeenCalled());
  });

  it('does not show it to someone who may not manage meters', () => {
    open('terminated', 'finance');

    expect(screen.queryByTestId('meter-settlement')).not.toBeInTheDocument();
    expect(api.leaseMeterSettlement).not.toHaveBeenCalled();
  });
});
