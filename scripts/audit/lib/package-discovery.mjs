/**
 * 包扫描与发布发现：门禁范围与投递范围两个出口，返回同构的包记录 `{ name, directory, source, manifest }`。
 *
 * @remarks
 * 门禁范围读工作区 `packages/*`；投递范围读事实源 `release` 登记的发布标签树（`git ls-tree` / `git show`，离线、确定）。
 * 发布标签是登记的，不是 `git describe` 探测的：打 tag 发生在任何提交之外，门禁结论若随它改变，
 * 发布后第一轮 CI 必红；登记切换则是一次可评审的提交。
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const byName = (a, b) => a.name.localeCompare(b.name, 'en');

function packageName({ source, manifest }) {
  if (typeof manifest.name !== 'string' || !manifest.name) throw new Error(`${source}: manifest 缺少 name`);
  return manifest.name;
}

/**
 * rx → rx 品牌改名（2026-12-04，requirements/2026-12-04-rxdb-to-rx-rename-plan.md）：
 * 发布标签树里的旧包名按此表映射到现名后再做 baseline 对比，否则改名会被误读为
 * 「optional peer 被删 / 发布包未登记」。每完成一族改名追加一族，改名全部落地后此表封闭。
 */
const RENAMED_PACKAGE_NAMES = new Map([
  ['@aiao/rxdb', '@aiao/rx'],
  ['@aiao/rxdb-angular', '@aiao/rx-angular'],
  ['@aiao/rxdb-react', '@aiao/rx-react'],
  ['@aiao/rxdb-vue', '@aiao/rx-vue'],
  ['@aiao/rxdb-test', '@aiao/rx-test'],
  ['@aiao/rxdb-client-generator', '@aiao/rx-client-generator'],
  ['@aiao/rxdb-model', '@aiao/rx-model'],
  ['@aiao/rxdb-model-angular', '@aiao/rx-model-angular'],
  ['@aiao/rxdb-model-react', '@aiao/rx-model-react'],
  ['@aiao/rxdb-model-vue', '@aiao/rx-model-vue'],
  ['@aiao/rxdb-taro', '@aiao/rx-taro'],
  ['@aiao/rxdb-devtools', '@aiao/rx-devtools'],
  ['@aiao/rxdb-admin', '@aiao/rx-admin'],
  ['@aiao/rxdb-admin-angular', '@aiao/rx-admin-angular'],
  ['@aiao/rxdb-admin-react', '@aiao/rx-admin-react'],
  ['@aiao/rxdb-admin-vue', '@aiao/rx-admin-vue'],
  ['@aiao/rxdb-adapter-electron', '@aiao/rx-adapter-electron'],
  ['@aiao/rxdb-adapter-encrypted', '@aiao/rx-adapter-encrypted'],
  ['@aiao/rxdb-adapter-http', '@aiao/rx-adapter-http'],
  ['@aiao/rxdb-adapter-miniprogram', '@aiao/rx-adapter-miniprogram'],
  ['@aiao/rxdb-adapter-pglite', '@aiao/rx-adapter-pglite'],
  ['@aiao/rxdb-adapter-sqlite', '@aiao/rx-adapter-sqlite'],
  ['@aiao/rxdb-adapter-sqlite-core', '@aiao/rx-adapter-sqlite-core'],
  ['@aiao/rxdb-adapter-sqlite-wasm', '@aiao/rx-adapter-sqlite-wasm'],
  ['@aiao/rxdb-adapter-sqliteai', '@aiao/rx-adapter-sqliteai'],
  ['@aiao/rxdb-adapter-supabase', '@aiao/rx-adapter-supabase'],
  ['@aiao/rxdb-adapter-tauri', '@aiao/rx-adapter-tauri'],
  ['@aiao/rxdb-adapter-wa-sqlite', '@aiao/rx-adapter-wa-sqlite'],
  ['@aiao/rxdb-plugin-graph', '@aiao/rx-plugin-graph'],
  ['@aiao/rxdb-plugin-history', '@aiao/rx-plugin-history'],
  ['@aiao/rxdb-plugin-querycache', '@aiao/rx-plugin-querycache'],
  ['@aiao/rxdb-plugin-replay', '@aiao/rx-plugin-replay'],
  ['@aiao/rxdb-plugin-replay-angular', '@aiao/rx-plugin-replay-angular'],
  ['@aiao/rxdb-plugin-replay-react', '@aiao/rx-plugin-replay-react'],
  ['@aiao/rxdb-plugin-replay-vue', '@aiao/rx-plugin-replay-vue'],
  ['@aiao/rxdb-plugin-search', '@aiao/rx-plugin-search'],
  ['@aiao/rxdb-plugin-search-angular', '@aiao/rx-plugin-search-angular'],
  ['@aiao/rxdb-plugin-search-react', '@aiao/rx-plugin-search-react'],
  ['@aiao/rxdb-plugin-search-vue', '@aiao/rx-plugin-search-vue'],
  ['@aiao/rxdb-plugin-storage', '@aiao/rx-plugin-storage'],
  ['@aiao/rxdb-plugin-sync', '@aiao/rx-plugin-sync'],
  ['@aiao/rxdb-plugin-tree', '@aiao/rx-plugin-tree'],
  ['@aiao/rxdb-plugin-tree-angular', '@aiao/rx-plugin-tree-angular'],
  ['@aiao/rxdb-plugin-tree-react', '@aiao/rx-plugin-tree-react'],
  ['@aiao/rxdb-plugin-tree-vue', '@aiao/rx-plugin-tree-vue'],
  ['@aiao/rxdb-plugin-working-tree', '@aiao/rx-plugin-working-tree'],
  ['@aiao/rxdb-plugin-working-tree-angular', '@aiao/rx-plugin-working-tree-angular'],
  ['@aiao/rxdb-plugin-working-tree-react', '@aiao/rx-plugin-working-tree-react'],
  ['@aiao/rxdb-plugin-working-tree-vue', '@aiao/rx-plugin-working-tree-vue'],
  ['@aiao/rxdb-plugin-workspace', '@aiao/rx-plugin-workspace']
]);

/** 发布标签树包名 → 现名（未改名者原样）。 */
export const toCurrentName = name => RENAMED_PACKAGE_NAMES.get(name) ?? name;

const renamedEntries = entries =>
  Object.fromEntries(Object.entries(entries ?? {}).map(([name, value]) => [toCurrentName(name), value]));

/** 发布标签树记录的 manifest 依赖键与包名统一映射到现名，供 baseline 对比与渲染使用。 */
function normalizeReleaseRecord(record) {
  return {
    ...record,
    name: toCurrentName(record.manifest.name),
    manifest: {
      ...record.manifest,
      dependencies: renamedEntries(record.manifest.dependencies),
      peerDependencies: renamedEntries(record.manifest.peerDependencies),
      optionalDependencies: renamedEntries(record.manifest.optionalDependencies),
      peerDependenciesMeta: renamedEntries(record.manifest.peerDependenciesMeta)
    }
  };
}

/**
 * 扫描门禁范围：`packages/*` 下带 `package.json` 且非 private 的包。
 *
 * @param packagesRoot - `packages/` 目录（路径或 file URL）
 * @param includeDirectory - 解析 manifest 之前的目录过滤，API 基线范围用它裁剪
 * @returns 按包名排序的包记录
 * @throws 非 private 的 manifest 缺少 `name` 时，错误指向该 manifest
 */
export function scanPackages(packagesRoot, includeDirectory = () => true) {
  const root = packagesRoot instanceof URL ? fileURLToPath(packagesRoot) : packagesRoot;
  return readdirSync(root)
    .map(name => join(root, name))
    .filter(
      directory =>
        statSync(directory).isDirectory() && includeDirectory(directory) && existsSync(join(directory, 'package.json'))
    )
    .map(directory => {
      const source = join(directory, 'package.json');
      return { directory, source, manifest: JSON.parse(readFileSync(source, 'utf8')) };
    })
    .filter(record => record.manifest.private !== true)
    .map(record => ({ name: packageName(record), ...record }))
    .sort(byName);
}

/**
 * 读取登记的发布标签树，得出投递范围。
 *
 * @param root - 仓库根目录
 * @param tag - 事实源 `release` 登记的发布标签，如 `v0.0.26`
 * @returns 标签、版本与标签树里的非 private 包
 * @throws 标签不在本地（浅克隆、未 fetch tags）时明确失败，不回退到工作树
 */
export function discoverRelease(root, tag) {
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git('rev-parse', '--verify', '--quiet', `refs/tags/${tag}`);
  } catch (error) {
    throw new Error(`发布标签 ${tag} 不在本地：先 git fetch --tags（浅克隆还要补齐历史）`, { cause: error });
  }
  const packages = git('ls-tree', '-r', '--name-only', tag, '--', 'packages')
    .split('\n')
    .filter(path => /^packages\/[^/]+\/package\.json$/.test(path))
    .map(path => ({
      directory: join(root, dirname(path)),
      source: `${tag}:${path}`,
      manifest: JSON.parse(git('show', `${tag}:${path}`))
    }))
    .filter(record => record.manifest.private !== true)
    .map(normalizeReleaseRecord)
    .map(record => ({ name: packageName(record), ...record }))
    .sort(byName);
  return { tag, version: tag.slice(1), packages };
}

/**
 * manifest 里指向 `@aiao/*` 兄弟包的实现依赖边（dependencies / peer / optional）。
 *
 * @param record - 包记录
 * @returns 按包名、依赖种类排序的边；`optional` 合并 optionalDependencies 与 `peerDependenciesMeta.optional`
 */
export function dependencyEdges(record) {
  return ['dependencies', 'peerDependencies', 'optionalDependencies']
    .flatMap(kind =>
      Object.entries(record.manifest[kind] ?? {})
        .filter(([name]) => name.startsWith('@aiao/'))
        .map(([name, range]) => ({
          name,
          kind,
          range,
          optional: kind === 'optionalDependencies' || record.manifest.peerDependenciesMeta?.[name]?.optional === true
        }))
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || a.kind.localeCompare(b.kind, 'en'));
}
