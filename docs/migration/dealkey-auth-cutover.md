# DealKey Cloudflare Auth Cutover

Updated: 2026-12-01

## Cloudflare preview implementation — 2026-12-01

- Pinned Better Auth `1.7.29` and generated the D1/Kysely schema with its CLI; applied the reviewed schema only to isolated APAC preview D1 `dealkey-auth-preview` (`99a343f4-a237-4dec-9c61-4b05cb54f068`).
- The active Supabase Auth source and the full commerce D1 snapshot both contain six confirmed accounts. Compared a SHA-256 fingerprint over sorted `(UUID, normalized email)` pairs; the fingerprints matched. Copied only those six UUID/email/confirmation metadata records to `legacy_auth_users`. All six have `migrated_at=NULL`; Better Auth users, password hashes, and sessions remain at zero. No password or Supabase token was exported.
- The Cloudflare login candidate is implemented to verify an unmigrated user's password once against Supabase Auth using the publishable key, then require exact UUID + normalized email + confirmed-account match in `legacy_auth_users`. On success, Better Auth will create the local password hash, preserve that UUID, issue a D1 session, and return no Supabase token; later sign-ins use only the local credential. Login attempts are rate-limited to 12 per 60 seconds per Cloudflare IP; unsupported Better Auth routes fail closed.
- `AUTH_SECRET` and `SUPABASE_AUTH_PUBLISHABLE_KEY` are configured as encrypted preview Worker secrets; values are not stored in Git. Cloudflare build aliases remove the Supabase SDK from the Worker bundle; the one-time migration verifier calls the Supabase Auth HTTPS endpoint directly.
- Candidate commits `decc821`, `a3101e1`, and `1de1d1e` add D1-native sign-up and referral validation. The APAC commerce snapshot `dealkey-commerce` is bound only to the public customer preview Worker (`COMMERCE_DB`); signup, referral, and saved-address flows now use that binding. Customer profile/order/cart/checkout/payment and admin routes remain on their Supabase-backed adapters. The admin Worker and production Workers do not bind this snapshot.
- The customer preview also reads and writes the saved address book in `dealkey-commerce`. Page and server-action access require a Better Auth session; every query/update/delete is constrained by the authenticated user ID. Setting a default address clears the prior default and updates the selected row in one D1 batch. Unauthenticated `/account/addresses` requests redirect to `/login`; the live owner-scoped create/update/delete flow still needs an authenticated synthetic-account verification before this path is treated as complete.
- The customer preview cart quote now reads product options/prices and inventory from `dealkey-commerce`, public thumbnail paths from the catalog D1, and the configured shipping policy from the public settings view. It requires a Better Auth session and the same active-referral/operator price entitlement used by the catalog; users without it receive no prices. This only migrates quote calculation: cart persistence remains browser local storage, while order creation and payment still use the legacy Supabase path.
- A synthetic preview account completed referral validation (200), signup (200), session lookup (authenticated), and logout (200); a subsequent session lookup showed the session was revoked. The response contained no bearer token and set a Secure, HttpOnly Better Auth session cookie. Duplicate-email and invalid-referral submissions returned the same generic 400 response. The signup created one Better Auth user/account and one commerce `auth_users`, profile, referral relationship, and analytics event; all synthetic rows were deleted afterward. Aggregate counts returned to baseline (commerce identity 6, profiles 6, referral relationships 4, analytics events 470; Better Auth users/accounts/sessions 0).
- Local `pnpm check` passed all 44 tasks (lint, typecheck, tests, builds); Cloudflare dry-run passed with catalog, auth-preview, commerce snapshot, Assets, and analytics/login/signup rate-limit bindings. Candidate Worker version `da5402c4-d50d-441c-8251-3f8f0ea1606b` is deployed on workers.dev. A valid legacy user password has not been entered; JIT migration, legacy cookie/password hashing, and legacy account continuity are unverified.
- The worker host is public and the commerce D1 contains the copied account and business snapshot. Current public customer flows use it for referral validation, signup, session- and owner-scoped address management, and entitlement-gated cart quotes; do not add other user/order/admin queries until each has explicit session, owner, and role checks. Unauthenticated address access redirects to login; an unauthenticated quote request returned no lines or prices. Authenticated address CRUD and entitled price output still need synthetic-account end-to-end verification. `pnpm check` passed all 44 tasks, and candidate Worker version `c6f920dc-2daa-4948-8c52-773b31bca8e4` deployed successfully. This remains a candidate, not an app cutover. Production Vercel/Supabase, DNS, and production Worker bindings are unchanged. Keep both production services until complete customer and admin parity is verified.

## Current evidence

- The production Supabase project `uoqudjsmeqgdkijcltpp` is currently `ACTIVE_HEALTHY` in `ap-northeast-2`.
- The commerce D1 snapshot is bound only to the customer candidate Worker for the referral/signup paths above; it is not bound to the admin or production Worker. It contains six minimal Auth identity records and other copied business data, but no password hashes or provider credentials.
- The imported `auth_users` table is a minimal snapshot (`id`, `email`, confirmation timestamp, created/updated and last-sign-in timestamps). It is not directly interchangeable with Better Auth's complete user model or its `account` and `session` models.
- The web app currently supports email/password through Supabase Auth. No outbound email/reset provider is present in the Vercel environment-name inventory.
- Customer profile, address, referral and order records refer to the Supabase Auth UUID. Replacing those IDs would break ownership and history.

## Proposed credential continuity

Use a staged just-in-time credential migration so returning users can keep their existing password without importing password hashes:

1. Add Better Auth with D1 as the Cloudflare session and credential store. Generate its schema from a pinned package version into dedicated tables; preserve the imported `auth_users` snapshot and do not repurpose its columns. Keep the existing Supabase login as a temporary verifier only for accounts without a D1 credential.
2. On first login, verify the submitted email/password through the existing Supabase Auth password endpoint. Do not persist or log the returned Supabase tokens.
3. Before creating a local credential, require the verified Supabase user UUID and normalized email to match the imported D1 Auth metadata row. Seed the Better Auth user with that exact UUID so profiles, referrals, addresses and orders remain attached. Use a controlled mapping/credential-link operation for an existing Better Auth user rather than attempting a duplicate email signup.
4. Store the submitted password using Better Auth's password hashing and issue a D1-backed session. Subsequent logins use D1 only.
5. New signups use D1-native auth and create the identity/profile/referral rows. Current preview keeps Better Auth credentials/sessions in `dealkey-auth-preview` and commerce identity/profile/referral rows in `dealkey-commerce`; the commerce rows are one atomic D1 batch, while failure triggers a compensating deletion of the Better Auth user. This cross-database flow is not a single transaction; prove rollback behavior and choose a production topology before cutover. Admin/operator roles are copied only from trusted database records, never user metadata.
6. Retain the Supabase verifier until every active account has migrated and the legacy-login sunset is verified. Then remove its credentials and code path.

Better Auth documents direct D1 support, Cloudflare-compatible schema migrations, user ID generation controls and database hooks. The exact installed version and hook behavior must be checked when implementation begins; do not execute Better Auth schema migrations against the commerce snapshot until generated SQL has been reviewed against the existing snapshot and runtime constraints.

## Cutover gates

- Establish how operators/admins authenticate and prove that role mapping cannot be self-assigned.
- Implement and verify a D1 session reader shared by middleware, web routes and admin routes.
- Port each protected data query and write to D1, including owner checks and transactional order/payment invariants; auth alone is not a data cutover.
- Rate-limit login and referral-code checks. Keep password, upstream access/refresh tokens and service secrets out of logs and responses.
- Verify preserved UUIDs and relations against the imported snapshot, then exercise login, logout, session expiry, signup rollback, account linking and cross-user denial on isolated D1.
- Keep Vercel/Supabase production routes active until the complete customer and admin flows pass; do not bind the full D1 snapshot to production Workers until then.

This is a deployed preview candidate only. It is not permission to change production credentials, traffic, or data.
