import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Payments } from './Payments';
import { PortalPayments } from './Portal';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/payments' }));
vi.mock('@/lib/router', () => ({ Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>, useNavigate: () => vi.fn(), useParams: () => ({}) }));

const payment = (over: object) => ({
  id: 'p', code: 'PAY-1', invoiceId: 'i1', leaseId: 'l1', unitId: 'u1', propertyId: 'p1', tenantId: 't1', type: 'rent', method: 'online', amount: 5000,
  paymentDate: '2026-11-20', reference: 'REF', status: 'approved', submittedAt: '2026-11-20T09:00:00+00:00', ...over,
});
const PAYMENTS = [
  payment({ id: 'p1', code: 'PAY-RENT', type: 'rent' }),
  payment({ id: 'p2', code: 'PAY-TOP', type: 'meter-topup', invoiceId: null, meterId: 'm1', reference: 'PSK-1', amount: 6000 }),
  payment({ id: 'p3', code: 'PAY-DEP', type: 'security-deposit' }),
];

function setup(role: 'manager' | 'tenant', ui: React.ReactElement) {
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({
    users: [{ id: 'me', role, name: 'Me', email: 'me@x.test', tenantId: role === 'tenant' ? 't1' : undefined }],
    properties: [{ id: 'p1', name: 'Alpha', owners: [], amenities: [] }],
    units: [{ id: 'u1', propertyId: 'p1', code: 'A01' }],
    tenants: [{ id: 't1', name: 'Ada Obi' }],
    leases: [{ id: 'l1', code: 'LSE-1', propertyId: 'p1', unitId: 'u1', tenantId: 't1', status: 'active', startDate: '2026-01-01', endDate: '2999-12-31' }],
    invoices: [], payments: PAYMENTS,
  } as never));
  store.dispatch(login({ userId: 'me', token: 't' }));
  renderWithStore(ui, store);
}

describe('payment lists: online meter top-ups', () => {
  it('shows a top-up to staff as "meter credit", beside rent and deposits with their own words', () => {
    setup('manager', <Payments />);

    const row = (code: string) => screen.getByText(code).closest('tr')!;
    expect(within(row('PAY-TOP')).getByText('Meter credit')).toBeInTheDocument();
    expect(within(row('PAY-RENT')).getByText('rent')).toBeInTheDocument();
    expect(within(row('PAY-DEP')).getByText('security deposit')).toBeInTheDocument();
    expect(screen.queryByText('meter topup')).not.toBeInTheDocument();
  });

  it('shows a top-up to the tenant in their payment history as "meter credit" too', () => {
    setup('tenant', <PortalPayments />);

    const row = screen.getByText('PAY-TOP').closest('tr')!;
    expect(within(row).getByText('Meter credit')).toBeInTheDocument();
    expect(within(row).getByText('₦6,000')).toBeInTheDocument();
    expect(screen.queryByText('meter topup')).not.toBeInTheDocument();
  });
});
