/**
 * 独立安装检查（拆分计划 T26、T27）：照建新仓库的几步走一遍，把模板已提交的文件在仓库外写成一个 git 仓库（改写的每一步一个提交），裁好锁文件，
 * 克隆一份，用平台打出来的 tgz 按锁文件安装，再在克隆里跑检查、真 PostgreSQL 上的集成用例与全栈冒烟。后两样要 Docker 与 Playwright 的
 * Chromium，没有准备好就报错，不跳过。
 *
 * ```bash
 * pnpm nx run rx-admin-template:standalone-check                              # 先打平台包，再检查
 * node rx-admin-template/scripts/standalone/check.mjs --platform=<目录>        # 用已经打好的（pnpm pack:platform --out=<目录>）
 * node rx-admin-template/scripts/standalone/check.mjs --without-docker        # 没有 Docker 的机器：不跑集成用例与冒烟，报告里逐个列出
 * node rx-admin-template/scripts/standalone/check.mjs --results=<目录>         # 冒烟的用例结果（失败的截图与 trace）留在这里
 * node rx-admin-template/scripts/standalone/check.mjs --platform=<目录> --keep # 留着副本，方便查问题
 * node rx-admin-template/scripts/standalone/check.mjs --platform=<目录> --prepare=<空目录> # 只写出、克隆、装好，留在 copy/，不跑检查
 * node rx-admin-template/scripts/standalone/check.mjs --platform=<目录> --out=<空目录>     # 只写出改写的那几个提交，记在本人的 git 身份名下，不安装
 * ```
 *
 * 复制的是 `HEAD` 里的文件，没提交的改动不在内。没有写 `--prepare` 与 `--out` 时都建在系统的临时目录里，跑完删掉。
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { cp, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { workspaceRoot } from '../../deploy/scripts/lib/paths.mjs';
import { allowedEntries, outsideProjects } from '../check-boundary.mjs';
import { convertSteps, underProduct } from './convert.mjs';
import { formatChanged } from './format.mjs';
import { product } from './hoist.mjs';
import { compiledProblems } from './installed.mjs';
import { applyPending, describePending, evidenceGates, pendingProblems } from './pending.mjs';
import { platformPackages, vendoredFiles } from './platform.mjs';
import { prepareCopy, writeOwnRepository } from './prepare.mjs';
import { assertReady, probes } from './prerequisites.mjs';
import { switchProblems, treeProblems } from './problems.mjs';
import { describeResult } from './report.mjs';
import { assertStandalone, cleanEnvironment, commitAll, emptyDirectory, ownIdentity, run } from './sandbox.mjs';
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
import { coverageProblems, danglingDependencies, lostTargets } from './targets.mjs';
import { pathTypes, readDirectory, readFileAt, updateTree } from './tree.mjs';

/** 登记了跳过的用例时，在跳过之前单独跑的几个，见 {@link evidenceGates}。 */
const evidence = { title: 'AC 证据表的门禁', nx: runMany(evidenceGates) };
const stages = [checks, ...dockerStages];
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd: workspaceRoot, encoding: 'utf8' }).trim();

/**
 * 打平台包时写的清单。
 *
 * @throws 打包之后平台又改过：装的就不是这次提交的平台
 */
function readManifest(directory, commit) {
  const manifest = readJson(path.join(directory, 'manifest.json'));
  const changed =
    manifest.commit === commit ? '' : git('diff', '--name-only', manifest.commit, commit, '--', 'packages', 'docker');
  if (changed) throw new Error(`${directory} 是从 ${manifest.commit} 打的，平台之后改过，重新打一份：\n${changed}`);
  if (manifest.dirty) console.warn('⚠️ 打平台包时工作区里有没提交的改动，装的可能不是提交里的平台');
  return manifest;
}

/** 改写的每一步，与装之前就查得出的问题。 */
async function buildSteps(commit, { packages, vendored }, pending) {
  const files = readDirectory(workspaceRoot, commit, product);
  const root = file => readFileAt(workspaceRoot, commit, file);
  const source = { commit, typeOf: pathTypes(workspaceRoot, commit) };
  const outside = outsideProjects(workspaceRoot);
  const allowlist = JSON.parse(files.get('scripts/boundary/allowlist.json'));
  const entries = allowedEntries(JSON.parse(root('packages/rx-collaboration/package.json')));
  const unchanged = new Map([...files, ...underProduct(files)]);
  const format = async step => ({ ...step, files: await formatChanged(step.files, unchanged, workspaceRoot) });
  const steps = await Promise.all(convertSteps(files, { root, outside, packages, vendored, source }).map(format));
  const atSwitch = JSON.parse(files.get('scripts/boundary/at-switch.json'));
  const problems = [
    ...switchProblems(files, { outside, entries, allowlist, atSwitch }),
    ...treeProblems(steps.at(-1).files, { outside, packages, source, entries, allowlist }),
    ...pendingProblems(pending, allowlist)
  ];
  // 后面要跑几分钟，先说出来；结尾的报告里还会再列一遍
  if (problems.length) console.error(`装之前就查出 ${problems.length} 处问题：\n${problems.join('\n')}`);
  return { steps, problems, allowlist };
}

/** 让 Nx 把图写到文件再读出来。 */
function nxGraph(cwd, env, file, args) {
  if (!run('pnpm', args, { cwd, env })) throw new Error(`${cwd} 的 Nx 项目图没有算出来`);
  return readJson(file);
}

/** 模板各项目在 Nx 里的配置，目标包括插件按配置文件推断出来的。 */
function templateProjects(cwd, env, file) {
  const { graph } = nxGraph(cwd, env, file, ['nx', 'graph', `--file=${file}`]);
  const own = Object.values(graph.nodes).filter(({ name }) => name === product || name.startsWith(`${product}-`));
  return Object.fromEntries(own.map(({ name, data }) => [name, data]));
}

/** 一批会跑到的任务，连同前置的构建，写成 `项目:目标`。 */
function plannedTasks(copy, env, stage) {
  const file = path.join(path.dirname(copy), 'tasks.json');
  const { tasks } = nxGraph(copy, env, file, nxArguments(stage, file));
  return Object.values(tasks.tasks).map(({ target }) => `${target.project}:${target.target}`);
}

/**
 * 核对副本里每个 Nx 目标的下落：和本仓库比没有少，点了名的前置都在，不在任何一批里的都写明了原因。要 Docker 的几批这一轮没有跑到时，报告里
 * 另外逐个列出。
 */
function targetsProblems(copy, env, planned, pending) {
  const file = name => path.join(path.dirname(copy), name);
  const projects = templateProjects(copy, env, file('graph.json'));
  const before = templateProjects(workspaceRoot, env, file('graph-before.json'));
  return [
    ...lostTargets(before, projects),
    ...danglingDependencies(projects),
    ...coverageProblems(projects, planned, pending)
  ];
}

/** 在装好的副本里分批跑，返回查出的问题与没有跑的。`files` 是副本里的文件，`skipped` 是跳过了登记的用例之后的。 */
async function checkCopy(copy, env, { files, skipped, pending, docker, results }) {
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

/** 平台包放在 `platform/`：给了打好的就用它，没有给就现打一份。 */
async function placePlatform(platform, given) {
  if (given) return cp(path.resolve(given), platform, { recursive: true });
  if (!run('pnpm', ['pack:platform', `--out=${platform}`], { cwd: workspaceRoot, env: process.env }))
    throw new Error('平台包没有打出来');
}

/** 写成仓库、安装与报告要用的都在这里：改写的每一步、平台包、来源提交的锁文件与目录树，连同装之前就查出的问题。 */
async function rehearse(directory, given, pending) {
  const platform = path.join(directory, 'platform');
  await placePlatform(platform, given);
  const commit = git('rev-parse', 'HEAD');
  const manifest = readManifest(platform, commit);
  const packages = platformPackages(manifest);
  const vendored = await vendoredFiles(platform, manifest);
  return {
    ...(await buildSteps(commit, { packages, vendored }, pending)),
    packages,
    tree: git('rev-parse', `${commit}:${product}`),
    rootLock: readFileAt(workspaceRoot, commit, 'pnpm-lock.yaml')
  };
}

/** 只写出改写的那几个提交，给建新仓库的那几步用。 */
async function writeOnly(out, identity, rehearsal) {
  const env = cleanEnvironment(workspaceRoot, out, process.env);
  await writeOwnRepository(out, { ...rehearsal, env }, identity);
  console.log(`改写好的模板写到了 ${out}，一步一个提交`);
  if (rehearsal.problems.length) process.exitCode = 1;
}

/** 写出仓库、克隆、装好。 */
async function install(directory, rehearsal) {
  const copy = path.join(directory, 'copy');
  const env = cleanEnvironment(workspaceRoot, copy, process.env);
  return { copy, env, installing: await prepareCopy(directory, { ...rehearsal, env, run }) };
}

/** 装好就留下：对着部署地址跑的、开发环境与别的浏览器用例在里面接着跑。 */
async function prepareOnly(directory, rehearsal) {
  const { copy, installing } = await install(directory, rehearsal);
  if (installing.length) console.error(`安装查出 ${installing.length} 处问题：\n${installing.join('\n')}`);
  console.log(`写出的仓库、它的克隆与平台包都在 ${directory}，接着用克隆 ${copy}`);
  if (rehearsal.problems.length || installing.length) process.exitCode = 1;
}

/** 装好之后在克隆里跑全部检查。 */
async function checkAll(directory, rehearsal, { pending, docker, results }) {
  const files = rehearsal.steps.at(-1).files;
  const skipped = applyPending(files, pending);
  const { copy, env, installing } = await install(directory, rehearsal);
  // 装的不是要查的那一份时，后面跑出来的结果没有意义
  const { problems, unrun } =
    installing.length ?
      { problems: installing, unrun: stages.map(({ title }) => ({ title, tasks: [] })) }
    : await checkCopy(copy, env, { files, skipped, pending, docker, results });
  const registered = describePending(pending, rehearsal.allowlist);
  report({ problems: [...rehearsal.problems, ...problems], unrun, registered });
}

/** 在仓库外的临时目录里做，做完删掉。 */
async function inTemporary(keep, use) {
  const directory = await mkdtemp(path.join(await realpath(os.tmpdir()), 'aiao-standalone-'));
  try {
    assertStandalone(directory);
    await use(directory);
  } finally {
    if (keep) console.log(`副本留在 ${directory}`);
    else await rm(directory, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      platform: { type: 'string' },
      out: { type: 'string' },
      prepare: { type: 'string' },
      results: { type: 'string' },
      keep: { type: 'boolean', default: false },
      'without-docker': { type: 'boolean', default: false }
    }
  });
  if (values.out && values.prepare) throw new Error('--out 只写出、--prepare 写出并装好，只能给一个');
  const pending = readJson(path.join(import.meta.dirname, 'pending.json'));
  if (values.prepare) {
    const directory = await emptyDirectory(values.prepare);
    return prepareOnly(directory, await rehearse(directory, values.platform, pending));
  }
  // 打平台包要几分钟，没有身份先停下
  const identity = values.out && ownIdentity(workspaceRoot, process.env);
  const out = values.out && (await emptyDirectory(values.out));
  const docker = !values['without-docker'];
  if (docker && !out) await assertReady(probes);
  return inTemporary(values.keep, async directory => {
    const rehearsal = await rehearse(directory, values.platform, pending);
    if (out) return writeOnly(out, identity, rehearsal);
    const results = values.results ? path.resolve(values.results) : path.join(directory, 'results');
    return checkAll(directory, rehearsal, { pending, docker, results });
  });
}

await main();
