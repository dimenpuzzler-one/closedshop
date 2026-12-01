# DealKey Cloudflare Auth Cutover

Updated: 2026-12-01

## Current evidence

- The production Supabase project `uoqudjsmeqgdkijcltpp` is currently `ACTIVE_HEALTHY` in `ap-northeast-2`.
- The full commerce D1 snapshot is not bound to either public Worker. It contains minimal Auth identity metadata used to preserve references, but not password hashes or provider credentials.
- The imported `auth_users` table is a minimal snapshot (`id`, `email`, confirmation timestamp, created/updated and last-sign-in timestamps). It is not directly interchangeable with Better Auth's complete user model or its `account` and `session` models.
- The web app currently supports email/password through Supabase Auth. No outbound email/reset provider is present in the Vercel environment-name inventory.
- Customer profile, address, referral and order records refer to the Supabase Auth UUID. Replacing those IDs would break ownership and history.

## Proposed credential continuity

Use a staged just-in-time credential migration so returning users can keep their existing password without importing password hashes:

1. Add Better Auth with D1 as the Cloudflare session and credential store. Generate its schema from a pinned package version into dedicated tables; preserve the imported `auth_users` snapshot and do not repurpose its columns. Keep the existing Supabase login as a temporary verifier only for accounts without a D1 credential.
2. On first login, verify the submitted email/password through the existing Supabase Auth password endpoint. Do not persist or log the returned Supabase tokens.
3. Before creating a local credential, require the verified Supabase user UUID and normalized email to match the imported D1 Auth metadata row. Seed the Better Auth user with that exact UUID so profiles, referrals, addresses and orders remain attached. Use a controlled mapping/credential-link operation for an existing Better Auth user rather than attempting a duplicate email signup.
4. Store the submitted password using Better Auth's password hashing and issue a D1-backed session. Subsequent logins use D1 only.
5. New signups use D1-native auth and create the profile and referral attribution in one transaction. Admin/operator roles are copied only from trusted database records, never user metadata.
6. Retain the Supabase verifier until every active account has migrated and the legacy-login sunset is verified. Then remove its credentials and code path.

Better Auth documents direct D1 support, Cloudflare-compatible schema migrations, user ID generation controls and database hooks. The exact installed version and hook behavior must be checked when implementation begins; do not execute Better Auth schema migrations against the commerce snapshot until generated SQL has been reviewed against the existing snapshot and runtime constraints.

## Cutover gates

- Establish how operators/admins authenticate and prove that role mapping cannot be self-assigned.
- Implement and verify a D1 session reader shared by middleware, web routes and admin routes.
- Port each protected data query and write to D1, including owner checks and transactional order/payment invariants; auth alone is not a data cutover.
- Rate-limit login and referral-code checks. Keep password, upstream access/refresh tokens and service secrets out of logs and responses.
- Verify preserved UUIDs and relations against the imported snapshot, then exercise login, logout, session expiry, signup rollback, account linking and cross-user denial on isolated D1.
- Keep Vercel/Supabase production routes active until the complete customer and admin flows pass; only then bind the full D1 database to a Cloudflare Worker.

This is an implementation proposal, not a deployed auth flow or permission to change production credentials/data.
