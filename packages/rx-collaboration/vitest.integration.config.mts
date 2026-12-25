import { defineConfig } from 'vitest/config';
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-collaboration',
  test: { environment: 'node', include: ['src/**/*.integration.spec.ts'], testTimeout: 20000, fileParallelism: false }
});
