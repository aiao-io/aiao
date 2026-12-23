/// <reference types='vitest' />
import { defineConfig } from 'vite';

/**
 * 真栈每组装的参考 SQL 不同，用例按组跑（scripts/stack.mjs 按顺序跑三组，经 TEAM_STACK_GROUP 指定）：
 * - fresh：还没装任何团队 SQL（US-335 AC#3 的目录比较在回滚的事务里装）；
 * - app-owned：装了除默认授权文件以外的全部文件（US-335 AC#1、#2、#4，用例自己再装一个应用授权函数）；
 * - full：全部文件照装、命令入口已部署（US-239、US-321、US-322）。
 */
const groups = new Map([
  ['fresh', ['src/__tests__/stack/fresh/*.stack.spec.ts']],
  ['app-owned', ['src/__tests__/stack/app-owned/*.stack.spec.ts']],
  ['full', ['src/__tests__/stack/*.stack.spec.ts']]
]);
const group = process.env['TEAM_STACK_GROUP'] ?? '';
const include = groups.get(group);
if (!include) throw new Error(`TEAM_STACK_GROUP must be one of ${[...groups.keys()].join(', ')}; got "${group}"`);

/** 真栈验收的配置：只由 scripts/stack.mjs 调用（它起一次性 Supabase 栈并经环境变量给出连接信息）。 */
export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-plugin-team-stack',
  test: {
    name: `rx-plugin-team-stack-${group}`,
    watch: false,
    globals: true,
    environment: 'node',
    include,
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 120_000,
    reporters: ['default']
  }
}));
