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
