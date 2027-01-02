/** 在临时目录里跑命令：不带会把它引回本仓库的环境变量，副本自己是一个 git 仓库。 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

/**
 * git 会照着写到别的仓库，nx 会照着找别的工作区，npm 与 pnpm 会照着用别的设置；全栈用例会照着换命令入口、换被测的应用，起始端口除外：
 * 与另一次运行并行时要靠它错开。
 */
const inherited =
  /^(?!(?:PNPM_HOME|ADMIN_E2E_PORT_BASE)$)(?:GIT|NX|npm|pnpm|ADMIN|SUPABASE)_|^(?:NODE_PATH|INIT_CWD|VITEST\w*)$/i;

/**
 * 核对一个目录不在别的仓库里、上级目录里也没有装着的依赖。
 *
 * @param {string} directory 可以还没建
 * @throws 在的话，副本里装不到的包会往上找到它，git 与 Nx 也可能认错仓库
 */
export function assertStandalone(directory) {
  const parts = path.resolve(directory).split(path.sep);
  const found = parts
    .map((_, index) => parts.slice(0, index + 1).join(path.sep) || path.sep)
    .flatMap(parent => ['.git', 'node_modules'].map(marker => path.join(parent, marker)))
    .find(marker => existsSync(marker));
  if (found) throw new Error(`${directory} 不能放副本：上级目录里有 ${found}，换一个仓库外面的目录`);
}

/**
 * 建好一个放仓库的空目录。
 *
 * @param {string} directory
 * @returns {Promise<string>} 真实路径：git 认出的是它，不是软链
 * @throws 里面已经有文件，或者在别的仓库里
 */
export async function emptyDirectory(directory) {
  assertStandalone(directory);
  await mkdir(directory, { recursive: true });
  if ((await readdir(directory)).length) throw new Error(`${directory} 不是空目录`);
  const real = await realpath(directory);
  // 软链在仓库外面，指到的地方可以在别的仓库里
  assertStandalone(real);
  return real;
}

/**
 * @param {string} repository 本仓库的根
 * @param {string} copy 副本的根
 * @param {NodeJS.ProcessEnv} environment
 * @returns {NodeJS.ProcessEnv}
 */
export function cleanEnvironment(repository, copy, environment) {
  const kept = Object.entries(environment).filter(([name]) => !inherited.test(name));
  const directories = (environment.PATH ?? '').split(path.delimiter);
  const isOutside = directory => directory !== repository && !directory.startsWith(`${repository}${path.sep}`);
  return {
    ...Object.fromEntries(kept),
    PATH: directories.filter(isOutside).join(path.delimiter),
    // 副本里的 .git 不在了也只在副本里找，不会一路往上找到别的仓库
    GIT_CEILING_DIRECTORIES: path.dirname(copy),
    // 默认放在 ~/.nx 下、按仓库分目录：副本每次都是新仓库，删了副本，那一份产物还留在本机
    NX_CACHE_DIRECTORY: '.nx/cache',
    NX_DAEMON: 'false',
    NX_NO_CLOUD: 'true',
    NX_TUI: 'false'
  };
}

/**
 * 在一个目录里跑 git。
 *
 * @param {string} directory
 * @param {NodeJS.ProcessEnv} env {@link cleanEnvironment} 的结果
 * @returns {(...args: string[]) => string} 去掉首尾空白的输出
 */
export const gitIn =
  (directory, env) =>
  (...args) =>
    execFileSync('git', args, { cwd: directory, env, encoding: 'utf8' }).trim();

/**
 * 本人提交时用的 git 身份。
 *
 * @param {string} directory 身份按在这个目录里提交时的算
 * @param {NodeJS.ProcessEnv} env
 * @returns {Record<string, string>} git 提交时认的环境变量，盖过仓库自己的设置
 * @throws 没有设置：放着不管，git 会拿登录名与主机名拼一个
 */
export function ownIdentity(directory, env) {
  const [name, email] = ['user.name', 'user.email'].map(key => {
    const value = gitIn(directory, env)('config', '--default', '', '--get', key);
    if (!value) throw new Error(`没有设置 git 的 ${key}，提交要记在本人名下：先跑 git config --global ${key} <值>`);
    return value;
  });
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
}

/** 写在仓库自己的设置里：提交不靠这台机器上的身份与签名，不跑它的钩子，也不受它的忽略规则影响。克隆不会带上，要再写一遍。 */
const settings = [
  ['user.name', 'standalone-check'],
  ['user.email', 'standalone-check@localhost'],
  ['commit.gpgsign', 'false'],
  ['core.hooksPath', '/dev/null'],
  ['core.excludesFile', '/dev/null']
];

/** @throws git 认出的仓库不是这个目录自己 */
function configure(directory, env) {
  const git = gitIn(directory, env);
  const top = git('rev-parse', '--show-toplevel');
  if (top !== directory) throw new Error(`git 认出的仓库是 ${top}，不是 ${directory}`);
  for (const setting of settings) git('config', ...setting);
}

/**
 * 去掉脚本写进仓库的设置：仓库留给人接着用时，要照他自己的身份、签名、钩子与忽略规则来。
 *
 * @param {string} directory
 * @param {NodeJS.ProcessEnv} env {@link cleanEnvironment} 的结果
 */
export function dropSettings(directory, env) {
  const git = gitIn(directory, env);
  for (const [name] of settings) git('config', '--unset', name);
}

/**
 * 在目录里建一个还没有提交的 git 仓库：有几个脚本要调用 git，Nx 也靠它找文件。
 *
 * @param {string} directory 真实路径
 * @param {NodeJS.ProcessEnv} env {@link cleanEnvironment} 的结果
 */
export function createRepository(directory, env) {
  gitIn(directory, env)('init', '--quiet', '--initial-branch=main');
  configure(directory, env);
}

/**
 * 克隆到另一个目录，像拿到新仓库的人那样：只有提交里的文件。
 *
 * @param {string} repository
 * @param {string} copy 真实路径，还没建
 * @param {NodeJS.ProcessEnv} env {@link cleanEnvironment} 的结果
 */
export function cloneRepository(repository, copy, env) {
  gitIn(path.dirname(copy), env)('clone', '--quiet', repository, copy);
  configure(copy, env);
}

/**
 * 提交仓库里现在的全部内容，忽略规则盖住的不算。
 *
 * @param {string} directory
 * @param {NodeJS.ProcessEnv} env {@link cleanEnvironment} 的结果
 * @param {string} message
 */
export function commitAll(directory, env, message) {
  const git = gitIn(directory, env);
  git('add', '--all');
  git('commit', '--quiet', '--message', message);
}

/**
 * 跑一条命令，输出直接给终端。
 *
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd: string, env: NodeJS.ProcessEnv }} options
 * @returns {boolean} 有没有成功
 */
export function run(command, args, options) {
  console.log(`\n▶ ${command} ${args.join(' ')}`);
  const { status, error } = spawnSync(command, args, { ...options, stdio: 'inherit' });
  if (error) throw error;
  return status === 0;
}
