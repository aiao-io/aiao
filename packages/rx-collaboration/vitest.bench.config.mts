import { defineConfig } from 'vitest/config';

// 成员行锁与变更请求生命周期的并发基准（`benchmark-locks` 目标）：只跑 bench/ 下的文件，`test` 与 `test-integration` 的配置都不包含它们
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-collaboration',
  test: {
    environment: 'node',
    include: ['bench/**/*.{spec,bench}.ts'],
    fileParallelism: false,
    reporters: ['default']
  }
});
