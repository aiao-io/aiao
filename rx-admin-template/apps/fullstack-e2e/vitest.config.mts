import { defineConfig } from 'vitest/config';

/** 用例支撑层自己的单测（tests/）。e2e/ 下的用例由 Playwright 跑，不在这里。 */
export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/rx-admin-template/apps/fullstack-e2e',
  test: {
    name: 'rx-admin-template-fullstack-e2e',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    testTimeout: 15_000,
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../../coverage/rx-admin-template/apps/fullstack-e2e',
      provider: 'v8' as const
    }
  }
}));
