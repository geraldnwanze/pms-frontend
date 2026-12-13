import { expect, test } from '@playwright/test';
import { API_URL } from './env';
import { openAs, paystackCalls, tokenFor, USERS } from './helpers';

// Prepaid electricity end to end, in a real browser: a manager credits a meter and logs a reading, and the tenant sees what is
// left on it. The meter is made through the API (new meters are prepaid) and removed afterwards, so nothing else in the run sees it.

const headers = (token: string) => ({ Accept: 'application/json', Authorization: `Bearer ${token}` });

test('a manager credits a prepaid meter and reads it, and the tenant sees what is left', async ({ browser, request }) => {
  const adminToken = await tokenFor(request, USERS.admin);
  const tenantToken = await tokenFor(request, USERS.tenant);
  const mine = (await (await request.get(`${API_URL}/bootstrap`, { headers: headers(tenantToken) })).json()).data as { leases: { propertyId: string; unitId: string }[] };
  const { propertyId, unitId } = mine.leases[0];

  // A new meter is prepaid, with nothing on it, whatever the client says.
  const made = await request.post(`${API_URL}/meters`, {
    headers: headers(adminToken),
    data: { propertyId, unitId, type: 'electricity', meterNumber: 'E2E-PRE', unitOfMeasure: 'kWh', currentReading: 1000, ratePerUnit: 60 },
  });
  expect(made.ok(), `meter: ${made.status()}`).toBeTruthy();
  const meter = (await made.json()).data as { id: string; creditBalance: number };
  expect(meter.creditBalance).toBe(0);

  try {
    const admin = await openAs(browser, request, USERS.admin);
    await admin.goto('/utilities');
    await admin.getByPlaceholder('Search meters…').fill('E2E-PRE');
    const row = admin.getByRole('row').filter({ hasText: 'E2E-PRE' });
    await expect(row).toContainText('Out of credit');
    await row.click();

    const dialog = admin.getByRole('dialog');
    await expect(dialog.getByTestId('credit-left')).toContainText('No credit left');

    // ₦6,000 at ₦60 a unit is 100 kWh.
    await dialog.getByRole('button', { name: 'Add credit' }).click();
    const add = admin.getByRole('dialog').last();
    await add.getByLabel('Amount received (₦)').fill('6000');
    await add.getByLabel('How it was paid').selectOption('transfer');
    await add.getByLabel('Reference (optional)').fill('TRF-E2E');
    await expect(add.getByTestId('credit-after')).toContainText('₦6,000, about 100');
    await add.getByRole('button', { name: 'Add credit' }).click();
    await expect(dialog.getByTestId('credit-left')).toContainText('100 kWh left', { timeout: 20_000 });
    await expect(dialog.getByTestId('credit-row').first()).toContainText('TRF-E2E');

    // Ten units used: ₦600 comes off.
    await dialog.getByLabel('New reading (kWh)').fill('1010');
    await expect(dialog.getByTestId('reading-takes')).toContainText('₦600');
    await expect(dialog.getByTestId('reading-after')).toContainText('₦5,400');
    await dialog.getByRole('button', { name: 'Log reading' }).click();

    // Read it back from the server, not from this page.
    await expect.poll(async () => {
      const m = (await (await request.get(`${API_URL}/meters/${meter.id}`, { headers: headers(adminToken) })).json()).data as { creditBalance: number };
      return m.creditBalance;
    }, { timeout: 20_000 }).toBe(5400);

    // The tenant sees it, with the history.
    const tenant = await openAs(browser, request, USERS.tenant);
    await tenant.goto('/portal/utilities');
    const card = tenant.getByTestId('credit-left').filter({ hasText: '90 kWh left' });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(tenant.getByTestId('credit-total')).toContainText('₦');
    const history = tenant.getByTestId('credit-row');
    await expect(history.filter({ hasText: 'Used 10 kWh' })).toBeVisible();
    await expect(history.filter({ hasText: 'Top-up (bank transfer)' })).toBeVisible();

    // A tenant cannot credit their own meter.
    const forged = await request.post(`${API_URL}/meters/${meter.id}/credit`, { headers: headers(tenantToken), data: { amount: 5000, method: 'cash' } });
    expect(forged.status()).toBe(403);

    await admin.context().close();
    await tenant.context().close();
  } finally {
    await request.delete(`${API_URL}/meters/${meter.id}`, { headers: headers(adminToken) });
  }
});

test('a tenant tops up their own meter online and the credit is added when Paystack confirms', async ({ browser, request }) => {
  await request.post('http://localhost:8099/__reset');
  const adminToken = await tokenFor(request, USERS.admin);
  const tenantToken = await tokenFor(request, USERS.tenant);
  const mine = (await (await request.get(`${API_URL}/bootstrap`, { headers: headers(tenantToken) })).json()).data as { leases: { propertyId: string; unitId: string }[] };
  const { propertyId, unitId } = mine.leases[0];

  const made = await request.post(`${API_URL}/meters`, {
    headers: headers(adminToken),
    data: { propertyId, unitId, type: 'electricity', meterNumber: 'E2E-ONLINE', unitOfMeasure: 'kWh', currentReading: 500, ratePerUnit: 60 },
  });
  expect(made.ok(), `meter: ${made.status()}`).toBeTruthy();
  const meter = (await made.json()).data as { id: string };

  try {
    const tenant = await openAs(browser, request, USERS.tenant);
    await tenant.goto('/portal/utilities');
    // The demo unit's own meters carry credit too, so look at the card of the meter made for this test.
    const card = tenant.locator(`#meter-${meter.id}`);
    await expect(card.getByTestId('credit-left')).toContainText('No credit left');
    await expect(tenant.getByTestId('credit-howto')).toContainText('Top up online');

    // Pick ₦5,000 and pay: the fake checkout counts as paying, then sends the tenant back to the app.
    await card.getByTestId('topup-button').click();
    const dialog = tenant.getByRole('dialog');
    await dialog.getByTestId('topup-presets').getByRole('button', { name: '₦5,000' }).click();
    await expect(dialog.getByTestId('topup-buys')).toContainText('about 83.33 kWh');
    await dialog.getByRole('button', { name: 'Pay ₦5,000 with Paystack' }).click();

    await expect(tenant.getByText('Credit added')).toBeVisible({ timeout: 30_000 });
    await expect(tenant.getByText('₦5,000 was added to your meter, which now holds ₦5,000.')).toBeVisible();

    // Back on the meters page it shows what is left, and the history says it came in online.
    await tenant.getByRole('button', { name: 'Back to my meters' }).click();
    await expect(card.getByTestId('credit-left')).toContainText('83.33 kWh left', { timeout: 20_000 });
    await expect(card.getByTestId('credit-row').first()).toContainText('+₦5,000');

    // It went through the customer's own Paystack account, for the right meter and amount, and was credited once.
    const calls = await paystackCalls(request);
    const started = calls.find((c) => c.path === '/transaction/initialize');
    expect(started?.data).toMatchObject({ amount: 500_000, currency: 'NGN', metadata: { meterId: meter.id, meterNumber: 'E2E-ONLINE' } });
    const history = (await (await request.get(`${API_URL}/meters/${meter.id}/credit-history`, { headers: headers(adminToken) })).json()).data as { kind: string; method: string; amount: number }[];
    expect(history.filter((e) => e.kind === 'topup')).toEqual([expect.objectContaining({ method: 'online', amount: 5000 })]);

    // The payment shows in the tenant's history as meter credit, not as rent.
    await tenant.goto('/portal/payments');
    await expect(tenant.getByRole('row').filter({ hasText: 'Meter credit' }).first()).toContainText('₦5,000');

    // Going back to the checkout page again does not credit it twice.
    const verifyAgain = await request.post(`${API_URL}/payments/paystack/verify`, { headers: headers(tenantToken), data: { reference: started!.data.reference } });
    expect(verifyAgain.ok()).toBeTruthy();
    const after = (await (await request.get(`${API_URL}/meters/${meter.id}`, { headers: headers(adminToken) })).json()).data as { creditBalance: number };
    expect(after.creditBalance).toBe(5000);

    await tenant.context().close();
  } finally {
    await request.delete(`${API_URL}/meters/${meter.id}`, { headers: headers(adminToken) });
  }
});
