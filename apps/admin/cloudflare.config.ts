import { bindings, defineConfig, defineWorker } from 'cf/config';

// Local compatibility candidate; no production routes, data, or secrets.
export default defineConfig({ worker: defineWorker({
  name: 'dealkey-admin-compatibility-preview',
  entrypoint: 'vinext/server/fetch-handler',
  compatibilityDate: '2026-11-26',
  compatibilityFlags: ['nodejs_compat'],
  assets: { htmlHandling: 'none', notFoundHandling: 'none', runWorkerFirst: ['/*', '!/_next/static/*', '!/*/_next/static/*'] },
  env: {
    ASSETS: bindings.assets(),
    NEXT_PUBLIC_PRODUCT_IMAGE_BASE_URL: bindings.text('https://dealkey-media.moneypuzzler.workers.dev'),
    NEXT_PUBLIC_WEB_URL: bindings.text('https://dealkey-compatibility-preview.moneypuzzler.workers.dev'),
    DEALKEY_ADMIN_CLOUDFLARE: bindings.text('1'),
    ADMIN_AUTH_BASE_URL: bindings.text('https://dealkey-admin-compatibility-preview.moneypuzzler.workers.dev'),
    SUPABASE_AUTH_URL: bindings.text('https://uoqudjsmeqgdkijcltpp.supabase.co'),
    ADMIN_AUTH_SECRET: bindings.secret(),
    SUPABASE_AUTH_PUBLISHABLE_KEY: bindings.secret(),
    AUTH_DB: bindings.d1({ name: 'dealkey-auth-preview' }),
    COMMERCE_DB: bindings.d1({ name: 'dealkey-commerce' }),
    PRODUCT_IMAGES: bindings.r2({ name: 'dealkey-product-images' }),
    ADMIN_LOGIN_RATE_LIMITER: bindings.rateLimit({
      namespace: '641047',
      simple: { limit: 12, period: 60 },
    }),
  },
}) });
