declare module 'cloudflare:workers' {
  export const env: {
    CATALOG_DB: import('./d1-types').D1Database;
    ANALYTICS_RATE_LIMITER: {
      limit(input: { key: string }): Promise<{ success: boolean }>;
    };
  };
}
