/**
 * 把发布包打成 tgz、装进工作区之外的消费者：`release-consumers.mjs`、`collaboration-consumer.mjs` 与 `pack-platform.mjs` 共用。
 *
 * 打的都是真实的包（`pnpm pack`，不是 dry-run）：`workspace:` 只在打包与发布时改写，拿工作区目录代替验不出改写之后的样子。
 */
import { globSync } from 'glob';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import semver from 'semver';
import { linkReleasePeers, resolvePackageRoot } from '../link-release-peers.mjs';
import { dependencyEdges, discoverRelease } from './package-discovery.mjs';

const execFileAsync = promisify(execFile);
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

/** @typedef {{ directory: string, name: string, version: string, packageRoot: string }} ReleaseProject 路径都相对仓库根 */

/**
 * 跑一条子命令；失败时一定把两个流都转出去（`tsc` 把诊断写在 stdout，
 * `npm` / `pnpm` 把 ERESOLVE / peer 冲突写在 stderr，丢了就只剩一行「命令失败了」）。
 */
export const run = async (command, args, cwd, forwardOutput = true) => {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd,
      maxBuffer: 16 * 1024 * 1024
    });
    if (forwardOutput) {
      process.stdout.write(stdout);
      process.stderr.write(stderr);
    }
    return { stdout, stderr };
  } catch (error) {
    const stdout = error.stdout ?? '';
    const stderr = error.stderr ?? '';
    if (forwardOutput) {
      process.stdout.write(stdout);
      process.stderr.write(stderr);
    }
    error.output = `${stdout}\n${stderr}`;
    throw error;
  }
};

/** 一个项目目录在 Nx 里的名字：project.json 的 `name`，没写时按 Nx 的规则取 package.json 的。 */
function projectName(workspaceRoot, directory) {
  const config = path.join(workspaceRoot, directory, 'project.json');
  const configured = existsSync(config) ? readJson(config).name : undefined;
  return configured ?? readJson(path.join(workspaceRoot, directory, 'package.json')).name;
}

/**
 * 按 `nx.json` 的 `release.projects` 解析各项目的发布根。
 *
 * @remarks 与 `nx release publish` 一致：`nx-release-publish` 目标的
 * `options.packageRoot ?? projectConfig.root`。Angular 系发布
 * `dist/packages/<name>`（ng-packagr 产物），其余从源码根 pack（`files: ["dist", …]` 决定内容）。
 * `!` 开头的写法是按项目名排除（现在只有私有的协作包）。
 * @param {string} workspaceRoot
 * @returns {ReleaseProject[]}
 */
export function resolveReleaseProjects(workspaceRoot) {
  const patterns = readJson(path.join(workspaceRoot, 'nx.json')).release?.projects ?? [];
  const excluded = patterns.filter(pattern => pattern.startsWith('!')).map(pattern => pattern.slice(1));
  const included = patterns.filter(pattern => !pattern.startsWith('!'));
  assert.ok(included.length, 'nx.json 缺少 release.projects');
  const directories = included
    .flatMap(pattern => (pattern.includes('*') ? globSync(pattern, { cwd: workspaceRoot }) : [pattern]))
    .filter(directory => existsSync(path.join(workspaceRoot, directory, 'package.json')))
    .sort();
  const names = new Map(directories.map(directory => [projectName(workspaceRoot, directory), directory]));
  for (const name of excluded) assert.ok(names.has(name), `nx.json 的 release.projects 排除了 !${name}，没有这个项目`);
  const skipped = new Set(excluded.map(name => names.get(name)));
  return directories
    .filter(directory => !skipped.has(directory))
    .map(directory => {
      const { name, version } = readJson(path.join(workspaceRoot, directory, 'package.json'));
      return { directory, name, version, packageRoot: resolvePackageRoot(workspaceRoot, directory) };
    });
}

/**
 * 紧挨着的下一个版本：候选版加候选号，正式版加补丁号。拿它冒充没有一起升级的核心，差得最小，也就最容易漏过去。
 *
 * @param {string} version 正式版或候选版
 * @returns {string}
 */
export const nextVersion = version => semver.inc(version, semver.prerelease(version) ? 'prerelease' : 'patch');

/**
 * 产物里不是本次发布精确版本的 `@aiao/*` 安装边。全部平台包同号发布，写成范围就会收下别的版本，没有锁文件的项目会新旧混装。
 *
 * @param {object} manifest 产物里的 package.json，`workspace:` 已经改写过
 * @returns {string[]} 每条一句「字段.包名: 写法」，空数组即通过
 */
export const inexactSiblings = manifest =>
  ['dependencies', 'optionalDependencies', 'peerDependencies'].flatMap(field =>
    Object.entries(manifest[field] ?? {})
      .filter(([name, range]) => name.startsWith('@aiao/') && range !== manifest.version)
      .map(([name, range]) => `${field}.${name}: ${range}`)
  );

/**
 * 装这几个平台包要一起装的全部平台包：沿 `dependencies` 与必需的 `peerDependencies` 走到底，含它们自己。
 *
 * @param {string} workspaceRoot
 * @param {string[]} names 起点，`@aiao/*` 的包名
 * @returns {ReleaseProject[]} 按目录排序
 */
export function platformClosure(workspaceRoot, names) {
  const projects = resolveReleaseProjects(workspaceRoot);
  const byName = new Map(projects.map(project => [project.name, project]));
  const found = new Set();
  const pending = [...names];
  while (pending.length) {
    const name = pending.pop();
    if (found.has(name)) continue;
    const project = byName.get(name);
    assert.ok(project, `${name} 不在 nx.json 的 release.projects 里`);
    found.add(name);
    const manifest = readJson(path.join(workspaceRoot, project.directory, 'package.json'));
    pending.push(...dependencyEdges({ manifest }).flatMap(edge => (edge.optional ? [] : edge.name)));
  }
  return projects.filter(project => found.has(project.name));
}

/** 跑一条会往 `destination` 里放一个 tgz 的命令，返回那个 tgz 的路径。 */
async function packInto(destination, label, pack) {
  const previous = new Set(await readdir(destination));
  process.stdout.write(`packing ${label}\n`);
  await pack();
  const tarballs = (await readdir(destination)).filter(entry => entry.endsWith('.tgz') && !previous.has(entry));
  assert.equal(tarballs.length, 1, `打包 ${label} 得到 ${tarballs.length} 个新的 tgz`);
  return path.join(destination, tarballs[0]);
}

/**
 * 打一个发布包。真实 `pnpm pack`（不是 dry-run）：`workspace:*` 只在 pack / publish 时改写，
 * 这里必须拿到改写后的 tgz。
 *
 * @param {string} workspaceRoot
 * @param {ReleaseProject} project
 * @param {string} destination 已存在的目录
 * @returns {Promise<string>} tgz 的路径
 */
export function packProject(workspaceRoot, project, destination) {
  // 从 dist 发布的包（Angular 系）不是工作区成员，pnpm 改写 workspace:* peer 时
  // 要从包目录的 node_modules 读兄弟 manifest——先补齐链接（真实发布链也走同一脚本）。
  linkReleasePeers(workspaceRoot, project.directory);
  return packInto(destination, project.directory, () =>
    run('pnpm', ['pack', '--pack-destination', destination], path.join(workspaceRoot, project.packageRoot), false)
  );
}

/**
 * 协作包的打包脚本拿发布标签里的平台源码核对哪些还没发布，本地没有标签时它会把整个平台都记成没发布：先要求事实源登记的那个标签在。
 *
 * @param {string} workspaceRoot
 * @throws 标签不在本地（浅克隆、没有取标签）
 */
export function requireRegisteredTag(workspaceRoot) {
  discoverRelease(workspaceRoot, readJson(path.join(workspaceRoot, 'requirements/package-graph.json')).release);
}

/**
 * 打协作包：它不发布，按自己的脚本打，先要构建好它依赖的平台包。一律放行没发布的平台能力，文件名里照常带 `-unreleased` 标记。
 *
 * @param {string} workspaceRoot
 * @param {string} destination 已存在的目录
 * @returns {Promise<string>} tgz 的路径
 */
export function packCollaboration(workspaceRoot, destination) {
  requireRegisteredTag(workspaceRoot);
  const directory = 'packages/rx-collaboration';
  const args = ['scripts/pack.mjs', '--allow-unreleased', `--pack-destination=${destination}`];
  return packInto(destination, directory, () => run(process.execPath, args, path.join(workspaceRoot, directory)));
}

/** tgz 里的 package.json。 */
export async function packedManifest(tarball) {
  const { stdout } = await run('tar', ['-xzOf', tarball, 'package/package.json'], path.dirname(tarball), false);
  return JSON.parse(stdout);
}

// pnpm 12 安装时不再读 .npmrc 里的 node-linker 等 pnpm 专属设置（实测按 isolated 装），
// 所以和 overrides 一起写进 pnpm-workspace.yaml。
// minimumReleaseAge: 0 与仓库主 workspace 决策一致：消费者项目的依赖按 registry 最新解析，
// 24h 发布年龄门槛下 pnpm 会尝试把新发布版本写进单行 JSON 风格的 minimumReleaseAgeExclude，
// 就地编辑不了直接 ERR_PNPM_WORKSPACE_MANIFEST_WRITER_UNSUPPORTED_INLINE_BLOCK。
// 给了 `store` 就让每个包只看得见自己声明的依赖：包装在这个目录里，它必须在项目外面。光有 isolated 布局不够，漏声明还有两条路解析得到：
// 1. 包默认装在项目的 node_modules/.pnpm 里，往上找会找到项目的 node_modules，项目直接装的包（协作包的 peer 全在其中）对谁都可见；
// 2. pnpm 默认把全部包提升到 .pnpm/node_modules，别的包带来的也可见，所以连 hoist 一起关掉。
export const writePnpmWorkspace = (root, overrides, { store } = {}) =>
  writeFile(
    path.join(root, 'pnpm-workspace.yaml'),
    `${JSON.stringify(
      {
        packages: [],
        nodeLinker: store ? 'isolated' : 'hoisted',
        hoist: !store,
        virtualStoreDir: store,
        minimumReleaseAge: 0,
        autoInstallPeers: false,
        strictPeerDependencies: true,
        overrides
      },
      null,
      2
    )}\n`
  );

/**
 * 同一批 tgz 分别用 npm 与 pnpm 安装（消费者不在工作区内，不经 workspace links / tsconfig paths）。
 * 成功返回 `{ failed: false }`；失败时返回非零退出与完整输出，由调用方按组合断言。`flags` 是另外给包管理器的参数。
 */
export const install = async (manager, root, flags = []) => {
  const pnpm = ['install', '--prefer-offline', '--ignore-scripts', '--no-frozen-lockfile', ...flags];
  const npm = ['install', '--no-audit', '--no-fund', '--ignore-scripts', ...flags];
  const attempts =
    manager === 'npm' ?
      [npm, npm] // npm 不用 --prefer-offline：大 packument（@angular/*）的坏缓存会以「Found: X@undefined」的假冲突炸掉全新解析；失败重试一次。
    : [pnpm];
  for (let index = 0; index < attempts.length; index++) {
    try {
      await run(manager, attempts[index], root, false);
      return { failed: false, output: '' };
    } catch (error) {
      if (index < attempts.length - 1) continue;
      return {
        failed: true,
        output: error.output ?? `${error.stdout ?? ''}\n${error.stderr ?? ''}`
      };
    }
  }
};
