# PMS Frontend (Next.js)

Property Management System — the React + Vite SPA ported to **Next.js 14 (App Router)**,
now backed by the [Laravel API](../../laravel/pms-backend).

The UI stays an optimistic client — every Redux reducer runs the business logic
locally and updates the store immediately — but it now talks to the Laravel
**v1 REST API** (`/api/v1`, Sanctum tokens, RBAC):

- **Auth screens** — `/login`, `/register`, `/forgot-password`,
  `/reset-password` (views in `src/views/`, shared `AuthShell` frame). Sign in
  with email + password. **Register takes no role** — you become a plain
  *Member* and see no property data. From there you either **create a property**
  (empty-dashboard CTA → you're its owner) or accept an **invitation**.
- **Invitations & team** — `/invitations` (accept/decline pending invites,
  shows your memberships); a **Team** tab on `PropertyDetail` lets an owner or
  manager invite by email + role and revoke members. `data.memberships` /
  `data.invitations` come from `/bootstrap`; thunks `acceptInvitation`,
  `declineInvitation`, `inviteMember`, `revokeMember` re-bootstrap after. The
  denormalised `user.role` (owner/manager/… or `user`) drives the sidebar nav
  and dashboard, and updates a beat after accepting/creating.
- The Sanctum token is stored in `localStorage['pms.token']` and sent as
  `Authorization: Bearer` by `src/lib/api.ts`. The demo role-picker stays as a
  collapsible "Demo accounts" panel on `/login` (admin + the two owners).
- **On load** — `bootstrap()` fetches `GET /api/v1/bootstrap`, one request that
  returns every collection the signed-in role may see (RBAC-scoped), keyed like
  the Redux `data` slice, and hydrates it via `dataActions.hydrateAll`. The
  in-browser `generateSeed()` now only produces the backend's seed file.
- **On every mutation** — `src/store/apiMiddleware.ts` maps the dispatched
  `data/*` action to the matching v1 request (REST for CRUD, e.g.
  `POST /api/v1/maintenance`; dedicated routes for workflow, e.g.
  `POST /api/v1/payments/{id}/approve`). The reducer's optimistic update stays
  on screen; a short debounce later `bootstrap()` re-runs so the store converges
  on server truth (generated ids, recomputed invoice status, cascades, audit,
  notifications). A failed write re-bootstraps immediately to roll back; a `401`
  signs the user out.

Client-generated ids/codes are sent with creates and honoured by the API, so
the optimistic record and the persisted one match.

## Run

```bash
npm install
cp .env.local.example .env.local   # NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1
npm run dev -- --port 3020         # http://localhost:3020  (CORS allows 3000 & 3020)
```

Start the [backend](../../laravel/pms-backend) first (`php artisan serve`).

```bash
npm run build && npm run start   # production
npm run typecheck                # tsc --noEmit
npm run dump:seed                # regenerate the backend's database/data/seed-data.json
```

## How the conversion is structured

- **Routing** moved from `react-router-dom` to the App Router. Routes live in
  `src/app`; every shared page component lives in `src/views` (renamed from `pages/`
  so Next does not treat it as the legacy Pages Router).
  - `src/app/(app)/layout.tsx` — `RequireAuth` + the `AppLayout` shell (sidebar/topbar).
  - `src/app/(app)/(staff)/` — all staff routes, guarded by `RequireRole` (staff roles).
  - `src/app/(app)/(tenant)/portal/**` — tenant portal, guarded to the `tenant` role.
  - `src/app/login`, `src/app/(app)/settings`, dynamic routes like
    `properties/[id]`, `invoices/[id]`, `maintenance/[id]`, etc.
- **Compatibility shim** — `src/lib/router.tsx` re-implements the small slice of the
  react-router API the app used (`useNavigate`, `useParams`, `useLocation`, `Link`,
  `NavLink`) on top of `next/navigation` + `next/link`, so component call sites were
  left unchanged; only the import source moved.
- **Client boundary** — page and component modules carry `'use client'`. The Redux
  Provider and theme wiring (the old `main.tsx`) live in `src/app/providers.tsx`; a
  small inline script in `src/app/layout.tsx` applies the light/dark class before
  hydration to avoid a theme flash.
- **Guards** — `src/components/auth/guards.tsx` (`RequireAuth`, `RequireRole`,
  `LoginGate`, `HomeRedirect`) replace the `<RequireAuth>`/`<RequireRole>` route
  wrappers from the Vite `App.tsx`.

Everything else — `store/`, `components/`, `config/`, `lib/`, `data/`, `types/`,
`index.css`, Tailwind config — carried over unchanged.

## Modules

A superadmin switches platform modules on and off (see the backend README, "Modules and the superadmin"). The server sends the
current states in the bootstrap as `data.modules`; the app hides what is off, and the server is what refuses.

- **Config:** `src/config/modules.ts` — the `ModuleKey` list, `isModuleOn` (a module counts as on until the states have loaded), and
  `moduleForPath`, which says which module a screen belongs to by path prefix. The menu (`navForRole` in `src/config/nav.ts`) and the
  route guard both use it, so a screen is hidden and blocked from one place. A core screen has no entry.
- **Guard:** `RequireModule` (in `src/components/auth/guards.tsx`) wraps the staff and tenant layouts: a page of a module that is off
  shows "This module is turned off" instead (with a link to `/modules` for a superadmin).
- **Inside screens:** anything that belongs to a module but sits on another module's screen checks `selectModuleOn('<key>')` itself
  (the terminate-lease dialog, the auto-debit cards, the payout controls, the Remind buttons, the dashboard tiles, the portal home).
- **Staying current:** a request refused because its module is off makes the app reload (`moduleTurnedOff`), and the app also
  re-checks the module list when the browser tab regains focus, at most every 30 seconds (`useModuleSync`).
- **Modules screen:** `/modules`, superadmin only (`src/views/Modules.tsx`).

To add a module: add its key to `ModuleKey` and its screens to `PATH_MODULES` in `src/config/modules.ts`, then hide whatever else
it owns inside other screens with `selectModuleOn`. `src/config/modules.test.ts` covers the path map and the menu.

## Customer accounts (organizations)

The API hosts many customers. **Create account** asks for a company or portfolio name and opens an organization with that person as its superadmin; the
name can be left blank only by someone registering with an email address that has been invited to a team (they join that organization). The signed-in user's
`organizationId` names their live-notification channels (`notifications.org.{id}.role.{role}` and `.all`), so one customer never hears another's alerts.
Everything else the app shows is already limited to the user's own organization by the API.

## Plans and the trial

Administrators see a banner while their account is on a free trial (days left, units used), when the trial has ended, or when they are close to their unit
cap, and a **Plan** screen (`/plan`) listing the plans with their caps, prices and included modules. The superadmin can choose a plan while the trial runs
(nothing is charged yet); afterwards changing plan is a billing matter. Adding a unit past the cap is refused by the API (HTTP 402) and the app shows its reason.
The Modules screen marks a module the plan does not include and will not switch it on. All of this comes from the API (`data.plan` in the bootstrap, `GET /billing`);
prices and caps are not in this app.

The owner pays on the Plan screen: **Subscribe** sends them to Paystack's checkout and back to `/billing/callback`, which confirms the payment. A paying account
shows its card, next charge and billing history, and can upgrade (charged now), switch to a smaller plan at renewal, replace its card, or cancel and resume.
If payments fail the banner counts down (payment failed, then cannot add units, then suspended); a suspended account shows a screen explaining why, where the
owner can replace the card and pay (everyone else is told to ask the owner). The end-to-end tests run all of this against a local stand-in for Paystack
(`e2e/fake-paystack.mjs`), never a real provider.

## The customer's own Paystack account

On **Integrations** the account's superadmin connects their own Paystack account (public and secret key): tenants' rent is then paid straight into it, and the platform never
holds it. The secret key is typed once and never shown again (the server keeps it encrypted and only sends back a hint of its last four characters). The screen also shows
the webhook address to paste into Paystack, warns when the keys are test keys, and lets the owner replace or disconnect (which turns off saved cards, and says so first).
Administrators see whether an account is connected; nobody else sees the section. A customer with no account connected simply has no "Pay online" for its tenants.

## The platform console

Operators (people who run the service; made only with `php artisan pms:make-operator` on the backend) sign in on the normal form and land in `/platform`, which has its own menu and is the
only place they can go: Overview (customers by state, monthly revenue, collected, who is at risk, trials ending), Customers (search and filter; open one) and Activity (what operators have done).
A customer's page shows its business, never its data: plan and state, owners, whether Paystack is connected, counts, its subscription and billing history. From there an operator can suspend (a
private reason is required), restore, extend a trial or a paid period, or set a plan. Nobody who belongs to a customer, a superadmin included, can open it.

## "I'm not a robot" challenge

The sign-in, register, forgot-password and reset-password pages show Cloudflare's Turnstile widget when the server has it switched on (see the backend README,
"Bot protection"). The page learns whether it is on, and its public site key, from `GET /auth/captcha`, so there is nothing to configure here.

- `src/lib/captcha.ts` — reads that setting once per page load and loads Cloudflare's script on demand (a failed load can be retried).
- `src/hooks/useCaptcha.ts` + `src/components/auth/CaptchaBox.tsx` — the state (`ready`, `token`, `reset()`) and the widget. A form's submit button
  is disabled until the check is passed, the token is sent as `captchaToken`, and the widget is reset after any failed attempt because a token works once.
  If the server says it is on but has no site key, the form shows a message instead of a widget nobody can pass.
- Not on the demo one-click sign-in (a local-only shortcut), or on verify-email (it already needs an emailed token).


## End-to-end tests (Playwright)

The only tests that run the real app against the real API in a real browser.

```bash
npx playwright install chromium   # once per machine
npm run test:e2e
```

- The run starts its own API (port 8011) and a production build of this app (port 3021, in `.next-e2e/`), so dev servers can stay up.
- The API uses a throwaway SQLite database, `database/e2e.sqlite` in the backend, **rebuilt and seeded on every run**. Your dev database is never
  touched; the start script refuses to continue if Laravel is not pointed at that file (for example because the config is cached).
- The backend is looked for at `../../laravel/pms-backend`; set `PMS_BACKEND_DIR` if it lives elsewhere. PHP, its Composer packages and an `.env` are needed.
- Turnstile runs for real with Cloudflare's always-pass test keys, so the sign-in tests need internet access. Paystack and mail are switched off.
- Covered (`e2e/`): sign-in and the Turnstile check, role menus and screen access, a tenant's receipt through to finance approval, switching a
  module off and on, and an open tab catching up on focus. The focus event is raised by the test, because automated browsers don't raise it on a tab switch.
- Tests share the one database and run one at a time. After a failure, `npx playwright show-report` has screenshots and traces.
