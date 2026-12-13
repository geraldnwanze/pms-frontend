import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API_URL } from './env';
import { openAs, signUp, tokenFor, USERS } from './helpers';

// The two ends of a prepaid meter's life, in a real browser: running out of credit (and being told), and moving out (settling what is
// left, or what is owed). The move-out uses a brand-new account with its own unit, tenant and lease, so nothing else in the run is touched.

const headers = (token: string) => ({ Accept: 'application/json', Authorization: `Bearer ${token}` });
const call = (request: APIRequestContext, token: string, method: 'POST' | 'GET' | 'DELETE', path: string, data?: unknown) =>
  request.fetch(`${API_URL}${path}`, { method, data, headers: headers(token) });
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test('a tenant is told as the credit runs low and then out, and the manager can find the empty meters', async ({ browser, request }) => {
  const adminToken = await tokenFor(request, USERS.admin);
  const tenantToken = await tokenFor(request, USERS.tenant);
  const mine = (await (await request.get(`${API_URL}/bootstrap`, { headers: headers(tenantToken) })).json()).data as { leases: { propertyId: string; unitId: string }[] };
  const { propertyId, unitId } = mine.leases[0];

  const made = await call(request, adminToken, 'POST', '/meters', { propertyId, unitId, type: 'electricity', meterNumber: 'E2E-LOW', unitOfMeasure: 'kWh', currentReading: 1000, ratePerUnit: 60 });
  expect(made.ok(), `meter: ${made.status()}`).toBeTruthy();
  const meter = (await made.json()).data as { id: string };
  const read = (value: number, date: string) => call(request, adminToken, 'POST', `/meters/${meter.id}/readings`, { value, date });

  try {
    expect((await call(request, adminToken, 'POST', `/meters/${meter.id}/credit`, { amount: 40_000, method: 'cash' })).ok()).toBeTruthy();
    // 20 units a day for ten days: ₦18,000 used, ₦22,000 left, over two weeks' worth: fine.
    expect((await read(1100, day(-10))).ok()).toBeTruthy();
    expect((await read(1300, day(0))).ok()).toBeTruthy();

    const titles = async () => ((await (await request.get(`${API_URL}/notifications`, { headers: headers(tenantToken), params: { per_page: 100 } })).json()).data as { title: string; body: string }[])
      .filter((n) => n.body.includes('E2E-LOW') && n.title.includes('electricity credit'));    // this meter's own alerts, not anything else the account has been told
    expect(await titles()).toEqual([]);

    // ₦18,000 more is used at a faster rate: ₦4,000 left, a day or two: running low.
    expect((await read(1600, day(0))).ok()).toBeTruthy();
    const low = await titles();
    expect(low.map((n) => n.title)).toEqual(['Your electricity credit is running low']);
    expect(low[0].body).toContain('E2E-LOW');

    // Still low after another reading: nothing more is said.
    expect((await read(1650, day(0))).ok()).toBeTruthy();
    expect((await titles()).map((n) => n.title)).toEqual(['Your electricity credit is running low']);

    // Used past what is left: it has run out. A second reading while out says nothing more.
    expect((await read(1700, day(0))).ok()).toBeTruthy();
    expect((await read(1710, day(0))).ok()).toBeTruthy();
    expect((await titles()).map((n) => n.title).sort()).toEqual(['Your electricity credit has run out', 'Your electricity credit is running low']);

    // The manager's link from the alert opens the list already narrowed to the meters that are out.
    const admin = await openAs(browser, request, USERS.admin);
    await admin.goto('/utilities?credit=out');
    await expect(admin.getByRole('row').filter({ hasText: 'E2E-LOW' })).toContainText('Out of credit');
    await expect(admin.getByTestId('credit-filters').getByRole('button', { name: /Out of credit/ })).toBeVisible();
    await admin.context().close();

    // A top-up that makes it fine again clears it, so the next time it runs low is news again.
    expect((await call(request, adminToken, 'POST', `/meters/${meter.id}/credit`, { amount: 50_000, method: 'cash' })).ok()).toBeTruthy();
    const after = (await (await request.get(`${API_URL}/meters/${meter.id}`, { headers: headers(adminToken) })).json()).data as { creditState: string };
    expect(after.creditState).toBe('ok');
  } finally {
    await call(request, adminToken, 'DELETE', `/meters/${meter.id}`);
  }
});

/** A new customer with one occupied unit, its tenant and a running lease, and the token to act as that customer. */
async function newTenancy(page: Page, request: APIRequestContext) {
  await signUp(page, 'Moveout Estates');
  const token = await page.evaluate(() => localStorage.getItem('pms.token') ?? '');
  const me = (await (await call(request, token, 'GET', '/auth/me')).json()).data as { id: string };
  const post = async (path: string, data: unknown) => {
    const r = await call(request, token, 'POST', path, data);
    expect(r.status(), `${path}: ${await r.text()}`).toBe(201);
    return (await r.json()).data as { id: string };
  };

  const property = await post('/properties', { name: 'Moveout Court', type: 'residential', address: '1 Road', city: 'Lagos', state: 'Lagos', country: 'Nigeria' });
  const building = await post('/buildings', { propertyId: property.id, name: 'Block A', code: 'A', floors: 2 });
  const unit = await post('/units', { propertyId: property.id, buildingId: building.id, code: 'M1', type: '1-Bedroom', status: 'occupied', rent: 100_000 });
  const tenant = await post('/tenants', { name: 'Mo Vout', email: `mo.${Date.now()}@moveout.test`, phone: '08000000000', identityType: 'NIN', identityNumber: '12345678901', ownerId: me.id });
  const lease = await post('/leases', {
    propertyId: property.id, unitId: unit.id, tenantId: tenant.id, startDate: day(-30), endDate: day(335), rent: 1_200_000, billingCycle: 'annual', status: 'active', signed: true,
  });
  const meter = async (meterNumber: string, type: string, reading: number, rate: number, credit: number) => {
    const m = await post('/meters', { propertyId: property.id, unitId: unit.id, type, meterNumber, unitOfMeasure: 'kWh', currentReading: reading, ratePerUnit: rate });
    if (credit) expect((await call(request, token, 'POST', `/meters/${m.id}/credit`, { amount: credit, method: 'cash' })).ok()).toBeTruthy();
    return m;
  };

  return { token, lease, meter };
}

test('moving out: use past the credit is billed, credit left is given back, and the meter is left clean', async ({ page, request }) => {
  const { token, lease, meter } = await newTenancy(page, request);
  const short = await meter('PRE-SHORT', 'electricity', 100, 60, 300);          // ₦300 of credit, about to use ₦600
  const spare = await meter('PRE-SPARE', 'water', 50, 100, 10_000);             // ₦10,000 of credit, about to use ₦600

  await page.goto(`/leases/${lease.id}`);
  await page.getByRole('button', { name: /Terminate/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/PRE-SHORT/).fill('110');                             // 10 units × ₦60
  await dialog.getByLabel(/PRE-SPARE/).fill('56');                              // 6 units × ₦100

  const outcomes = dialog.getByTestId('closing-outcome');
  await expect(outcomes.nth(0)).toContainText('₦300 to bill');
  await expect(outcomes.nth(1)).toContainText('₦9,400 to give back');
  await expect(dialog.getByTestId('credit-left-summary')).toContainText('₦9,400');
  await dialog.getByRole('button', { name: 'Terminate & bill ₦300' }).click();

  // The lease page now settles up: nothing owing on the first meter, ₦9,400 to hand back on the second.
  const card = page.getByTestId('meter-settlement');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.getByTestId('settlement-row').filter({ hasText: 'PRE-SHORT' })).toContainText('Nothing left, nothing owing.');
  const spareRow = card.getByTestId('settlement-row').filter({ hasText: 'PRE-SPARE' });
  await expect(spareRow).toContainText('₦9,400 left');

  // The shortfall was invoiced to the tenant, and the first meter is back to nothing.
  const invoices = (await (await call(request, token, 'GET', '/bootstrap')).json()).data.invoices as { total: number; tenantId: string; lineItems: { meterId?: string }[] }[];
  const shortfall = invoices.filter((i) => i.lineItems.some((l) => l.meterId === short.id));
  expect(shortfall).toHaveLength(1);
  expect(shortfall[0].total).toBe(300);
  const balance = async (id: string) => ((await (await call(request, token, 'GET', `/meters/${id}`)).json()).data as { creditBalance: number }).creditBalance;
  expect(await balance(short.id)).toBe(0);
  expect(await balance(spare.id)).toBe(9_400);

  // Hand the rest back.
  await spareRow.getByRole('button', { name: 'Give back' }).click();
  const refund = page.getByRole('dialog');
  await expect(refund.getByLabel('Amount (₦)')).toHaveValue('9400');
  await refund.getByLabel('How it was paid back').selectOption('transfer');
  await refund.getByLabel('Reference (optional)').fill('TRF-MOVEOUT');
  await refund.getByRole('button', { name: 'Give credit back' }).click();

  await expect(card.getByTestId('settlement-row').filter({ hasText: 'PRE-SPARE' })).toContainText('Nothing left, nothing owing.', { timeout: 20_000 });
  expect(await balance(spare.id)).toBe(0);
  const history = (await (await call(request, token, 'GET', `/meters/${spare.id}/credit-history`)).json()).data as { kind: string; amount: number; reference: string | null }[];
  expect(history.find((e) => e.kind === 'refund')).toMatchObject({ amount: -9_400, reference: 'TRF-MOVEOUT' });
});
