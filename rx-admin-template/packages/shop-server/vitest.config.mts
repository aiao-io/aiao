import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/packages/rx-admin-template-shop-server',
  test: {
    name: 'rx-admin-template-shop-server',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    reporters: ['default'],
    coverage: { reportsDirectory: '../../../coverage/rx-admin-template/packages/shop-server', provider: 'v8' as const }
  }
}));
