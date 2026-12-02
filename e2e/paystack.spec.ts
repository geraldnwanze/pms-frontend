import { expect, test } from '@playwright/test';
import { addInvoiceFor, openAs, paystackCalls, restoreDemoPaystack, signUp, USERS } from './helpers';

// Each customer collects rent into its own Paystack account. The "Paystack" here is a local stand-in; it records which secret key each
// request used, which is how these tests can see that a customer's rent went with that customer's key and nobody else's.

const NEW = { publicKey: 'pk_test_e2enewcustomerkey1', secretKey: 'sk_test_e2enewcustomerkey1' };

test.beforeEach(async ({ request }) => {
  await request.post('http://localhost:8099/__reset');
});

// Whatever a test did to the demo customer's account, the next one finds it as the seed left it.
test.afterEach(() => restoreDemoPaystack());

test('a customer connects its own Paystack account and its tenants then pay into that account', async ({ browser, request }) => {
  const owner = await openAs(browser, request, USERS.superadmin);
  await owner.goto('/integrations');

  const panel = owner.getByTestId('paystack-connection');
  await expect(panel).toContainText('Connected');
  await expect(panel).toContainText('Test mode');
  await expect(owner.getByLabel('Webhook address')).toHaveValue(/\/api\/v1\/webhooks\/paystack\/[A-Za-z0-9]{40}$/);

  // Replace the keys with the customer's own.
  await owner.getByRole('button', { name: 'Replace keys' }).click();
  await owner.getByPlaceholder('pk_live_…').fill(NEW.publicKey);
  await owner.getByPlaceholder('sk_live_…').fill(NEW.secretKey);
  await owner.getByRole('button', { name: 'Replace keys' }).last().click();
  await expect(owner.getByTestId('secret-hint')).toHaveText('sk_test_••••key1');
  await expect(owner.getByTestId('public-key')).toHaveText(NEW.publicKey);
  await expect(panel.locator('input[type=password]')).toHaveCount(0);                  // the secret is not on the page any more
  expect(await owner.content()).not.toContain(NEW.secretKey);
  await request.post('http://localhost:8099/__reset');                                // forget the check made while connecting

  // A tenant pays an invoice online.
  const invoiceId = addInvoiceFor(USERS.payingTenant);
  const tenant = await openAs(browser, request, USERS.payingTenant);
  await tenant.goto(`/portal/bills/${invoiceId}`);
  await tenant.getByRole('button', { name: 'Pay', exact: true }).click();
  await tenant.getByRole('dialog').getByRole('button', { name: /^Pay ₦/ }).click();      // → the fake hosted checkout → back to the callback
  await expect(tenant.getByText('Payment successful')).toBeVisible();

  // Every request that moved that rent used the customer's own key: not the original one, and never the platform's.
  const calls = await paystackCalls(request);
  const money = calls.filter((c) => ['/transaction/initialize', '/transaction/verify'].includes(c.path));
  expect(money.length).toBeGreaterThanOrEqual(2);
  for (const call of money) expect(call.auth, call.path).toBe(`Bearer ${NEW.secretKey}`);

  await owner.context().close();
  await tenant.context().close();
});

test('a key Paystack does not accept is refused with the reason, and nothing changes', async ({ browser, request }) => {
  const owner = await openAs(browser, request, USERS.superadmin);
  await owner.goto('/integrations');
  const before = await owner.getByTestId('secret-hint').textContent();

  await owner.getByRole('button', { name: 'Replace keys' }).click();
  await owner.getByPlaceholder('pk_live_…').fill('pk_test_e2ebadpublickey1');
  await owner.getByPlaceholder('sk_live_…').fill('sk_test_e2ebadsecretkey1');
  await owner.getByRole('button', { name: 'Replace keys' }).last().click();

  await expect(owner.getByText('Paystack did not accept that secret key.')).toBeVisible();
  await expect(owner.getByPlaceholder('sk_live_…')).toHaveValue('');                    // emptied, not echoed
  await owner.getByRole('button', { name: 'Cancel' }).click();
  await expect(owner.getByTestId('secret-hint')).toHaveText(before ?? '');

  await owner.getByRole('button', { name: 'Replace keys' }).click();
  await owner.getByPlaceholder('pk_live_…').fill('pk_live_abcdefgh1234');
  await owner.getByPlaceholder('sk_live_…').fill('sk_test_abcdefgh5678');                // one live, one test
  await owner.getByRole('button', { name: 'Replace keys' }).last().click();
  await expect(owner.getByText(/both be live keys, or both be test keys/)).toBeVisible();

  await owner.context().close();
});

test('a new customer starts with no Paystack account and is asked for one; the platform\'s is never lent to it', async ({ page }) => {
  await signUp(page, 'No Keys Yet Ltd');
  await page.goto('/integrations');

  const panel = page.getByTestId('paystack-connection');
  await expect(panel).toContainText('Not connected');
  await expect(page.getByPlaceholder('sk_live_…')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Connect Paystack/ })).toBeVisible();
});

test('only the account\'s superadmin gets the connect controls and the webhook address', async ({ browser, request }) => {
  const admin = await openAs(browser, request, USERS.admin);
  await admin.goto('/integrations');

  await expect(admin.getByTestId('paystack-connection')).toContainText('Connected');
  await expect(admin.getByLabel('Webhook address')).toHaveCount(0);
  await expect(admin.getByRole('button', { name: /Replace keys|Disconnect|Connect Paystack/ })).toHaveCount(0);

  await admin.context().close();
});
