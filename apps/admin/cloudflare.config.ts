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
  },
}) });
