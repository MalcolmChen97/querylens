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
  plugins: [react()],
  worker: { format: 'es' },
  server: { host: '127.0.0.1' },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 30000 },
});
