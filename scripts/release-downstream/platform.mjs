import { existsSync, readdirSync, readFileSync } from 'node:fs';
import nativePath from 'node:path';
import { basename, dirname, join } from 'node:path/posix';
import { listed, shortCommit } from './text.mjs';

const NODE_LOCKFILES = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb'
];
const CARGO_LOCKFILE = 'Cargo.lock';
const MAX_LISTED_PACKAGES = 5;
const DEPENDENCY_KINDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const NPM_NAME = /@aiao\/[a-z0-9._-]+/g;
/** 平台的 crate 都以 `aiao-rx` 开头，改名前的也是。 */
const CRATE_NAME = /\baiao-rx[a-z0-9-]*/g;
/** pnpm 锁文件 packages 一节的键：`'@scope/name@版本'`，以文件安装时版本处是 `file:<路径>`。 */
const PNPM_PACKAGE_KEY = /^ {2}'?((?:@[^/']+\/)?[^@'/]+)@([^'(]+?)(?:\([^']*)?'?:$/;

/** 平台包改名只换了前缀，换回来就能认出改名前的包。 */
const currentName = name => name.replace('@aiao/rxdb', '@aiao/rx');

const outsideNodeModules = path => !path.split('/').includes('node_modules');
const isNodeManifest = path => basename(path) === 'package.json';
const isCargoManifest = path => basename(path) === 'Cargo.toml';

/** 扫描时要读的文件：声明依赖的清单。 */
export const isManifest = path => outsideNodeModules(path) && (isNodeManifest(path) || isCargoManifest(path));

/** 核对版本时要读的文件：清单加锁文件。 */
export const isVersionFile = path =>
  isManifest(path) || (outsideNodeModules(path) && [...NODE_LOCKFILES, CARGO_LOCKFILE].includes(basename(path)));

/**
 * 解析 pnpm 锁文件里实际安装的包。只认当前格式，别的格式返回 `undefined`。
 *
 * @returns {Array<{ name: string, version: string }> | undefined}
 */
function pnpmPackages(text) {
  // pnpm 12 的文件里有两份：前面一份是 pnpm 自己的，后面才是项目的
  const versions = text.match(/^lockfileVersion: .*$/gm) ?? [];
  if (versions.length === 0 || versions.some(line => line !== "lockfileVersion: '9.0'")) return undefined;
  const packages = [];
  let section = '';
  for (const line of text.split('\n')) {
    const key = PNPM_PACKAGE_KEY.exec(line);
    if (/^\S/.test(line)) section = line;
    else if (section === 'packages:' && key) packages.push({ name: key[1], version: key[2] });
    // 以文件安装的包另起一行写它自己的版本
    else if (section === 'packages:' && line.startsWith('    version: ')) {
      packages.at(-1).version = line.slice('    version: '.length).trim();
    }
  }
  return packages;
}

function npmPackages(text) {
  const { packages } = JSON.parse(text);
  if (!packages) return undefined;
  return Object.entries(packages)
    .filter(([path]) => path.includes('node_modules/'))
    .map(([path, { name, version }]) => ({ name: name ?? path.split('node_modules/').at(-1), version }));
}

function lockedPackages(path, text) {
  if (basename(path) === 'pnpm-lock.yaml') return pnpmPackages(text);
  if (['package-lock.json', 'npm-shrinkwrap.json'].includes(basename(path))) return npmPackages(text);
  return undefined;
}

/** Cargo.lock 里的平台 crate 与它锁定的提交。 */
const lockedCrates = text =>
  text
    .split('[[package]]')
    .map(block => ({
      name: /^name = "(aiao-rx[^"]*)"$/m.exec(block)?.[1],
      commit: /^source = "[^"]*#([0-9a-f]{40})"$/m.exec(block)?.[1] ?? ''
    }))
    .filter(({ name }) => name);

/** 从清单所在目录逐级往上找锁文件，找到最近的一个。 */
function nearestLockfile(files, manifestPath, names) {
  for (let directory = dirname(manifestPath); ; directory = dirname(directory)) {
    const found = names.map(name => join(directory, name)).find(path => files.has(path));
    if (found || directory === '.') return found;
  }
}

const labels = packages =>
  listed(
    packages.map(({ name, version }) => `${name}@${version}`),
    MAX_LISTED_PACKAGES
  );

/**
 * 平台包的名单，和按名单做的两种检查：一个仓库用没用平台包，用的是不是候选版。
 *
 * @param {Array<{ name: string, private: boolean }>} packages 本仓库 `packages/*` 的全部包；私有的以文件交付
 */
export function createPlatform(packages) {
  const privacy = new Map(packages.map(({ name, private: isPrivate }) => [name, isPrivate]));
  const isPlatform = name => privacy.has(currentName(name));

  /** 清单里提到的平台包。按文字找，依赖、别名与覆盖项都算；宁可多认，由登记或排除来答复。 */
  function mentions(path, text) {
    const names = isCargoManifest(path) ? text.match(CRATE_NAME) : text.match(NPM_NAME)?.filter(isPlatform);
    return [...new Set(names)].sort();
  }

  const isCandidate = ({ name, version }, candidate) =>
    privacy.get(name) ? version.startsWith(`${candidate.version}-file.h`) : version === candidate.version;

  function lockProblems(path, text, candidate) {
    const installed = (lockedPackages(path, text) ?? []).filter(({ name }) => isPlatform(name));
    const unreleased = installed.filter(({ version }) => version.includes('-unreleased.'));
    const others = installed.filter(item => !unreleased.includes(item) && !isCandidate(item, candidate));
    return [
      ...(unreleased.length > 0 ? [`${path} 装着带「未发布」标记的包：${labels(unreleased)}`] : []),
      ...(others.length > 0 ? [`${path} 里有不是 ${candidate.version} 的平台包：${labels(others)}`] : [])
    ];
  }

  /** 把清单拆成两份：直接依赖的平台包，与去掉它们之后剩下的内容。 */
  function splitManifest(text) {
    const rest = JSON.parse(text);
    const direct = [];
    for (const kind of DEPENDENCY_KINDS) {
      const names = Object.keys(rest[kind] ?? {}).filter(isPlatform);
      direct.push(...names.map(name => ({ name, version: rest[kind][name] })));
      for (const name of names) delete rest[kind][name];
    }
    return { direct, rest: JSON.stringify(rest) };
  }

  /** 没有锁文件就只能看清单：提到平台包的每一处都要是写死候选版的直接依赖。 */
  function unlockedProblems(path, text, candidate) {
    const { direct, rest } = splitManifest(text);
    const loose = direct.filter(({ version }) => version !== candidate.version);
    const elsewhere = mentions(path, rest);
    return [
      ...(loose.length > 0 ? [`${path} 没有锁文件，平台包要写死 ${candidate.version}：${labels(loose)}`] : []),
      ...(elsewhere.length > 0 ?
        [`${path} 没有锁文件，直接依赖以外还提到 ${elsewhere.join('、')}：别名和覆盖项会换掉实际装的版本`]
      : [])
    ];
  }

  function nodeManifestProblems(files, path, candidate) {
    const text = files.get(path);
    if (mentions(path, text).length === 0) return [];

    const lockfile = nearestLockfile(files, path, NODE_LOCKFILES);
    if (!lockfile) return unlockedProblems(path, text, candidate);
    const installed = lockedPackages(lockfile, files.get(lockfile));
    if (!installed) return [`${lockfile} 的格式不认识，核对不了平台版本`];
    const names = new Set(installed.map(({ name }) => name));
    const { direct } = splitManifest(text);
    const missing = direct.filter(({ name }) => !names.has(name)).map(({ name }) => name);
    if (missing.length === 0) return [];
    return [`${path} 用到 ${missing.join('、')}，${lockfile} 里没有从 npm 装它的记录`];
  }

  function cargoManifestProblems(files, path) {
    const [crate] = mentions(path, files.get(path));
    if (!crate) return [];
    const lockfile = nearestLockfile(files, path, [CARGO_LOCKFILE]);
    if (!lockfile) return [`${path} 用到 ${crate}，旁边没有 ${CARGO_LOCKFILE}`];
    const locked = lockedCrates(files.get(lockfile)).some(({ name }) => name === crate);
    return locked ? [] : [`${path} 用到 ${crate}，${lockfile} 里没有它`];
  }

  const cargoLockProblems = (path, text, candidate) =>
    lockedCrates(text)
      .filter(({ commit }) => commit !== candidate.commit)
      .map(
        ({ name, commit }) =>
          `${path} 的 ${name} 锁在提交 ${shortCommit(commit)}，候选版 ${candidate.tag} 是 ${shortCommit(candidate.commit)}`
      );

  function fileProblems(files, path, candidate) {
    if (isNodeManifest(path)) return nodeManifestProblems(files, path, candidate);
    if (isCargoManifest(path)) return cargoManifestProblems(files, path);
    if (basename(path) === CARGO_LOCKFILE) return cargoLockProblems(path, files.get(path), candidate);
    return lockProblems(path, files.get(path), candidate);
  }

  /**
   * 一个使用方的清单与锁文件里，有哪些地方用的不是候选版。
   *
   * @param {Map<string, string>} files 路径 → 内容，`isVersionFile` 选出的全部文件
   * @param {{ tag: string, version: string, commit: string }} candidate
   * @returns {string[]} 空数组表示装的全部是候选版
   */
  function versionProblems(files, candidate) {
    const uses = [...files].filter(([path]) => isManifest(path)).flatMap(([path, text]) => mentions(path, text));
    if (uses.length === 0) return ['没有用到任何平台包，核对清单'];
    return [...files.keys()].flatMap(path => fileProblems(files, path, candidate));
  }

  return { mentions, versionProblems };
}

/** 从本仓库的 `packages/*` 读平台包的名单。 */
export function readPlatform(workspaceRoot) {
  const root = nativePath.join(workspaceRoot, 'packages');
  const packages = readdirSync(root)
    .map(directory => nativePath.join(root, directory, 'package.json'))
    .filter(existsSync)
    .map(path => JSON.parse(readFileSync(path, 'utf8')))
    .map(({ name, private: isPrivate = false }) => ({ name, private: isPrivate }));
  return createPlatform(packages);
}
