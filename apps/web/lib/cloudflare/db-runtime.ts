import type * as Db from '@closed-commerce/db';

export type RuntimeMode = Db.RuntimeMode;

export function hasSupabaseEnv(): boolean {
  return false;
}

export function hasServiceRoleEnv(): boolean {
  return false;
}

export function isDemoModeAllowed(): boolean {
  return false;
}

export function resolveRuntimeMode(): RuntimeMode {
  return 'unavailable';
}

export function getProductImageUrl(storagePath: string, fallbackURL: string): string {
  const mediaOrigin = process.env.NEXT_PUBLIC_PRODUCT_IMAGE_BASE_URL?.trim();
  if (!mediaOrigin) return fallbackURL;

  try {
    const origin = new URL(mediaOrigin);
    const path = storagePath.split('/');
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/'
      || !storagePath || path.some((part) => !part || part === '.' || part === '..')) return fallbackURL;
    return `${origin.origin}/product-images/${path.map(encodeURIComponent).join('/')}`;
  } catch {
    return fallbackURL;
  }
}

export const createServiceRoleSupabaseClient: typeof Db.createServiceRoleSupabaseClient = () => {
  throw new Error('Supabase service-role access is disabled in the Cloudflare runtime.');
};

export const createServerSupabaseClient: typeof Db.createServerSupabaseClient = () => {
  throw new Error('Supabase server access is disabled in the Cloudflare runtime.');
};
