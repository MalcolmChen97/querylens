import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

export default defineConfig({
  base: './',
  define: {
    __SQLJS_VERSION__: JSON.stringify(
      JSON.parse(readFileSync('node_modules/sql.js/package.json', 'utf8')).version,
    ),
  },
  plugins: [
    react(),
    {
      name: 'production-content-policy',
      apply: 'build',
      transformIndexHtml() {
        return [
          {
            tag: 'meta',
            injectTo: 'head-prepend',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content:
                "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'",
            },
          },
        ];
      },
    },
  ],
  worker: { format: 'es' },
  server: { host: '127.0.0.1' },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 30000 },
});
