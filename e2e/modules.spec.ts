import { expect, test } from '@playwright/test';
import { nav, openAs, setModule, USERS } from './helpers';

// Whatever happens in a test, leave every module it touched switched on.
test.afterEach(async ({ request }) => {
  await setModule(request, 'maintenance', true);
  await setModule(request, 'payouts', true);
});

test('switching a module off removes it for everyone, and back on restores it', async ({ browser, request }) => {
  const admin = await openAs(browser, request, USERS.superadmin);
  await admin.goto('/modules');
  const maintenance = admin.getByRole('switch', { name: 'Maintenance module' });
  await expect(maintenance).toHaveAttribute('aria-checked', 'true');
  await maintenance.click();
  // Payouts needs maintenance, so the app asks first.
  await admin.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click();
  await expect(maintenance).toHaveAttribute('aria-checked', 'false');
  await expect(admin.getByRole('switch', { name: 'Technician payouts module' })).toHaveAttribute('aria-checked', 'false');

  const tenant = await openAs(browser, request, USERS.tenant);
  await tenant.goto('/portal');
  await expect(nav(tenant, 'Make a Payment')).toBeVisible();
  await expect(nav(tenant, 'Maintenance')).toHaveCount(0);
  await tenant.goto('/portal/maintenance');
  await expect(tenant.getByTestId('module-off')).toBeVisible();

  await maintenance.click();
  await expect(maintenance).toHaveAttribute('aria-checked', 'true');
  await tenant.goto('/portal');
  await expect(nav(tenant, 'Maintenance')).toBeVisible();

  await admin.context().close();
  await tenant.context().close();
});

test('an open tab catches up when it comes back into focus', async ({ browser, request }) => {
  const tenant = await openAs(browser, request, USERS.tenant);
  await tenant.goto('/portal');
  await expect(nav(tenant, 'Maintenance')).toBeVisible();

  await setModule(request, 'maintenance', false, true);      // changed elsewhere while the tab sits open
  await expect(nav(tenant, 'Maintenance')).toBeVisible();    // nothing tells it yet (no live socket in this run)

  // The browser's own events are what the app listens for; automated browsers don't raise them on a tab switch, so raise one.
  await tenant.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(nav(tenant, 'Maintenance')).toHaveCount(0);

  await tenant.context().close();
});
