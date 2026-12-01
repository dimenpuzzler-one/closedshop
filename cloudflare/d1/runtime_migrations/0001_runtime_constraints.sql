-- Rebuild the unbound DealKey commerce snapshot with the source relationship and value constraints.
-- Run through `wrangler d1 migrations apply`; it captures a D1 backup and rolls back on failure.
-- The D1 remains unbound from customer/admin Workers after this migration.
PRAGMA defer_foreign_keys = ON;

DROP VIEW IF EXISTS public_store_products;
DROP VIEW IF EXISTS public_store_product_options;
DROP VIEW IF EXISTS public_store_product_images;
DROP VIEW IF EXISTS public_store_categories;
DROP VIEW IF EXISTS public_store_settings;
DROP VIEW IF EXISTS public_store_home_banners;

CREATE TABLE "__runtime_auth_users" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "email" TEXT,
  "email_confirmed_at" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT,
  "last_sign_in_at" TEXT
);

CREATE TABLE "__runtime_roles" (
  "role" TEXT NOT NULL PRIMARY KEY,
  "description" TEXT NOT NULL,
  CHECK (role IN ('customer', 'operator', 'admin'))
);

CREATE TABLE "__runtime_referral_campaigns" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "starts_at" TEXT,
  "ends_at" TEXT,
  "created_at" TEXT NOT NULL,
  CHECK (status IN ('draft', 'active', 'paused', 'ended'))
);

CREATE TABLE "__runtime_profiles" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "display_name" TEXT,
  "role" TEXT NOT NULL,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL,
  FOREIGN KEY ("id") REFERENCES "__runtime_auth_users"("id") ON DELETE CASCADE,
  CHECK (role IN ('customer', 'operator', 'admin'))
);

CREATE TABLE "__runtime_addresses" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "recipient_name" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "postal_code" TEXT NOT NULL,
  "address_line1" TEXT NOT NULL,
  "address_line2" TEXT,
  "delivery_message" TEXT,
  "is_default" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL,
  "jibun_address" TEXT,
  "building_name" TEXT,
  "sido" TEXT,
  "sigungu" TEXT,
  "eupmyeondong" TEXT,
  "adm_cd" TEXT,
  "road_name_code" TEXT,
  "building_management_no" TEXT,
  "updated_at" TEXT NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "__runtime_profiles"("id") ON DELETE CASCADE,
  CHECK (length(trim(label)) BETWEEN 1 AND 40),
  CHECK (length(trim(recipient_name)) BETWEEN 1 AND 80),
  CHECK (length(trim(phone)) BETWEEN 7 AND 30),
  CHECK (length(postal_code) = 5 AND postal_code NOT GLOB '*[^0-9]*'),
  CHECK (length(trim(address_line1)) BETWEEN 1 AND 200),
  CHECK (address_line2 IS NULL OR length(trim(address_line2)) BETWEEN 1 AND 200),
  CHECK (delivery_message IS NULL OR length(trim(delivery_message)) <= 200),
  CHECK (is_default IN (0, 1))
);

CREATE TABLE "__runtime_products" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "short_description" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "visibility" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "base_price" INTEGER NOT NULL,
  "supply_cost" INTEGER,
  "shipping_fee" INTEGER NOT NULL,
  "commissionable_rate" REAL,
  "starts_at" TEXT,
  "ends_at" TEXT,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "withdrawal_restriction" TEXT NOT NULL,
  "home_sort_order" INTEGER NOT NULL,
  "shipping_bundle_quantity" INTEGER NOT NULL,
  CHECK (visibility IN ('public', 'member', 'referral', 'hidden')),
  CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  CHECK (base_price >= 0),
  CHECK (supply_cost IS NULL OR supply_cost >= 0),
  CHECK (shipping_fee >= 0),
  CHECK (commissionable_rate IS NULL OR commissionable_rate >= 0),
  CHECK (home_sort_order >= 0),
  CHECK (shipping_bundle_quantity BETWEEN 1 AND 1000),
  CHECK (length(withdrawal_restriction) <= 500)
);

CREATE TABLE "__runtime_product_categories" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "sort_order" INTEGER NOT NULL,
  "is_active" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL,
  "parent_id" TEXT,
  FOREIGN KEY ("parent_id") REFERENCES "__runtime_product_categories"("id") ON DELETE RESTRICT,
  CHECK (is_active IN (0, 1)),
  CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE TABLE "__runtime_product_options" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "product_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "price" INTEGER NOT NULL,
  "sort_order" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL,
  FOREIGN KEY ("product_id") REFERENCES "__runtime_products"("id") ON DELETE CASCADE,
  CHECK (price >= 0)
);

CREATE TABLE "__runtime_product_images" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "product_id" TEXT NOT NULL,
  "storage_path" TEXT NOT NULL,
  "alt_text" TEXT NOT NULL,
  "sort_order" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL,
  "width" INTEGER,
  "role" TEXT NOT NULL,
  "height" INTEGER,
  "byte_size" INTEGER,
  "mime_type" TEXT,
  FOREIGN KEY ("product_id") REFERENCES "__runtime_products"("id") ON DELETE CASCADE,
  CHECK (role IN ('thumbnail', 'detail')),
  CHECK (width IS NULL OR width > 0),
  CHECK (height IS NULL OR height > 0),
  CHECK (byte_size IS NULL OR byte_size > 0)
);

CREATE TABLE "__runtime_inventory" (
  "product_id" TEXT NOT NULL PRIMARY KEY,
  "quantity" INTEGER NOT NULL,
  "reserved_quantity" INTEGER NOT NULL,
  "updated_at" TEXT NOT NULL,
  FOREIGN KEY ("product_id") REFERENCES "__runtime_products"("id") ON DELETE CASCADE,
  CHECK (quantity >= 0),
  CHECK (reserved_quantity >= 0 AND reserved_quantity <= quantity)
);

CREATE TABLE "__runtime_promotion_codes" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "starts_at" TEXT,
  "expires_at" TEXT,
  "total_usage_limit" INTEGER,
  "per_member_usage_limit" INTEGER,
  "usage_count" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL,
  CHECK (status IN ('active', 'inactive', 'expired')),
  CHECK (total_usage_limit IS NULL OR total_usage_limit > 0),
  CHECK (per_member_usage_limit IS NULL OR per_member_usage_limit > 0),
  CHECK (usage_count >= 0)
);

CREATE TABLE "__runtime_referral_codes" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "owner_user_id" TEXT NOT NULL,
  "campaign_id" TEXT,
  "status" TEXT NOT NULL,
  "starts_at" TEXT,
  "expires_at" TEXT,
  "created_at" TEXT NOT NULL,
  "label" TEXT,
  FOREIGN KEY ("owner_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("campaign_id") REFERENCES "__runtime_referral_campaigns"("id") ON DELETE SET NULL,
  CHECK (status IN ('active', 'inactive', 'expired'))
);

CREATE TABLE "__runtime_product_access_rules" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "product_id" TEXT NOT NULL,
  "referral_campaign_id" TEXT,
  "allowed_referral_code_id" TEXT,
  "member_group" TEXT,
  "created_at" TEXT NOT NULL,
  FOREIGN KEY ("product_id") REFERENCES "__runtime_products"("id") ON DELETE CASCADE,
  FOREIGN KEY ("referral_campaign_id") REFERENCES "__runtime_referral_campaigns"("id") ON DELETE SET NULL,
  FOREIGN KEY ("allowed_referral_code_id") REFERENCES "__runtime_referral_codes"("id") ON DELETE SET NULL
);

CREATE TABLE "__runtime_referral_relationships" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "referred_user_id" TEXT NOT NULL,
  "referrer_user_id" TEXT NOT NULL,
  "referral_code_id" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "campaign_id" TEXT,
  "created_at" TEXT NOT NULL,
  FOREIGN KEY ("referred_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE CASCADE,
  FOREIGN KEY ("referrer_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("referral_code_id") REFERENCES "__runtime_referral_codes"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("campaign_id") REFERENCES "__runtime_referral_campaigns"("id") ON DELETE SET NULL,
  CHECK (source IN ('link', 'manual', 'admin')),
  CHECK (referred_user_id <> referrer_user_id)
);

CREATE TABLE "__runtime_promotion_rules" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "promotion_code_id" TEXT NOT NULL,
  "product_ids" TEXT NOT NULL,
  "referral_code_ids" TEXT NOT NULL,
  "minimum_order_amount" INTEGER,
  "minimum_quantity" INTEGER,
  "discount_rate" REAL,
  "discount_amount" INTEGER,
  FOREIGN KEY ("promotion_code_id") REFERENCES "__runtime_promotion_codes"("id") ON DELETE CASCADE,
  CHECK (discount_rate IS NULL OR (discount_rate >= 0 AND discount_rate <= 1)),
  CHECK (discount_amount IS NULL OR discount_amount >= 0),
  CHECK ((discount_rate IS NOT NULL) <> (discount_amount IS NOT NULL))
);

CREATE TABLE "__runtime_carts" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT NOT NULL,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "__runtime_profiles"("id") ON DELETE CASCADE
);

CREATE TABLE "__runtime_cart_items" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "cart_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "option_id" TEXT,
  "quantity" INTEGER NOT NULL,
  FOREIGN KEY ("cart_id") REFERENCES "__runtime_carts"("id") ON DELETE CASCADE,
  FOREIGN KEY ("product_id") REFERENCES "__runtime_products"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("option_id") REFERENCES "__runtime_product_options"("id") ON DELETE RESTRICT,
  CHECK (quantity BETWEEN 1 AND 99)
);

CREATE TABLE "__runtime_orders" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "order_number" TEXT NOT NULL,
  "buyer_user_id" TEXT NOT NULL,
  "referrer_user_id" TEXT,
  "referral_code" TEXT,
  "promotion_code" TEXT,
  "status" TEXT NOT NULL,
  "gross_amount" INTEGER NOT NULL,
  "discount_amount" INTEGER NOT NULL,
  "shipping_amount" INTEGER NOT NULL,
  "paid_amount" INTEGER NOT NULL,
  "commissionable_amount" INTEGER NOT NULL,
  "address_snapshot" TEXT NOT NULL,
  "paid_at" TEXT,
  "shipped_at" TEXT,
  "delivered_at" TEXT,
  "cancelled_at" TEXT,
  "refunded_at" TEXT,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL,
  FOREIGN KEY ("buyer_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("referrer_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE RESTRICT,
  CHECK (status IN ('pending', 'payment_pending', 'paid', 'preparing', 'shipped', 'delivered', 'cancel_requested', 'cancelled', 'refund_requested', 'partially_refunded', 'refunded')),
  CHECK (gross_amount >= 0),
  CHECK (discount_amount >= 0),
  CHECK (shipping_amount >= 0),
  CHECK (paid_amount >= 0),
  CHECK (commissionable_amount >= 0)
);

CREATE TABLE "__runtime_order_items" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "order_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "option_id" TEXT,
  "product_name_snapshot" TEXT NOT NULL,
  "option_name_snapshot" TEXT,
  "unit_price" INTEGER NOT NULL,
  "quantity" INTEGER NOT NULL,
  "subtotal" INTEGER NOT NULL,
  "commissionable_amount" INTEGER NOT NULL,
  FOREIGN KEY ("order_id") REFERENCES "__runtime_orders"("id") ON DELETE CASCADE,
  FOREIGN KEY ("product_id") REFERENCES "__runtime_products"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("option_id") REFERENCES "__runtime_product_options"("id") ON DELETE RESTRICT,
  CHECK (unit_price >= 0),
  CHECK (quantity > 0),
  CHECK (subtotal >= 0),
  CHECK (commissionable_amount >= 0)
);

CREATE TABLE "__runtime_promotion_redemptions" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "promotion_code_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "discount_amount" INTEGER NOT NULL,
  "redeemed_at" TEXT NOT NULL,
  FOREIGN KEY ("promotion_code_id") REFERENCES "__runtime_promotion_codes"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("user_id") REFERENCES "__runtime_profiles"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("order_id") REFERENCES "__runtime_orders"("id") ON DELETE RESTRICT,
  CHECK (discount_amount >= 0)
);

CREATE TABLE "__runtime_payments" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "order_id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "provider_payment_id" TEXT,
  "status" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "paid_at" TEXT,
  "cancelled_at" TEXT,
  "refunded_at" TEXT,
  "raw_payload" TEXT,
  "created_at" TEXT NOT NULL,
  FOREIGN KEY ("order_id") REFERENCES "__runtime_orders"("id") ON DELETE CASCADE,
  CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'refunded')),
  CHECK (amount >= 0)
);

CREATE TABLE "__runtime_shipments" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "order_id" TEXT NOT NULL,
  "shipping_company" TEXT,
  "tracking_number" TEXT,
  "status" TEXT NOT NULL,
  "shipped_at" TEXT,
  "delivered_at" TEXT,
  "created_at" TEXT NOT NULL,
  FOREIGN KEY ("order_id") REFERENCES "__runtime_orders"("id") ON DELETE CASCADE,
  CHECK (status IN ('ready', 'shipped', 'delivered'))
);

CREATE TABLE "__runtime_refunds" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "order_id" TEXT NOT NULL,
  "payment_id" TEXT,
  "amount" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "created_at" TEXT NOT NULL,
  "completed_at" TEXT,
  FOREIGN KEY ("order_id") REFERENCES "__runtime_orders"("id") ON DELETE CASCADE,
  FOREIGN KEY ("payment_id") REFERENCES "__runtime_payments"("id") ON DELETE SET NULL,
  CHECK (amount > 0),
  CHECK (status IN ('requested', 'approved', 'completed', 'rejected'))
);

CREATE TABLE "__runtime_commissions" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "order_id" TEXT NOT NULL,
  "buyer_user_id" TEXT NOT NULL,
  "beneficiary_user_id" TEXT NOT NULL,
  "depth" INTEGER NOT NULL,
  "commission_base" INTEGER NOT NULL,
  "commission_rate" REAL NOT NULL,
  "commission_amount" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "created_at" TEXT NOT NULL,
  "approved_at" TEXT,
  "paid_at" TEXT,
  FOREIGN KEY ("order_id") REFERENCES "__runtime_orders"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("buyer_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("beneficiary_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE RESTRICT,
  CHECK (depth IN (1, 2)),
  CHECK (commission_base >= 0),
  CHECK (commission_rate >= 0),
  CHECK (commission_amount >= 0),
  CHECK (status IN ('pending', 'approved', 'payable', 'paid', 'cancelled', 'reversed'))
);

CREATE TABLE "__runtime_commission_settlements" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "beneficiary_user_id" TEXT NOT NULL,
  "period_start" TEXT NOT NULL,
  "period_end" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "paid_at" TEXT,
  "created_at" TEXT NOT NULL,
  FOREIGN KEY ("beneficiary_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE RESTRICT,
  CHECK (amount >= 0),
  CHECK (status IN ('open', 'processing', 'paid', 'cancelled')),
  CHECK (period_end >= period_start)
);

CREATE TABLE "__runtime_admin_audit_logs" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "actor_user_id" TEXT,
  "action" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT,
  "before_data" TEXT,
  "after_data" TEXT,
  "created_at" TEXT NOT NULL,
  FOREIGN KEY ("actor_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE SET NULL
);

CREATE TABLE "__runtime_analytics_events" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT,
  "event_name" TEXT NOT NULL,
  "referral_code" TEXT,
  "referrer_user_id" TEXT,
  "campaign_id" TEXT,
  "utm_source" TEXT,
  "utm_medium" TEXT,
  "utm_campaign" TEXT,
  "properties" TEXT NOT NULL,
  "occurred_at" TEXT NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "__runtime_profiles"("id") ON DELETE SET NULL,
  FOREIGN KEY ("referrer_user_id") REFERENCES "__runtime_profiles"("id") ON DELETE SET NULL,
  FOREIGN KEY ("campaign_id") REFERENCES "__runtime_referral_campaigns"("id") ON DELETE SET NULL
);

CREATE TABLE "__runtime_b2b_leads" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "company_name" TEXT NOT NULL,
  "contact_name" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "requested_product" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "desired_delivery_date" TEXT,
  "budget" INTEGER,
  "memo" TEXT,
  "status" TEXT NOT NULL,
  "created_at" TEXT NOT NULL,
  CHECK (quantity > 0),
  CHECK (budget IS NULL OR budget >= 0),
  CHECK (status IN ('new', 'contacted', 'quoted', 'closed'))
);

CREATE TABLE "__runtime_home_banners" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "image_path" TEXT NOT NULL,
  "alt_text" TEXT NOT NULL,
  "sort_order" INTEGER NOT NULL,
  "is_active" INTEGER NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "created_at" TEXT NOT NULL,
  CHECK (is_active IN (0, 1)),
  CHECK (sort_order BETWEEN 0 AND 9999),
  CHECK (width IS NULL OR width > 0),
  CHECK (height IS NULL OR height > 0)
);

CREATE TABLE "__runtime_store_settings" (
  "id" INTEGER NOT NULL PRIMARY KEY,
  "shipping_cutoff_time" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL,
  "hero_slide_interval_seconds" INTEGER NOT NULL,
  "site_theme" TEXT NOT NULL,
  "shipping_fee_per_carton" INTEGER NOT NULL,
  "shipping_carton_quantity" INTEGER NOT NULL,
  "free_shipping_threshold" TEXT,
  "hero_headline" TEXT NOT NULL,
  "hero_subheadline" TEXT NOT NULL,
  "hero_youtube_url" TEXT NOT NULL,
  "hero_banner_path" TEXT,
  "site_width" TEXT NOT NULL,
  "site_density" TEXT NOT NULL,
  CHECK (id = 1),
  CHECK (shipping_fee_per_carton BETWEEN 0 AND 1000000),
  CHECK (shipping_carton_quantity BETWEEN 1 AND 1000),
  CHECK (free_shipping_threshold IS NULL OR (length(free_shipping_threshold) > 0 AND free_shipping_threshold NOT GLOB '*[^0-9]*')),
  CHECK (hero_slide_interval_seconds BETWEEN 2 AND 30),
  CHECK (site_theme IN ('dealkey_gold', 'warm_beige', 'clean_white')),
  CHECK (site_width IN ('standard', 'wide')),
  CHECK (site_density IN ('compact', 'balanced', 'spacious'))
);

INSERT INTO "__runtime_auth_users" SELECT * FROM "auth_users";
INSERT INTO "__runtime_roles" SELECT * FROM "roles";
INSERT INTO "__runtime_referral_campaigns" SELECT * FROM "referral_campaigns";
INSERT INTO "__runtime_profiles" SELECT * FROM "profiles";
INSERT INTO "__runtime_addresses" SELECT * FROM "addresses";
INSERT INTO "__runtime_products" SELECT * FROM "products";
INSERT INTO "__runtime_product_categories" SELECT * FROM "product_categories";
INSERT INTO "__runtime_product_options" SELECT * FROM "product_options";
INSERT INTO "__runtime_product_images" SELECT * FROM "product_images";
INSERT INTO "__runtime_inventory" SELECT * FROM "inventory";
INSERT INTO "__runtime_promotion_codes" SELECT * FROM "promotion_codes";
INSERT INTO "__runtime_referral_codes" SELECT * FROM "referral_codes";
INSERT INTO "__runtime_product_access_rules" SELECT * FROM "product_access_rules";
INSERT INTO "__runtime_referral_relationships" SELECT * FROM "referral_relationships";
INSERT INTO "__runtime_promotion_rules" SELECT * FROM "promotion_rules";
INSERT INTO "__runtime_carts" SELECT * FROM "carts";
INSERT INTO "__runtime_cart_items" SELECT * FROM "cart_items";
INSERT INTO "__runtime_orders" SELECT * FROM "orders";
INSERT INTO "__runtime_order_items" SELECT * FROM "order_items";
INSERT INTO "__runtime_promotion_redemptions" SELECT * FROM "promotion_redemptions";
INSERT INTO "__runtime_payments" SELECT * FROM "payments";
INSERT INTO "__runtime_shipments" SELECT * FROM "shipments";
INSERT INTO "__runtime_refunds" SELECT * FROM "refunds";
INSERT INTO "__runtime_commissions" SELECT * FROM "commissions";
INSERT INTO "__runtime_commission_settlements" SELECT * FROM "commission_settlements";
INSERT INTO "__runtime_admin_audit_logs" SELECT * FROM "admin_audit_logs";
INSERT INTO "__runtime_analytics_events" SELECT * FROM "analytics_events";
INSERT INTO "__runtime_b2b_leads" SELECT * FROM "b2b_leads";
INSERT INTO "__runtime_home_banners" SELECT * FROM "home_banners";
INSERT INTO "__runtime_store_settings" SELECT * FROM "store_settings";

DROP TABLE "store_settings";
DROP TABLE "home_banners";
DROP TABLE "b2b_leads";
DROP TABLE "analytics_events";
DROP TABLE "admin_audit_logs";
DROP TABLE "commission_settlements";
DROP TABLE "commissions";
DROP TABLE "refunds";
DROP TABLE "shipments";
DROP TABLE "payments";
DROP TABLE "promotion_redemptions";
DROP TABLE "order_items";
DROP TABLE "orders";
DROP TABLE "cart_items";
DROP TABLE "carts";
DROP TABLE "promotion_rules";
DROP TABLE "referral_relationships";
DROP TABLE "product_access_rules";
DROP TABLE "referral_codes";
DROP TABLE "promotion_codes";
DROP TABLE "inventory";
DROP TABLE "product_images";
DROP TABLE "product_options";
DROP TABLE "product_categories";
DROP TABLE "products";
DROP TABLE "addresses";
DROP TABLE "profiles";
DROP TABLE "referral_campaigns";
DROP TABLE "roles";
DROP TABLE "auth_users";

ALTER TABLE "__runtime_auth_users" RENAME TO "auth_users";
ALTER TABLE "__runtime_roles" RENAME TO "roles";
ALTER TABLE "__runtime_referral_campaigns" RENAME TO "referral_campaigns";
ALTER TABLE "__runtime_profiles" RENAME TO "profiles";
ALTER TABLE "__runtime_addresses" RENAME TO "addresses";
ALTER TABLE "__runtime_products" RENAME TO "products";
ALTER TABLE "__runtime_product_categories" RENAME TO "product_categories";
ALTER TABLE "__runtime_product_options" RENAME TO "product_options";
ALTER TABLE "__runtime_product_images" RENAME TO "product_images";
ALTER TABLE "__runtime_inventory" RENAME TO "inventory";
ALTER TABLE "__runtime_promotion_codes" RENAME TO "promotion_codes";
ALTER TABLE "__runtime_referral_codes" RENAME TO "referral_codes";
ALTER TABLE "__runtime_product_access_rules" RENAME TO "product_access_rules";
ALTER TABLE "__runtime_referral_relationships" RENAME TO "referral_relationships";
ALTER TABLE "__runtime_promotion_rules" RENAME TO "promotion_rules";
ALTER TABLE "__runtime_carts" RENAME TO "carts";
ALTER TABLE "__runtime_cart_items" RENAME TO "cart_items";
ALTER TABLE "__runtime_orders" RENAME TO "orders";
ALTER TABLE "__runtime_order_items" RENAME TO "order_items";
ALTER TABLE "__runtime_promotion_redemptions" RENAME TO "promotion_redemptions";
ALTER TABLE "__runtime_payments" RENAME TO "payments";
ALTER TABLE "__runtime_shipments" RENAME TO "shipments";
ALTER TABLE "__runtime_refunds" RENAME TO "refunds";
ALTER TABLE "__runtime_commissions" RENAME TO "commissions";
ALTER TABLE "__runtime_commission_settlements" RENAME TO "commission_settlements";
ALTER TABLE "__runtime_admin_audit_logs" RENAME TO "admin_audit_logs";
ALTER TABLE "__runtime_analytics_events" RENAME TO "analytics_events";
ALTER TABLE "__runtime_b2b_leads" RENAME TO "b2b_leads";
ALTER TABLE "__runtime_home_banners" RENAME TO "home_banners";
ALTER TABLE "__runtime_store_settings" RENAME TO "store_settings";


CREATE UNIQUE INDEX IF NOT EXISTS products_slug_key
  ON products (slug);

CREATE UNIQUE INDEX IF NOT EXISTS referral_codes_code_key
  ON referral_codes (code);

CREATE UNIQUE INDEX IF NOT EXISTS promotion_codes_code_key
  ON promotion_codes (code);

CREATE UNIQUE INDEX IF NOT EXISTS referral_relationships_one_referrer_key
  ON referral_relationships (referred_user_id);

CREATE UNIQUE INDEX IF NOT EXISTS promotion_rules_one_per_code_key
  ON promotion_rules (promotion_code_id);

CREATE UNIQUE INDEX IF NOT EXISTS carts_user_id_key
  ON carts (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS cart_items_cart_product_option_key
  ON cart_items (cart_id, product_id, option_id);

CREATE UNIQUE INDEX IF NOT EXISTS orders_order_number_key
  ON orders (order_number);

CREATE UNIQUE INDEX IF NOT EXISTS promotion_redemptions_code_user_order_key
  ON promotion_redemptions (promotion_code_id, user_id, order_id);

CREATE UNIQUE INDEX IF NOT EXISTS payments_order_id_key
  ON payments (order_id);

CREATE UNIQUE INDEX IF NOT EXISTS shipments_order_id_key
  ON shipments (order_id);

CREATE UNIQUE INDEX IF NOT EXISTS commissions_order_beneficiary_depth_key
  ON commissions (order_id, beneficiary_user_id, depth);

CREATE UNIQUE INDEX IF NOT EXISTS product_images_storage_path_idx
  ON product_images (storage_path);

CREATE UNIQUE INDEX IF NOT EXISTS product_categories_name_key
  ON product_categories (name);

CREATE UNIQUE INDEX IF NOT EXISTS home_banners_image_path_key
  ON home_banners (image_path);

CREATE UNIQUE INDEX IF NOT EXISTS addresses_one_default_per_user_idx
  ON addresses (user_id)
  WHERE is_default = 1;
