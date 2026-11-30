import type { D1Database } from './d1-types';

export function getCatalogDatabase(): D1Database {
  throw new Error('Cloudflare catalog bindings are available only in the Worker runtime.');
}
