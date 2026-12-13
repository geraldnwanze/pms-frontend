// ============================================================================
// Client for the Laravel v1 REST API.
//
// Auth: Sanctum bearer token, stored in localStorage under `pms.token`.
// Every response is the envelope { data, message, meta }; helpers here return
// `data` (and `meta` where useful).
// ============================================================================

import type {
  BillPreview,
  BulkBillResult,
  BulkBillRun,
  OrganizationSettings,
  IntegrationsMap,
  DashboardData,
  PortalData,
  PropertyMember,
  AutoDebitStatus,
  AutoDebitOverview,
  AutoDebitInvoiceDetail,
} from '@/types';
import type { ModuleInfo } from '@/config/modules';
import type { BillingCharge, PlanOption, PlanSummary } from '@/config/plans';
import type { PaystackConnection } from '@/config/paystack';
import type { CreditEntry, SettlementRow } from '@/config/credit';
import type { Meter } from '@/types';
import type { DemandNoticeRow, LevyArrears, LevyCharge, LevyPreview, LevyStatement, NoticeOutcome } from '@/config/levies';
import type { PlatformActionRecord, PlatformCustomer, PlatformCustomerRow, PlatformFilters, PlatformListMeta, PlatformOverview } from '@/config/platform';

const BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000/api/v1').replace(/\/$/, '');

const TOKEN_KEY = 'pms.token';

export function authToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

// A single place for the store to learn that a module was switched off since it last loaded (the server answers 403 with the module's key).
let onModuleOff: ((module: string, message: string) => void) | null = null;
export function setModuleOffHandler(fn: ((module: string, message: string) => void) | null): void {
  onModuleOff = fn;
}

// A single place for the store to react to a hard 401 (token expired/revoked).
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errors?: Record<string, string[]> | null,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface Envelope<T> {
  data: T;
  message: string | null;
  meta: Record<string, unknown> | null;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface Options {
  method?: Method;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  /** Send this token instead of the stored one (used during login). */
  token?: string | null;
  signal?: AbortSignal;
}

export async function apiFetch<T = unknown>(path: string, opts: Options = {}): Promise<Envelope<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = opts.token !== undefined ? opts.token : authToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  let url = `${BASE_URL}${path}`;
  if (opts.query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const s = qs.toString();
    if (s) url += `?${s}`;
  }

  let res: Response;
  try {
    res = await fetch(url, { method: opts.method ?? 'GET', headers, body, signal: opts.signal });
  } catch (cause) {
    throw new ApiError(`Could not reach the API at ${BASE_URL}. Is the Laravel server running?`, 0, null, cause);
  }

  const text = await res.text();
  const payload = text ? safeJson(text) : null;
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;

  if (!res.ok) {
    if (res.status === 401) onUnauthorized?.();
    const message = typeof obj.message === 'string' ? obj.message : `Request to ${path} failed (${res.status})`;
    if (res.status === 403 && typeof obj.module === 'string') onModuleOff?.(obj.module, message);
    const errors = (obj.errors ?? null) as Record<string, string[]> | null;
    throw new ApiError(message, res.status, errors, payload);
  }

  return {
    data: obj.data as T,
    message: (obj.message ?? null) as string | null,
    meta: (obj.meta ?? null) as Record<string, unknown> | null,
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// ---- Named endpoints -------------------------------------------------------

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  role: string;
  title: string | null;
  avatarColor: string;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  password_confirmation: string;
  phone?: string;
  /** The company or portfolio to open an account for. Left out only when joining a team that has invited this address. */
  organizationName?: string;
  /** Cloudflare's proof the visitor passed the "I'm not a robot" challenge (when it is on). */
  captchaToken?: string;
}

export interface BillingOverview {
  current: PlanSummary;
  plans: PlanOption[];
  charges: BillingCharge[];
}

export interface CheckoutStart {
  authorizationUrl: string;
  reference: string;
}

export const api = {
  demoUsers: () => apiFetch<DemoUser[]>('/auth/demo-users').then((e) => e.data),

  /** Whether the "I'm not a robot" challenge is on, and its public key. */
  captchaConfig: () => apiFetch<{ enabled: boolean; siteKey: string | null }>('/auth/captcha', { token: null }).then((e) => e.data),

  login: (input: { role?: string; userId?: string; email?: string; password?: string; captchaToken?: string }) =>
    apiFetch<{ token: string; user: unknown }>('/auth/login', { method: 'POST', body: input, token: null }).then((e) => e.data),

  register: (input: RegisterInput) =>
    apiFetch<{ token: string; user: unknown }>('/auth/register', { method: 'POST', body: input, token: null }).then((e) => e.data),

  forgotPassword: (email: string, captchaToken?: string) =>
    apiFetch<{ email: string; reset_token: string; reset_url: string } | null>('/auth/forgot-password', {
      method: 'POST',
      body: { email, captchaToken },
      token: null,
    }),

  resetPassword: (input: { email: string; token: string; password: string; password_confirmation: string; captchaToken?: string }) =>
    apiFetch('/auth/reset-password', { method: 'POST', body: input, token: null }),

  verifyEmail: (input: { email: string; token: string }) =>
    apiFetch('/auth/verify-email', { method: 'POST', body: input, token: null }),

  resendVerification: () => apiFetch('/auth/email/resend', { method: 'POST' }),

  logout: () => apiFetch('/auth/logout', { method: 'POST' }),

  me: () => apiFetch<unknown>('/auth/me').then((e) => e.data),

  bootstrap: () => apiFetch<Record<string, unknown[]>>('/bootstrap').then((e) => e.data),

  /** Recent notifications for the current user (own + role + global). */
  notifications: () =>
    apiFetch<unknown[]>('/notifications', { query: { per_page: 100 } }).then((e) => e.data),

  // ---- Online payments (Paystack) ----
  paystackInitialize: (input: { invoiceId: string; amount?: number; saveCard?: boolean }) =>
    apiFetch<{ authorizationUrl: string; reference: string }>('/payments/paystack/initialize', {
      method: 'POST',
      body: input,
    }).then((e) => e.data),
  paystackVerify: (reference: string) =>
    apiFetch<{
      status: string;
      payment: unknown;
      /** Present when the reference was an auto-debit card setup rather than an invoice payment. */
      autoDebit?: { status: string; message: string; card: { label: string } | null };
    }>('/payments/paystack/verify', {
      method: 'POST',
      body: { reference },
    }).then((e) => e.data),
  // ---- Auto-debit (tenant) ----
  autoDebitStatus: () => apiFetch<AutoDebitStatus>('/auto-debit').then((e) => e.data),
  /** Start the small card-verification checkout; redirect the browser to `authorizationUrl`. */
  autoDebitSetup: () =>
    apiFetch<{ authorizationUrl: string; reference: string }>('/auto-debit/setup', { method: 'POST' }).then((e) => e.data),
  autoDebitCancel: () => apiFetch('/auto-debit', { method: 'DELETE' }),
  // Auto-debit — staff (owner / manager / finance / admin)
  autoDebitOverview: () => apiFetch<AutoDebitOverview>('/auto-debit/overview').then((e) => e.data),
  autoDebitInvoice: (invoiceId: string) =>
    apiFetch<AutoDebitInvoiceDetail>(`/auto-debit/invoices/${invoiceId}`).then((e) => e.data),
  paymentReceiptLink: (id: string) =>
    apiFetch<{ url: string | null; fileName: string | null }>(`/payments/${id}/receipt-link`).then((e) => e.data),

  // ---- Maintenance: tenant confirmation + technician payouts ----
  confirmMaintenance: (id: string) =>
    apiFetch(`/maintenance/${id}/confirm`, { method: 'POST' }),
  requestMaintenancePayout: (maintenanceId: string, body: { amount?: number; note?: string }) =>
    apiFetch(`/maintenance/${maintenanceId}/payout`, { method: 'POST', body }),
  approveMaintenancePayout: (id: string) =>
    apiFetch(`/maintenance-payouts/${id}/approve`, { method: 'POST' }),
  rejectMaintenancePayout: (id: string, reason: string) =>
    apiFetch(`/maintenance-payouts/${id}/reject`, { method: 'POST', body: { reason } }),
  payMaintenancePayout: (id: string, body: { method?: string; reference?: string }) =>
    apiFetch(`/maintenance-payouts/${id}/pay`, { method: 'POST', body }),

  // ---- Reminders ----
  sendOverdueReminders: (propertyId?: string) =>
    apiFetch<{ invoices: number; notified: number; emailed: number }>('/reminders/overdue', {
      method: 'POST',
      body: propertyId ? { propertyId } : {},
    }),
  sendLeaseRenewalReminders: (propertyId?: string) =>
    apiFetch<{ leases: number; notified: number; emailed: number }>('/reminders/expiring-leases', {
      method: 'POST',
      body: propertyId ? { propertyId } : {},
    }),

  // ---- Web Push ----
  vapidKey: () => apiFetch<{ publicKey: string | null }>('/push/vapid-key').then((e) => e.data.publicKey),
  savePushSubscription: (sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    contentEncoding?: string;
  }) => apiFetch('/push/subscriptions', { method: 'POST', body: sub }),
  deletePushSubscription: (endpoint: string) =>
    apiFetch('/push/subscriptions', { method: 'DELETE', body: { endpoint } }),

  reset: () => apiFetch<Record<string, unknown[]>>('/admin/reset', { method: 'POST' }).then((e) => e.data),

  // ---- Admin dashboard rollups (server-computed) ----
  dashboard: (propertyId?: string) =>
    apiFetch<DashboardData>('/dashboard', {
      query: { propertyId: propertyId && propertyId !== 'all' ? propertyId : undefined },
    }).then((e) => e.data),
  portal: () => apiFetch<PortalData>('/portal').then((e) => e.data),
  analytics: (months?: number) =>
    apiFetch<Record<string, unknown>>('/analytics', { query: { months } }).then((e) => e.data),
  report: (kind: 'collections' | 'occupancy' | 'expenses', query?: Record<string, string>) =>
    apiFetch<Record<string, unknown>>(`/reports/${kind}`, { query }).then((e) => e.data),
  ownerStatement: (ownerId: string, from?: string, to?: string) =>
    apiFetch<Record<string, unknown>>('/reports/owner-statement', { query: { ownerId, from, to } }).then((e) => e.data),
  owners: () => apiFetch<unknown[]>('/owners').then((e) => e.data),
  staff: () => apiFetch<unknown[]>('/staff').then((e) => e.data),
  rbac: () => apiFetch<Record<string, unknown>>('/rbac').then((e) => e.data),

  // ---- Platform modules (a superadmin switches them) ----
  modules: () => apiFetch<ModuleInfo[]>('/modules').then((e) => e.data),

  // ---- The platform console (operators only) ----
  platformOverview: () => apiFetch<PlatformOverview>('/platform/overview').then((e) => e.data),
  platformCustomers: (filters: PlatformFilters = {}) =>
    apiFetch<PlatformCustomerRow[]>('/platform/organizations', { query: { search: filters.search || undefined, state: filters.state || undefined, status: filters.status || undefined, page: filters.page } })
      .then((e) => ({ rows: e.data, meta: e.meta as unknown as PlatformListMeta })),
  platformCustomer: (id: string) => apiFetch<PlatformCustomer>(`/platform/organizations/${id}`).then((e) => e.data),
  platformSuspend: (id: string, note: string) => apiFetch<PlatformCustomer>(`/platform/organizations/${id}/suspend`, { method: 'POST', body: { note } }).then((e) => e.data),
  platformRestore: (id: string, extendDays?: number) =>
    apiFetch<PlatformCustomer>(`/platform/organizations/${id}/restore`, { method: 'POST', body: extendDays ? { extendDays } : {} })
      .then((e) => ({ customer: e.data, warning: ((e.meta ?? {}) as { warning?: string | null }).warning ?? null })),
  platformExtendTrial: (id: string, days: number) => apiFetch<PlatformCustomer>(`/platform/organizations/${id}/extend-trial`, { method: 'POST', body: { days } }).then((e) => e.data),
  platformExtendPaid: (id: string, days: number) => apiFetch<PlatformCustomer>(`/platform/organizations/${id}/extend-paid`, { method: 'POST', body: { days } }).then((e) => e.data),
  platformSetPlan: (id: string, plan: string, mode: 'plan' | 'paid' | 'trial', days?: number) =>
    apiFetch<PlatformCustomer>(`/platform/organizations/${id}/plan`, { method: 'PUT', body: { plan, mode, days } }).then((e) => e.data),
  platformActivity: () => apiFetch<PlatformActionRecord[]>('/platform/activity').then((e) => e.data),

  // ---- Prepaid meters ----
  /** What has gone in and come off a prepaid meter's credit, newest first. */
  meterCredit: (meterId: string, limit?: number) => apiFetch<CreditEntry[]>(`/meters/${meterId}/credit-history`, { query: { limit } }).then((e) => e.data),
  /** Give a prepaid meter's remaining credit back to the tenant (paid outside the app) and take it off the meter. */
  refundMeterCredit: (meterId: string, body: { amount: number; method: 'cash' | 'transfer' | 'other'; reference?: string; note?: string }) =>
    apiFetch<Meter>(`/meters/${meterId}/refund`, { method: 'POST', body }).then((e) => e.data),
  /** What is left on a lease's prepaid meters, for settling up when the tenant leaves. */
  leaseMeterSettlement: (leaseId: string) => apiFetch<SettlementRow[]>(`/leases/${leaseId}/meter-settlement`).then((e) => e.data),
  /** Start a Paystack checkout that tops up a prepaid meter (the tenant who holds its unit); send the browser to `authorizationUrl`. */
  topUpMeterOnline: (meterId: string, amount: number) =>
    apiFetch<{ authorizationUrl: string; reference: string; payment: unknown }>('/payments/paystack/top-up', { method: 'POST', body: { meterId, amount } }).then((e) => e.data),
  /** Credit a meter with money received outside the app. */
  topUpMeter: (meterId: string, body: { amount: number; method: 'cash' | 'transfer' | 'other'; reference?: string; note?: string; date?: string }) =>
    apiFetch<Meter>(`/meters/${meterId}/credit`, { method: 'POST', body }).then((e) => e.data),
  /** Correct a meter's credit, up or down, with a reason. */
  adjustMeterCredit: (meterId: string, amount: number, note: string) => apiFetch<Meter>(`/meters/${meterId}/adjust`, { method: 'POST', body: { amount, note } }).then((e) => e.data),
  /** Switch a postpaid meter to prepaid (what was read but not billed must be billed first). */
  makeMeterPrepaid: (meterId: string) => apiFetch<Meter>(`/meters/${meterId}/prepaid`, { method: 'POST' }).then((e) => e.data),

  // ---- Service charges and levies ----
  levyCharges: () => apiFetch<LevyCharge[]>('/levy-charges', { query: { per_page: 100 } }).then((e) => e.data),
  createLevyCharge: (body: Record<string, unknown>) => apiFetch<LevyCharge>('/levy-charges', { method: 'POST', body }).then((e) => e.data),
  updateLevyCharge: (id: string, body: Record<string, unknown>) => apiFetch<LevyCharge>(`/levy-charges/${id}`, { method: 'PUT', body }).then((e) => e.data),
  deleteLevyCharge: (id: string) => apiFetch(`/levy-charges/${id}`, { method: 'DELETE' }),
  /** What the charge's next period would bill, unit by unit. Bills nothing. */
  levyPreview: (id: string) => apiFetch<LevyPreview>(`/levy-charges/${id}/preview`).then((e) => e.data),

  /** Who owes what on levies, per unit (the property and charge filters are optional; `overdue: false` also lists units that owe only what is not yet due). */
  levyArrears: (filters: { propertyId?: string; chargeId?: string; overdue?: boolean } = {}) =>
    apiFetch<LevyArrears>('/levy-arrears', { query: { propertyId: filters.propertyId, chargeId: filters.chargeId, overdue: filters.overdue === false ? 0 : undefined } }).then((e) => e.data),
  levyStatement: (unitId: string) => apiFetch<LevyStatement>(`/units/${unitId}/levy-statement`).then((e) => e.data),
  demandNotices: (propertyId?: string) => apiFetch<DemandNoticeRow[]>('/demand-notices', { query: { propertyId } }).then((e) => e.data),
  /** Send a demand notice to the payer of each unit for what is overdue on it. */
  sendDemandNotices: (unitIds: string[], note?: string, force?: boolean) =>
    apiFetch<NoticeOutcome>('/demand-notices', { method: 'POST', body: { unitIds, note: note || undefined, force: force || undefined } }).then((e) => e.data),

  // ---- The customer's own Paystack account (rent is collected into it) ----
  paystackAccount: () => apiFetch<PaystackConnection>('/integrations/paystack').then((e) => e.data),
  connectPaystack: (publicKey: string, secretKey: string) =>
    apiFetch<PaystackConnection>('/integrations/paystack', { method: 'PUT', body: { publicKey, secretKey } }).then((e) => e.data),
  disconnectPaystack: () => apiFetch<PaystackConnection>('/integrations/paystack', { method: 'DELETE' }).then((e) => e.data),

  // ---- Plans ----
  /** The plans on offer, with the trial length. Public. */
  plans: () => apiFetch<{ plans: PlanOption[]; trialDays: number; currency: string }>('/plans', { token: null }).then((e) => e.data),
  /** This organization's plan, usage and trial, with the plans (administrators). */
  billing: () => apiFetch<BillingOverview>('/billing').then((e) => e.data),
  /** Choose a plan: free on the trial; for a paying account a bigger plan is charged now and a smaller one waits for the renewal. */
  choosePlan: (plan: string) => apiFetch<BillingOverview>('/billing/plan', { method: 'PUT', body: { plan } }).then((e) => ({ ...e.data, change: ((e.meta ?? {}) as { change?: { change: string; at?: string } }).change ?? null })),
  /** Start paying for a plan: the Paystack checkout to send the customer to. */
  subscribe: (plan: string) => apiFetch<CheckoutStart>('/billing/subscribe', { method: 'POST', body: { plan } }).then((e) => e.data),
  /** Start replacing the card (a small charge that is refunded). */
  updateCard: () => apiFetch<CheckoutStart>('/billing/card', { method: 'POST' }).then((e) => e.data),
  /** Back from Paystack: confirm the payment. */
  verifyBilling: (reference: string) => apiFetch<BillingOverview & { result: { status: string; message: string } }>('/billing/verify', { method: 'POST', body: { reference } }).then((e) => e.data),
  /** Stop renewing when the paid month ends. */
  cancelSubscription: () => apiFetch<BillingOverview>('/billing/cancel', { method: 'POST' }).then((e) => e.data),
  resumeSubscription: () => apiFetch<BillingOverview>('/billing/resume', { method: 'POST' }).then((e) => e.data),
  /** `cascade` also switches off the modules that need this one (the server says which, with a 422, until it is set). */
  setModule: (key: string, enabled: boolean, cascade = false) =>
    apiFetch<ModuleInfo[]>(`/modules/${key}`, { method: 'PUT', body: { enabled, cascade } }).then((e) => ({ modules: e.data, changed: ((e.meta ?? {}) as { changed?: string[] }).changed ?? [] })),

  // ---- Persisted admin settings ----
  organization: () => apiFetch<OrganizationSettings>('/settings/organization').then((e) => e.data),
  updateOrganization: (patch: Partial<OrganizationSettings>) =>
    apiFetch<OrganizationSettings>('/settings/organization', { method: 'PUT', body: patch }).then((e) => e.data),
  integrations: () => apiFetch<IntegrationsMap>('/integrations').then((e) => e.data),
  updateIntegrations: (patch: IntegrationsMap) =>
    apiFetch<IntegrationsMap>('/integrations', { method: 'PUT', body: patch }).then((e) => e.data),

  // ---- Team membership & invitations ----
  listInvitations: () => apiFetch<unknown[]>('/invitations').then((e) => e.data),
  acceptInvitation: (id: string) => apiFetch(`/invitations/${id}/accept`, { method: 'POST' }),
  declineInvitation: (id: string) => apiFetch(`/invitations/${id}/decline`, { method: 'POST' }),
  updateMembershipBank: (
    memberId: string,
    body: {
      bankName?: string | null;
      bankAccountName?: string | null;
      bankAccountNumber?: string | null;
      bankCode?: string | null;
    },
  ) =>
    apiFetch<PropertyMember>(`/memberships/${memberId}/bank`, { method: 'PUT', body }).then(
      (e) => e.data,
    ),
  propertyMembers: (propertyId: string) =>
    apiFetch<unknown[]>(`/properties/${propertyId}/members`).then((e) => e.data),
  inviteMember: (propertyId: string, input: { email: string; role: string }) =>
    apiFetch(`/properties/${propertyId}/invitations`, { method: 'POST', body: input }),
  revokeMember: (propertyId: string, memberId: string) =>
    apiFetch(`/properties/${propertyId}/members/${memberId}`, { method: 'DELETE' }),

  /**
   * End a lease. `closingReadings` are the meter readings taken at move-out: the server saves them in the same step, then bills
   * the use up to them to the leaving tenant. The envelope's `meta.finalBill` says what was billed, if anything.
   */
  terminateLease: (leaseId: string, closingReadings: { meterId: string; value: number }[] = []) =>
    apiFetch<unknown>(`/leases/${leaseId}/terminate`, { method: 'POST', body: closingReadings.length ? { closingReadings } : {} }) as Promise<Envelope<unknown> & { meta: { finalBill: { id: string; code: string; total: number } | null; creditShortfall?: { id: string; code: string; total: number } | null; meterCredit?: SettlementRow[] } | null }>,

  /** What billing this meter would raise, or why it cannot be billed. `reading` asks as if the meter had just been read at that value. */
  previewMeterBill: (meterId: string, reading?: number) =>
    apiFetch<BillPreview>(`/meters/${meterId}/bill-preview`, { method: 'POST', body: reading === undefined ? {} : { reading } }).then((e) => e.data),

  /** Bill every meter that is ready (or, with `dryRun`, report what that would raise). */
  billAllMeters: (input: { propertyIds?: string[]; dryRun?: boolean }) =>
    apiFetch<BulkBillResult>('/meters/bill-all', { method: 'POST', body: input }).then((e) => e.data),

  /** The latest bulk billing runs on the caller's properties, newest first. */
  billRuns: (limit = 10) => apiFetch<BulkBillRun[]>(`/meters/bill-runs?limit=${limit}`).then((e) => e.data),

  /** Generic request used by the write-through middleware. Returns `data`. */
  request: <T = unknown>(method: Method, path: string, body?: unknown) =>
    apiFetch<T>(path, { method, body }).then((e) => e.data),
};
