import { expect, test, type Browser, type Page } from '@playwright/test';
import { API_URL } from './env';
import { openAs, signUp, tokenFor, USERS } from './helpers';

// The platform console, used the way an operator would: sign in, look across customers, act on one, and see the customer feel it.

async function customerPage(browser: Browser, company: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signUp(page, company);
  return page;
}

async function openCustomer(operator: Page, company: string) {
  await operator.goto('/platform/customers');
  await operator.getByLabel('Search customers').fill(company);
  await operator.getByRole('link', { name: company }).click();
  await expect(operator.getByRole('heading', { name: new RegExp(company) })).toBeVisible();
}

test('an operator signs in on the normal form and lands in the platform console, with a menu of its own', async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill('operator@test.com');
  await page.getByPlaceholder('••••••••').fill('password');
  const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
  await expect(signIn).toBeEnabled();
  await signIn.click();

  await expect(page).toHaveURL(/\/platform$/);
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
  const menu = page.getByRole('navigation');
  for (const item of ['Overview', 'Customers', 'Activity']) await expect(menu.getByRole('link', { name: item })).toBeVisible();
  for (const item of ['Properties', 'Tenants', 'Rent & Invoices', 'Plan', 'Modules']) await expect(menu.getByRole('link', { name: item })).toHaveCount(0);
});

test('the overview counts the business', async ({ browser, request }) => {
  const operator = await openAs(browser, request, USERS.operator);
  await operator.goto('/platform');

  const stats = operator.getByTestId('overview-stats');
  await expect(stats).toContainText('Customers');
  await expect(stats).toContainText('Monthly revenue');
  await expect(operator.getByTestId('state-counts')).toContainText('Paying');

  await operator.context().close();
});

test('an operator sees a customer\'s business but none of its own data', async ({ browser, request }) => {
  // Something private the customer holds: a property name and a tenant's name, read with the customer's own login.
  const token = await tokenFor(request, USERS.superadmin);
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  const property = (await (await request.get(`${API_URL}/properties`, { headers })).json()).data[0].name as string;
  const tenant = (await (await request.get(`${API_URL}/tenants`, { headers })).json()).data[0].name as string;
  expect(property.length).toBeGreaterThan(3);

  const operator = await openAs(browser, request, USERS.operator);
  await openCustomer(operator, 'EstateHub Demo');

  await expect(operator.getByTestId('business')).toContainText('Enterprise');
  await expect(operator.getByTestId('counts')).toContainText('properties');
  const page = await operator.locator('body').innerText();
  expect(page).not.toContain(property);
  expect(page).not.toContain(tenant);

  await operator.context().close();
});

test('suspending a customer locks it out, restoring lets it back in, and the log and the customer\'s own trail show it', async ({ browser, request }) => {
  const customer = await customerPage(browser, 'Suspendable Ltd');
  const operator = await openAs(browser, request, USERS.operator);

  await openCustomer(operator, 'Suspendable Ltd');
  await operator.getByRole('button', { name: 'Suspend' }).click();
  const dialog = operator.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Suspend customer' })).toBeDisabled();            // a reason is required
  await dialog.getByPlaceholder(/Chargeback dispute/).fill('Fraud review, ticket 77');
  await dialog.getByRole('button', { name: 'Suspend customer' }).click();
  await expect(operator.getByTestId('suspension')).toContainText('Suspended by support');
  await expect(operator.getByTestId('suspension')).toContainText('Fraud review, ticket 77');

  // The customer is shut out, with a reason and no way to pay it away.
  await customer.goto('/dashboard');
  await expect(customer.getByTestId('suspended')).toContainText('This account is suspended');
  await expect(customer.getByRole('button', { name: 'Update card and pay' })).toHaveCount(0);

  // Restored: back in.
  await operator.getByRole('button', { name: 'Restore' }).click();
  await operator.getByRole('dialog').getByRole('button', { name: 'Restore customer' }).click();
  await expect(operator.getByTestId('suspension')).toHaveCount(0);
  await customer.goto('/dashboard');
  await expect(customer.getByTestId('suspended')).toHaveCount(0);
  await expect(customer.getByTestId('plan-banner')).toContainText('Free trial');

  // The operators' log has both, and the customer's own audit trail says "Platform support", not who.
  await operator.goto('/platform/activity');
  await expect(operator.getByTestId('activity')).toContainText('Suspended Suspendable Ltd: Fraud review, ticket 77');
  await expect(operator.getByTestId('activity')).toContainText('Restored Suspendable Ltd');
  const owner = await customer.evaluate(() => localStorage.getItem('pms.token'));
  const audit = await (await request.get(`${API_URL}/audit`, { headers: { Accept: 'application/json', Authorization: `Bearer ${owner}` } })).json();
  const entries: string[] = audit.data.map((e: { summary: string }) => e.summary);
  expect(entries.some((s) => s.startsWith('Platform support: Suspended'))).toBe(true);
  expect(entries.join('\n')).not.toContain('Ola Operator');

  await operator.context().close();
  await customer.context().close();
});

test('extending a trial changes what the customer sees', async ({ browser, request }) => {
  const customer = await customerPage(browser, 'Longer Trial Ltd');
  await expect(customer.getByTestId('plan-banner')).toContainText('14 days left');
  const operator = await openAs(browser, request, USERS.operator);

  await openCustomer(operator, 'Longer Trial Ltd');
  await operator.getByRole('button', { name: 'Extend trial' }).click();
  await operator.getByRole('dialog').getByPlaceholder('1 to 365').fill('10');
  await operator.getByRole('dialog').getByRole('button', { name: 'Extend trial' }).click();
  await expect(operator.getByTestId('business')).toContainText('24 days left');

  await customer.goto('/dashboard');
  await expect(customer.getByTestId('plan-banner')).toContainText('24 days left');

  await operator.context().close();
  await customer.context().close();
});

test('a customer\'s own superadmin cannot enter the console, and an operator cannot enter a customer\'s screens', async ({ browser, request }) => {
  const owner = await openAs(browser, request, USERS.superadmin);
  await owner.goto('/platform');
  await expect(owner).toHaveURL(/\/dashboard$/);
  const token = await tokenFor(request, USERS.superadmin);
  const refused = await request.get(`${API_URL}/platform/overview`, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  expect(refused.status()).toBe(403);

  const operator = await openAs(browser, request, USERS.operator);
  for (const path of ['/dashboard', '/properties', '/invoices', '/plan']) {
    await operator.goto(path);
    await expect(operator, path).toHaveURL(/\/platform$/);
  }

  await owner.context().close();
  await operator.context().close();
});
