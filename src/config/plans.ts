import type { ModuleKey } from '@/config/modules';

/**
 * Where an organization stands: on a running trial; paying (or activated by hand); paying late but still inside the grace window
 * (`past_due`: full access, the card is being retried); overdue past that (`lapsed`: no new units); or none of these (`expired`:
 * the trial ended, the subscription was cancelled, or there is no plan).
 */
export type PlanState = 'trialing' | 'subscribed' | 'past_due' | 'lapsed' | 'expired';

/** The saved card of a subscription: what to show, never the token. */
export interface CardInfo {
  brand: string | null;
  last4: string | null;
  expMonth: string | null;
  expYear: string | null;
  bank: string | null;
  label: string;
}

/** A paying account's subscription. */
export interface SubscriptionInfo {
  status: 'active' | 'past_due';
  plan: string;
  /** Naira per month. */
  amount: number;
  card: CardInfo | null;
  currentPeriodEnd: string | null;
  /** When the card will next be charged (null once it has been cancelled, or when no more retries are planned). */
  nextChargeAt: string | null;
  cancelAtPeriodEnd: boolean;
  /** A smaller plan that takes over at the next renewal. */
  pendingPlan: string | null;
  failedAttempts: number;
}

/** One line of the billing history. */
export interface BillingCharge {
  id: string;
  kind: 'subscribe' | 'renewal' | 'upgrade' | 'card';
  plan: string;
  amount: number;
  status: 'initiated' | 'pending' | 'success' | 'failed';
  periodStart: string | null;
  periodEnd: string | null;
  message: string | null;
  createdAt: string;
  paidAt: string | null;
}

/** The organization's own plan, usage and trial (the bootstrap's `plan`, sent to administrators only). */
export interface PlanSummary {
  plan: string | null;
  name: string | null;
  state: PlanState;
  trialEndsAt: string | null;
  trialDaysLeft: number | null;
  units: { used: number; limit: number | null };
  price: number | null;
  currency: string;
  modules: ModuleKey[];
  /** A plan can be picked for free (only while on a trial). */
  canChoose: boolean;
  trialEnded: boolean;
  subscription: SubscriptionInfo | null;
  paidUntil: string | null;
  /** Calendar days past the day the paid period ended (null unless overdue). */
  daysOverdue: number | null;
  /** The days (YYYY-MM-DD) on which an overdue account is restricted, and suspended. */
  restrictsOn: string | null;
  suspendsOn: string | null;
  /** Suspended for not paying: only the billing screens work until it pays. */
  suspended: boolean;
  /** A plan can be bought: nothing is being paid for yet (or it ended) and the account is not on a custom arrangement. */
  canSubscribe: boolean;
  /** There is a subscription to change, cancel or move to another card. */
  canChange: boolean;
  /** Paystack is set up on the server. */
  billingAvailable: boolean;
}

/** One plan on offer (GET /plans, GET /billing). */
export interface PlanOption {
  key: string;
  name: string;
  units: number | null;
  price: number | null;
  currency: string;
  modules: ModuleKey[];
  /** False for plans that are by arrangement (Enterprise). */
  selectable: boolean;
}

/** Share of the unit cap in use, 0..100; null when there is no cap. */
export function unitsUsedPercent(plan: Pick<PlanSummary, 'units'>): number | null {
  const { used, limit } = plan.units;
  return limit === null || limit <= 0 ? null : Math.min(100, Math.round((used / limit) * 100));
}

export function unitsLabel(plan: Pick<PlanSummary, 'units'>): string {
  const { used, limit } = plan.units;
  return limit === null ? `${used} units` : `${used} of ${limit} units`;
}

export interface PlanNotice {
  tone: 'info' | 'warning' | 'danger';
  message: string;
}

/** The one-line notice shown above the app for administrators, or null when there is nothing to say. */
export function planNotice(plan: PlanSummary | null | undefined): PlanNotice | null {
  if (!plan) return null;

  if (plan.state === 'expired') {
    return {
      tone: 'danger',
      message: !plan.plan
        ? 'Choose a plan to start adding units.'
        : plan.trialEnded
          ? 'Your free trial has ended. Subscribe to add more units.'
          : 'Your subscription has ended. Subscribe to add more units.',
    };
  }

  if (plan.state === 'lapsed') {
    return { tone: 'danger', message: `Your subscription payment is overdue, so you cannot add units. Update your card${plan.suspendsOn ? `; the account is suspended on ${plan.suspendsOn}` : ''}.` };
  }

  if (plan.state === 'past_due') {
    return {
      tone: 'warning',
      message: `Your subscription payment failed. Update your card${plan.restrictsOn ? ` before ${plan.restrictsOn}` : ''} to keep adding units.`,
    };
  }

  const percent = unitsUsedPercent(plan);
  const nearCap = percent !== null && percent >= 90;

  if (plan.state === 'trialing') {
    const days = plan.trialDaysLeft ?? 0;
    return {
      tone: days <= 3 || nearCap ? 'warning' : 'info',
      message: `Free trial: ${days} ${days === 1 ? 'day' : 'days'} left on the ${plan.name} plan · ${unitsLabel(plan)}.`,
    };
  }

  if (nearCap) {
    return { tone: 'warning', message: `You are using ${unitsLabel(plan)} on the ${plan.name} plan. Upgrade to add more.` };
  }

  return null;
}
