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
    },
  },
  build: { sourcemap: false },
  plugins: process.env.VITEST ? [] : [vinext(), cloudflare({ viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] } })],
});
