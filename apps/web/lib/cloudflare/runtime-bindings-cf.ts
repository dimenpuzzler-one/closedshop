import { env } from 'cloudflare:workers';
import type { D1Database } from './d1-types';

export function getCatalogDatabase(): D1Database {
  return env.CATALOG_DB;
}

export function getAnalyticsRateLimiter() {
  return env.ANALYTICS_RATE_LIMITER;
}
