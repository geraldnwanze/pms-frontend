import { expect, test } from "@playwright/test";
import { API_URL } from "./env";
import { artisan, openAs, tokenFor, USERS } from "./helpers";

// A tenant invites a family member in the browser; the family member accepts, sees the tenant's bills, cannot set up auto-debit,
// and the tenant can take them out again. The family member's account is made directly (a verified address in the same customer).

test("a tenant invites family, who see the tenant’s bills but not the auto-debit setup, and can be removed", async ({
  browser,
  request,
}) => {
  const stamp = `${Date.now()}`.slice(-8);
  const email = `family.${stamp}@household.test`;
  const userId = `usr_family_${stamp}`;
  artisan(
    "tinker",
    "--execute",
    `
    $tenant = App\\Models\\User::withoutGlobalScopes()->findOrFail('${USERS.tenant}');
    App\\Models\\User::withoutGlobalScopes()->create([
        'id' => '${userId}', 'organizationId' => $tenant->organizationId, 'name' => 'Family Member', 'email' => '${email}', 'role' => 'user',
        'password' => 'unused-e2e-password', 'status' => 'active', 'avatarColor' => '#64748b', 'emailVerifiedAt' => now()->toIso8601String(),
    ]);
  `,
  );

  // The tenant invites them from My Household.
  const tenant = await openAs(browser, request, USERS.tenant);
  await tenant.goto("/portal/household");
  await tenant.getByRole("textbox", { name: "Email address" }).fill(email);
  await tenant
    .getByRole("combobox", { name: "Relationship" })
    .selectOption("sibling");
  await tenant.getByRole("button", { name: "Send invitation" }).click();
  const row = tenant.getByTestId("household-person").filter({ hasText: email });
  await expect(row).toContainText("Invited");
  await expect(row).toContainText("Sibling");

  // They accept it.
  const familyToken = await tokenFor(request, userId);
  const family = await openAs(browser, request, userId);
  await family.goto("/invitations");
  await expect(family.getByText("Household", { exact: true })).toBeVisible();
  await family.getByRole("button", { name: "Accept" }).click();

  // They now have the tenant's portal: the bills are there, the auto-debit card is not.
  await family.goto("/portal");
  await expect(family.getByText("Outstanding balance")).toBeVisible();
  await family.goto("/portal/pay");
  await expect(family.getByText(/auto-?debit/i)).toHaveCount(0);
  const setup = await request.post(`${API_URL}/auto-debit/setup`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${familyToken}`,
    },
  });
  expect(setup.status()).toBe(403);

  // The tenant sees them as joined, and removes them.
  await tenant.reload();
  await expect(row).toContainText("Joined");
  await tenant.getByRole("button", { name: `Remove ${email}` }).click();
  await tenant.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(
    tenant.getByTestId("household-person").filter({ hasText: email }),
  ).toHaveCount(0);

  const after = await request.get(`${API_URL}/bootstrap`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${familyToken}`,
    },
  });
  expect(((await after.json()).data.invoices as unknown[]).length).toBe(0);

  await tenant.context().close();
  await family.context().close();
});
