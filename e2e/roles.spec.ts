import { expect, test } from '@playwright/test';
import { nav, openAs, USERS } from './helpers';

test('each role gets its own menu', async ({ browser, request }) => {
  const finance = await openAs(browser, request, USERS.finance);
  await finance.goto('/dashboard');
  await expect(nav(finance, 'Payment Verification')).toBeVisible();
  await expect(nav(finance, 'Modules')).toHaveCount(0);

  const admin = await openAs(browser, request, USERS.superadmin);
  await admin.goto('/dashboard');
  await expect(nav(admin, 'Modules')).toBeVisible();

  const tenant = await openAs(browser, request, USERS.tenant);
  await tenant.goto('/portal');
  await expect(nav(tenant, 'Make a Payment')).toBeVisible();
  await expect(nav(tenant, 'Payment Verification')).toHaveCount(0);

  await Promise.all([finance, admin, tenant].map((p) => p.context().close()));
});

test('a tenant cannot open a staff screen by typing its address', async ({ browser, request }) => {
  const tenant = await openAs(browser, request, USERS.tenant);
  await tenant.goto('/payments/verification');
  await expect(tenant).toHaveURL(/\/portal$/);
  await tenant.context().close();
});
