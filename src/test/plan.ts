import type { BillingCharge, PlanOption, PlanSummary, SubscriptionInfo } from '@/config/plans';

/** A plan summary as the API sends it, on a running Growth trial unless told otherwise. */
export const makePlan = (over: Partial<PlanSummary> = {}): PlanSummary => ({
  plan: 'growth', name: 'Growth', state: 'trialing', trialEndsAt: '2026-12-10T00:00:00Z', trialDaysLeft: 9,
  units: { used: 3, limit: 50 }, price: 30000, currency: 'NGN', modules: ['maintenance', 'reports'],
  canChoose: true, trialEnded: false, subscription: null, paidUntil: null, daysOverdue: null, restrictsOn: null, suspendsOn: null,
  suspended: false, canSubscribe: true, canChange: false, billingAvailable: true, ...over,
});

export const makeSubscription = (over: Partial<SubscriptionInfo> = {}): SubscriptionInfo => ({
  status: 'active', plan: 'growth', amount: 30000,
  card: { brand: 'visa', last4: '4081', expMonth: '12', expYear: '2030', bank: 'TEST BANK', label: 'Visa •••• 4081' },
  currentPeriodEnd: '2027-01-01T10:00:00Z', nextChargeAt: '2027-01-01T10:00:00Z', cancelAtPeriodEnd: false, pendingPlan: null, failedAttempts: 0, ...over,
});

/** A plan summary for a paying account. */
export const makePaying = (over: Partial<PlanSummary> = {}, sub: Partial<SubscriptionInfo> = {}): PlanSummary =>
  makePlan({
    state: 'subscribed', trialEndsAt: null, trialDaysLeft: null, canChoose: false, canSubscribe: false, canChange: true,
    paidUntil: '2027-01-01T10:00:00Z', subscription: makeSubscription(sub), ...over,
  });

export const OPTIONS: PlanOption[] = [
  { key: 'starter', name: 'Starter', units: 10, price: 10000, currency: 'NGN', modules: ['maintenance', 'expenses'], selectable: true },
  { key: 'growth', name: 'Growth', units: 50, price: 30000, currency: 'NGN', modules: ['maintenance', 'reports'], selectable: true },
  { key: 'scale', name: 'Scale', units: 200, price: 80000, currency: 'NGN', modules: ['maintenance', 'reports'], selectable: true },
  { key: 'enterprise', name: 'Enterprise', units: null, price: null, currency: 'NGN', modules: ['reports'], selectable: false },
];

export const CHARGES: BillingCharge[] = [
  { id: 'c2', kind: 'renewal', plan: 'growth', amount: 30000, status: 'success', periodStart: '2027-01-01T10:00:00Z', periodEnd: '2027-02-01T10:00:00Z', message: null, createdAt: '2027-01-01T05:30:00Z', paidAt: '2027-01-01T05:30:00Z' },
  { id: 'c1', kind: 'subscribe', plan: 'growth', amount: 30000, status: 'success', periodStart: '2026-12-01T10:00:00Z', periodEnd: '2027-01-01T10:00:00Z', message: null, createdAt: '2026-12-01T10:00:00Z', paidAt: '2026-12-01T10:00:00Z' },
  { id: 'c3', kind: 'renewal', plan: 'growth', amount: 30000, status: 'failed', periodStart: null, periodEnd: null, message: 'Insufficient Funds', createdAt: '2027-02-01T05:30:00Z', paidAt: null },
];
