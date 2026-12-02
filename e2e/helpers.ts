import { execFileSync } from 'node:child_process';
import { expect, type Browser, type Page, type APIRequestContext } from '@playwright/test';
import { API_URL, BACKEND_DIR, PAYSTACK_PORT, PAYSTACK_URL, WEB_URL } from './env';
import { backendEnv } from './backend-env.cjs';

/** Seeded accounts (backend DatabaseSeeder). */
export const USERS = {
  superadmin: 'superadmin_1',
  admin: 'admin_1',
  finance: 'finance_1',
  operator: 'operator_1',               // runs the service: belongs to no customer
  tenant: 'demo_tenant_monthly',
  payingTenant: 'demo_tenant_annual',   // has a part-paid invoice with nothing waiting on it
} as const;

/** A token for a seeded account, through the local-only passwordless sign-in. */
export async function tokenFor(request: APIRequestContext, userId: string): Promise<string> {
  const res = await request.post(`${API_URL}/auth/login`, { data: { userId }, headers: { Accept: 'application/json' } });
  expect(res.ok(), `sign in as ${userId}: ${res.status()}`).toBeTruthy();
  return (await res.json()).data.token;
}

/** A separate browser already signed in as the account, for tests that are not about signing in. */
export async function openAs(browser: Browser, request: APIRequestContext, userId: string): Promise<Page> {
  const token = await tokenFor(request, userId);
  const context = await browser.newContext();
  await context.addInitScript(([id, value, origin]) => {
    if (window.location.origin !== origin) return;        // not in other frames, which may not allow storage
    localStorage.setItem('pms.currentUserId', id);
    localStorage.setItem('pms.token', value);
  }, [userId, token, WEB_URL]);
  return context.newPage();
}

/** One of the account's invoices that still owes money and has no payment waiting on it. */
export async function payableInvoice(request: APIRequestContext, userId: string): Promise<{ id: string; code: string }> {
  const token = await tokenFor(request, userId);
  const res = await request.get(`${API_URL}/bootstrap`, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  expect(res.ok(), `bootstrap: ${res.status()}`).toBeTruthy();
  const { invoices, payments } = (await res.json()).data as {
    invoices: { id: string; code: string; status: string; total: number; amountPaid: number }[];
    payments: { invoiceId: string; status: string }[];
  };
  const waiting = new Set(payments.filter((p) => ['initiated', 'pending-verification'].includes(p.status)).map((p) => p.invoiceId));
  const invoice = invoices.find((i) => i.status !== 'cancelled' && i.total > i.amountPaid && !waiting.has(i.id));
  expect(invoice, `${userId} has an invoice that can be paid`).toBeDefined();
  return invoice!;
}

export async function setModule(request: APIRequestContext, key: string, enabled: boolean, cascade = false) {
  const token = await tokenFor(request, USERS.superadmin);
  const res = await request.put(`${API_URL}/modules/${key}`, {
    data: { enabled, cascade },
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  });
  expect(res.ok(), `switch ${key}: ${res.status()}`).toBeTruthy();
}

export const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('link', { name, exact: false });

/** Sign up through the real form (real Turnstile, Cloudflare's always-pass keys) and land in the new account's app. */
export async function signUp(page: Page, company: string): Promise<string> {
  const email = `owner.${Date.now()}.${Math.floor(Math.random() * 1000)}@billing.test`;
  await page.goto('/register');
  await page.getByPlaceholder('Adeyemi Estates Ltd').fill(company);
  await page.getByPlaceholder('Amara Okafor').fill('Plan Tester');
  await page.getByPlaceholder('you@company.com').fill(email);
  await page.getByPlaceholder('At least 8 characters').fill('a-long-secret-1');
  await page.getByPlaceholder('Repeat password').fill('a-long-secret-1');
  const create = page.getByRole('button', { name: 'Create account', exact: true });
  await expect(create).toBeEnabled();                      // Turnstile has handed over its token
  artisan('cache:clear');                                  // the throwaway API's own cache: sign-ups are limited to 5 a minute, and a fast run would hit it
  await create.click();
  await expect(page).toHaveURL(/\/dashboard$/);
  return email;
}

/** Run `php artisan` against the end-to-end database, as the server itself does. */
export function artisan(...args: string[]): string {
  const env = backendEnv({ ...process.env, PMS_BACKEND_DIR: BACKEND_DIR, E2E_PAYSTACK_PORT: String(PAYSTACK_PORT), E2E_WEB_URL: WEB_URL });
  return execFileSync('php', ['artisan', ...args], { cwd: BACKEND_DIR, env, encoding: 'utf8' });
}

/**
 * Move an account's subscription back in time, as if its paid month ended `daysLate` days ago (the server's clock cannot be wound).
 * The account is looked up by its owner's email, so tests never touch each other's.
 */
export function backdate(email: string, daysLate: number, state: { status: 'active' | 'past_due'; failedAttempts?: number } = { status: 'active' }): void {
  artisan('tinker', '--execute', `
    $sub = App\\Models\\Subscription::withoutGlobalScopes()->where('email', '${email}')->whereIn('status', ['active', 'past_due'])->firstOrFail();
    $end = now()->subDays(${daysLate})->setTime(10, 0);
    $sub->forceFill(['currentPeriodEnd' => $end->toIso8601String(), 'currentPeriodStart' => $end->copy()->subMonth()->toIso8601String(),
        'status' => '${state.status}', 'failedAttempts' => ${state.failedAttempts ?? 0}, 'nextAttemptAt' => null])->save();
    App\\Models\\Organization::query()->findOrFail($sub->organizationId)->forceFill(['paidUntil' => $end->toIso8601String()])->save();
  `);
}

/** Raise a fresh unpaid invoice for a seeded tenant account, so a test never depends on what earlier tests have already paid. Returns its id. */
export function addInvoiceFor(userId: string, amount = 50_000): string {
  const out = artisan('tinker', '--execute', `
    $user = App\\Models\\User::withoutGlobalScopes()->findOrFail('${userId}');
    $lease = app(App\\Support\\Tenancy::class)->withoutScope(fn () => App\\Models\\Lease::query()->where('tenantId', $user->tenantId)->where('status', 'active')->firstOrFail());
    $invoice = app(App\\Support\\Tenancy::class)->withoutScope(fn () => App\\Models\\Invoice::query()->create([
        'organizationId' => $lease->organizationId, 'id' => 'inv_e2e_'.uniqid(), 'code' => 'INV-E2E-'.strtoupper(substr(uniqid(), -5)),
        'leaseId' => $lease->id, 'unitId' => $lease->unitId, 'propertyId' => $lease->propertyId, 'tenantId' => $lease->tenantId,
        'issueDate' => now()->toDateString(), 'dueDate' => now()->addDays(10)->toDateString(),
        'lineItems' => [['id' => 'li_e2e', 'description' => 'Rent', 'type' => 'rent', 'amount' => ${amount}]],
        'total' => ${amount}, 'amountPaid' => 0, 'status' => 'unpaid', 'cycle' => 'monthly',
    ]));
    echo 'INVOICE_ID='.$invoice->id;
  `);
  const id = out.match(/INVOICE_ID=(\S+)/)?.[1];
  if (!id) throw new Error(`Could not create an invoice:\n${out}`);
  return id;
}

/**
 * Put the demo customer back on the server's own (fake) Paystack keys, as the seed leaves it. The screen cannot do this: those keys are not
 * the shape of real Paystack keys, which is exactly what it checks for.
 */
export function restoreDemoPaystack(): void {
  artisan('tinker', '--execute', `
    App\\Models\\Organization::query()->findOrFail('org_demo')->forceFill(['paystackPublicKey' => 'pk_test_e2e_fake', 'paystackSecretKey' => 'sk_test_e2e_fake'])->save();
  `);
}

/** Steer the fake Paystack: what a charge to a saved card does. */
export async function fakePaystack(request: APIRequestContext, control: { charge: 'success' | 'declined' }) {
  await request.post(`${PAYSTACK_URL}/__control`, { data: control });
}

/** What the backend has asked the fake Paystack to do. */
export async function paystackCalls(request: APIRequestContext): Promise<{ path: string; data: Record<string, unknown>; auth: string | null }[]> {
  return (await request.get(`${PAYSTACK_URL}/__calls`)).json();
}
