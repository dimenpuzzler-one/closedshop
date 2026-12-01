import { env } from 'cloudflare:workers';
import type { D1Database } from './d1-types';

export function getCatalogDatabase(): D1Database {
  return env.CATALOG_DB;
}

export function getAnalyticsRateLimiter() {
  return env.ANALYTICS_RATE_LIMITER;
}

export function getAuthRuntimeBindings() {
  return {
    database: env.AUTH_DB,
    baseURL: env.AUTH_BASE_URL,
    supabaseAuthURL: env.SUPABASE_AUTH_URL,
    authSecret: env.AUTH_SECRET,
    supabasePublishableKey: env.SUPABASE_AUTH_PUBLISHABLE_KEY,
    loginRateLimiter: env.AUTH_LOGIN_RATE_LIMITER,
  };
}

export function getSignupRuntimeBindings() {
  return {
    authDatabase: env.AUTH_DB,
    commerceDatabase: env.COMMERCE_DB,
    baseURL: env.AUTH_BASE_URL,
    authSecret: env.AUTH_SECRET,
    signupRateLimiter: env.AUTH_SIGNUP_RATE_LIMITER,
  };
}

export function getAddressRuntimeBindings() {
  return {
    authDatabase: env.AUTH_DB,
    commerceDatabase: env.COMMERCE_DB,
    baseURL: env.AUTH_BASE_URL,
    authSecret: env.AUTH_SECRET,
  };
}
