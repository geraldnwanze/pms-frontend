import { expect, test, type Page } from '@playwright/test';
import { API_URL } from './env';
import { artisan, backdate, fakePaystack, paystackCalls, signUp } from './helpers';

// The whole money loop in a real browser: sign up, pay at "Paystack" (a local stand-in, never a real provider), be charged each
// month, fail, be restricted, be suspended, pay, and be back. Only the fake Paystack and the real API and app are involved.

test.beforeEach(async ({ request }) => {
  await request.post('http://localhost:8099/__reset');
});

const token = (page: Page) => page.evaluate(() => localStorage.getItem('pms.token') ?? '');

/** Sign up and pay for a plan through the checkout; ends on the Plan screen. */
async function signUpAndSubscribe(page: Page, company: string, plan: 'Starter' | 'Growth' = 'Starter') {
  const email = await signUp(page, company);
  await page.goto('/plan');
  await page.getByRole('button', { name: `Subscribe to ${plan}` }).click();      // → the fake hosted checkout → back to the callback
  await expect(page.getByText('All set')).toBeVisible();
  await page.getByRole('button', { name: 'Back to your plan' }).click();
  await expect(page.getByTestId('current-plan')).toContainText('Active');
  return email;
}

test('paying for a plan at the checkout makes the account a paying one, with its card and history', async ({ page }) => {
  await signUp(page, 'Paying Co');
  await expect(page.getByTestId('plan-banner')).toContainText('Free trial');

  await page.goto('/plan');
  await page.getByRole('button', { name: 'Subscribe to Starter' }).click();
  await expect(page.getByText('All set')).toBeVisible();
  await page.getByRole('button', { name: 'Back to your plan' }).click();

  await expect(page.getByTestId('current-plan')).toContainText('Starter');
  await expect(page.getByTestId('current-plan')).toContainText('Active');
  await expect(page.getByTestId('subscription')).toContainText('Starter · ₦10,000 a month');
  await expect(page.getByTestId('subscription')).toContainText('Visa •••• 4081');
  await expect(page.getByTestId('billing-history')).toContainText('First month · Starter');
  await expect(page.getByTestId('plan-banner')).toHaveCount(0);               // a paying account with room to spare has nothing to be told
});

test('a failed renewal warns, then restricts, then suspends the account; paying brings everything back', async ({ page, request }) => {
  const email = await signUpAndSubscribe(page, 'Late Payers Ltd');
  const cardShown = async () => (await page.getByTestId('subscription').innerText()).match(/Card: (.+?) \(/)?.[1];
  const originalCard = await cardShown();
  expect(originalCard).toMatch(/•••• \d{4}/);
  const t = await token(page);
  const addUnit = async (code: string) => {
    const property = await request.fetch(`${API_URL}/properties`, { method: 'POST', headers: { Accept: 'application/json', Authorization: `Bearer ${t}` }, data: { name: `P ${code}`, type: 'residential', address: '1 Road', city: 'Lagos', state: 'Lagos', country: 'Nigeria' } });
    const propertyId = (await property.json()).data.id;
    const building = await request.fetch(`${API_URL}/buildings`, { method: 'POST', headers: { Accept: 'application/json', Authorization: `Bearer ${t}` }, data: { propertyId, name: 'B', code: 'B', floors: 1 } });
    return request.fetch(`${API_URL}/units`, { method: 'POST', headers: { Accept: 'application/json', Authorization: `Bearer ${t}` }, data: { propertyId, buildingId: (await building.json()).data.id, code, type: '1-Bedroom', status: 'available', rent: 1000 } });
  };

  // The month is up and the card is declined.
  await fakePaystack(request, { charge: 'declined' });
  backdate(email, 1);
  artisan('pms:bill-subscriptions');
  await page.goto('/dashboard');
  await expect(page.getByTestId('plan-banner')).toContainText('Your subscription payment failed');
  await page.goto('/plan');
  await expect(page.getByTestId('current-plan')).toContainText('Payment overdue');
  await expect(page.getByTestId('subscription')).toContainText('The last charge failed');
  expect((await addUnit('A1')).status()).toBe(201);                              // inside the grace window nothing is taken away

  // A week late: restricted, but still working.
  backdate(email, 8, { status: 'past_due', failedAttempts: 4 });
  artisan('pms:bill-subscriptions');
  await page.goto('/dashboard');
  await expect(page.getByTestId('plan-banner')).toContainText('overdue, so you cannot add units');
  const refused = await addUnit('A2');
  expect(refused.status()).toBe(402);
  expect((await refused.json()).message).toBe('Your subscription payment is overdue. Update your card to add more units.');

  // Two weeks late: suspended. The owner is told why and can pay from the same screen.
  backdate(email, 15, { status: 'past_due', failedAttempts: 4 });
  artisan('pms:bill-subscriptions');
  await page.goto('/dashboard');
  await expect(page.getByTestId('suspended')).toContainText('Your account is suspended');
  await expect(page.getByTestId('suspended-detail')).toContainText('Nothing has been deleted');

  await fakePaystack(request, { charge: 'success' });                             // the new card works
  await page.getByRole('button', { name: 'Update card and pay' }).click();        // → the fake checkout → back, verified, app reloads
  await expect(page.getByText('All set')).toBeVisible();

  await page.goto('/plan');
  await expect(page.getByTestId('current-plan')).toContainText('Active');
  await expect(page.getByTestId('subscription')).toBeVisible();
  expect(await cardShown()).not.toBe(originalCard);                               // the card was replaced
  await expect(page.getByTestId('plan-banner')).toHaveCount(0);
  expect((await addUnit('A3')).status()).toBe(201);                               // and everything works again
  const calls = await paystackCalls(request);
  expect(calls.some((c) => c.path === '/refund')).toBe(true);                     // the card check was refunded
});

test('an upgrade is charged in full at once; cancelling and resuming change nothing until the month ends', async ({ page, request }) => {
  await signUpAndSubscribe(page, 'Changing Co');

  // Upgrade Starter → Growth: the card is charged ₦30,000 now.
  await page.getByRole('button', { name: 'Upgrade to Growth' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('₦30,000');
  await expect(dialog).toContainText('not credited');
  await dialog.getByRole('button', { name: /Pay ₦30,000 and upgrade/ }).click();
  await expect(page.getByTestId('subscription')).toContainText('Growth · ₦30,000 a month');
  const charges = (await paystackCalls(request)).filter((c) => c.path === '/transaction/charge_authorization');
  expect(charges.map((c) => c.data.amount)).toEqual([3_000_000]);

  // A smaller plan waits for the renewal.
  await page.getByRole('button', { name: 'Switch to Starter at renewal' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Schedule the change' }).click();
  await expect(page.getByTestId('subscription')).toContainText('Changes to Starter');
  await expect(page.getByTestId('current-plan')).toContainText('Growth');

  // Cancel, then change our mind.
  await page.getByRole('button', { name: 'Cancel subscription' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel subscription' }).click();
  await expect(page.getByTestId('subscription')).toContainText('you will not be charged again');
  await page.getByRole('button', { name: 'Keep my subscription' }).click();
  await expect(page.getByTestId('subscription')).toContainText('Next charge');
});
