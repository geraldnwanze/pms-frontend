import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PlanBanner } from './PlanBanner';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';
import type { PlanSummary } from '@/config/plans';
import { makePlan } from '@/test/plan';
import type { Role, User } from '@/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/dashboard', useParams: () => ({}), useSearchParams: () => new URLSearchParams() }));

const trial: PlanSummary = makePlan({ trialDaysLeft: 9, units: { used: 3, limit: 50 } });

function show(role: Role, plan: PlanSummary | null) {
  const user = { id: 'u1', name: 'U', email: 'u@x.test', role, avatarColor: '#000', twoFactorEnabled: false, status: 'active' } as User;
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({ users: [user], plan } as never));
  store.dispatch(login({ userId: 'u1', token: 't' }));
  return renderWithStore(<PlanBanner />, store);
}

describe('PlanBanner', () => {
  it('tells the account\'s administrators about the trial and links to the plans', () => {
    show('superadmin', trial);

    expect(screen.getByTestId('plan-banner')).toHaveTextContent('Free trial: 9 days left on the Growth plan · 3 of 50 units.');
    expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/plan');
  });

  it('shows for an admin too', () => {
    show('admin', trial);

    expect(screen.getByTestId('plan-banner')).toBeInTheDocument();
  });

  it.each(['owner', 'manager', 'finance', 'agent', 'maintenance', 'tenant', 'user'] as Role[])('is not shown to a %s', (role) => {
    show(role, trial);

    expect(screen.queryByTestId('plan-banner')).toBeNull();
  });

  it('shows nothing when there is nothing to say', () => {
    show('superadmin', { ...trial, state: 'subscribed', trialDaysLeft: null, units: { used: 3, limit: 50 } });

    expect(screen.queryByTestId('plan-banner')).toBeNull();
  });

  it('shows nothing before the plan has loaded', () => {
    show('superadmin', null);

    expect(screen.queryByTestId('plan-banner')).toBeNull();
  });
});
