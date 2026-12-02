import type { BillingCharge, PlanState, PlanSummary } from '@/config/plans';

/** The whole business at a glance (GET /platform/overview). */
export interface PlatformOverview {
  customers: { total: number; active: number; suspended: number; byState: Record<PlanState, number> };
  /** Monthly recurring revenue in naira: what the running subscriptions bring in each month. */
  mrr: number;
  payingByCard: number;
  atRiskAmount: number;
  collectedLast30Days: number;
  signups: { last7Days: number; last30Days: number };
  atRisk: { id: string; name: string; state: PlanState; daysOverdue: number }[];
  trialsEnding: { id: string; name: string; daysLeft: number }[];
}

/** One customer in the list. */
export interface PlatformCustomerRow {
  id: string;
  name: string;
  slug: string;
  status: 'active' | 'suspended';
  suspendedReason: string | null;
  plan: string | null;
  planName: string | null;
  state: PlanState;
  trialDaysLeft: number | null;
  paidUntil: string | null;
  daysOverdue: number | null;
  createdAt: string | null;
  units: number;
  users: number;
  ownerName: string | null;
  ownerEmail: string | null;
  paystack: { connected: boolean };
}

export interface PlatformListMeta { total: number; page: number; perPage: number; pages: number }

/** Something an operator did. */
export interface PlatformActionRecord {
  id: string;
  operatorId: string | null;
  operatorName: string;
  organizationId: string | null;
  organizationName: string | null;
  action: string;
  summary: string;
  createdAt: string;
}

/** One customer in full: its business, never its own data. */
export interface PlatformCustomer {
  id: string;
  name: string;
  slug: string;
  status: 'active' | 'suspended';
  suspendedReason: string | null;
  suspendedAt: string | null;
  suspensionNote: string | null;
  createdAt: string | null;
  paystack: { connected: boolean; mode: 'live' | 'test' | null };
  owners: { name: string; email: string; lastLoginAt: string | null; status: string }[];
  actions: PlatformActionRecord[];
  plan: PlanSummary;
  charges: BillingCharge[];
  counts: { properties: number; units: number; tenants: number; users: number };
  recentAudit: { timestamp: string; action: string; entity: string; summary: string }[];
}

export interface PlatformFilters { search?: string; state?: string; status?: string; page?: number }

export const STATE_LABEL: Record<PlanState, string> = {
  trialing: 'Trial', subscribed: 'Paying', past_due: 'Payment overdue', lapsed: 'Overdue, restricted', expired: 'Not subscribed',
};

export const STATE_TONE: Record<PlanState, 'blue' | 'green' | 'amber' | 'red' | 'gray'> = {
  trialing: 'blue', subscribed: 'green', past_due: 'amber', lapsed: 'red', expired: 'gray',
};

/** Why an account is suspended, in a few words. */
export function suspensionLabel(reason: string | null): string {
  return reason === 'non-payment' ? 'Suspended: unpaid' : reason === 'operator' ? 'Suspended by support' : 'Suspended';
}
