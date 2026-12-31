import { defineConfig } from 'vitest/config';
import { sourceAlias } from '../../../packages/rx-collaboration/scripts/source-alias.mjs';

/** 用例支撑层自己的单测（tests/）。e2e/ 下的用例由 Playwright 跑，不在这里。 */
export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/rx-admin-template/apps/fullstack-e2e',
  // 协作包取源码：package.json 的默认入口是构建产物，改了协作包要先构建才测得到
  resolve: { alias: sourceAlias },
  test: {
    name: 'rx-admin-template-fullstack-e2e',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    testTimeout: 15_000,
    // 协作包按源码引入，它的控件用到 ui-sdk：同协作包的 vitest.config.mts 一样内联
    server: { deps: { inline: [/@ui-sdk/] } },
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../../coverage/rx-admin-template/apps/fullstack-e2e',
      provider: 'v8' as const
    }
  }
}));
