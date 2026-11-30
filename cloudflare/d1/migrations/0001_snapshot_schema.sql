-- Staging snapshot schema; application constraints and runtime adapters are not yet ported.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS "addresses" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT,
  "label" TEXT,
  "recipient_name" TEXT,
  "phone" TEXT,
  "postal_code" TEXT,
  "address_line1" TEXT,
  "address_line2" TEXT,
  "delivery_message" TEXT,
  "is_default" INTEGER,
  "created_at" TEXT,
  "jibun_address" TEXT,
  "building_name" TEXT,
  "sido" TEXT,
  "sigungu" TEXT,
  "eupmyeondong" TEXT,
  "adm_cd" TEXT,
  "road_name_code" TEXT,
  "building_management_no" TEXT,
  "updated_at" TEXT
);

CREATE TABLE IF NOT EXISTS "admin_audit_logs" (
  "id" TEXT PRIMARY KEY,
  "actor_user_id" TEXT,
  "action" TEXT,
  "entity_type" TEXT,
  "entity_id" TEXT,
  "before_data" TEXT,
  "after_data" TEXT,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "analytics_events" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT,
  "event_name" TEXT,
  "referral_code" TEXT,
  "referrer_user_id" TEXT,
  "campaign_id" TEXT,
  "utm_source" TEXT,
  "utm_medium" TEXT,
  "utm_campaign" TEXT,
  "properties" TEXT,
  "occurred_at" TEXT
);

CREATE TABLE IF NOT EXISTS "auth_users" (
  "id" TEXT PRIMARY KEY,
  "email" TEXT,
  "email_confirmed_at" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT,
  "last_sign_in_at" TEXT
);

CREATE TABLE IF NOT EXISTS "b2b_leads" (
  "id" TEXT PRIMARY KEY,
  "company_name" TEXT,
  "contact_name" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "requested_product" TEXT,
  "quantity" INTEGER,
  "desired_delivery_date" TEXT,
  "budget" INTEGER,
  "memo" TEXT,
  "status" TEXT,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "cart_items" (
  "id" TEXT PRIMARY KEY,
  "cart_id" TEXT,
  "product_id" TEXT,
  "option_id" TEXT,
  "quantity" INTEGER
);

CREATE TABLE IF NOT EXISTS "carts" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE TABLE IF NOT EXISTS "commission_settlements" (
  "id" TEXT PRIMARY KEY,
  "beneficiary_user_id" TEXT,
  "period_start" TEXT,
  "period_end" TEXT,
  "amount" INTEGER,
  "status" TEXT,
  "paid_at" TEXT,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "commissions" (
  "id" TEXT PRIMARY KEY,
  "order_id" TEXT,
  "buyer_user_id" TEXT,
  "beneficiary_user_id" TEXT,
  "depth" INTEGER,
  "commission_base" INTEGER,
  "commission_rate" REAL,
  "commission_amount" INTEGER,
  "status" TEXT,
  "created_at" TEXT,
  "approved_at" TEXT,
  "paid_at" TEXT
);

CREATE TABLE IF NOT EXISTS "home_banners" (
  "id" TEXT PRIMARY KEY,
  "image_path" TEXT,
  "alt_text" TEXT,
  "sort_order" INTEGER,
  "is_active" INTEGER,
  "width" INTEGER,
  "height" INTEGER,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "inventory" (
  "product_id" TEXT PRIMARY KEY,
  "quantity" INTEGER,
  "reserved_quantity" INTEGER,
  "updated_at" TEXT
);

CREATE TABLE IF NOT EXISTS "order_items" (
  "id" TEXT PRIMARY KEY,
  "order_id" TEXT,
  "product_id" TEXT,
  "option_id" TEXT,
  "product_name_snapshot" TEXT,
  "option_name_snapshot" TEXT,
  "unit_price" INTEGER,
  "quantity" INTEGER,
  "subtotal" INTEGER,
  "commissionable_amount" INTEGER
);

CREATE TABLE IF NOT EXISTS "orders" (
  "id" TEXT PRIMARY KEY,
  "order_number" TEXT,
  "buyer_user_id" TEXT,
  "referrer_user_id" TEXT,
  "referral_code" TEXT,
  "promotion_code" TEXT,
  "status" TEXT,
  "gross_amount" INTEGER,
  "discount_amount" INTEGER,
  "shipping_amount" INTEGER,
  "paid_amount" INTEGER,
  "commissionable_amount" INTEGER,
  "address_snapshot" TEXT,
  "paid_at" TEXT,
  "shipped_at" TEXT,
  "delivered_at" TEXT,
  "cancelled_at" TEXT,
  "refunded_at" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE TABLE IF NOT EXISTS "payments" (
  "id" TEXT PRIMARY KEY,
  "order_id" TEXT,
  "provider" TEXT,
  "provider_payment_id" TEXT,
  "status" TEXT,
  "amount" INTEGER,
  "paid_at" TEXT,
  "cancelled_at" TEXT,
  "refunded_at" TEXT,
  "raw_payload" TEXT,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "product_access_rules" (
  "id" TEXT PRIMARY KEY,
  "product_id" TEXT,
  "referral_campaign_id" TEXT,
  "allowed_referral_code_id" TEXT,
  "member_group" TEXT,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "product_categories" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT,
  "sort_order" INTEGER,
  "is_active" INTEGER,
  "created_at" TEXT,
  "parent_id" TEXT
);

CREATE TABLE IF NOT EXISTS "product_images" (
  "id" TEXT PRIMARY KEY,
  "product_id" TEXT,
  "storage_path" TEXT,
  "alt_text" TEXT,
  "sort_order" INTEGER,
  "created_at" TEXT,
  "width" INTEGER,
  "role" TEXT,
  "height" INTEGER,
  "byte_size" INTEGER,
  "mime_type" TEXT
);

CREATE TABLE IF NOT EXISTS "product_options" (
  "id" TEXT PRIMARY KEY,
  "product_id" TEXT,
  "name" TEXT,
  "value" TEXT,
  "price" INTEGER,
  "sort_order" INTEGER,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "products" (
  "id" TEXT PRIMARY KEY,
  "slug" TEXT,
  "name" TEXT,
  "short_description" TEXT,
  "description" TEXT,
  "visibility" TEXT,
  "status" TEXT,
  "base_price" INTEGER,
  "supply_cost" INTEGER,
  "shipping_fee" INTEGER,
  "commissionable_rate" REAL,
  "starts_at" TEXT,
  "ends_at" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT,
  "category" TEXT,
  "withdrawal_restriction" TEXT,
  "home_sort_order" INTEGER,
  "shipping_bundle_quantity" INTEGER
);

CREATE TABLE IF NOT EXISTS "profiles" (
  "id" TEXT PRIMARY KEY,
  "display_name" TEXT,
  "role" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE TABLE IF NOT EXISTS "promotion_codes" (
  "id" TEXT PRIMARY KEY,
  "code" TEXT,
  "status" TEXT,
  "starts_at" TEXT,
  "expires_at" TEXT,
  "total_usage_limit" INTEGER,
  "per_member_usage_limit" INTEGER,
  "usage_count" INTEGER,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "promotion_redemptions" (
  "id" TEXT PRIMARY KEY,
  "promotion_code_id" TEXT,
  "user_id" TEXT,
  "order_id" TEXT,
  "discount_amount" INTEGER,
  "redeemed_at" TEXT
);

CREATE TABLE IF NOT EXISTS "promotion_rules" (
  "id" TEXT PRIMARY KEY,
  "promotion_code_id" TEXT,
  "product_ids" TEXT,
  "referral_code_ids" TEXT,
  "minimum_order_amount" INTEGER,
  "minimum_quantity" INTEGER,
  "discount_rate" REAL,
  "discount_amount" INTEGER
);

CREATE TABLE IF NOT EXISTS "referral_campaigns" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT,
  "status" TEXT,
  "starts_at" TEXT,
  "ends_at" TEXT,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "referral_codes" (
  "id" TEXT PRIMARY KEY,
  "code" TEXT,
  "owner_user_id" TEXT,
  "campaign_id" TEXT,
  "status" TEXT,
  "starts_at" TEXT,
  "expires_at" TEXT,
  "created_at" TEXT,
  "label" TEXT
);

CREATE TABLE IF NOT EXISTS "referral_relationships" (
  "id" TEXT PRIMARY KEY,
  "referred_user_id" TEXT,
  "referrer_user_id" TEXT,
  "referral_code_id" TEXT,
  "source" TEXT,
  "campaign_id" TEXT,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "refunds" (
  "id" TEXT PRIMARY KEY,
  "order_id" TEXT,
  "payment_id" TEXT,
  "amount" INTEGER,
  "reason" TEXT,
  "status" TEXT,
  "created_at" TEXT,
  "completed_at" TEXT
);

CREATE TABLE IF NOT EXISTS "roles" (
  "role" TEXT PRIMARY KEY,
  "description" TEXT
);

CREATE TABLE IF NOT EXISTS "shipments" (
  "id" TEXT PRIMARY KEY,
  "order_id" TEXT,
  "shipping_company" TEXT,
  "tracking_number" TEXT,
  "status" TEXT,
  "shipped_at" TEXT,
  "delivered_at" TEXT,
  "created_at" TEXT
);

CREATE TABLE IF NOT EXISTS "store_settings" (
  "id" INTEGER PRIMARY KEY,
  "shipping_cutoff_time" TEXT,
  "updated_at" TEXT,
  "hero_slide_interval_seconds" INTEGER,
  "site_theme" TEXT,
  "shipping_fee_per_carton" INTEGER,
  "shipping_carton_quantity" INTEGER,
  "free_shipping_threshold" TEXT,
  "hero_headline" TEXT,
  "hero_subheadline" TEXT,
  "hero_youtube_url" TEXT,
  "hero_banner_path" TEXT,
  "site_width" TEXT,
  "site_density" TEXT
);
