import { expect, test, type APIRequestContext } from '@playwright/test';
import { API_URL } from './env';
import { artisan, openAs, tokenFor, USERS } from './helpers';

// Service charges end to end, in a real browser: a manager sets a charge up and previews it, the daily run raises the invoice,
// and the tenant sees it. The demo property's tenant is billed; the invoice is cancelled and the charge switched off afterwards,
// so nothing else in the run sees a new bill.

const headers = (token: string) => ({ Accept: 'application/json', Authorization: `Bearer ${token}` });

/** Cancel every invoice a charge raised (on every unit of the property) and switch the charge off, so nothing else in the run sees a new bill. */
async function tidy(request: APIRequestContext, chargeName: string) {
  const token = await tokenFor(request, USERS.admin);
  const charges = (await (await request.get(`${API_URL}/levy-charges`, { headers: headers(token), params: { per_page: 100 } })).json()).data as { id: string; name: string }[];
  const ids = charges.filter((c) => c.name === chargeName).map((c) => c.id);
  const invoices = (await (await request.get(`${API_URL}/bootstrap`, { headers: headers(token) })).json()).data.invoices as { id: string; chargeId: string | null; status: string }[];
  for (const inv of invoices.filter((i) => i.chargeId && ids.includes(i.chargeId) && i.status !== 'cancelled')) {
    expect((await request.post(`${API_URL}/invoices/${inv.id}/cancel`, { headers: headers(token) })).ok()).toBeTruthy();
  }
  for (const id of ids) expect((await request.put(`${API_URL}/levy-charges/${id}`, { headers: headers(token), data: { active: false } })).ok()).toBeTruthy();
}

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

  // Tidy up: nothing else in the run should see a new bill.
  await tidy(request, 'E2E estate dues');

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

test('an overdue levy shows in the arrears, its statement opens, and a demand notice reaches the tenant', async ({ browser, request }) => {
  const adminToken = await tokenFor(request, USERS.admin);
  const tenantToken = await tokenFor(request, USERS.tenant);
  const mine = (await (await request.get(`${API_URL}/bootstrap`, { headers: headers(tenantToken) })).json()).data as { leases: { propertyId: string; unitId: string }[]; units: { id: string; code: string }[] };
  const unitCode = mine.units.find((u) => u.id === mine.leases[0].unitId)!.code;      // the tenant's own unit (names are not unique in the demo data)

  // A charge on the tenant's property, raised by the daily run, then made forty days late.
  const made = await request.post(`${API_URL}/levy-charges`, {
    headers: headers(adminToken),
    data: { propertyId: mine.leases[0].propertyId, name: 'E2E arrears dues', basis: 'flat', amount: 1_200_000, cycle: 'monthly', startDate: new Date().toISOString().slice(0, 10) },
  });
  expect(made.ok(), `charge: ${made.status()}`).toBeTruthy();
  const chargeId = (await made.json()).data.id as string;
  artisan('pms:generate-levies');
  artisan('tinker', '--execute', `App\\Models\\Invoice::withoutGlobalScopes()->where('chargeId', '${chargeId}')->update(['dueDate' => now()->subDays(40)->toDateString()]);`);

  const admin = await openAs(browser, request, USERS.admin);
  await admin.goto('/levies');
  await admin.getByRole('button', { name: 'Arrears', exact: true }).click();
  const row = admin.getByTestId('arrears-row').filter({ has: admin.getByText(unitCode, { exact: true }) });      // this tenant's unit, among the property's
  await expect(row).toContainText('₦100,000');                                      // one month's share, overdue
  await expect(row).toContainText('40 days');
  await expect(row).toContainText('31–60 days late');
  await expect(row).toContainText('None sent');

  // The statement for the unit.
  await row.getByRole('button', { name: 'Statement' }).click();
  const statement = admin.getByRole('dialog');
  await expect(statement.getByTestId('statement-invoice').filter({ hasText: 'E2E arrears dues' })).toContainText('40 days late');
  await statement.getByRole('button', { name: 'Close' }).last().click();

  // A demand notice for it: sent once, and the second try the same week says so.
  await row.getByRole('checkbox').check();
  await admin.getByRole('button', { name: /Send demand notice/ }).click();
  await expect(admin.getByTestId('outcome-summary')).toContainText('1 sent');
  await admin.getByRole('button', { name: 'Done' }).click();
  await expect(admin.getByTestId('notice-row').first()).toContainText('₦100,000');
  await expect(row).not.toContainText('None sent');

  const told = (await (await request.get(`${API_URL}/notifications`, { headers: headers(tenantToken), params: { per_page: 100 } })).json()).data as { title: string; body: string }[];
  expect(told.some((n) => n.title.startsWith('Demand notice') && n.body.includes('₦100,000 is overdue')), JSON.stringify(told.slice(0, 5))).toBe(true);

  await row.getByRole('checkbox').check();
  await admin.getByRole('button', { name: /Send demand notice/ }).click();
  await expect(admin.getByTestId('outcome')).toContainText('already sent this week');
  await admin.getByRole('button', { name: 'Done' }).click();

  await tidy(request, 'E2E arrears dues');

  await admin.context().close();
});
