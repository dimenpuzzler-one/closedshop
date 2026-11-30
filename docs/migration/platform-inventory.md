# DealKey platform inventory for Cloudflare migration

Updated: 2026-11-30. This is a source-code and deployment inventory; it does not inspect or export live customer data.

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
| Commerce database | Supabase Postgres project `uoqudjsmeqgdkijcltpp` (Seoul) | Product/catalog, options, images metadata, inventory, access rules, referrals/promotions, carts, orders/items, payments, shipments, refunds, commissions/settlements, audit, analytics, B2B leads | Still active; no live rows inspected or copied |
| Authorization | Postgres RLS and SQL helper/RPC functions | Owner-only and operator/admin access; role and referral checks; database constraints and transactions | Not reproduced in preview |
| Product image storage | Supabase Storage | Public product images plus admin upload/update flows and resized/WebP variants | Still active; no R2 target or copy |
| Payment | PayDataKR authentication payment, webhook/return verification and refund API | Real charge/refund records, exact order amount validation and idempotent order finalization | Production integration remains Vercel/Supabase; no test payment made |
| Address search | Juso API | Server-side API key | Existing production dependency; not configured in preview |
| Scheduled/order lifecycle | Database functions and application routes for inventory reserve/release and stale pending orders | Atomic stock reservation, idempotency, expiry and audit behavior | Not ported or production-tested |
| Observability/analytics | App analytics plus database events/audit rows | Must avoid leaking personal/payment payloads | Preview parity not established |

Source of schema inventory: `supabase/migrations/20260819000100_initial_schema.sql` and later migrations. Table names include `profiles`, `roles`, `addresses`, `products`, `product_options`, `product_images`, `inventory`, `product_access_rules`, `referral_campaigns`, `referral_codes`, `referral_relationships`, `promotion_codes`, `promotion_rules`, `carts`, `cart_items`, `orders`, `order_items`, `promotion_redemptions`, `payments`, `shipments`, `refunds`, `commissions`, `commission_settlements`, `admin_audit_logs`, `analytics_events`, and `b2b_leads`.

## Preview evidence and boundaries

- Customer and admin Workers are deployed as isolated `workers.dev` previews; neither has production bindings or secret values.
- Customer home, product listing, login, checkout, and admin login return 200. Admin product API returns 503 without app/Supabase environment; order API GET returns 405 because that route does not accept GET. These checks establish only preview reachability and fail-closed behavior.
- A limited secret-signature scan of built Worker bundles and static assets found no common OpenAI key, Supabase secret key, PEM private-key, or JWT-shaped matches. This is not a complete content or privacy audit.
- The preview does not prove authenticated sessions, RLS parity, order creation, stock locking, payment callbacks/refunds, image transformations, or data persistence.

## Required work before production cutover

1. Complete data classification and live row/storage counts without exposing customer/payment fields in logs; define local-only encrypted backup/export handling.
2. Select Cloudflare data/auth/storage components and implement equivalent owner/admin authorization, database constraints, idempotency, audit and atomic order/payment behavior.
3. Build a nonproduction integration environment with synthetic accounts, products, inventory, and payment callbacks. Never attach the production PayDataKR key or production write credentials to the public compatibility previews.
4. Reconcile all required records and image objects, including orders, payments, refunds and commissions; compare counts, foreign-key/orphan checks, totals, timestamps and IDs before cutover.
5. Validate webhooks, duplicate callbacks, refunds, stale-order expiry, stock contention, admin actions, restore procedure, and customer login on the candidate.
6. Confirm the Cloudflare account that owns the DealKey DNS zone, then cut over one app at a time with a tested rollback path.
7. Keep both Vercel projects and Supabase project until the production domains and all flows are verified and the agreed observation window has passed.
