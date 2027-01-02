/** 副本里分批跑的 Nx 任务：先跑不要 Docker 的检查，都通过了再在同一份副本上跑要 Docker 的。 */
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { describeChanges, snapshot } from '../../../scripts/audit/lib/directory-snapshot.mjs';

/**
 * @typedef {object} Stage
 * @property {string} title
 * @property {string[]} nx `pnpm` 的参数
 * @property {string[]} [forward] 原样交给目标的命令
 * @property {string} [results] 用例结果放在哪个子目录
 */
/** @typedef {typeof import('./sandbox.mjs').run} Run */
/** @typedef {{ copy: string, env: NodeJS.ProcessEnv, results: string, run: Run }} Context */

const collaboration = 'node_modules/@aiao/rx-collaboration';

/**
 * 跑几个目标。不用缓存的结果，也不存。
 *
 * @param {string[]} targets
 */
export const runMany = targets => [
  'nx',
  'run-many',
  '-t',
  ...targets,
  '--parallel=3',
  '--skipNxCache',
  '--outputStyle=static'
];

/** 不要 Docker 的。`secrets-check` 与 `example-bundle-audit` 查的是构建产物。 */
export const checks = {
  title: '不要 Docker 的检查',
  nx: runMany(['lint', 'typecheck', 'build', 'test', 'secrets-check', 'example-bundle-audit', 'example-bundle-test'])
};

/**
 * 要 Docker 的。一批接一批：两遍冒烟用同一组端口，集成用例每个文件都自己起数据库容器，同时跑只会互相抢。
 *
 * 集成用例同理一个项目一个项目地跑（`--parallel=1`）；冒烟只有一个要 Docker 的任务，并行的是它前面的几个应用构建。这几批用 Nx 缓存：
 * 缓存在副本里，只有前一批刚建好的，Edge 那一遍不用把 React 再构建一次。输出边跑边打印，超时被停下时看得到停在哪里。
 *
 * @type {Stage[]}
 */
export const dockerStages = [
  {
    title: '真 PostgreSQL 上的集成用例',
    nx: ['nx', 'run-many', '-t', 'test-integration', '--parallel=1', '--outputStyle=stream']
  },
  {
    title: '全栈冒烟，Node 命令入口',
    nx: ['nx', 'run', 'rx-admin-template-fullstack-e2e:e2e', '--parallel=3', '--outputStyle=stream'],
    // 与 `e2e-edge` 写在命令里的相同：名单与理由见 apps/fullstack-e2e/e2e/support/edge.ts
    forward: ['--project=react', '--grep=@edge'],
    results: 'node'
  },
  {
    title: '全栈冒烟，Edge 命令入口',
    nx: ['nx', 'run', 'rx-admin-template-fullstack-e2e:e2e-edge', '--parallel=3', '--outputStyle=stream'],
    results: 'edge'
  }
];

/**
 * 一批的 `pnpm` 参数。
 *
 * @param {Stage} stage
 * @param {string} [graph] 给了就不跑，只把会跑到的任务写进这个文件
 * @returns {string[]}
 */
export const nxArguments = ({ nx, forward }, graph) => [
  ...nx,
  ...(graph ? [`--graph=${graph}`] : []),
  ...(forward ? ['--', ...forward] : [])
];

/**
 * 跑一批。
 *
 * @param {Stage} stage
 * @param {Context} context `results` 是放用例结果的目录，两遍冒烟各用一个子目录：Playwright 开跑时会清掉自己的输出目录
 * @returns {string[]} 没通过时的说明
 */
export function runTasks(stage, { copy, env, results, run }) {
  const output = stage.results ? { ADMIN_E2E_OUTPUT_DIR: path.join(results, stage.results) } : {};
  const passed = run('pnpm', nxArguments(stage), { cwd: copy, env: { ...env, ...output } });
  return passed ? [] : [`${stage.title}没有全部通过，见上面的输出`];
}

/**
 * 跑一批，并核对没有往装好的协作包里写过东西：栈的状态文件与报告该写在临时目录里，不写进 node_modules（US-345 AC#5）。状态文件在这一批
 * 跑完之前就由删栈脚本删掉了，所以写完又删的也要报。
 *
 * @param {Stage} stage
 * @param {Context} context
 * @returns {Promise<string[]>}
 */
export async function runOnInstalled(stage, context) {
  const installed = await realpath(path.join(context.copy, collaboration));
  const before = await snapshot(installed);
  const problems = runTasks(stage, context);
  const changed = describeChanges(before, await snapshot(installed));
  if (changed.length) problems.push(`${stage.title}改动了装好的协作包：${changed.join('、')}`);
  return problems;
}

/**
 * 依次跑。检查没有通过就不跑要 Docker 的：那时的结果说明不了问题，还要多等十几分钟。要 Docker 的几批互不依赖，一批红了其余照跑。
 *
 * @param {boolean} docker 这台机器有没有 Docker
 * @param {(stage: Stage) => Promise<string[]>} runStage 跑一批，返回查出的问题
 * @returns {Promise<{ problems: string[], unrun: Stage[] }>}
 */
export async function runStages(docker, runStage) {
  const problems = await runStage(checks);
  if (!docker || problems.length) return { problems, unrun: dockerStages };
  const found = [];
  for (const stage of dockerStages) found.push(...(await runStage(stage)));
  return { problems: found, unrun: [] };
}

/**
 * 没跑的几批各有哪些任务没跑；前面已经跑过的前置构建不算。
 *
 * @param {Stage[]} unrun
 * @param {Map<Stage, string[]>} plans 每一批会跑到的任务，`项目:目标`
 * @returns {{ title: string, tasks: string[] }[]}
 */
export function unrunTasks(unrun, plans) {
  const ran = new Set([...plans].filter(([stage]) => !unrun.includes(stage)).flatMap(([, tasks]) => tasks));
  return unrun.map(stage => ({ title: stage.title, tasks: plans.get(stage).filter(task => !ran.has(task)) }));
}
