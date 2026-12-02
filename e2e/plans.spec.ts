import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API_URL } from './env';
import { nav, openAs, signUp, USERS } from './helpers';

// Signing up uses the real Turnstile widget (Cloudflare's always-pass test keys), so these need to reach Cloudflare.

async function tokenOf(page: Page): Promise<string> {
  return page.evaluate(() => localStorage.getItem('pms.token') ?? '');
}

async function api(request: APIRequestContext, token: string, method: 'POST' | 'GET', path: string, data?: unknown) {
  return request.fetch(`${API_URL}${path}`, { method, data, headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
}

test('a customer already on a paid plan sees it on the Plan screen, and no trial banner', async ({ browser, request }) => {
  const page = await openAs(browser, request, USERS.superadmin);
  await page.goto('/plan');

  const current = page.getByTestId('current-plan');
  await expect(current).toContainText('Enterprise');
  await expect(current).toContainText('Active');
  await expect(page.getByTestId('plan-card')).toHaveCount(4);
  await expect(page.getByTestId('plan-banner')).toHaveCount(0);
  await expect(nav(page, 'Plan')).toBeVisible();

  await page.context().close();
});

test('a tenant has no Plan screen and cannot open it', async ({ browser, request }) => {
  const page = await openAs(browser, request, USERS.tenant);
  await page.goto('/portal');
  await expect(nav(page, 'Plan')).toHaveCount(0);

  await page.goto('/plan');
  await expect(page).toHaveURL(/\/portal$/);

  await page.context().close();
});

test('signing up opens a free trial; the plan can be changed, its unit cap holds, and modules follow it', async ({ page, request }) => {
  await signUp(page, 'Trial Properties Ltd');

  // A new customer starts on a 14-day trial of Growth, with nothing in it yet.
  await expect(page.getByTestId('plan-banner')).toContainText('Free trial: 14 days left on the Growth plan · 0 of 50 units.');

  // Choose Starter (10 units, no Reports) on the Plan screen.
  await page.getByRole('link', { name: 'See plans' }).click();
  await expect(page.getByTestId('current-plan')).toContainText('Growth');
  await page.getByRole('button', { name: 'Choose Starter' }).click();
  await expect(page.getByTestId('plan-banner')).toContainText('on the Starter plan · 0 of 10 units');
  await expect(page.getByTestId('current-plan')).toContainText('Starter');

  // Modules the plan lacks cannot be switched on.
  await page.goto('/modules');
  const reports = page.getByRole('switch', { name: 'Reports & analytics module' });
  await expect(reports).toBeDisabled();
  await expect(page.getByTestId('module-card').filter({ has: reports })).toContainText('Not in your plan — it comes with Growth.');

  // The cap: ten units fit, the eleventh is refused with the reason.
  const token = await tokenOf(page);
  const property = await api(request, token, 'POST', '/properties', { name: 'Cap Court', type: 'residential', address: '1 Road', city: 'Lagos', state: 'Lagos', country: 'Nigeria' });
  expect(property.status()).toBe(201);
  const propertyId = (await property.json()).data.id;
  const building = await api(request, token, 'POST', '/buildings', { propertyId, name: 'Block A', code: 'A', floors: 2 });
  expect(building.status()).toBe(201);
  const buildingId = (await building.json()).data.id;

  for (let i = 1; i <= 10; i++) {
    const unit = await api(request, token, 'POST', '/units', { propertyId, buildingId, code: `U${i}`, type: '1-Bedroom', status: 'available', rent: 100000 });
    expect(unit.status(), `unit ${i}`).toBe(201);
  }
  const eleventh = await api(request, token, 'POST', '/units', { propertyId, buildingId, code: 'U11', type: '1-Bedroom', status: 'available', rent: 100000 });
  expect(eleventh.status()).toBe(402);
  expect((await eleventh.json()).message).toBe('Your Starter plan allows 10 units and you have 10. Upgrade your plan to add more.');

  // The banner now warns, and a plan with fewer units than you hold cannot be chosen.
  await page.goto('/plan');
  await expect(page.getByTestId('plan-banner')).toContainText('10 of 10 units');
  await page.getByRole('button', { name: 'Choose Growth' }).click();
  await expect(page.getByTestId('plan-banner')).toContainText('10 of 50 units');
});
