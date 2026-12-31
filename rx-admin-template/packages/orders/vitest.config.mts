import { defineConfig } from 'vitest/config';
import { sourceAlias } from '../../../packages/rx-collaboration/scripts/source-alias.mjs';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/packages/rx-admin-template-orders',
  // 协作包取源码：package.json 的默认入口是构建产物，改了协作包要先构建才测得到
  resolve: { alias: sourceAlias },
  test: {
    name: 'rx-admin-template-orders',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.spec.ts'],
    exclude: ['src/**/*.integration.spec.ts'],
    // 与协作包相同：用例起 PGlite 内存库，全量并行时排队过默认的 5 秒
    testTimeout: 15_000,
    // ui-sdk 的元素在模块级登记「已声明」，协作包的控件在包外引入时同样要内联（见协作包的 vitest.config.mts）
    server: { deps: { inline: [/@ui-sdk/] } },
    reporters: ['default'],
    coverage: { reportsDirectory: '../../../coverage/rx-admin-template/packages/orders', provider: 'v8' as const }
  }
}));
