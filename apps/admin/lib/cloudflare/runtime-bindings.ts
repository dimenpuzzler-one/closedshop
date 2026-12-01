import type { D1Database, RateLimiter } from './d1-types';

export interface AdminAuthBindings {
  authDatabase: D1Database;
  commerceDatabase: D1Database;
  baseURL: string;
  supabaseAuthURL: string;
  authSecret: string;
  supabasePublishableKey: string;
  loginRateLimiter: RateLimiter;
}

export function getAdminAuthBindings(): AdminAuthBindings {
  throw new Error('Cloudflare admin auth bindings are available only in the Worker runtime.');
}
