import { getProductImageUrl } from '@closed-commerce/db';
import type { Product, ProductImage } from '@closed-commerce/types';
import { getCatalogDatabase } from '@/lib/cloudflare/runtime-bindings';

interface PublicProductRow {
  id: string;
  slug: string;
  name: string;
  category: string;
  short_description: string;
  description: string;
  online_price: number | null;
  shipping_fee: number;
  shipping_bundle_quantity: number;
  home_sort_order: number;
  withdrawal_restriction: string;
  visibility: Product['visibility'];
  status: Product['status'];
  created_at: string;
}

interface PublicOptionRow {
  id: string;
  product_id: string;
  name: string;
  value: string;
  sort_order: number;
}

interface PublicImageRow {
  id: string;
  product_id: string;
  storage_path: string;
  alt_text: string;
  sort_order: number;
  role: string;
  width: number | null;
  height: number | null;
  byte_size: number | null;
  mime_type: string | null;
}

interface PublicCategoryRow {
  id: string;
  name: string;
  parent_id: string | null;
  sort_order: number;
}

export interface PublicCategoryGroup {
  name: string;
  children: string[];
}

export interface PublicStorefrontSettings {
  shipping_cutoff_time: string | null;
  shipping_fee_per_carton: number | null;
  shipping_carton_quantity: number | null;
  free_shipping_threshold: number | null;
  hero_headline: string | null;
  hero_subheadline: string | null;
  hero_youtube_url: string | null;
  hero_banner_path: string | null;
  hero_slide_interval_seconds: number | null;
  site_theme: 'dealkey_gold' | 'warm_beige' | 'clean_white' | null;
  site_width: 'standard' | 'wide' | null;
  site_density: 'compact' | 'balanced' | 'spacious' | null;
  home_banners: Array<{
    id: string;
    image_url: string;
    alt_text: string;
    width: number | null;
    height: number | null;
  }>;
}

type PublicStorefrontSettingsRow = Omit<PublicStorefrontSettings, 'home_banners'>;

interface PublicHomeBannerRow {
  id: string;
  image_path: string;
  alt_text: string;
  width: number | null;
  height: number | null;
}

const PRODUCT_COLUMNS =
  'id, slug, name, category, short_description, description, online_price, ' +
  'shipping_fee, shipping_bundle_quantity, home_sort_order, withdrawal_restriction, ' +
  'visibility, status, created_at';

async function imagesFor(productIds: string[], mode: 'thumbnail' | 'all'): Promise<Map<string, ProductImage[]>> {
  const grouped = new Map<string, ProductImage[]>();
  if (productIds.length === 0) return grouped;

  const placeholders = productIds.map(() => '?').join(', ');
  const thumbnailFilter = mode === 'thumbnail' ? " AND role = 'thumbnail'" : '';
  const { results } = await getCatalogDatabase()
    .prepare(
      'SELECT id, product_id, storage_path, alt_text, sort_order, role, width, height, byte_size, mime_type ' +
      'FROM public_store_product_images WHERE product_id IN (' + placeholders + ')' + thumbnailFilter +
      ' ORDER BY sort_order',
    )
    .bind(...productIds)
    .all<PublicImageRow>();

  for (const row of results) {
    const current = grouped.get(row.product_id) ?? [];
    current.push({
      id: row.id,
      url: getProductImageUrl(row.storage_path, ''),
      altText: row.alt_text,
      sortOrder: row.sort_order,
      role: row.role === 'thumbnail' ? 'thumbnail' : 'detail',
      width: row.width ?? undefined,
      height: row.height ?? undefined,
      byteSize: row.byte_size ?? undefined,
      mimeType: row.mime_type ?? undefined,
    });
    grouped.set(row.product_id, current);
  }
  return grouped;
}

async function mapProducts(rows: PublicProductRow[], mode: 'thumbnail' | 'all'): Promise<Product[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const placeholders = ids.map(() => '?').join(', ');
  const [{ results: options }, images] = await Promise.all([
    getCatalogDatabase()
      .prepare(
        'SELECT id, product_id, name, value, sort_order FROM public_store_product_options ' +
        'WHERE product_id IN (' + placeholders + ') ORDER BY product_id, sort_order',
      )
      .bind(...ids)
      .all<PublicOptionRow>(),
    imagesFor(ids, mode),
  ]);
  const optionsByProduct = new Map<string, PublicOptionRow[]>();
  for (const option of options) {
    const current = optionsByProduct.get(option.product_id) ?? [];
    current.push(option);
    optionsByProduct.set(option.product_id, current);
  }
  return rows.map((row) => {
    const productImages = images.get(row.id) ?? [];
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      category: row.category,
      shortDescription: row.short_description,
      description: row.description,
      weight: optionsByProduct.get(row.id)?.[0]?.value ?? '',
      basePrice: 0,
      onlinePrice: row.online_price ?? undefined,
      homeSortOrder: row.home_sort_order,
      price: 0,
      shippingFee: row.shipping_fee,
      shippingBundleQuantity: row.shipping_bundle_quantity,
      withdrawalRestriction: row.withdrawal_restriction ?? '',
      visibility: row.visibility,
      status: row.status,
      imageUrl: productImages[0]?.url ?? '',
      images: productImages,
      options: (optionsByProduct.get(row.id) ?? []).map((option) => ({
        id: option.id,
        name: option.name,
        value: option.value,
        price: 0,
        stock: 0,
      })),
      tags: [],
    };
  });
}

export async function loadPublicCatalog(
  category?: string,
  slug?: string,
  mode: 'thumbnail' | 'all' = 'thumbnail',
): Promise<Product[]> {
  let query = getCatalogDatabase().prepare(
    'SELECT ' + PRODUCT_COLUMNS + ' FROM public_store_products ORDER BY home_sort_order, created_at DESC',
  );
  if (slug) {
    query = getCatalogDatabase().prepare(
      'SELECT ' + PRODUCT_COLUMNS + ' FROM public_store_products WHERE slug = ?',
    ).bind(slug);
  } else if (category) {
    query = getCatalogDatabase().prepare(
      'SELECT ' + PRODUCT_COLUMNS + ' FROM public_store_products WHERE category = ? ' +
      'ORDER BY home_sort_order, created_at DESC',
    ).bind(category);
  }
  const { results } = await query.all<PublicProductRow>();
  return mapProducts(results, mode);
}

export async function loadPublicCategoryTree(): Promise<PublicCategoryGroup[]> {
  const { results } = await getCatalogDatabase()
    .prepare(
      'SELECT id, name, parent_id, sort_order FROM public_store_categories ORDER BY sort_order, name',
    )
    .all<PublicCategoryRow>();
  const parents = results.filter((row) => !row.parent_id);
  const groups: PublicCategoryGroup[] = parents.map((parent) => ({
    name: parent.name,
    children: results.filter((row) => row.parent_id === parent.id).map((row) => row.name),
  }));
  const claimed = new Set(groups.flatMap((group) => group.children));
  const looseChildren = results
    .filter((row) => row.parent_id && !claimed.has(row.name))
    .map((row) => row.name);
  if (looseChildren.length > 0) groups.push({ name: '기타', children: looseChildren });
  return groups;
}

/** Public-only appearance and shipping values for the Cloudflare storefront. */
export async function loadPublicStorefrontSettings(): Promise<PublicStorefrontSettings> {
  const [settingsResult, bannersResult] = await Promise.all([
    getCatalogDatabase()
      .prepare('SELECT * FROM public_store_settings LIMIT 1')
      .all<PublicStorefrontSettingsRow>(),
    getCatalogDatabase()
      .prepare('SELECT id, image_path, alt_text, width, height FROM public_store_home_banners ORDER BY sort_order, created_at')
      .all<PublicHomeBannerRow>(),
  ])
  const settings = settingsResult.results[0]
  const homeBanners = bannersResult.results.map((banner) => ({
    id: banner.id,
    image_url: getProductImageUrl(banner.image_path, ''),
    alt_text: banner.alt_text,
    width: banner.width,
    height: banner.height,
  }))

  if (homeBanners.length === 0 && settings?.hero_banner_path) {
    homeBanners.push({
      id: 'legacy-home-banner',
      image_url: getProductImageUrl(settings.hero_banner_path, ''),
      alt_text: '딜키 메인 배너',
      width: null,
      height: null,
    })
  }

  return {
    shipping_cutoff_time: settings?.shipping_cutoff_time ?? null,
    shipping_fee_per_carton: settings?.shipping_fee_per_carton ?? null,
    shipping_carton_quantity: settings?.shipping_carton_quantity ?? null,
    free_shipping_threshold: settings?.free_shipping_threshold ?? null,
    hero_headline: settings?.hero_headline ?? null,
    hero_subheadline: settings?.hero_subheadline ?? null,
    hero_youtube_url: settings?.hero_youtube_url ?? null,
    hero_banner_path: settings?.hero_banner_path ?? null,
    hero_slide_interval_seconds: settings?.hero_slide_interval_seconds ?? null,
    site_theme: settings?.site_theme ?? null,
    site_width: settings?.site_width ?? null,
    site_density: settings?.site_density ?? null,
    home_banners: homeBanners,
  }
}
