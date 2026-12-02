import { expect, test } from '@playwright/test';

// These use the real Turnstile widget (with Cloudflare's always-pass test keys), so they need to reach Cloudflare.
const PASSWORD = 'password'; // the seeded demo password

async function fill(page: import('@playwright/test').Page, email: string, password: string) {
  await page.getByPlaceholder('you@company.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
}
const signIn = (page: import('@playwright/test').Page) => page.getByRole('button', { name: 'Sign in', exact: true });
/** Wait for Turnstile to hand over a token (the button enables), then press it. */
async function submit(page: import('@playwright/test').Page) {
  await expect(signIn(page)).toBeEnabled();
  await signIn(page).click();
}

test('the Turnstile check passes and unlocks Sign in, with no script errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/login');
  await expect(page.getByTestId('captcha-box')).toBeVisible();
  await expect(signIn(page)).toBeEnabled();                 // only possible once Cloudflare handed the page a token

  expect(errors).toEqual([]);
});

test('a wrong password is refused, and the next attempt with the right one signs in', async ({ page }) => {
  await page.goto('/login');
  await fill(page, 'superadmin@test.com', 'not-the-password');
  await submit(page);
  await expect(page.getByText('These credentials do not match our records.')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);

  await fill(page, 'superadmin@test.com', PASSWORD);
  await submit(page);                                       // needs a fresh token: the first one was used up
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('a tenant lands in the tenant portal', async ({ page }) => {
  await page.goto('/login');
  await fill(page, 'tenant@test.com', PASSWORD);
  await submit(page);
  await expect(page).toHaveURL(/\/portal$/);
});

test('the server refuses a sign-in that skips the check', async ({ request }) => {
  const { API_URL } = await import('./env');
  const res = await request.post(`${API_URL}/auth/login`, {
    data: { email: 'superadmin@test.com', password: PASSWORD },
    headers: { Accept: 'application/json' },
  });
  expect(res.status()).toBe(422);
  expect((await res.json()).errors).toHaveProperty('captchaToken');
});

test('signed-out visitors are sent to sign in', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
});
