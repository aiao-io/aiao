import { defineConfig } from 'vitest/config';
import { sourceAlias } from '../../../packages/rx-collaboration/scripts/source-alias.mjs';

export default defineConfig({
  root: import.meta.dirname,
  // 与 vitest.config.mts 相同：协作包取源码
  resolve: { alias: sourceAlias },
  test: { environment: 'node', include: ['src/**/*.integration.spec.ts'], testTimeout: 20000, fileParallelism: false }
});
