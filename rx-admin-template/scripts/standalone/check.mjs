/**
 * 独立安装检查（拆分计划 T26）：把模板已提交的文件复制到仓库外，用平台打出来的 tgz 安装，执行路径改写，再在那一份上跑检查、真 PostgreSQL
 * 上的集成用例与全栈冒烟。后两样要 Docker 与 Playwright 的 Chromium，没有准备好就报错，不跳过。
 *
 * ```bash
 * pnpm nx run rx-admin-template:standalone-check                              # 先打平台包，再检查
 * node rx-admin-template/scripts/standalone/check.mjs --platform=<目录>        # 用已经打好的（pnpm pack:platform --out=<目录>）
 * node rx-admin-template/scripts/standalone/check.mjs --without-docker        # 没有 Docker 的机器：不跑集成用例与冒烟，报告里逐个列出
 * node rx-admin-template/scripts/standalone/check.mjs --results=<目录>         # 冒烟的用例结果（失败的截图与 trace）留在这里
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
import { assertReady, probes } from './prerequisites.mjs';
import { switchProblems, treeProblems } from './problems.mjs';
import { describeResult } from './report.mjs';
import { assertStandalone, cleanEnvironment, commitAll, createRepository, run } from './sandbox.mjs';
import {
  checks,
  dockerStages,
  nxArguments,
  runMany,
  runOnInstalled,
  runStages,
  runTasks,
  unrunTasks
} from './stages.mjs';
import { coverageProblems, lostTargets } from './targets.mjs';
import { pathTypes, readDirectory, readFileAt, updateTree, writeTree } from './tree.mjs';

/** 登记了跳过的用例时，在跳过之前单独跑的几个，见 {@link evidenceGates}。 */
const evidence = { title: 'AC 证据表的门禁', nx: runMany(evidenceGates) };
const stages = [checks, ...dockerStages];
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
    manifest.commit === commit ? '' : git('diff', '--name-only', manifest.commit, commit, '--', 'packages', 'docker');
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

/** 让 Nx 把图写到文件再读出来。 */
function nxGraph(cwd, env, file, args) {
  if (!run('pnpm', args, { cwd, env })) throw new Error(`${cwd} 的 Nx 项目图没有算出来`);
  return readJson(file);
}

/** 模板各项目的目标，包括插件按配置文件推断出来的。 */
function templateProjects(cwd, env, file) {
  const { graph } = nxGraph(cwd, env, file, ['nx', 'graph', `--file=${file}`]);
  const own = Object.values(graph.nodes).filter(({ name }) => name === product || name.startsWith(`${product}-`));
  return Object.fromEntries(own.map(({ name, data }) => [name, data.targets]));
}

/** 一批会跑到的任务，连同前置的构建，写成 `项目:目标`。 */
function plannedTasks(copy, env, stage) {
  const file = path.join(path.dirname(copy), 'tasks.json');
  const { tasks } = nxGraph(copy, env, file, nxArguments(stage, file));
  return Object.values(tasks.tasks).map(({ target }) => `${target.project}:${target.target}`);
}

/**
 * 核对副本里每个 Nx 目标的下落：和本仓库比没有少，不在任何一批里的都写明了原因。要 Docker 的几批这一轮没有跑到时，报告里另外逐个列出。
 */
function targetsProblems(copy, env, planned, pending) {
  const file = name => path.join(path.dirname(copy), name);
  const projects = templateProjects(copy, env, file('graph.json'));
  const before = templateProjects(workspaceRoot, env, file('graph-before.json'));
  return [...lostTargets(before, projects), ...coverageProblems(projects, planned, pending)];
}

/** 建副本、安装、分批跑，返回查出的问题与没有跑的。`skipped` 是跳过了登记的用例之后的文件。 */
async function checkCopy(copy, { files, skipped, pending, packages, commit, docker, results }) {
  const env = cleanEnvironment(workspaceRoot, copy, process.env);
  await writeTree(copy, files);
  createRepository(copy, env);
  const installing = await installCopy(copy, env, packages, commit);
  // 装的不是要查的那一份时，后面跑出来的结果没有意义
  if (installing.length) return { problems: installing, unrun: stages.map(({ title }) => ({ title, tasks: [] })) };

  const plans = new Map(stages.map(stage => [stage, plannedTasks(copy, env, stage)]));
  const planned = new Set([...plannedTasks(copy, env, evidence), ...[...plans.values()].flat()]);
  const problems = targetsProblems(copy, env, planned, pending);
  const context = { copy, env, results, run };
  if (skipped !== files) {
    problems.push(...runTasks(evidence, context));
    await updateTree(copy, files, skipped);
    commitAll(copy, env, '跳过等别的任务的用例');
  }
  const { problems: found, unrun } = await runStages(docker, async stage =>
    stage === checks ? [...runTasks(stage, context), ...(await compiledProblems(copy))] : runOnInstalled(stage, context)
  );
  return { problems: [...problems, ...found], unrun: unrunTasks(unrun, plans) };
}

function report(result) {
  const text = describeResult(result);
  console.log(`\n${text}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 独立安装检查\n\n${text}`);
  if (result.problems.length) process.exitCode = 1;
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
    options: {
      platform: { type: 'string' },
      out: { type: 'string' },
      results: { type: 'string' },
      keep: { type: 'boolean', default: false },
      'without-docker': { type: 'boolean', default: false }
    }
  });
  const docker = !values['without-docker'];
  if (docker && !values.out) await assertReady(probes);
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
    const results = values.results ? path.resolve(values.results) : path.join(directory, 'results');
    const { problems, unrun } = await checkCopy(copy, {
      files: tree.converted,
      skipped,
      pending,
      packages,
      commit,
      docker,
      results
    });
    const registered = describePending(pending, tree.allowlist);
    return report({ problems: [...tree.problems, ...problems], unrun, registered });
  } finally {
    if (values.keep) console.log(`副本留在 ${directory}`);
    else await rm(directory, { recursive: true, force: true });
  }
}

await main();
