declare module 'cloudflare:workers' {
  export const env: {
    AUTH_DB: import('./d1-types').D1Database;
    COMMERCE_DB: import('./d1-types').D1Database;
    ADMIN_AUTH_BASE_URL: string;
    SUPABASE_AUTH_URL: string;
    ADMIN_AUTH_SECRET: string;
    SUPABASE_AUTH_PUBLISHABLE_KEY: string;
    ADMIN_LOGIN_RATE_LIMITER: import('./d1-types').RateLimiter;
  };
}
