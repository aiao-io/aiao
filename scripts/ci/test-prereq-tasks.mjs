/**
 * scripts/ci/test-prereq-tasks.mjs
 *
 * 从 `nx run-many -t test -p <lane 的项目> --graph=<file>` 导出的任务图里，取出测试任务之外可缓存的
 * 前置任务（`^build`、`typecheck`、`spec-typecheck`…），按 target 分组输出，供 CI 的 test lane
 * 在跑测试之前以 `--parallel=3` 先把它们建完。
 *
 * 「测试任务」按名称认：`test` 与一切 `test-*`。测试依赖的 `test-*` 不是构建 —— supabase 的
 * `test-env`（`cache: false`，起隔离栈灌 SQL）挪进来会被跑两遍；pglite 的 `test-node` 是真实用例，
 * 挪进来会与别的任务 `--parallel=3` 并发，破坏「测试只在串行那一步跑」的不变量。
 *
 * 为什么需要它：
 *   test lane 以 `--parallel=1` 串行跑测试（各 vitest 任务自己已经多 worker 并行，再叠一层 Nx 并行
 *   会在 4 vCPU 上互相抢核）。但 `--parallel` 管的是整张任务图，测试依赖的那批构建也跟着串行：
 *   PR #101 上最重的一条 lane 光建依赖就花了 301s，而 build job 用 `--parallel=3` 建同一批包。
 *   只预热可缓存的任务。不可缓存的治理检查等依赖由测试阶段的 Nx 任务图执行，避免预热时再跑一遍。
 *
 * 用法：
 *   node scripts/ci/test-prereq-tasks.mjs <task-graph.json> [--cacheable-builds-only]
 *   → 每行一个 `<target>\t<逗号分隔的项目>`，build 排在最前
 *
 * 浏览器测试、验收与基准使用 `--cacheable-builds-only`：只预构建可缓存的 build，coverage 等真实
 * 测试依赖与不缓存的 typecheck 留给原阶段，避免并发采样或重复执行。
 *
 * 带 configuration 的任务（Angular 库的 `build:production`）按 target 归组：`run-many -t build`
 * 走 defaultConfiguration，与 `^build` 解析到的是同一个任务。万一某个依赖用的不是默认配置，
 * 预构建建的是另一个任务，测试那一步仍会串行补建它 —— 只会慢，不会错。
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const isTestTarget = target => target === 'test' || target.startsWith('test-');

/**
 * 按 target 分组的前置任务。
 *
 * @param {{ tasks?: { tasks?: Record<string, { target: { project: string, target: string }, cache?: boolean }> } }} graph
 *   `nx run-many --graph=<file>` 写出的 JSON
 * @param {{ cacheableBuildsOnly?: boolean }} [options] 只预构建可缓存的 build，其余前置任务留给调用方执行
 * @returns {{ target: string, projects: string[] }[]} 不含 `test` / `test-*`；build 在最前，其余按 target 名排序；项目去重、排序
 * @throws {Error} 任务图里没有 `tasks.tasks`：形状不对时宁可失败，也不静默跳过预构建
 */
export function prereqTargets(graph, { cacheableBuildsOnly = false } = {}) {
  const tasks = graph?.tasks?.tasks;
  if (tasks === undefined || tasks === null || typeof tasks !== 'object') {
    throw new Error('任务图缺少 tasks.tasks：确认它来自 `nx run-many ... --graph=<file>`');
  }

  const byTarget = new Map();
  for (const { target, cache } of Object.values(tasks)) {
    if (cache !== true || isTestTarget(target.target)) continue;
    if (cacheableBuildsOnly && target.target !== 'build') continue;
    const projects = byTarget.get(target.target) ?? new Set();
    projects.add(target.project);
    byTarget.set(target.target, projects);
  }

  const rank = target => (target === 'build' ? 0 : 1);
  return [...byTarget.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([target, projects]) => ({ target, projects: [...projects].sort() }));
}

const main = argv => {
  const [file] = argv;
  if (file === undefined) {
    console.error('用法: node scripts/ci/test-prereq-tasks.mjs <task-graph.json> [--cacheable-builds-only]');
    process.exit(1);
  }

  const graph = JSON.parse(readFileSync(file, 'utf8'));
  const cacheableBuildsOnly = argv.includes('--cacheable-builds-only');
  for (const { target, projects } of prereqTargets(graph, { cacheableBuildsOnly })) {
    process.stdout.write(`${target}\t${projects.join(',')}\n`);
  }
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
