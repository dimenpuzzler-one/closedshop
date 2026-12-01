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
    CATALOG_DB: bindings.d1({ name: 'dealkey-public-catalog' }),
    ANALYTICS_RATE_LIMITER: bindings.rateLimit({
      namespace: '641044',
      simple: { limit: 120, period: 60 },
    }),
  },
}) });
