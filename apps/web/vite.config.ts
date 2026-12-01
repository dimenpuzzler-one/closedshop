import { defineConfig } from 'vite';
import vinext from 'vinext';
import { cloudflare } from '@cloudflare/vite-plugin';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDirectory = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@/lib/cloudflare/runtime-bindings': path.resolve(appDirectory, 'lib/cloudflare/runtime-bindings-cf.ts'),
      '@/lib/supabase-server': path.resolve(appDirectory, 'lib/cloudflare/supabase-server-cf.ts'),
      '@/lib/order-service': path.resolve(appDirectory, 'lib/cloudflare/order-service.ts'),
      '@/lib/paydatakr-config': path.resolve(appDirectory, 'lib/cloudflare/paydatakr-config-cf.ts'),
      '@closed-commerce/db': path.resolve(appDirectory, 'lib/cloudflare/db-runtime.ts'),
      '@supabase/ssr': path.resolve(appDirectory, 'lib/cloudflare/supabase-ssr-stub.ts'),
    },
  },
  build: { sourcemap: false },
  plugins: process.env.VITEST ? [] : [vinext(), cloudflare({ viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] } })],
});
