import { defineConfig } from 'vitest/config';

// 全库咨询锁的并发基准（`benchmark-append-lock` 目标）：只跑 bench/ 下的文件，`test` 与 `test-integration` 的配置都不包含它们
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/rx-admin-template/packages/collaboration',
  test: {
    environment: 'node',
    include: ['bench/**/*.{spec,bench}.ts'],
    fileParallelism: false,
    reporters: ['default']
  }
});
