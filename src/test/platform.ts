import type { PlatformActionRecord, PlatformCustomer, PlatformCustomerRow, PlatformOverview } from '@/config/platform';
import { makePaying, makePlan } from '@/test/plan';

export const makeOverview = (over: Partial<PlatformOverview> = {}): PlatformOverview => ({
  customers: { total: 12, active: 11, suspended: 1, byState: { trialing: 3, subscribed: 6, past_due: 1, lapsed: 1, expired: 1 } },
  mrr: 250000, payingByCard: 5, atRiskAmount: 30000, collectedLast30Days: 410000, signups: { last7Days: 2, last30Days: 7 },
  atRisk: [{ id: 'org_l', name: 'Late Co', state: 'past_due', daysOverdue: 3 }, { id: 'org_x', name: 'Way Late Co', state: 'lapsed', daysOverdue: 9 }],
  trialsEnding: [{ id: 'org_t', name: 'Trial Co', daysLeft: 1 }],
  ...over,
});

export const makeRow = (over: Partial<PlatformCustomerRow> = {}): PlatformCustomerRow => ({
  id: 'org_a', name: 'Alpha Homes', slug: 'alpha-homes', status: 'active', suspendedReason: null, plan: 'growth', planName: 'Growth', state: 'subscribed',
  trialDaysLeft: null, paidUntil: '2027-01-01T10:00:00Z', daysOverdue: null, createdAt: '2026-11-01T10:00:00Z', units: 12, users: 4,
  ownerName: 'Ada Owner', ownerEmail: 'ada@alpha.test', paystack: { connected: true }, ...over,
});

export const ACTION: PlatformActionRecord = {
  id: 'pla_1', operatorId: 'opr_1', operatorName: 'Ola Operator', organizationId: 'org_a', organizationName: 'Alpha Homes',
  action: 'extend-trial', summary: 'Extended the trial of Alpha Homes by 7 days', createdAt: '2026-12-02T09:00:00Z',
};

export const makeCustomer = (over: Partial<PlatformCustomer> = {}): PlatformCustomer => ({
  id: 'org_a', name: 'Alpha Homes', slug: 'alpha-homes', status: 'active', suspendedReason: null, suspendedAt: null, suspensionNote: null, createdAt: '2026-11-01T10:00:00Z',
  paystack: { connected: true, mode: 'test' },
  owners: [{ name: 'Ada Owner', email: 'ada@alpha.test', lastLoginAt: '2026-12-01T08:00:00Z', status: 'active' }],
  actions: [ACTION],
  plan: makePaying({ units: { used: 12, limit: 50 } }),
  charges: [{ id: 'c1', kind: 'subscribe', plan: 'growth', amount: 30000, status: 'success', periodStart: null, periodEnd: '2027-01-01T10:00:00Z', message: null, createdAt: '2026-12-01T10:00:00Z', paidAt: '2026-12-01T10:00:00Z' }],
  counts: { properties: 3, units: 12, tenants: 9, users: 14 },
  recentAudit: [{ timestamp: '2026-12-02T08:00:00Z', action: 'create', entity: 'Invoice', summary: 'Generated 5 invoices' }],
  ...over,
});

export const trialCustomer = () => makeCustomer({ plan: makePlan({ units: { used: 12, limit: 50 } }) });
