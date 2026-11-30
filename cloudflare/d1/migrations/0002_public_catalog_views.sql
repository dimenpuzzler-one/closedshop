-- Public storefront projections. Never expose member prices, stock quantities,
-- customer records, order/payment data, commissions, or admin audit fields here.
CREATE VIEW IF NOT EXISTS public_store_products AS
SELECT
  id,
  slug,
  name,
  category,
  short_description,
  description,
  supply_cost AS online_price,
  shipping_fee,
  shipping_bundle_quantity,
  home_sort_order,
  withdrawal_restriction,
  visibility,
  status,
  created_at
FROM products
WHERE status = 'active'
  AND visibility <> 'hidden';

CREATE VIEW IF NOT EXISTS public_store_product_options AS
SELECT o.id, o.product_id, o.name, o.value, o.sort_order
FROM product_options o
JOIN public_store_products p ON p.id = o.product_id;

CREATE VIEW IF NOT EXISTS public_store_product_images AS
SELECT
  i.id,
  i.product_id,
  i.storage_path,
  i.alt_text,
  i.sort_order,
  i.role,
  i.width,
  i.height,
  i.byte_size,
  i.mime_type
FROM product_images i
JOIN public_store_products p ON p.id = i.product_id;

CREATE VIEW IF NOT EXISTS public_store_categories AS
SELECT id, name, parent_id, sort_order
FROM product_categories
WHERE is_active = 1;

CREATE VIEW IF NOT EXISTS public_store_settings AS
SELECT
  id,
  shipping_cutoff_time,
  shipping_fee_per_carton,
  shipping_carton_quantity,
  free_shipping_threshold,
  hero_headline,
  hero_subheadline,
  hero_youtube_url,
  hero_banner_path,
  hero_slide_interval_seconds,
  site_theme,
  site_width,
  site_density
FROM store_settings
WHERE id = 1;

CREATE VIEW IF NOT EXISTS public_store_home_banners AS
SELECT id, image_path, alt_text, width, height, sort_order, created_at
FROM home_banners
WHERE is_active = 1;
