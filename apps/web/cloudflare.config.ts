import { bindings, defineConfig, defineWorker } from 'cf/config';

// Local compatibility candidate; no production routes, data, or secrets.
export default defineConfig({ worker: defineWorker({
  name: 'dealkey-compatibility-preview',
  entrypoint: 'vinext/server/fetch-handler',
  compatibilityDate: '2026-11-26',
  compatibilityFlags: ['nodejs_compat'],
  assets: { htmlHandling: 'none', notFoundHandling: 'none', runWorkerFirst: ['/*', '!/_next/static/*', '!/*/_next/static/*'] },
  env: {
    ASSETS: bindings.assets(),
    NEXT_PUBLIC_PRODUCT_IMAGE_BASE_URL: bindings.text('https://dealkey-media.moneypuzzler.workers.dev'),
    DEALKEY_PUBLIC_CATALOG: bindings.text('1'),
    NEXT_PUBLIC_WEB_URL: bindings.text('https://dealkey-compatibility-preview.moneypuzzler.workers.dev'),
    CATALOG_DB: bindings.d1({ name: 'dealkey-public-catalog' }),
    AUTH_DB: bindings.d1({ name: 'dealkey-auth-preview' }),
    COMMERCE_DB: bindings.d1({ name: 'dealkey-commerce' }),
    AUTH_BASE_URL: bindings.text('https://dealkey-compatibility-preview.moneypuzzler.workers.dev'),
    SUPABASE_AUTH_URL: bindings.text('https://uoqudjsmeqgdkijcltpp.supabase.co'),
    ANALYTICS_RATE_LIMITER: bindings.rateLimit({
      namespace: '641044',
      simple: { limit: 120, period: 60 },
    }),
    AUTH_LOGIN_RATE_LIMITER: bindings.rateLimit({
      namespace: '641045',
      simple: { limit: 12, period: 60 },
    }),
    AUTH_SIGNUP_RATE_LIMITER: bindings.rateLimit({
      namespace: '641046',
      simple: { limit: 10, period: 60 },
    }),
  },
}) });
