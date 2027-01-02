/**
 * 建新仓库的几步照样走一遍（拆分计划 T31～T33）：改写的每一步写成一个提交，按新仓库的依赖裁锁文件，再克隆到旁边，在克隆里按锁文件原样安装。
 * 独立安装检查就在这个克隆里跑，所以漏提交的文件、裁得不对的锁文件都会让它变红。
 */
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { title } from './convert.mjs';
import { product } from './hoist.mjs';
import { installedProblems, lockProblems, styleProblems } from './installed.mjs';
import { cloneRepository, commitAll, createRepository, dropSettings, gitIn } from './sandbox.mjs';
import { replaceTree } from './tree.mjs';

/**
 * @typedef {object} History 新仓库的头几个提交
 * @property {import('./convert.mjs').Step[]} steps 第一步是原样导入
 * @property {string} tree 来源提交里产品目录的目录树哈希
 * @property {NodeJS.ProcessEnv} env `cleanEnvironment()` 的结果
 */

/** 提交一步。忽略规则盖住的文件不强行加：强加进去的在这里看着都在，以后改名、新增同类文件时会悄悄漏掉。 */
async function commitStep(directory, env, { message, files }) {
  await replaceTree(directory, files);
  commitAll(directory, env, message);
  const committed = new Set(gitIn(directory, env)('ls-files', '-z').split('\0'));
  const hidden = [...files.keys()].filter(file => !committed.has(file));
  if (hidden.length) throw new Error(`忽略规则盖住了要入库的文件：${hidden.join('、')}`);
}

/**
 * 在空目录里写出一个 git 仓库，每一步一个提交。
 *
 * @param {string} directory 真实路径
 * @param {History} history
 * @throws 导入的产品目录和来源提交里的不是逐字相同，或者有文件没有提交进去
 */
export async function writeRepository(directory, { steps, tree, env }) {
  const [imported, ...rewritten] = steps;
  createRepository(directory, env);
  await commitStep(directory, env, imported);
  const written = gitIn(directory, env)('rev-parse', `HEAD:${product}`);
  if (written !== tree) throw new Error(`导入的 ${product}/ 是 ${written}，和来源提交里的 ${tree} 不同`);
  for (const step of rewritten) await commitStep(directory, env, step);
}

/**
 * 写出建新仓库用的那一份，提交记在本人名下：合进去之后不许强推，作者改不掉。
 *
 * @param {string} directory 真实路径
 * @param {History} history
 * @param {ReturnType<typeof import('./sandbox.mjs').ownIdentity>} identity
 */
export async function writeOwnRepository(directory, { steps, tree, env }, identity) {
  await writeRepository(directory, { steps, tree, env: { ...env, ...identity } });
  dropSettings(directory, env);
}

/** 核对装的就是要查的那一份。 */
async function copyProblems(copy, { env, packages, rootLock }) {
  const lock = await readFile(path.join(copy, 'pnpm-lock.yaml'), 'utf8');
  const changed = gitIn(copy, env)('status', '--porcelain');
  return [
    ...lockProblems(lock, { packages, root: rootLock }),
    ...(changed ? [`安装改动了入库的文件：\n${changed}`] : []),
    ...(await installedProblems(copy)),
    ...(await styleProblems(copy))
  ];
}

/**
 * 在 `repository/` 写出仓库，克隆到旁边的 `copy/` 并装好。平台包的 tgz 要已经在同一级的 `platform/`。
 *
 * @param {string} directory 真实路径
 * @param {History & { packages: Map<string, { version: string, spec: string }>, rootLock: string, run: typeof import('./sandbox.mjs').run }} options
 *   `rootLock` 是本仓库的锁文件
 * @returns {Promise<string[]>} 逐条的问题
 */
export async function prepareCopy(directory, { steps, tree, env, packages, rootLock, run }) {
  const repository = path.join(directory, 'repository');
  const copy = path.join(directory, 'copy');
  await mkdir(repository);
  await writeRepository(repository, { steps, tree, env });
  // CI 里 pnpm 默认不许改锁文件
  if (!run('pnpm', ['install', '--lockfile-only', '--no-frozen-lockfile'], { cwd: repository, env }))
    return ['锁文件没有裁出来'];
  commitAll(repository, env, title('锁文件按新仓库的依赖裁掉多余的'));
  cloneRepository(repository, copy, env);
  if (!run('pnpm', ['install', '--frozen-lockfile'], { cwd: copy, env })) return ['安装失败'];
  return copyProblems(copy, { env, packages, rootLock });
}
