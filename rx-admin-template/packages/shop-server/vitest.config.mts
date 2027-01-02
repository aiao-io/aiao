import { defineConfig } from 'vitest/config';
import { sourceAlias } from '../../../packages/rx-collaboration/scripts/source-alias.mjs';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/packages/rx-admin-template-shop-server',
  // 协作包取源码：package.json 的默认入口是构建产物，改了协作包要先构建才测得到
  resolve: { alias: sourceAlias },
  test: {
    name: 'rx-admin-template-shop-server',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.spec.ts'],
    exclude: ['src/**/*.integration.spec.ts'],
    reporters: ['default'],
    coverage: { reportsDirectory: '../../../coverage/rx-admin-template/packages/shop-server', provider: 'v8' as const }
  }
}));
