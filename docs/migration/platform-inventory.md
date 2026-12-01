# DealKey platform inventory for Cloudflare migration

Updated: 2026-12-01. This inventory includes a restricted local-only source export. No customer records or image bytes are checked into Git.

## 2026-12-01 Cloudflare auth preview update

DealKey now has a separate Better Auth 1.7.29 schema in APAC D1 `dealkey-auth-preview`. Six minimal confirmed-account identity rows were copied after SHA-256 equality of the active Supabase Auth and commerce-snapshot `(UUID, normalized email)` sets. The preview login path supports one-time legacy password verification followed by local D1 credentials/sessions, with no password/token export. Secret values are held only as Worker secrets. The feature and its new session reader are candidate-only; no valid user credential has been exercised and customer commerce/admin paths still depend on Vercel/Supabase. See [auth cutover notes](dealkey-auth-cutover.md).

## Hosting and app boundaries

| Component | Current | Cloudflare candidate | State |
|---|---|---|---|
| Customer storefront (`apps/web`) | Vercel `closed-commerce-web`, `dealkey.co.kr` | Separate Worker | Compatibility preview deployed; production is still Vercel |
| Admin (`apps/admin`) | Vercel `closed-commerce-admin`, `admin.dealkey.co.kr` | Separate Worker | Compatibility preview deployed; production is still Vercel |
| Shared business code | Turborepo packages for commerce, referrals, validation, payment, DB and types | Keep package boundaries; adapt server runtime as needed | No business logic cutover |
| Production DNS | DealKey domains currently point to Vercel | Cloudflare custom domains | `dealkey.co.kr` zone is not present in the authenticated Cloudflare account; no DNS change |

## Backend and data dependencies from source

| Capability | Current dependency | Data / security contract | Migration state |
|---|---|---|---|
| Identity and sessions | Supabase Auth; customer and operator/admin roles; `@supabase/ssr` cookies | `auth.users` IDs own profiles, addresses, orders and referral relationships; admin role gates privileged access | Still active; no new auth provider configured |
| Commerce database | Supabase Postgres project `uoqudjsmeqgdkijcltpp` (Seoul) | Product/catalog, options, images metadata, inventory, access rules, referrals/promotions, carts, orders/items, payments, shipments, refunds, commissions/settlements, audit, analytics, B2B leads | Still active; read-only full-column source/D1 parity audit passed, but the D1 snapshot is unbound and no application cutover occurred |
| Authorization | Postgres RLS and SQL helper/RPC functions | Owner-only and operator/admin access; role and referral checks; database constraints and transactions | Not reproduced in preview |
| Product image storage | Supabase Storage | Public product images plus admin upload/update flows and resized/WebP variants | 62 public objects copied and hash-verified in private R2; standalone read-only media Worker deployed. Candidate storefront/admin now build R2 media URLs from a Cloudflare binding, but their metadata/catalog/auth still depend on Supabase; upload/delete still use Supabase Storage |
| Payment | PayDataKR authentication payment, webhook/return verification and refund API | Real charge/refund records, exact order amount validation and idempotent order finalization | Production integration remains Vercel/Supabase; no test payment made |
| Address search | Juso API | Server-side API key | Existing production dependency; not configured in preview |
| Scheduled/order lifecycle | Database functions and application routes for inventory reserve/release and stale pending orders | Atomic stock reservation, idempotency, expiry and audit behavior | Not ported or production-tested |
| Observability/analytics | App analytics plus database events/audit rows | Must avoid leaking personal/payment payloads | Preview parity not established |

Source of schema inventory: `supabase/migrations/20260819000100_initial_schema.sql` and later migrations. Table names include `profiles`, `roles`, `addresses`, `products`, `product_options`, `product_images`, `inventory`, `product_access_rules`, `referral_campaigns`, `referral_codes`, `referral_relationships`, `promotion_codes`, `promotion_rules`, `carts`, `cart_items`, `orders`, `order_items`, `promotion_redemptions`, `payments`, `shipments`, `refunds`, `commissions`, `commission_settlements`, `admin_audit_logs`, `analytics_events`, and `b2b_leads`.

## Live data volume (2026-11-30, read-only aggregate queries)

The production Supabase project was `ACTIVE_HEALTHY` in Seoul at the 2026-11-30 inventory. Its initial exact `count(*)` baseline was 998 rows across 29 public tables, plus 6 `auth.users` records and 62 Storage objects totaling 223,780,622 bytes in the `product-images` bucket. Eight later analytics events were found during refresh. The restricted local export and image backup are described below.

| Table | Rows | Table | Rows | Table | Rows |
|---|---:|---|---:|---|---:|
| profiles | 6 | roles | 3 | addresses | 3 |
| products | 14 | product_options | 14 | product_images | 52 |
| inventory | 14 | product_access_rules | 0 | referral_campaigns | 0 |
| referral_codes | 3 | referral_relationships | 4 | promotion_codes | 2 |
| promotion_rules | 2 | carts | 0 | cart_items | 0 |
| orders | 78 | order_items | 111 | promotion_redemptions | 0 |
| payments | 5 | shipments | 1 | refunds | 0 |
| commissions | 5 | commission_settlements | 0 | admin_audit_logs | 208 |
| analytics_events | 456 | b2b_leads | 0 | store_settings | 1 |
| product_categories | 7 | home_banners | 9 | | |

The initial table-list API's catalog estimates showed zeros for populated tables; the explicit read-only aggregate query above is the authoritative initial baseline. A local-only backup was completed under `C:\dev\_private\closedshop-migration` with explicit ACLs limited to the local user, Administrators, and SYSTEM. It contains the initial 29 public table exports (998 rows), minimal Auth identity metadata for 6 users (no password hashes, provider tokens, or credentials), and all 62 public product images (223,780,622 bytes). Each table export and image has a SHA-256 entry in a private backup manifest; all image sizes matched the source Storage metadata. The backup directory is outside Git. A local consistency check found all 6 profile IDs in Auth, zero missing references across the checked foreign-key relationships, and zero payment-to-order amount mismatches. A subsequent read-only audit compared the refreshed 1,006-row source snapshot with D1 across all columns (type-normalized; timestamps at millisecond precision), with matching row counts/primary keys and no differing values. This validates snapshot data, not the runtime schema or production readiness.

## Preview evidence and boundaries

- 2026-12-01 unbound commerce snapshot schema follow-up: all 16 source unique constraints/indexes were read-only preflighted against D1 with zero duplicate groups, then applied through additive migration `0003_unique_constraints.sql`. Post-apply checks found 16 indexes and the same 1,016 total rows (1,010 public + 6 minimal Auth metadata). A second preflight found zero violations for the declared CHECK constraints and required fields. The dedicated `cloudflare/d1/runtime_migrations/0001_runtime_constraints.sql` migration was then applied to the still-unbound D1, enforcing 40 foreign-key edges, 79 CHECK rules, and source-required NOT NULL columns. Read-only post-checks found 1,016 rows, all 16 unique indexes, and zero rows from `PRAGMA foreign_key_check`. This advances D1 schema parity only; authentication/RLS, atomic application transactions, payment behavior, freshness reconciliation, and app cutover remain incomplete.

- 2026-12-01 freshness refresh: source Supabase and unbound D1 both contain 1,008 rows across the 29 public tables after an append-only import of two newer analytics events. All per-table counts match; the two imported rows were field-compared and seven mutable-table `updated_at` maxima match. The remaining 29-table full-column audit is still the 2026-12-01 prior snapshot audit; same-count field changes in tables without reliable update timestamps are not ruled out by this refresh.

- 2026-12-01 later analytics refresh: source and unbound full-commerce D1 both contain 470 `analytics_events`, latest at `2026-12-01 03:11:48.481939+00`. Two rows newer than the previously recorded watermark were imported append-only and all fields were matched on readback. The current public snapshot total is 1,010 rows across 29 tables, plus six minimal Auth metadata rows. This does not supersede the older full-column audit for unchanged rows; production remains on Vercel/Supabase.

- Customer and admin Workers are deployed as isolated `workers.dev` previews; neither has production bindings or secret values.
- 2026-12-01: Customer preview commit `f2d65d1` is deployed as Worker version `985567bd-c271-4664-ac7f-d862cd745cd7`. Its anonymous-only `/api/analytics` path writes to `dealkey-public-catalog`; a synthetic event returned HTTP 200, was read back with all expected fields, then deleted (zero remaining verification rows). User IDs are rejected/not accepted and event properties are bounded. Cloudflare's 120-per-minute per-IP rate-limit binding is configured, but load behavior was not tested. Historical/user-linked analytics remain in the separate full commerce snapshot; no user/auth/order tables are attached to the public Worker. Vercel/Supabase production, payments, DNS and the admin Worker are unchanged.
- Customer home, product listing, login, checkout, and admin login return 200. Admin product API returns 503 without app/Supabase environment; order API GET returns 405 because that route does not accept GET. These checks establish only preview reachability and fail-closed behavior.
- 2026-12-01 admin auth candidate follow-up: the dedicated `dealkey-admin-compatibility-preview` worker has Better Auth D1 session configuration and commerce-role gating, but only reachability and invalid synthetic login were exercised; no real admin identity/session exists in Better Auth. Legacy admin data APIs still return 503 in Cloudflare mode, so there is no usable admin dashboard/data migration yet. See [current checkpoint](../../HANDOFF.md#2026-12-01-migration-checkpoint).
- A limited secret-signature scan of built Worker bundles and static assets found no common OpenAI key, Supabase secret key, PEM private-key, or JWT-shaped matches. This is not a complete content or privacy audit.
- The preview does not prove authenticated sessions, RLS parity, order creation, stock locking, payment callbacks/refunds, image transformations, or data persistence.

## Required work before production cutover

1. Source export is complete and a local consistency check found no orphan references in the checked relations and no payment-to-order amount mismatches. The APAC D1 snapshot has matching row counts, primary-key sets, and normalized values for all 29 public tables (1,006 rows); see [the full parity audit](cloudflare-candidate-20261126.md#2026-12-01-full-snapshot-field-parity-audit). Auth metadata is minimal and excludes password hashes/provider credentials.
2. The unbound full D1 now enforces the mapped source unique, foreign-key, CHECK, and required-field constraints. Application transaction semantics, auth/RLS behavior, and app adapters are still not ported. The D1 snapshot is not bound to either app Worker. The separate media Worker serves the private APAC R2 bucket; 62/62 object HEAD requests currently succeed and source SHA-256 verification passed. The customer/admin candidate image URL resolver and origin binding now point at that Worker, but authenticated upload, update, delete, resize/WebP behavior and app-level data integration are still pending.
3. Build a nonproduction integration environment with synthetic accounts, products, inventory, and payment callbacks. Never attach the production PayDataKR key or production write credentials to the public compatibility previews.
4. Before cutover, reconcile the 1,006 public rows, 6 Auth identities, and 62 image objects, including orders, payments, refunds and commissions; compare constraints, totals, timestamps, IDs, and application-level behavior. Current row/field parity is documented above, but Auth credentials and runtime behavior are not migrated.
5. Validate webhooks, duplicate callbacks, refunds, stale-order expiry, stock contention, admin actions, restore procedure, and customer login on the candidate.
6. Confirm the Cloudflare account that owns the DealKey DNS zone, then cut over one app at a time with a tested rollback path.
7. Keep both Vercel projects and Supabase project until the production domains and all flows are verified and the agreed observation window has passed.
