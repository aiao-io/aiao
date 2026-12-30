/// <reference types="vitest" />
import angular from '@analogjs/vite-plugin-angular';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { sourceAlias } from '../../../packages/rx-collaboration/scripts/source-alias.mjs';

const appRoot = import.meta.dirname;
/** Angular 绑定包由 ng-packagr 构建、package.json 没有 exports / main，Node 解析不到，页面单测只能指到源码。 */
const angularPackages = [
  'rx-admin-angular',
  'rx-angular',
  'rx-i18n-angular',
  'rx-model-angular',
  'rx-plugin-search-angular'
].map(name => ({
  find: `@aiao/${name}`,
  replacement: resolve(appRoot, '../../../packages', name, 'src/index.ts')
}));

export default defineConfig({
  root: appRoot,
  cacheDir: '../../../node_modules/.vite/apps/rx-admin-template-angular-test',
  // jit: true 让插件的 JIT 转换登记页面里的 viewChild 等 signal 查询；
  // 插件要求 tsconfig 能产出 JS，tsconfig.spec.json 因此显式设了 emitDeclarationOnly: false。
  plugins: [angular({ jit: true, tsconfig: resolve(appRoot, 'tsconfig.spec.json') })],
  // 协作包取源码：package.json 的默认入口是构建产物，改了协作包要先构建才测得到
  resolve: { alias: [...sourceAlias, ...angularPackages] },
  test: {
    name: 'rx-admin-template-angular',
    watch: false,
    globals: true,
    // 插件默认把池切到 vmThreads，该池拿不到 Node 的 BroadcastChannel，AiaoRx 的多标签网关会初始化失败。
    pool: 'forks',
    environment: 'happy-dom',
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../../coverage/apps/rx-admin-template-angular',
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/test-setup.ts']
    }
  }
});
