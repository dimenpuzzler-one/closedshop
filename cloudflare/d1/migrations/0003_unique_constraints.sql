-- Additive uniqueness rules from the Supabase schema to the unbound commerce
-- snapshot. The source data was read-only preflighted for duplicates first.
-- Foreign keys and CHECK constraints remain a separate schema-rebuild task.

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
