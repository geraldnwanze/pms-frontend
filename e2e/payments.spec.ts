import { expect, test } from '@playwright/test';
import { openAs, payableInvoice, USERS } from './helpers';

// A 1x1 PNG standing in for a photographed bank receipt.
const RECEIPT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('a tenant uploads a receipt and finance approves it', async ({ browser, request }) => {
  const reference = `E2E-${Date.now()}`;
  const tenant = await openAs(browser, request, USERS.payingTenant);
  const invoice = await payableInvoice(request, USERS.payingTenant);
  await tenant.goto(`/portal/bills/${invoice.id}`);
  await tenant.getByRole('button', { name: 'Pay', exact: true }).click();

  const dialog = tenant.getByRole('dialog');
  await dialog.getByPlaceholder('Transaction reference').fill(reference);
  await dialog.locator('input[type=file]').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: RECEIPT });
  await expect(dialog.getByText('receipt.png')).toBeVisible();
  const saved = tenant.waitForResponse((r) => r.url().endsWith('/payments/submit') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Submit payment' }).click();
  expect((await saved).ok()).toBeTruthy();

  const finance = await openAs(browser, request, USERS.finance);
  await finance.goto('/payments/verification');
  // The innermost block holding both this reference and a Review button is this payment's card.
  const card = finance.locator('div').filter({ hasText: reference }).filter({ has: finance.getByRole('button', { name: 'Review' }) }).last();
  await expect(card).toContainText('receipt');
  await card.getByRole('button', { name: 'Review' }).click();
  await finance.getByRole('button', { name: 'Approve payment' }).click();
  const approved = finance.waitForResponse((r) => /\/payments\/[^/]+\/approve$/.test(r.url()) && r.request().method() === 'POST');
  await finance.getByRole('button', { name: 'Confirm approval' }).click();
  expect((await approved).ok()).toBeTruthy();

  // After a reload both sides read it back from the server.
  await finance.reload();
  await expect(finance.getByRole('heading', { name: 'Payment Verification' })).toBeVisible();
  await expect(finance.getByText(reference)).toHaveCount(0);

  await tenant.goto(`/portal/bills/${invoice.id}`);
  await expect(tenant.getByRole('listitem').filter({ hasText: 'Approved' }).first()).toBeVisible();

  await tenant.context().close();
  await finance.context().close();
});
