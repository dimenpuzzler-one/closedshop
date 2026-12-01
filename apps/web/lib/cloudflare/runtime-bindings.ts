import type { D1Database } from './d1-types';

export function getCatalogDatabase(): D1Database {
  throw new Error('Cloudflare catalog bindings are available only in the Worker runtime.');
}

export function getAnalyticsRateLimiter(): { limit(input: { key: string }): Promise<{ success: boolean }> } {
  throw new Error('Cloudflare analytics rate limiting is available only in the Worker runtime.');
}

export function getAuthRuntimeBindings(): {
  database: D1Database;
  baseURL: string;
  supabaseAuthURL: string;
  authSecret: string;
  supabasePublishableKey: string;
  loginRateLimiter: { limit(input: { key: string }): Promise<{ success: boolean }> };
} {
  throw new Error('Cloudflare authentication bindings are available only in the Worker runtime.');
}

export function getSignupRuntimeBindings(): {
  authDatabase: D1Database;
  commerceDatabase: D1Database;
  baseURL: string;
  authSecret: string;
  signupRateLimiter: { limit(input: { key: string }): Promise<{ success: boolean }> };
} {
  throw new Error('Cloudflare signup bindings are available only in the Worker runtime.');
}

export function getAddressRuntimeBindings(): {
  authDatabase: D1Database;
  commerceDatabase: D1Database;
  baseURL: string;
  authSecret: string;
} {
  throw new Error('Cloudflare address bindings are available only in the Worker runtime.');
}
