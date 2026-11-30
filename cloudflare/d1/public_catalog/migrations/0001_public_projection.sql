-- Isolated customer-facing data only. Intentionally excludes users, member prices,
-- inventory, customers, orders, payments, commissions, and admin audit records.
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  short_description TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  supply_cost INTEGER,
  shipping_fee INTEGER NOT NULL DEFAULT 0,
  shipping_bundle_quantity INTEGER NOT NULL DEFAULT 1,
  home_sort_order INTEGER NOT NULL DEFAULT 0,
  withdrawal_restriction TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_options (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  value TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS product_images (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  alt_text TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'detail',
  width INTEGER,
  height INTEGER,
  byte_size INTEGER,
  mime_type TEXT
);

CREATE TABLE IF NOT EXISTS product_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS store_settings (
  id INTEGER PRIMARY KEY,
  shipping_cutoff_time TEXT,
  shipping_fee_per_carton INTEGER,
  shipping_carton_quantity INTEGER,
  free_shipping_threshold TEXT,
  hero_headline TEXT,
  hero_subheadline TEXT,
  hero_youtube_url TEXT,
  hero_banner_path TEXT,
  hero_slide_interval_seconds INTEGER,
  site_theme TEXT,
  site_width TEXT,
  site_density TEXT
);

CREATE TABLE IF NOT EXISTS home_banners (
  id TEXT PRIMARY KEY,
  image_path TEXT NOT NULL,
  alt_text TEXT NOT NULL DEFAULT '',
  width INTEGER,
  height INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1
);
