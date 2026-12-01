declare module 'cloudflare:workers' {
  export const env: {
    CATALOG_DB: import('./d1-types').D1Database;
    AUTH_DB: import('./d1-types').D1Database;
    COMMERCE_DB: import('./d1-types').D1Database;
    AUTH_BASE_URL: string;
    SUPABASE_AUTH_URL: string;
    AUTH_SECRET: string;
    SUPABASE_AUTH_PUBLISHABLE_KEY: string;
    ANALYTICS_RATE_LIMITER: {
      limit(input: { key: string }): Promise<{ success: boolean }>;
    };
    AUTH_LOGIN_RATE_LIMITER: {
      limit(input: { key: string }): Promise<{ success: boolean }>;
    };
    AUTH_SIGNUP_RATE_LIMITER: {
      limit(input: { key: string }): Promise<{ success: boolean }>;
    };
  };
}
