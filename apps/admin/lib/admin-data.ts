import { cache } from 'react';
import { DEMO_PRODUCTS, DEMO_PROMOTIONS, DEMO_REFERRAL_CODES } from '@closed-commerce/commerce';
import { getProductImageUrl, type AppSupabaseClient } from '@closed-commerce/db';
import type { B2BLead, Product, ProductImage, PromotionCode, ReferralCode } from '@closed-commerce/types';
import { requireAdminClient } from '@/lib/admin-auth';
import type { D1Database } from '@/lib/cloudflare/d1-types';

export type AdminDataSource = 'supabase' | 'cloudflare' | 'demo' | 'unavailable';
export const DEFAULT_SHIPPING_CUTOFF_TIME = '14:00';

type AdminGate =
  | { source: 'supabase'; client: AppSupabaseClient }
  | { source: 'cloudflare'; database: D1Database }
  | { source: 'demo' | 'unavailable'; client?: undefined };

/**
 * 예전에는 이 파일이 인증과 무관하게 service role 클라이언트를 직접 만들었다.
 * 권한 확인은 layout(AdminShell)에만 있었는데, App Router는 layout과 page를
 * 병렬로 실행하므로 비로그인 요청에서도 아래 조회들이 전부 실행됐다.
 * 이제 권한을 통과해야만 client가 나온다 — 인가와 권한 클라이언트를 타입으로 묶는다.
 */
const adminGate = cache(async (): Promise<AdminGate> => {
  const result = await requireAdminClient();
  if (result.ok && result.source === 'supabase') return { source: 'supabase', client: result.client };
  if (result.ok && result.source === 'cloudflare') return { source: 'cloudflare', database: result.database };
  return { source: result.mode === 'demo' ? 'demo' : 'unavailable' };
});

export async function loadAdminProducts(): Promise<{ source: AdminDataSource; products: Product[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const [{ results: rows }, { results: options }, { results: inventories }, { results: imageRows }] = await Promise.all([
        gate.database.prepare('SELECT id, slug, name, category, short_description, description, base_price, supply_cost, shipping_fee, shipping_bundle_quantity, home_sort_order, withdrawal_restriction, visibility, status, created_at FROM products ORDER BY home_sort_order, created_at DESC').all<{
          id: string; slug: string; name: string; category: string; short_description: string | null; description: string | null; base_price: number; supply_cost: number | null; shipping_fee: number; shipping_bundle_quantity: number; home_sort_order: number; withdrawal_restriction: string | null; visibility: Product['visibility']; status: Product['status']; created_at: string;
        }>(),
        gate.database.prepare('SELECT id, product_id, name, value, price FROM product_options').all<{ id: string; product_id: string; name: string; value: string; price: number }>(),
        gate.database.prepare('SELECT product_id, quantity, reserved_quantity FROM inventory').all<{ product_id: string; quantity: number; reserved_quantity: number }>(),
        gate.database.prepare('SELECT id, product_id, storage_path, alt_text, sort_order, role, width, height, byte_size, mime_type, created_at FROM product_images ORDER BY sort_order').all<{
          id: string; product_id: string; storage_path: string; alt_text: string; sort_order: number; role: string; width: number | null; height: number | null; byte_size: number | null; mime_type: string | null; created_at: string;
        }>(),
      ]);
      const stock = new Map(inventories.map((item) => [item.product_id, {
        quantity: item.quantity,
        reserved: item.reserved_quantity,
        available: Math.max(0, item.quantity - item.reserved_quantity),
      }]));
      const imagesByProduct = new Map<string, ProductImage[]>();
      imageRows.forEach((image) => {
        const current = imagesByProduct.get(image.product_id) ?? [];
        current.push({
          id: image.id,
          url: getProductImageUrl(image.storage_path, ''),
          altText: image.alt_text,
          sortOrder: image.sort_order,
          role: image.role === 'thumbnail' ? 'thumbnail' : 'detail',
          width: image.width ?? undefined,
          height: image.height ?? undefined,
          byteSize: image.byte_size ?? undefined,
          mimeType: image.mime_type ?? undefined,
        });
        imagesByProduct.set(image.product_id, current);
      });
      return { source: 'cloudflare', products: rows.map((row) => {
        const productOptions = options.filter((option) => option.product_id === row.id);
        const inventory = stock.get(row.id);
        const images = imagesByProduct.get(row.id) ?? [];
        return {
          id: row.id,
          slug: row.slug,
          name: row.name,
          category: row.category,
          shortDescription: row.short_description ?? '',
          description: row.description ?? '',
          weight: productOptions[0]?.value ?? '',
          basePrice: row.base_price,
          onlinePrice: row.supply_cost ?? undefined,
          homeSortOrder: row.home_sort_order,
          price: productOptions[0]?.price ?? row.base_price,
          shippingFee: row.shipping_fee,
          shippingBundleQuantity: row.shipping_bundle_quantity,
          withdrawalRestriction: row.withdrawal_restriction ?? '',
          visibility: row.visibility,
          status: row.status,
          imageUrl: images[0]?.url ?? '',
          images,
          inventoryQuantity: inventory?.quantity ?? 0,
          reservedQuantity: inventory?.reserved ?? 0,
          options: productOptions.map((option) => ({ id: option.id, name: option.name, value: option.value, price: option.price, stock: inventory?.available ?? 0 })),
          tags: [],
        };
      }) };
    } catch {
      return { source: 'unavailable', products: [] };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, products: gate.source === 'demo' ? DEMO_PRODUCTS : [] };
  const client = gate.client;
  const { data: rows, error } = await client.from('products').select('id, slug, name, category, short_description, description, base_price, supply_cost, shipping_fee, shipping_bundle_quantity, home_sort_order, withdrawal_restriction, visibility, status, created_at').order('home_sort_order', { ascending: true }).order('created_at', { ascending: false });
  if (error || !rows) return { source: 'unavailable', products: [] };
  const productIds = rows.map((row) => row.id);
  const [{ data: options }, { data: inventories }, { data: imageRows }] = await Promise.all([
    productIds.length ? client.from('product_options').select('id, product_id, name, value, price').in('product_id', productIds) : Promise.resolve({ data: [] }),
    productIds.length ? client.from('inventory').select('product_id, quantity, reserved_quantity').in('product_id', productIds) : Promise.resolve({ data: [] }),
    productIds.length ? client.from('product_images').select('id, product_id, storage_path, alt_text, sort_order, role, width, height, byte_size, mime_type, created_at').in('product_id', productIds).order('sort_order') : Promise.resolve({ data: [] }),
  ]);
  const stock = new Map((inventories ?? []).map((item) => [item.product_id, {
    quantity: item.quantity,
    reserved: item.reserved_quantity,
    available: Math.max(0, item.quantity - item.reserved_quantity),
  }]));
  const imagesByProduct = new Map<string, ProductImage[]>();
  (imageRows ?? []).forEach((image) => {
    const url = getProductImageUrl(image.storage_path, client.storage.from('product-images').getPublicUrl(image.storage_path).data.publicUrl);
    const current = imagesByProduct.get(image.product_id) ?? [];
    current.push({
      id: image.id,
      url,
      altText: image.alt_text,
      sortOrder: image.sort_order,
      role: image.role === 'thumbnail' ? 'thumbnail' : 'detail',
      width: image.width ?? undefined,
      height: image.height ?? undefined,
      byteSize: image.byte_size ?? undefined,
      mimeType: image.mime_type ?? undefined,
    });
    imagesByProduct.set(image.product_id, current);
  });
  return { source: 'supabase', products: rows.map((row) => {
    const images = imagesByProduct.get(row.id) ?? [];
    const productOptions = (options ?? []).filter((option) => option.product_id === row.id);
    const inventory = stock.get(row.id);
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      category: row.category,
      shortDescription: row.short_description,
      description: row.description,
      weight: productOptions[0]?.value ?? '',
      basePrice: row.base_price,
      onlinePrice: row.supply_cost ?? undefined,
      homeSortOrder: row.home_sort_order,
      price: productOptions[0]?.price ?? row.base_price,
      shippingFee: row.shipping_fee,
      shippingBundleQuantity: row.shipping_bundle_quantity,
      withdrawalRestriction: row.withdrawal_restriction ?? '',
      visibility: row.visibility,
      status: row.status,
      imageUrl: images[0]?.url ?? '',
      images,
      inventoryQuantity: inventory?.quantity ?? 0,
      reservedQuantity: inventory?.reserved ?? 0,
      options: productOptions.map((option) => ({
        id: option.id,
        name: option.name,
        value: option.value,
        price: option.price,
        stock: inventory?.available ?? 0,
      })),
      tags: [],
    };
  }) };
}

export interface AdminStoreSettings {
  source: AdminDataSource;
  shippingCutoffTime: string;
  shippingFeePerCarton: number;
  shippingCartonQuantity: number;
  /** null이면 무료배송 없음. 0(전액 무료배송)과 다르다. */
  freeShippingThreshold: number | null;
  heroHeadline: string;
  heroSubheadline: string;
  heroYoutubeUrl: string;
  heroBannerUrl: string;
  heroSlideIntervalSeconds: number;
  siteTheme: 'dealkey_gold' | 'warm_beige' | 'clean_white';
  siteWidth: 'standard' | 'wide';
  siteDensity: 'compact' | 'balanced' | 'spacious';
}

const SETTINGS_FALLBACK = {
  shippingCutoffTime: DEFAULT_SHIPPING_CUTOFF_TIME,
  shippingFeePerCarton: 4000,
  shippingCartonQuantity: 5,
  freeShippingThreshold: null,
  heroHeadline: '',
  heroSubheadline: '',
  heroYoutubeUrl: '',
  heroBannerUrl: '',
  heroSlideIntervalSeconds: 6,
  siteTheme: 'dealkey_gold' as const,
  siteWidth: 'wide' as const,
  siteDensity: 'compact' as const,
};

export async function loadStoreSettings(): Promise<AdminStoreSettings> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const data = await gate.database.prepare(
        'SELECT shipping_cutoff_time, shipping_fee_per_carton, shipping_carton_quantity, free_shipping_threshold, hero_headline, hero_subheadline, hero_youtube_url, hero_banner_path, hero_slide_interval_seconds, site_theme, site_width, site_density FROM store_settings WHERE id = 1 LIMIT 1',
      ).first<{
        shipping_cutoff_time: string; shipping_fee_per_carton: number; shipping_carton_quantity: number; free_shipping_threshold: string | null;
        hero_headline: string; hero_subheadline: string; hero_youtube_url: string; hero_banner_path: string | null; hero_slide_interval_seconds: number;
        site_theme: AdminStoreSettings['siteTheme']; site_width: AdminStoreSettings['siteWidth']; site_density: AdminStoreSettings['siteDensity'];
      }>();
      if (!data) return { source: 'unavailable', ...SETTINGS_FALLBACK };
      return {
        source: 'cloudflare',
        shippingCutoffTime: data.shipping_cutoff_time.slice(0, 5),
        shippingFeePerCarton: data.shipping_fee_per_carton,
        shippingCartonQuantity: data.shipping_carton_quantity,
        freeShippingThreshold: data.free_shipping_threshold === null ? null : Number(data.free_shipping_threshold),
        heroHeadline: data.hero_headline,
        heroSubheadline: data.hero_subheadline,
        heroYoutubeUrl: data.hero_youtube_url,
        heroBannerUrl: data.hero_banner_path ? getProductImageUrl(data.hero_banner_path, '') : '',
        heroSlideIntervalSeconds: data.hero_slide_interval_seconds,
        siteTheme: data.site_theme,
        siteWidth: data.site_width,
        siteDensity: data.site_density,
      };
    } catch {
      return { source: 'unavailable', ...SETTINGS_FALLBACK };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, ...SETTINGS_FALLBACK };
  const client = gate.client;
  const { data, error } = await client
    .from('store_settings')
    .select(
      'shipping_cutoff_time, shipping_fee_per_carton, shipping_carton_quantity, free_shipping_threshold, hero_headline, hero_subheadline, hero_youtube_url, hero_banner_path, hero_slide_interval_seconds, site_theme, site_width, site_density',
    )
    .eq('id', 1)
    .maybeSingle();
  if (error) return { source: 'unavailable', ...SETTINGS_FALLBACK };
  return {
    source: 'supabase',
    shippingCutoffTime: data?.shipping_cutoff_time?.slice(0, 5) ?? DEFAULT_SHIPPING_CUTOFF_TIME,
    shippingFeePerCarton: data?.shipping_fee_per_carton ?? SETTINGS_FALLBACK.shippingFeePerCarton,
    shippingCartonQuantity: data?.shipping_carton_quantity ?? SETTINGS_FALLBACK.shippingCartonQuantity,
    freeShippingThreshold: data?.free_shipping_threshold ?? null,
    heroHeadline: data?.hero_headline ?? '',
    heroSubheadline: data?.hero_subheadline ?? '',
    heroYoutubeUrl: data?.hero_youtube_url ?? '',
    heroBannerUrl: data?.hero_banner_path
      ? getProductImageUrl(data.hero_banner_path, client.storage.from('product-images').getPublicUrl(data.hero_banner_path).data.publicUrl)
      : '',
    heroSlideIntervalSeconds: data?.hero_slide_interval_seconds ?? SETTINGS_FALLBACK.heroSlideIntervalSeconds,
    siteTheme: data?.site_theme ?? SETTINGS_FALLBACK.siteTheme,
    siteWidth: data?.site_width ?? SETTINGS_FALLBACK.siteWidth,
    siteDensity: data?.site_density ?? SETTINGS_FALLBACK.siteDensity,
  };
}

export interface AdminHomeBanner {
  id: string;
  imagePath: string;
  imageUrl: string;
  altText: string;
  sortOrder: number;
  isActive: boolean;
  width?: number;
  height?: number;
}

/** 고객 홈과 같은 활성 카테고리 순서를 관리자 미리보기에 사용한다. */
export async function loadHomeCategoryNames(): Promise<{ source: AdminDataSource; categories: string[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const { results } = await gate.database.prepare('SELECT id, name, parent_id FROM product_categories WHERE is_active = 1 ORDER BY sort_order, name').all<{ id: string; name: string; parent_id: string | null }>();
      const parents = results.filter((row) => !row.parent_id);
      const grouped = parents.flatMap((parent) => {
        const children = results.filter((row) => row.parent_id === parent.id).map((row) => row.name);
        return children.length ? children : [parent.name];
      });
      const claimed = new Set(grouped);
      return { source: 'cloudflare', categories: [...grouped, ...results.filter((row) => row.parent_id && !claimed.has(row.name)).map((row) => row.name)] };
    } catch {
      return { source: 'unavailable', categories: [] };
    }
  }
  if (gate.source !== 'supabase') {
    return {
      source: gate.source,
      categories: gate.source === 'demo' ? [...new Set(DEMO_PRODUCTS.map((product) => product.category))] : [],
    };
  }
  const { data, error } = await gate.client
    .from('product_categories')
    .select('id, name, parent_id, sort_order')
    .eq('is_active', true)
    .order('sort_order')
    .order('name');
  if (error) return { source: 'unavailable', categories: [] };
  const rows = data ?? [];
  const parents = rows.filter((row) => !row.parent_id);
  const grouped = parents.flatMap((parent) => {
    const children = rows.filter((row) => row.parent_id === parent.id).map((row) => row.name);
    return children.length ? children : [parent.name];
  });
  const claimed = new Set(grouped);
  const looseChildren = rows.filter((row) => row.parent_id && !claimed.has(row.name)).map((row) => row.name);
  return { source: 'supabase', categories: [...grouped, ...looseChildren] };
}

/** 홈페이지 꾸미기 화면은 비노출 배너까지 전부 보여줘야 한다. */
export async function loadHomeBanners(): Promise<{ source: AdminDataSource; banners: AdminHomeBanner[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const { results } = await gate.database.prepare(
        'SELECT id, image_path, alt_text, sort_order, is_active, width, height FROM home_banners ORDER BY sort_order, created_at',
      ).all<{ id: string; image_path: string; alt_text: string | null; sort_order: number; is_active: number; width: number | null; height: number | null }>();
      return {
        source: 'cloudflare',
        banners: results.map((banner) => ({
          id: banner.id,
          imagePath: banner.image_path,
          imageUrl: getProductImageUrl(banner.image_path, ''),
          altText: banner.alt_text ?? '',
          sortOrder: banner.sort_order,
          isActive: Boolean(banner.is_active),
          width: banner.width ?? undefined,
          height: banner.height ?? undefined,
        })),
      };
    } catch {
      return { source: 'unavailable', banners: [] };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, banners: [] };
  const client = gate.client;
  const { data, error } = await client
    .from('home_banners')
    .select('id, image_path, alt_text, sort_order, is_active, width, height, created_at')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) return { source: 'unavailable', banners: [] };
  return {
    source: 'supabase',
    banners: (data ?? []).map((banner) => ({
      id: banner.id,
      imagePath: banner.image_path,
      imageUrl: getProductImageUrl(banner.image_path, client.storage.from('product-images').getPublicUrl(banner.image_path).data.publicUrl),
      altText: banner.alt_text,
      sortOrder: banner.sort_order,
      isActive: banner.is_active,
      width: banner.width ?? undefined,
      height: banner.height ?? undefined,
    })),
  };
}

export interface AdminCategory {
  name: string;
  sortOrder: number;
  productCount: number;
  /** 대분류 이름. 비어 있으면 이 카테고리 자체가 대분류다. */
  parentName: string | null;
}

/** 대분류 하나와 그 아래 소분류들. 상품은 소분류에 붙는다. */
export interface CategoryGroup {
  name: string;
  children: string[];
}

/** 카테고리 목록과 각 카테고리에 붙은 상품 수. 상품 수는 삭제 가능 여부 판단에 쓴다. */
export async function loadCategories(): Promise<{ source: AdminDataSource; categories: AdminCategory[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const [{ results: rows }, { results: products }] = await Promise.all([
        gate.database.prepare('SELECT id, name, parent_id, sort_order FROM product_categories ORDER BY sort_order, name').all<{ id: string; name: string; parent_id: string | null; sort_order: number }>(),
        gate.database.prepare('SELECT category FROM products').all<{ category: string }>(),
      ]);
      const counts = new Map<string, number>();
      products.forEach((product) => counts.set(product.category, (counts.get(product.category) ?? 0) + 1));
      const nameById = new Map(rows.map((row) => [row.id, row.name]));
      return {
        source: 'cloudflare',
        categories: rows.map((row) => ({
          name: row.name,
          sortOrder: row.sort_order,
          productCount: counts.get(row.name) ?? 0,
          parentName: row.parent_id ? nameById.get(row.parent_id) ?? null : null,
        })),
      };
    } catch {
      return { source: 'unavailable', categories: [] };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, categories: [] };
  const client = gate.client;
  const [{ data: rows, error }, { data: products }] = await Promise.all([
    client.from('product_categories').select('id, name, parent_id, sort_order').order('sort_order').order('name'),
    client.from('products').select('category'),
  ]);
  if (error) return { source: 'unavailable', categories: [] };
  const counts = new Map<string, number>();
  (products ?? []).forEach((product) => counts.set(product.category, (counts.get(product.category) ?? 0) + 1));
  const nameById = new Map((rows ?? []).map((row) => [row.id, row.name]));
  return {
    source: 'supabase',
    categories: (rows ?? []).map((row) => ({
      name: row.name,
      sortOrder: row.sort_order,
      productCount: counts.get(row.name) ?? 0,
      parentName: row.parent_id ? nameById.get(row.parent_id) ?? null : null,
    })),
  };
}

/** 상품 폼의 선택지. 대분류로 묶어서 내려준다. */
export function toCategoryGroups(categories: AdminCategory[]): CategoryGroup[] {
  const parents = categories.filter((category) => !category.parentName);
  const groups: CategoryGroup[] = parents.map((parent) => ({
    name: parent.name,
    children: categories.filter((category) => category.parentName === parent.name).map((category) => category.name),
  }));
  const claimed = new Set(groups.flatMap((group) => group.children));
  const loose = categories.filter((category) => category.parentName && !claimed.has(category.name)).map((c) => c.name);
  if (loose.length > 0) groups.push({ name: '기타', children: loose });
  return groups;
}

/** 주문 당시 배송지. 주소는 주문 시점 값을 그대로 보관한다(회원이 나중에 바꿔도 변하지 않는다). */
export interface AdminOrderAddress {
  recipientName: string;
  phone: string;
  senderName?: string;
  senderPhone?: string;
  postalCode: string;
  addressLine1: string;
  addressLine2?: string;
  deliveryMessage?: string;
}

export interface AdminOrderItem {
  product: string;
  weight: string;
  quantity: number;
}

export interface AdminOrderRow {
  id: string;
  number: string;
  buyer: string;
  item: string;
  items: AdminOrderItem[];
  amount: number;
  status: string;
  payment: string;
  ref: string;
  createdAt: string;
  /** 주문 당시 배송지. 옛 주문이나 형식이 깨진 주문은 undefined일 수 있다. */
  address?: AdminOrderAddress;
}

/** 옵션값이나 상품명에서 배송·출고용 중량을 뽑는다. 예: "구성: 300g" → "300g". */
function extractOrderItemWeight(optionName: string | null | undefined, productName: string): string {
  const measurement = /\b\d+(?:\.\d+)?\s?(?:kg|g|mg|ml|l)\b/i;
  const optionValue = optionName?.replace(/^[^:]+:\s*/, '').trim() ?? '';
  return optionValue.match(measurement)?.[0] ?? productName.match(measurement)?.[0] ?? '';
}

/** address_snapshot은 jsonb라 무엇이든 들어올 수 있다. 화면에 넘기기 전에 모양을 확인한다. */
function toOrderAddress(value: unknown): AdminOrderAddress | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const text = (key: string) => {
    const value = raw[key];
    return typeof value === 'string' ? value.trim() : '';
  };
  const recipientName = text('recipientName');
  const addressLine1 = text('addressLine1');
  if (!recipientName && !addressLine1) return undefined;
  return {
    recipientName,
    phone: text('phone'),
    senderName: text('senderName') || undefined,
    senderPhone: text('senderPhone') || undefined,
    postalCode: text('postalCode'),
    addressLine1,
    addressLine2: text('addressLine2') || undefined,
    deliveryMessage: text('deliveryMessage') || undefined,
  };
}

const demoAddress: AdminOrderAddress = {
  recipientName: '김*현', phone: '010-0000-0000', postalCode: '10359',
  addressLine1: '경기도 고양시 일산동구 일산로441번길 16-12', addressLine2: '3층',
};

const demoOrders: AdminOrderRow[] = [
  { id: 'demo-1', number: 'CC-20260819-001', buyer: '김*현', item: '육포 420g × 2', items: [{ product: '육포 420g', weight: '420g', quantity: 2 }], amount: 104000, status: 'paid', payment: 'paid', ref: 'KGY001', createdAt: '2026-08-19', address: demoAddress },
  { id: 'demo-2', number: 'CC-20260818-014', buyer: '박*진', item: '육포 600g × 1', items: [{ product: '육포 600g', weight: '600g', quantity: 1 }], amount: 72000, status: 'preparing', payment: 'paid', ref: 'LEE001', createdAt: '2026-08-18', address: { ...demoAddress, recipientName: '박*진' } },
  { id: 'demo-3', number: 'CC-20260818-011', buyer: '이*우', item: '육포 300g × 4', items: [{ product: '육포 300g', weight: '300g', quantity: 4 }], amount: 156000, status: 'shipped', payment: 'paid', ref: 'JIHYE01', createdAt: '2026-08-18', address: { ...demoAddress, recipientName: '이*우' } },
];

export async function loadAdminOrders(): Promise<{ source: AdminDataSource; orders: AdminOrderRow[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const [{ results: orders }, { results: items }] = await Promise.all([
        gate.database.prepare(`
          SELECT o.id, o.order_number, o.buyer_user_id, p.display_name,
                 o.referral_code, o.status, o.paid_amount, o.created_at, o.address_snapshot,
                 (SELECT pay.status FROM payments pay WHERE pay.order_id = o.id ORDER BY pay.created_at DESC LIMIT 1) AS payment_status
          FROM orders o
          LEFT JOIN profiles p ON p.id = o.buyer_user_id
          ORDER BY o.created_at DESC
        `).all<{
          id: string; order_number: string; buyer_user_id: string; display_name: string | null;
          referral_code: string | null; status: string; paid_amount: number; created_at: string;
          address_snapshot: unknown; payment_status: string | null;
        }>(),
        gate.database.prepare(`
          SELECT oi.order_id, oi.product_name_snapshot, oi.option_name_snapshot, oi.quantity
          FROM order_items oi
          INNER JOIN orders o ON o.id = oi.order_id
        `).all<{ order_id: string; product_name_snapshot: string; option_name_snapshot: string | null; quantity: number }>(),
      ]);
      const itemsByOrder = new Map<string, AdminOrderRow['items']>();
      for (const item of items) {
        const list = itemsByOrder.get(item.order_id) ?? [];
        list.push({
          product: item.product_name_snapshot,
          weight: extractOrderItemWeight(item.option_name_snapshot, item.product_name_snapshot),
          quantity: item.quantity,
        });
        itemsByOrder.set(item.order_id, list);
      }
      return {
        source: 'cloudflare',
        orders: orders.map((order) => {
          const orderItems = itemsByOrder.get(order.id) ?? [];
          return {
            id: order.id,
            number: order.order_number,
            buyer: order.display_name ?? `${order.buyer_user_id.slice(0, 6)}*`,
            item: orderItems.map((item) => `${item.product} × ${item.quantity}`).join(', '),
            items: orderItems,
            amount: order.paid_amount,
            status: order.status,
            payment: order.payment_status ?? 'pending',
            ref: order.referral_code ?? '—',
            createdAt: order.created_at,
            address: toOrderAddress(order.address_snapshot),
          };
        }),
      };
    } catch {
      return { source: 'unavailable', orders: [] };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, orders: gate.source === 'demo' ? demoOrders : [] };
  const client = gate.client;
  // address_snapshot을 빼먹어서 주문 관리 화면에 배송지가 아예 뜨지 않았다.
  // 값은 처음부터 DB에 정상으로 들어 있었고, 가져오는 쪽에만 빠져 있었다.
  const { data: orders, error } = await client.from('orders').select('id, order_number, buyer_user_id, referral_code, status, paid_amount, created_at, address_snapshot').order('created_at', { ascending: false });
  if (error || !orders) return { source: 'unavailable', orders: [] };
  const orderIds = orders.map((order) => order.id);
  const [{ data: items }, { data: payments }, { data: profiles }] = await Promise.all([
    orderIds.length ? client.from('order_items').select('order_id, product_name_snapshot, option_name_snapshot, quantity').in('order_id', orderIds) : Promise.resolve({ data: [] }),
    orderIds.length ? client.from('payments').select('order_id, status').in('order_id', orderIds) : Promise.resolve({ data: [] }),
    client.from('profiles').select('id, display_name').in('id', orders.map((order) => order.buyer_user_id)),
  ]);
  const names = new Map((profiles ?? []).map((profile) => [profile.id, profile.display_name ?? `${profile.id.slice(0, 6)}*`]));
  const paymentStatus = new Map((payments ?? []).map((payment) => [payment.order_id, payment.status]));
  return {
    source: 'supabase',
    orders: orders.map((order) => {
      const orderItems = (items ?? [])
        .filter((item) => item.order_id === order.id)
        .map((item) => ({
          product: item.product_name_snapshot,
          weight: extractOrderItemWeight(item.option_name_snapshot, item.product_name_snapshot),
          quantity: item.quantity,
        }));
      return {
        id: order.id,
        number: order.order_number,
        buyer: names.get(order.buyer_user_id) ?? '회원',
        item: orderItems.map((item) => `${item.product} × ${item.quantity}`).join(', '),
        items: orderItems,
        amount: order.paid_amount,
        status: order.status,
        payment: paymentStatus.get(order.id) ?? 'pending',
        ref: order.referral_code ?? '—',
        createdAt: order.created_at,
        address: toOrderAddress(order.address_snapshot),
      };
    }),
  };
}

export async function loadAdminReferralCodes(): Promise<{ source: AdminDataSource; codes: (ReferralCode & { members: number; l1Commission: number; l2Commission: number })[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const [{ results: codes }, { results: relationships }, { results: commissions }, { results: profiles }] = await Promise.all([
        gate.database.prepare('SELECT id, code, owner_user_id, campaign_id, status, starts_at, expires_at FROM referral_codes ORDER BY created_at DESC').all<{
          id: string; code: string; owner_user_id: string; campaign_id: string | null; status: ReferralCode['status']; starts_at: string | null; expires_at: string | null;
        }>(),
        gate.database.prepare('SELECT referral_code_id, COUNT(*) AS count FROM referral_relationships GROUP BY referral_code_id').all<{ referral_code_id: string; count: number }>(),
        gate.database.prepare('SELECT beneficiary_user_id, depth, SUM(commission_amount) AS amount FROM commissions GROUP BY beneficiary_user_id, depth').all<{ beneficiary_user_id: string; depth: number; amount: number }>(),
        gate.database.prepare('SELECT id, display_name FROM profiles').all<{ id: string; display_name: string | null }>(),
      ]);
      const memberCounts = new Map(relationships.map((row) => [row.referral_code_id, row.count]));
      const commissionTotals = new Map<string, { l1: number; l2: number }>();
      commissions.forEach((row) => {
        const current = commissionTotals.get(row.beneficiary_user_id) ?? { l1: 0, l2: 0 };
        if (row.depth === 1) current.l1 = row.amount; else if (row.depth === 2) current.l2 = row.amount;
        commissionTotals.set(row.beneficiary_user_id, current);
      });
      const names = new Map(profiles.map((profile) => [profile.id, profile.display_name ?? profile.id]));
      return { source: 'cloudflare', codes: codes.map((code) => ({ id: code.id, code: code.code, ownerUserId: code.owner_user_id,
        ownerName: names.get(code.owner_user_id) ?? code.owner_user_id, campaignId: code.campaign_id ?? undefined, status: code.status,
        startsAt: code.starts_at ?? undefined, expiresAt: code.expires_at ?? undefined, members: memberCounts.get(code.id) ?? 0,
        l1Commission: commissionTotals.get(code.owner_user_id)?.l1 ?? 0, l2Commission: commissionTotals.get(code.owner_user_id)?.l2 ?? 0 })) };
    } catch {
      return { source: 'unavailable', codes: [] };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, codes: gate.source === 'demo' ? DEMO_REFERRAL_CODES.map((code, index) => ({ ...code, members: [47, 31, 18][index] ?? 0, l1Commission: [102400, 52320, 44160][index] ?? 0, l2Commission: [19620, 0, 8400][index] ?? 0 })) : [] };
  const client = gate.client;
  const { data: codes, error } = await client.from('referral_codes').select('id, code, owner_user_id, campaign_id, status, starts_at, expires_at, created_at').order('created_at', { ascending: false });
  if (error || !codes) return { source: 'unavailable', codes: [] };
  const [{ data: relationships }, { data: commissions }, { data: profiles }] = await Promise.all([
    client.from('referral_relationships').select('referral_code_id'),
    client.from('commissions').select('beneficiary_user_id, depth, commission_amount'),
    client.from('profiles').select('id, display_name').in('id', codes.map((code) => code.owner_user_id)),
  ]);
  const memberCounts = new Map<string, number>();
  (relationships ?? []).forEach((relation) => memberCounts.set(relation.referral_code_id, (memberCounts.get(relation.referral_code_id) ?? 0) + 1));
  const commissionTotals = new Map<string, { l1: number; l2: number }>();
  (commissions ?? []).forEach((commission) => { const current = commissionTotals.get(commission.beneficiary_user_id) ?? { l1: 0, l2: 0 }; if (commission.depth === 1) current.l1 += commission.commission_amount; else current.l2 += commission.commission_amount; commissionTotals.set(commission.beneficiary_user_id, current); });
  const names = new Map((profiles ?? []).map((profile) => [profile.id, profile.display_name ?? profile.id]));
  return { source: 'supabase', codes: codes.map((code) => ({ id: code.id, code: code.code, ownerUserId: code.owner_user_id, ownerName: names.get(code.owner_user_id) ?? code.owner_user_id, campaignId: code.campaign_id ?? undefined, status: code.status, startsAt: code.starts_at ?? undefined, expiresAt: code.expires_at ?? undefined, members: memberCounts.get(code.id) ?? 0, l1Commission: commissionTotals.get(code.owner_user_id)?.l1 ?? 0, l2Commission: commissionTotals.get(code.owner_user_id)?.l2 ?? 0 })) };
}

export async function loadAdminPromotions(): Promise<{ source: AdminDataSource; promotions: PromotionCode[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const { results } = await gate.database.prepare(
        'SELECT c.id, c.code, c.status, c.starts_at, c.expires_at, c.total_usage_limit, c.per_member_usage_limit, c.usage_count, r.product_ids, r.referral_code_ids, r.minimum_order_amount, r.minimum_quantity, r.discount_rate, r.discount_amount FROM promotion_codes c LEFT JOIN promotion_rules r ON r.promotion_code_id = c.id ORDER BY c.code',
      ).all<{
        id: string; code: string; status: PromotionCode['status']; starts_at: string | null; expires_at: string | null;
        total_usage_limit: number | null; per_member_usage_limit: number | null; usage_count: number; product_ids: string | null;
        referral_code_ids: string | null; minimum_order_amount: number | null; minimum_quantity: number | null; discount_rate: number | null; discount_amount: number | null;
      }>();
      const parseIds = (value: string | null) => {
        try { const parsed: unknown = JSON.parse(value ?? '[]'); return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []; }
        catch { return []; }
      };
      return { source: 'cloudflare', promotions: results.map((row) => ({
        id: row.id, code: row.code, status: row.status, startsAt: row.starts_at ?? undefined, expiresAt: row.expires_at ?? undefined,
        totalUsageLimit: row.total_usage_limit ?? undefined, perMemberUsageLimit: row.per_member_usage_limit ?? undefined, usageCount: row.usage_count,
        rule: { productIds: parseIds(row.product_ids), referralCodeIds: parseIds(row.referral_code_ids), minimumOrderAmount: row.minimum_order_amount ?? undefined,
          minimumQuantity: row.minimum_quantity ?? undefined, discountRate: row.discount_rate ?? undefined, discountAmount: row.discount_amount ?? undefined },
      })) };
    } catch {
      return { source: 'unavailable', promotions: [] };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, promotions: gate.source === 'demo' ? DEMO_PROMOTIONS : [] };
  const client = gate.client;
  const { data: codes, error } = await client.from('promotion_codes').select('id, code, status, starts_at, expires_at, total_usage_limit, per_member_usage_limit, usage_count').order('code');
  if (error || !codes) return { source: 'unavailable', promotions: [] };
  const { data: rules } = await client.from('promotion_rules').select('promotion_code_id, product_ids, referral_code_ids, minimum_order_amount, minimum_quantity, discount_rate, discount_amount').in('promotion_code_id', codes.map((code) => code.id));
  return { source: 'supabase', promotions: codes.map((code) => { const rule = (rules ?? []).find((candidate) => candidate.promotion_code_id === code.id); return { id: code.id, code: code.code, status: code.status, startsAt: code.starts_at ?? undefined, expiresAt: code.expires_at ?? undefined, totalUsageLimit: code.total_usage_limit ?? undefined, perMemberUsageLimit: code.per_member_usage_limit ?? undefined, usageCount: code.usage_count, rule: { productIds: rule?.product_ids ?? [], referralCodeIds: rule?.referral_code_ids ?? [], minimumOrderAmount: rule?.minimum_order_amount ?? undefined, minimumQuantity: rule?.minimum_quantity ?? undefined, discountRate: rule?.discount_rate ?? undefined, discountAmount: rule?.discount_amount ?? undefined } }; }) };
}

export async function loadAdminLeads(): Promise<{ source: AdminDataSource; leads: B2BLead[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const { results } = await gate.database.prepare('SELECT id, company_name, contact_name, phone, email, requested_product, quantity, desired_delivery_date, budget, memo, status, created_at FROM b2b_leads ORDER BY created_at DESC').all<{
        id: string; company_name: string; contact_name: string; phone: string; email: string; requested_product: string; quantity: number;
        desired_delivery_date: string | null; budget: number | null; memo: string | null; status: B2BLead['status']; created_at: string;
      }>();
      return { source: 'cloudflare', leads: results.map((lead) => ({
        id: lead.id, companyName: lead.company_name, contactName: lead.contact_name, phone: lead.phone, email: lead.email,
        requestedProduct: lead.requested_product, quantity: lead.quantity, desiredDeliveryDate: lead.desired_delivery_date ?? undefined,
        budget: lead.budget ?? undefined, memo: lead.memo ?? undefined, status: lead.status, createdAt: lead.created_at,
      })) };
    } catch {
      return { source: 'unavailable', leads: [] };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, leads: gate.source === 'demo' ? [{ id: 'demo-lead-1', companyName: '그린파트너스', contactName: '박지훈', phone: '010-0000-0000', email: 'demo@example.com', requestedProduct: '육포 420g', quantity: 200, desiredDeliveryDate: '2026-09-10', status: 'new', createdAt: '2026-08-19' }] : [] };
  const client = gate.client;
  const { data, error } = await client.from('b2b_leads').select('id, company_name, contact_name, phone, email, requested_product, quantity, desired_delivery_date, budget, memo, status, created_at').order('created_at', { ascending: false });
  if (error || !data) return { source: 'unavailable', leads: [] };
  return { source: 'supabase', leads: data.map((lead) => ({ id: lead.id, companyName: lead.company_name, contactName: lead.contact_name, phone: lead.phone, email: lead.email, requestedProduct: lead.requested_product, quantity: lead.quantity, desiredDeliveryDate: lead.desired_delivery_date ?? undefined, budget: lead.budget ?? undefined, memo: lead.memo ?? undefined, status: lead.status, createdAt: lead.created_at })) };
}

export async function loadAdminSummary() {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const [members, sales, commissions, leads] = await Promise.all([
        gate.database.prepare('SELECT COUNT(*) AS count FROM profiles').first<{ count: number }>(),
        gate.database.prepare("SELECT COALESCE(SUM(paid_amount), 0) AS total FROM orders WHERE status = 'paid'").first<{ total: number }>(),
        gate.database.prepare("SELECT COALESCE(SUM(commission_amount), 0) AS total FROM commissions WHERE status IN ('approved', 'payable')").first<{ total: number }>(),
        gate.database.prepare("SELECT COUNT(*) AS count FROM b2b_leads WHERE status <> 'closed'").first<{ count: number }>(),
      ]);
      if (!members || !sales || !commissions || !leads) throw new Error('Cloudflare summary query returned no result.');
      return { source: 'cloudflare' as const, members: members.count, sales: sales.total, payableCommission: commissions.total, leads: leads.count };
    } catch {
      return { source: 'unavailable' as const, members: 0, sales: 0, payableCommission: 0, leads: 0 };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, members: 128, sales: 2486000, payableCommission: 184200, leads: 7 };
  const client = gate.client;
  const [{ count: members }, { data: paidOrders }, { data: commissions }, { count: leads }] = await Promise.all([
    client.from('profiles').select('id', { count: 'exact', head: true }),
    client.from('orders').select('paid_amount').eq('status', 'paid'),
    client.from('commissions').select('commission_amount, status').in('status', ['approved', 'payable']),
    client.from('b2b_leads').select('id', { count: 'exact', head: true }).neq('status', 'closed'),
  ]);
  return { source: 'supabase' as const, members: members ?? 0, sales: (paidOrders ?? []).reduce((sum, order) => sum + order.paid_amount, 0), payableCommission: (commissions ?? []).reduce((sum, commission) => sum + commission.commission_amount, 0), leads: leads ?? 0 };
}

export interface AdminSettlementRow { id: string; owner: string; depth: 1 | 2; base: number; rate: number; amount: number; status: string; createdAt: string }

export async function loadAdminSettlements(): Promise<{ source: AdminDataSource; settlements: AdminSettlementRow[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const { results } = await gate.database.prepare(
        'SELECT c.id, c.beneficiary_user_id, c.depth, c.commission_base, c.commission_rate, c.commission_amount, c.status, c.created_at, p.display_name FROM commissions c LEFT JOIN profiles p ON p.id = c.beneficiary_user_id ORDER BY c.created_at DESC',
      ).all<{ id: string; beneficiary_user_id: string; depth: 1 | 2; commission_base: number; commission_rate: number; commission_amount: number; status: string; created_at: string; display_name: string | null }>();
      return { source: 'cloudflare', settlements: results.map((row) => ({ id: row.id, owner: row.display_name ?? row.beneficiary_user_id,
        depth: row.depth, base: row.commission_base, rate: row.commission_rate, amount: row.commission_amount, status: row.status, createdAt: row.created_at })) };
    } catch {
      return { source: 'unavailable', settlements: [] };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, settlements: gate.source === 'demo' ? [{ id: 'COM-001', owner: '김건엽', depth: 1, base: 1280000, rate: 0.08, amount: 102400, status: 'payable', createdAt: '2026-08-19' }, { id: 'COM-002', owner: '이정복', depth: 2, base: 654000, rate: 0.03, amount: 19620, status: 'payable', createdAt: '2026-08-19' }, { id: 'COM-003', owner: '지혜 파트너', depth: 1, base: 552000, rate: 0.08, amount: 44160, status: 'approved', createdAt: '2026-08-19' }] : [] };
  const client = gate.client;
  const { data: commissions, error } = await client.from('commissions').select('id, beneficiary_user_id, depth, commission_base, commission_rate, commission_amount, status, created_at').order('created_at', { ascending: false });
  if (error || !commissions) return { source: 'unavailable', settlements: [] };
  const { data: profiles } = await client.from('profiles').select('id, display_name').in('id', commissions.map((commission) => commission.beneficiary_user_id));
  const names = new Map((profiles ?? []).map((profile) => [profile.id, profile.display_name ?? profile.id]));
  return { source: 'supabase', settlements: commissions.map((commission) => ({ id: commission.id, owner: names.get(commission.beneficiary_user_id) ?? commission.beneficiary_user_id, depth: commission.depth, base: commission.commission_base, rate: commission.commission_rate, amount: commission.commission_amount, status: commission.status, createdAt: commission.created_at })) };
}

export interface AdminMemberRow {
  id: string;
  name: string;
  role: string;
  createdAt: string;
  referrals: number;
  orders: number;
  sales: number;
  commission: number;
}

const demoMembers: AdminMemberRow[] = [
  { id: 'user-kgy', name: '김건엽', role: 'operator', createdAt: '2026-08-01', referrals: 47, orders: 22, sales: 1280000, commission: 102400 },
  { id: 'user-lee', name: '이정복', role: 'admin', createdAt: '2026-08-01', referrals: 31, orders: 14, sales: 654000, commission: 19620 },
  { id: 'user-jihye', name: '지혜 파트너', role: 'customer', createdAt: '2026-08-04', referrals: 18, orders: 9, sales: 552000, commission: 44160 },
];

export async function loadAdminMembers(): Promise<{ source: AdminDataSource; members: AdminMemberRow[] }> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const [{ results: profiles }, { results: relationships }, { results: orders }, { results: commissions }] = await Promise.all([
        gate.database.prepare('SELECT id, display_name, role, created_at FROM profiles ORDER BY created_at DESC').all<{ id: string; display_name: string | null; role: string; created_at: string }>(),
        gate.database.prepare('SELECT referrer_user_id FROM referral_relationships').all<{ referrer_user_id: string }>(),
        gate.database.prepare('SELECT buyer_user_id, paid_amount, status FROM orders').all<{ buyer_user_id: string; paid_amount: number; status: string }>(),
        gate.database.prepare('SELECT beneficiary_user_id, commission_amount, status FROM commissions').all<{ beneficiary_user_id: string; commission_amount: number; status: string }>(),
      ]);
      const referralCounts = new Map<string, number>();
      relationships.forEach((row) => referralCounts.set(row.referrer_user_id, (referralCounts.get(row.referrer_user_id) ?? 0) + 1));
      const orderStats = new Map<string, { orders: number; sales: number }>();
      orders.forEach((order) => {
        if (['cancelled', 'refunded'].includes(order.status)) return;
        const current = orderStats.get(order.buyer_user_id) ?? { orders: 0, sales: 0 };
        current.orders += 1;
        current.sales += order.paid_amount;
        orderStats.set(order.buyer_user_id, current);
      });
      const commissionTotals = new Map<string, number>();
      commissions.forEach((commission) => {
        if (commission.status === 'reversed' || commission.status === 'cancelled') return;
        commissionTotals.set(commission.beneficiary_user_id, (commissionTotals.get(commission.beneficiary_user_id) ?? 0) + commission.commission_amount);
      });
      return {
        source: 'cloudflare',
        members: profiles.map((profile) => ({
          id: profile.id,
          name: profile.display_name ?? profile.id,
          role: profile.role,
          createdAt: profile.created_at,
          referrals: referralCounts.get(profile.id) ?? 0,
          orders: orderStats.get(profile.id)?.orders ?? 0,
          sales: orderStats.get(profile.id)?.sales ?? 0,
          commission: commissionTotals.get(profile.id) ?? 0,
        })),
      };
    } catch {
      return { source: 'unavailable', members: [] };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, members: gate.source === 'demo' ? demoMembers : [] };
  const client = gate.client;
  const [{ data: profiles, error }, { data: relationships }, { data: orders }, { data: commissions }] = await Promise.all([
    client.from('profiles').select('id, display_name, role, created_at').order('created_at', { ascending: false }),
    client.from('referral_relationships').select('referrer_user_id'),
    client.from('orders').select('buyer_user_id, paid_amount, status'),
    client.from('commissions').select('beneficiary_user_id, commission_amount, status'),
  ]);
  if (error || !profiles) return { source: 'unavailable', members: [] };
  const referralCounts = new Map<string, number>();
  (relationships ?? []).forEach((row) => referralCounts.set(row.referrer_user_id, (referralCounts.get(row.referrer_user_id) ?? 0) + 1));
  const orderStats = new Map<string, { orders: number; sales: number }>();
  (orders ?? []).forEach((order) => {
    if (['cancelled', 'refunded'].includes(order.status)) return;
    const current = orderStats.get(order.buyer_user_id) ?? { orders: 0, sales: 0 };
    current.orders += 1;
    current.sales += order.paid_amount;
    orderStats.set(order.buyer_user_id, current);
  });
  const commissionTotals = new Map<string, number>();
  (commissions ?? []).forEach((commission) => {
    if (commission.status === 'reversed' || commission.status === 'cancelled') return;
    commissionTotals.set(commission.beneficiary_user_id, (commissionTotals.get(commission.beneficiary_user_id) ?? 0) + commission.commission_amount);
  });
  return { source: 'supabase', members: profiles.map((profile) => ({ id: profile.id, name: profile.display_name ?? profile.id, role: profile.role, createdAt: profile.created_at, referrals: referralCounts.get(profile.id) ?? 0, orders: orderStats.get(profile.id)?.orders ?? 0, sales: orderStats.get(profile.id)?.sales ?? 0, commission: commissionTotals.get(profile.id) ?? 0 })) };
}

export interface AdminReferralMetric { code: string; landings: number; signups: number; orders: number; sales: number }
export interface AdminChannelMetric { source: string; events: number }
export interface AdminAnalyticsData { source: AdminDataSource; funnel: { landings: number; signups: number; orders: number }; referrals: AdminReferralMetric[]; channels: AdminChannelMetric[] }

const demoAnalytics: AdminAnalyticsData = {
  source: 'demo',
  funnel: { landings: 412, signups: 128, orders: 45 },
  referrals: [
    { code: 'KGY001', landings: 168, signups: 47, orders: 22, sales: 1280000 },
    { code: 'LEE001', landings: 103, signups: 31, orders: 14, sales: 654000 },
    { code: 'JIHYE01', landings: 62, signups: 18, orders: 9, sales: 552000 },
  ],
  channels: [{ source: 'partner', events: 168 }, { source: 'email', events: 103 }, { source: 'direct', events: 141 }],
};

export async function loadAdminAnalytics(): Promise<AdminAnalyticsData> {
  const gate = await adminGate();
  if (gate.source !== 'supabase') return gate.source === 'demo' ? demoAnalytics : { source: gate.source, funnel: { landings: 0, signups: 0, orders: 0 }, referrals: [], channels: [] };
  const client = gate.client;
  const [{ data: events, error }, { data: orders }] = await Promise.all([
    client.from('analytics_events').select('event_name, referral_code, utm_source'),
    client.from('orders').select('referral_code, paid_amount, status'),
  ]);
  if (error || !events) return { source: 'unavailable', funnel: { landings: 0, signups: 0, orders: 0 }, referrals: [], channels: [] };
  const referralMap = new Map<string, AdminReferralMetric>();
  const channelMap = new Map<string, number>();
  let landings = 0;
  let signups = 0;
  events.forEach((event) => {
    if (event.event_name === 'landing') landings += 1;
    if (event.event_name === 'signup') signups += 1;
    const code = event.referral_code ?? '(direct)';
    const metric = referralMap.get(code) ?? { code, landings: 0, signups: 0, orders: 0, sales: 0 };
    if (event.event_name === 'landing') metric.landings += 1;
    if (event.event_name === 'signup') metric.signups += 1;
    referralMap.set(code, metric);
    const channel = event.utm_source ?? '(direct)';
    channelMap.set(channel, (channelMap.get(channel) ?? 0) + 1);
  });
  let orderCount = 0;
  (orders ?? []).forEach((order) => {
    if (['cancelled', 'refunded'].includes(order.status)) return;
    orderCount += 1;
    const code = order.referral_code ?? '(direct)';
    const metric = referralMap.get(code) ?? { code, landings: 0, signups: 0, orders: 0, sales: 0 };
    metric.orders += 1;
    metric.sales += order.paid_amount;
    referralMap.set(code, metric);
  });
  return { source: 'supabase', funnel: { landings, signups, orders: orderCount }, referrals: [...referralMap.values()].sort((a, b) => b.sales - a.sales), channels: [...channelMap.entries()].map(([sourceName, eventsCount]) => ({ source: sourceName, events: eventsCount })).sort((a, b) => b.events - a.events) };
}

export interface DashboardMetrics {
  source: AdminDataSource;
  /** 오늘(Asia/Seoul) 결제 완료된 주문 수와 매출. */
  todayOrders: number;
  todaySales: number;
  /** 결제는 됐는데 아직 출고 전. 대표님이 매일 아침 제일 먼저 볼 숫자다. */
  unshippedOrders: number;
  /** 승인됐거나 지급대기인 추천 보상 합계 = 곧 나갈 돈. */
  payableCommission: number;
  /** 아직 확정 전(pending) 보상. 반품 가능성이 남아 있어 따로 본다. */
  pendingCommission: number;
  topProducts: { name: string; quantity: number; sales: number }[];
  topReferrals: { code: string; label: string | null; orders: number; sales: number }[];
}

const EMPTY_METRICS = {
  todayOrders: 0,
  todaySales: 0,
  unshippedOrders: 0,
  payableCommission: 0,
  pendingCommission: 0,
  topProducts: [] as DashboardMetrics['topProducts'],
  topReferrals: [] as DashboardMetrics['topReferrals'],
};

/** 매출로 인정하는 상태. 취소·환불은 제외한다. */
const REVENUE_STATUSES = ['paid', 'preparing', 'shipped', 'delivered', 'partially_refunded'];
/** 결제됐지만 아직 고객 손에 가지 않은 상태. */
const UNSHIPPED_STATUSES = ['paid', 'preparing'];

/**
 * 대표님이 매일 보는 한 화면.
 * "오늘 얼마 팔렸고, 뭘 보내야 하고, 얼마를 정산해야 하는가"만 답하면 된다.
 */
export async function loadDashboardMetrics(): Promise<DashboardMetrics> {
  const gate = await adminGate();
  if (gate.source === 'cloudflare') {
    try {
      const nowSeoul = new Date(Date.now() + 9 * 60 * 60 * 1000);
      const startSeoul = new Date(Date.UTC(nowSeoul.getUTCFullYear(), nowSeoul.getUTCMonth(), nowSeoul.getUTCDate()));
      const todayStartUtc = new Date(startSeoul.getTime() - 9 * 60 * 60 * 1000).toISOString();
      const revenuePlaceholders = REVENUE_STATUSES.map(() => '?').join(', ');
      const [today, unshipped, commissions, topProducts, topReferrals] = await Promise.all([
        gate.database.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(paid_amount), 0) AS sales FROM orders WHERE status IN (${revenuePlaceholders}) AND created_at >= ?`)
          .bind(...REVENUE_STATUSES, todayStartUtc).first<{ count: number; sales: number }>(),
        gate.database.prepare("SELECT COUNT(*) AS count FROM orders WHERE status IN ('paid', 'preparing')")
          .first<{ count: number }>(),
        gate.database.prepare("SELECT status, COALESCE(SUM(commission_amount), 0) AS total FROM commissions WHERE status IN ('pending', 'approved', 'payable') GROUP BY status")
          .all<{ status: string; total: number }>(),
        gate.database.prepare(`
          SELECT oi.product_name_snapshot AS name, SUM(oi.quantity) AS quantity, SUM(oi.subtotal) AS sales
          FROM order_items oi INNER JOIN orders o ON o.id = oi.order_id
          WHERE o.status IN (${revenuePlaceholders})
          GROUP BY oi.product_name_snapshot ORDER BY quantity DESC LIMIT 6
        `).bind(...REVENUE_STATUSES).all<{ name: string; quantity: number; sales: number }>(),
        gate.database.prepare(`
          SELECT COALESCE(o.referral_code, '(추천 코드 없음)') AS code, rc.label,
                 COUNT(*) AS orders, SUM(o.paid_amount) AS sales
          FROM orders o LEFT JOIN referral_codes rc ON rc.code = o.referral_code
          WHERE o.status IN (${revenuePlaceholders})
          GROUP BY code, rc.label ORDER BY sales DESC LIMIT 6
        `).bind(...REVENUE_STATUSES).all<{ code: string; label: string | null; orders: number; sales: number }>(),
      ]);
      if (!today || !unshipped) throw new Error('Cloudflare dashboard query returned no result.');
      const commissionTotals = new Map(commissions.results.map((row) => [row.status, row.total]));
      return {
        source: 'cloudflare',
        todayOrders: today.count,
        todaySales: today.sales,
        unshippedOrders: unshipped.count,
        payableCommission: (commissionTotals.get('approved') ?? 0) + (commissionTotals.get('payable') ?? 0),
        pendingCommission: commissionTotals.get('pending') ?? 0,
        topProducts: topProducts.results,
        topReferrals: topReferrals.results,
      };
    } catch {
      return { source: 'unavailable', ...EMPTY_METRICS };
    }
  }
  if (gate.source !== 'supabase') return { source: gate.source, ...EMPTY_METRICS };
  const client = gate.client;

  // 한국 시간 기준 오늘 0시. 서버가 UTC라 날짜 경계가 9시간 어긋나면
  // 아침 9시 전 주문이 어제로 잡힌다.
  const nowSeoul = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const startSeoul = new Date(Date.UTC(nowSeoul.getUTCFullYear(), nowSeoul.getUTCMonth(), nowSeoul.getUTCDate()));
  const todayStartUtc = new Date(startSeoul.getTime() - 9 * 60 * 60 * 1000).toISOString();

  const [ordersToday, unshipped, commissions, recentOrders] = await Promise.all([
    client.from('orders').select('paid_amount').in('status', REVENUE_STATUSES).gte('created_at', todayStartUtc),
    client.from('orders').select('id', { count: 'exact', head: true }).in('status', UNSHIPPED_STATUSES),
    client.from('commissions').select('commission_amount, status').in('status', ['pending', 'approved', 'payable']),
    client.from('orders').select('id, referral_code, paid_amount').in('status', REVENUE_STATUSES),
  ]);

  if (ordersToday.error || commissions.error || recentOrders.error) {
    return { source: 'unavailable', ...EMPTY_METRICS };
  }

  const todayRows = ordersToday.data ?? [];
  const commissionRows = commissions.data ?? [];
  const orderRows = recentOrders.data ?? [];

  // 상품별 판매량은 order_items에서. 취소된 주문의 항목은 빼야 한다.
  const revenueOrderIds = orderRows.map((row) => row.id);
  const itemsResult = revenueOrderIds.length
    ? await client.from('order_items').select('product_name_snapshot, quantity, subtotal').in('order_id', revenueOrderIds)
    : { data: [], error: null };

  const productMap = new Map<string, { quantity: number; sales: number }>();
  (itemsResult.data ?? []).forEach((item) => {
    const current = productMap.get(item.product_name_snapshot) ?? { quantity: 0, sales: 0 };
    current.quantity += item.quantity;
    current.sales += item.subtotal;
    productMap.set(item.product_name_snapshot, current);
  });

  // 코드값만 보여주면 어느 게 릴스용인지 알 수 없다. 라벨을 함께 읽는다.
  const { data: codeRows } = await client.from('referral_codes').select('code, label');
  const labelByCode = new Map((codeRows ?? []).map((row) => [row.code, row.label as string | null]));

  const referralMap = new Map<string, { orders: number; sales: number }>();
  orderRows.forEach((order) => {
    const code = order.referral_code ?? '(추천 코드 없음)';
    const current = referralMap.get(code) ?? { orders: 0, sales: 0 };
    current.orders += 1;
    current.sales += order.paid_amount;
    referralMap.set(code, current);
  });

  return {
    source: 'supabase',
    todayOrders: todayRows.length,
    todaySales: todayRows.reduce((sum, row) => sum + row.paid_amount, 0),
    unshippedOrders: unshipped.count ?? 0,
    payableCommission: commissionRows
      .filter((row) => row.status === 'approved' || row.status === 'payable')
      .reduce((sum, row) => sum + row.commission_amount, 0),
    pendingCommission: commissionRows
      .filter((row) => row.status === 'pending')
      .reduce((sum, row) => sum + row.commission_amount, 0),
    topProducts: [...productMap.entries()]
      .map(([name, value]) => ({ name, ...value }))
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, 6),
    topReferrals: [...referralMap.entries()]
      .map(([code, value]) => ({ code, label: labelByCode.get(code) ?? null, ...value }))
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 6),
  };
}
