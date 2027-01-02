import { defineConfig } from 'vitest/config';
import { sourceAlias } from '../../../packages/rx-collaboration/scripts/source-alias.mjs';

// 全库咨询锁的并发基准（`benchmark-append-lock` 目标）：只跑 bench/ 下的文件，`test` 与 `test-integration` 的配置都不包含它们
export default defineConfig({
  root: import.meta.dirname,
  // 与 vitest.config.mts 相同：协作包取源码
  resolve: { alias: sourceAlias },
  test: {
    environment: 'node',
    include: ['bench/**/*.{spec,bench}.ts'],
    fileParallelism: false,
    reporters: ['default']
  }
});
