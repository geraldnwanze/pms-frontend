import { expect, test } from '@playwright/test';
import { API_URL } from './env';
import { artisan, openAs, tokenFor, USERS } from './helpers';

// Service charges end to end, in a real browser: a manager sets a charge up and previews it, the daily run raises the invoice,
// and the tenant sees it. The demo property's tenant is billed; the invoice is cancelled and the charge switched off afterwards,
// so nothing else in the run sees a new bill.

const headers = (token: string) => ({ Accept: 'application/json', Authorization: `Bearer ${token}` });

test('a manager sets up a service charge, previews it, and the tenant is billed by the daily run', async ({ browser, request }) => {
  // Which property the demo tenant rents in, as the tenant's own view of it.
  const tenantToken = await tokenFor(request, USERS.tenant);
  const mine = (await (await request.get(`${API_URL}/bootstrap`, { headers: headers(tenantToken) })).json()).data as { leases: { propertyId: string }[] };
  const propertyId = mine.leases[0].propertyId;

  const admin = await openAs(browser, request, USERS.admin);
  await admin.goto('/levies');
  await expect(admin.getByRole('heading', { name: 'Service charges' })).toBeVisible();

  // Add a yearly ₦1.2m charge billed monthly, on that property.
  await admin.getByRole('button', { name: /Add charge/ }).first().click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Property' }).selectOption(propertyId);
  await dialog.getByLabel('Name').fill('E2E estate dues');
  await dialog.getByLabel('Yearly amount per unit (₦)').fill('1200000');
  await dialog.getByRole('button', { name: 'Add charge' }).click();
  const row = admin.getByTestId('charge-row').filter({ hasText: 'E2E estate dues' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('₦1,200,000 a year per unit');

  // Looking at what it would bill bills nothing.
  await row.getByRole('button', { name: 'Preview E2E estate dues' }).click();
  await expect(admin.getByTestId('preview-totals')).toContainText('would be billed');
  await expect(admin.getByTestId('preview-row').filter({ hasText: '₦100,000' }).first()).toBeVisible();      // the leased unit, with its tenant
  await admin.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  const before = (await (await request.get(`${API_URL}/bootstrap`, { headers: headers(tenantToken) })).json()).data.invoices as { lineItems: { description: string }[] }[];
  expect(before.some((i) => i.lineItems.some((l) => l.description.includes('E2E estate dues')))).toBe(false);

  // The daily run raises the invoice, and the tenant sees it with its own line.
  artisan('pms:generate-levies');
  const after = (await (await request.get(`${API_URL}/bootstrap`, { headers: headers(tenantToken) })).json()).data.invoices as { id: string; total: number; lineItems: { description: string; type: string }[] }[];
  const levy = after.find((i) => i.lineItems.some((l) => l.description.includes('E2E estate dues')));
  expect(levy, 'the tenant was levied').toBeDefined();
  expect(levy!.total).toBe(100_000);
  expect(levy!.lineItems[0].type).toBe('levy');

  const tenant = await openAs(browser, request, USERS.tenant);
  await tenant.goto(`/portal/bills/${levy!.id}`);
  await expect(tenant.getByText('E2E estate dues').first()).toBeVisible();

  // A second run bills nobody twice.
  artisan('pms:generate-levies');
  const again = (await (await request.get(`${API_URL}/bootstrap`, { headers: headers(tenantToken) })).json()).data.invoices as { lineItems: { description: string }[] }[];
  expect(again.filter((i) => i.lineItems.some((l) => l.description.includes('E2E estate dues')))).toHaveLength(1);

  // Tidy up: switch the charge off, and cancel the invoice so no other test sees a new bill.
  await row.getByRole('button', { name: 'Switch off E2E estate dues' }).click();
  await expect(row).toContainText('Off');
  const cancel = await request.post(`${API_URL}/invoices/${levy!.id}/cancel`, { headers: headers(await tokenFor(request, USERS.admin)) });
  expect(cancel.ok(), `cancel: ${cancel.status()}`).toBeTruthy();

  await admin.context().close();
  await tenant.context().close();
});

test('a tenant has no service charges screen, and the unit form offers who pays', async ({ browser, request }) => {
  const tenant = await openAs(browser, request, USERS.tenant);
  await tenant.goto('/portal');
  await expect(tenant.getByRole('navigation').getByRole('link', { name: 'Service Charges' })).toHaveCount(0);
  await tenant.context().close();

  const admin = await openAs(browser, request, USERS.admin);
  await admin.goto('/units');
  await admin.getByRole('button', { name: /Add unit/ }).first().click();
  await expect(admin.getByRole('combobox', { name: 'Who pays this unit’s levies' })).toBeVisible();
  await admin.context().close();
});
