import { env } from 'cloudflare:workers';
import type { AdminAuthBindings } from './runtime-bindings';
import type { ProductImagesBucket } from './d1-types';

export function getAdminAuthBindings(): AdminAuthBindings {
  return {
    authDatabase: env.AUTH_DB,
    commerceDatabase: env.COMMERCE_DB,
    productImages: (env as typeof env & { PRODUCT_IMAGES: ProductImagesBucket }).PRODUCT_IMAGES,
    baseURL: env.ADMIN_AUTH_BASE_URL,
    supabaseAuthURL: env.SUPABASE_AUTH_URL,
    authSecret: env.ADMIN_AUTH_SECRET,
    supabasePublishableKey: env.SUPABASE_AUTH_PUBLISHABLE_KEY,
    loginRateLimiter: env.ADMIN_LOGIN_RATE_LIMITER,
  };
}
