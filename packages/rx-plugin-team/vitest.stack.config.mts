/// <reference types='vitest' />
import { defineConfig } from 'vite';

/** 真栈验收的配置：只由 scripts/stack.mjs 调用（它起一次性 Supabase 栈并经环境变量给出连接信息）。 */
export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-plugin-team-stack',
  test: {
    name: 'rx-plugin-team-stack',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/__tests__/stack/*.stack.spec.ts'],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 120_000,
    reporters: ['default']
  }
}));
