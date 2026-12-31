/**
 * 独立安装检查（拆分计划 T26）：把模板已提交的文件复制到仓库外，用平台打出来的 tgz 安装，执行路径改写，再跑检查。
 *
 * ```bash
 * pnpm nx run rx-admin-template:standalone-check                              # 先打平台包，再检查
 * node rx-admin-template/scripts/standalone/check.mjs --platform=<目录>        # 用已经打好的（pnpm pack:platform --out=<目录>）
 * node rx-admin-template/scripts/standalone/check.mjs --platform=<目录> --keep # 留着副本，方便查问题
 * node rx-admin-template/scripts/standalone/check.mjs --platform=<目录> --out=<空目录> # 只写出改写好的模板，不安装
 * ```
 *
 * 复制的是 `HEAD` 里的文件，没提交的改动不在内。副本建在系统的临时目录里，跑完删掉。
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { workspaceRoot } from '../../deploy/scripts/lib/paths.mjs';
import { allowedEntries, outsideProjects } from '../check-boundary.mjs';
import { convert } from './convert.mjs';
import { formatChanged } from './format.mjs';
import { product } from './hoist.mjs';
import { compiledProblems, installedProblems, lockProblems } from './installed.mjs';
import { applyPending, describePending, evidenceGates, pendingProblems } from './pending.mjs';
import { switchProblems, treeProblems } from './problems.mjs';
import { assertStandalone, cleanEnvironment, commitAll, createRepository, run } from './sandbox.mjs';
import { coverageProblems, lostTargets } from './targets.mjs';
import { pathTypes, readDirectory, readFileAt, updateTree, writeTree } from './tree.mjs';

/** 副本里跑的 Nx 目标。`secrets-check` 与 `example-bundle-audit` 查的是构建产物。 */
const targets = ['lint', 'typecheck', 'build', 'test', 'secrets-check', 'example-bundle-audit', 'example-bundle-test'];
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd: workspaceRoot, encoding: 'utf8' }).trim();

/**
 * 平台包：包名 → 版本与安装来源，tgz 放在副本旁边的 `platform/`。
 *
 * @throws 打包之后平台又改过：装的就不是这次提交的平台
 */
function platformPackages(directory, commit) {
  const manifest = readJson(path.join(directory, 'manifest.json'));
  const changed =
    manifest.commit === commit ?
      ''
    : git('diff', '--name-only', manifest.commit, commit, '--', 'packages', 'docker/sql');
  if (changed) throw new Error(`${directory} 是从 ${manifest.commit} 打的，平台之后改过，重新打一份：\n${changed}`);
  if (manifest.dirty) console.warn('⚠️ 打平台包时工作区里有没提交的改动，装的可能不是提交里的平台');
  return new Map(
    Object.entries(manifest.packages).map(([name, { version, file }]) => [
      name,
      { version, spec: `file:../platform/${file}` }
    ])
  );
}

/** 改写好的整棵树，与装之前就查得出的问题。 */
async function buildTree(commit, packages, pending) {
  const files = readDirectory(workspaceRoot, commit, product);
  const root = file => readFileAt(workspaceRoot, commit, file);
  const source = { commit, typeOf: pathTypes(workspaceRoot, commit) };
  const outside = outsideProjects(workspaceRoot);
  const allowlist = JSON.parse(files.get('scripts/boundary/allowlist.json'));
  const entries = allowedEntries(JSON.parse(root('packages/rx-collaboration/package.json')));
  const converted = await formatChanged(convert(files, { root, outside, packages, source }), files, workspaceRoot);
  const atSwitch = JSON.parse(files.get('scripts/boundary/at-switch.json'));
  const problems = [
    ...switchProblems(files, { outside, entries, allowlist, atSwitch }),
    ...treeProblems(converted, { outside, packages, source, entries, allowlist }),
    ...pendingProblems(pending, allowlist)
  ];
  return { converted, problems, allowlist };
}

/** 安装，核对装的就是要查的那一份。 */
async function installCopy(copy, env, packages, commit) {
  if (!run('pnpm', ['install', '--no-frozen-lockfile'], { cwd: copy, env })) return ['安装失败'];
  const lock = readFileSync(path.join(copy, 'pnpm-lock.yaml'), 'utf8');
  return [
    ...lockProblems(lock, { packages, root: readFileAt(workspaceRoot, commit, 'pnpm-lock.yaml') }),
    ...(await installedProblems(copy))
  ];
}

const nxArguments = names => [
  'nx',
  'run-many',
  '-t',
  ...names,
  '--parallel=3',
  '--skipNxCache',
  '--outputStyle=static'
];

/** 跑 Nx 目标，返回没通过的。 */
const runTargets = (copy, env, names) =>
  run('pnpm', nxArguments(names), { cwd: copy, env }) ?
    []
  : [`副本里的检查没有全部通过：${names.join('、')}，见上面的输出`];

/** 让 Nx 把图写到文件再读出来。 */
function nxGraph(cwd, env, file, args) {
  if (!run('pnpm', [...args, file], { cwd, env })) throw new Error(`${cwd} 的 Nx 项目图没有算出来`);
  return readJson(file);
}

/** 模板各项目的目标，包括插件按配置文件推断出来的。 */
function templateProjects(cwd, env, file) {
  const { graph } = nxGraph(cwd, env, file, ['nx', 'graph', '--file']);
  const own = Object.values(graph.nodes).filter(({ name }) => name === product || name.startsWith(`${product}-`));
  return Object.fromEntries(own.map(({ name, data }) => [name, data.targets]));
}

/** 核对副本里每个 Nx 目标的下落：和本仓库比没有少，没跑的都写明了原因。 */
function targetsProblems(copy, env, pending) {
  const file = name => path.join(path.dirname(copy), name);
  const projects = templateProjects(copy, env, file('graph.json'));
  const tasks = [evidenceGates, targets].flatMap(names => {
    const planned = nxGraph(copy, env, file('tasks.json'), [...nxArguments(names), '--graph']);
    return Object.values(planned.tasks.tasks).map(({ target }) => `${target.project}:${target.target}`);
  });
  const before = templateProjects(workspaceRoot, env, file('graph-before.json'));
  return [...lostTargets(before, projects), ...coverageProblems(projects, new Set(tasks), pending)];
}

/** 建副本、安装、跑检查，返回查出的问题。`skipped` 是跳过了登记的用例之后的文件。 */
async function checkCopy(copy, { files, skipped, pending, packages, commit }) {
  const env = cleanEnvironment(workspaceRoot, copy, process.env);
  await writeTree(copy, files);
  createRepository(copy, env);
  const problems = await installCopy(copy, env, packages, commit);
  // 装的不是要查的那一份时，后面跑出来的结果没有意义
  if (problems.length) return problems;

  problems.push(...targetsProblems(copy, env, pending));
  if (skipped !== files) {
    problems.push(...runTargets(copy, env, evidenceGates));
    await updateTree(copy, files, skipped);
    commitAll(copy, env, '跳过等别的任务的用例');
  }
  return [...problems, ...runTargets(copy, env, targets), ...(await compiledProblems(copy))];
}

function report(problems, skipped) {
  const verdict =
    problems.length ?
      `❌ 模板还不能单独成仓库，${problems.length} 处问题：\n\n${problems.map(problem => `- ${problem}`).join('\n')}`
    : '✅ 模板在仓库外用平台包装得上，检查全部通过';
  const text = `${verdict}\n\n## 因为别的任务没合入而暂时跳过的\n\n${skipped}\n`;
  console.log(`\n${text}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 独立安装检查\n\n${text}`);
  if (problems.length) process.exitCode = 1;
}

/** 只写出改写好的模板，给建新仓库的那几步用。 */
async function writeOnly(out, { converted, problems }) {
  assertStandalone(out);
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).length) throw new Error(`${out} 不是空目录`);
  await writeTree(out, converted);
  console.log(`改写好的模板写到了 ${out}`);
  if (problems.length) process.exitCode = 1;
}

async function main() {
  const { values } = parseArgs({
    options: { platform: { type: 'string' }, out: { type: 'string' }, keep: { type: 'boolean', default: false } }
  });
  const pending = readJson(path.join(import.meta.dirname, 'pending.json'));
  const commit = git('rev-parse', 'HEAD');
  const temporary = await realpath(os.tmpdir());
  assertStandalone(temporary);
  const directory = await mkdtemp(path.join(temporary, 'aiao-standalone-'));
  try {
    const packed = values.platform ? path.resolve(values.platform) : path.join(directory, 'packed');
    if (
      !values.platform &&
      !run('pnpm', ['pack:platform', `--out=${packed}`], { cwd: workspaceRoot, env: process.env })
    )
      throw new Error('平台包没有打出来');
    const packages = platformPackages(packed, commit);
    const tree = await buildTree(commit, packages, pending);
    // 后面要跑几分钟，先说出来；结尾的报告里还会再列一遍
    if (tree.problems.length)
      console.error(`装之前就查出 ${tree.problems.length} 处问题：\n${tree.problems.join('\n')}`);
    if (values.out) return await writeOnly(path.resolve(values.out), tree);

    const copy = path.join(directory, 'copy');
    await cp(packed, path.join(directory, 'platform'), { recursive: true });
    const skipped = applyPending(tree.converted, pending);
    const found = await checkCopy(copy, { files: tree.converted, skipped, pending, packages, commit });
    const problems = [...tree.problems, ...found];
    return report(problems, describePending(pending, tree.allowlist));
  } finally {
    if (values.keep) console.log(`副本留在 ${directory}`);
    else await rm(directory, { recursive: true, force: true });
  }
}

await main();
