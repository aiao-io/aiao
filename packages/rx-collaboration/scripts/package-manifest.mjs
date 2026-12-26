// 打包后的 package.json 与包内容的规则（`pack.mjs` 用）：纯函数，用例在 tests/package-manifest.spec.ts。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** 仓库里的一个 package.json，路径相对仓库根。 */
const manifestOf = file => JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'));
/** 只给仓库内的测试用、不随包交付的入口。 */
const internalEntries = ['./testing'];
/** 由使用方提供的依赖：各装一份会得到两套实体登记、两个会话客户端或两份 RxJS。`@aiao/*` 全部属于这一类。 */
const hostDependencies = ['@supabase/supabase-js', 'rxjs'];
/** 平台包 `@aiao/rx-model` 的包根要用的表格库：它在 rx-model 里是可选 peer，协作包从包根引入，所以必须有。 */
const tableLibraries = ['@visactor/vtable', '@visactor/vtable-editors'];
const isPlatform = name => name.startsWith('@aiao/');
const pick = (record, keep) => Object.fromEntries(Object.entries(record).filter(([name]) => keep(name)));
const sortKeys = record => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));

/** 源码入口（`./src/x.ts`）对应的编译产物；不是源码的入口（样式、package.json）原样保留。 */
function packedEntry(target) {
  if (typeof target === 'string') return target;
  const base = target.import.replace(/^\.\/src\//, './dist/').replace(/\.ts$/, '');
  return { types: `${base}.d.ts`, import: `${base}.js`, default: `${base}.js` };
}

/**
 * 仓库里的 package.json 换成随包交付的那一份：入口指向编译产物，`@aiao/*` 等改为 peer，仍然 `private`（只以文件安装，不发布）。
 *
 * @param source 仓库里的 package.json
 * @param options `version` 是这一份包的版本，`platformVersion` 是打包时 `@aiao/*` 的版本
 */
export function packedManifest(source, { version, platformVersion }) {
  const exports = Object.fromEntries(
    Object.entries(source.exports)
      .filter(([entry]) => !internalEntries.includes(entry))
      .map(([entry, target]) => [entry, packedEntry(target)])
  );
  const model = manifestOf('packages/rx-model/package.json').peerDependencies;
  const isPeer = name => isPlatform(name) || hostDependencies.includes(name);
  const platform = Object.keys(source.dependencies).filter(isPlatform);
  const root = manifestOf('package.json').devDependencies;
  return {
    name: source.name,
    version,
    private: true,
    type: source.type,
    main: exports['.'].import,
    types: exports['.'].types,
    exports,
    bin: {
      'rx-admin-collaboration': './dist/server/bootstrap.js',
      'rx-admin-collaboration-serve': './dist/server/main.js'
    },
    dependencies: sortKeys({
      ...pick(source.dependencies, name => !isPeer(name)),
      // 服务端入口的类型声明引用 pg 的类型，pg 自己不带
      '@types/pg': root['@types/pg'],
      tslib: root.tslib
    }),
    peerDependencies: sortKeys({
      ...Object.fromEntries(platform.map(name => [name, platformVersion])),
      ...pick(source.dependencies, name => hostDependencies.includes(name)),
      ...pick(model, name => tableLibraries.includes(name))
    }),
    engines: { node: '>=22' }
  };
}

const entryFiles = manifest => [
  ...Object.values(manifest.exports).flatMap(target => (typeof target === 'string' ? target : Object.values(target))),
  ...Object.values(manifest.bin)
];
const platformSql = [
  '01-rx-system-tables.sql',
  '02-rx-sync-functions.sql',
  '04-rx-utils-functions.sql',
  'production/rx-change-grants.sql',
  'production/rx-change-log-rebuild.sql',
  'production/rx-change-log-downgrade.sql',
  'production/rx-sync-access-upgrade.sql'
];
/** 两种安装方式各自的核对基线，相对包根。 */
export const installBaselines = Object.freeze([
  'supabase/install-baseline.json',
  'supabase/install-baseline-host.json'
]);
const unexpected = /(\.(spec|test|testing|bench)\.|-fixture\.|\.golden\.json$|^src\/|(^|\/)node_modules\/)/;

/**
 * 核对要交付的文件：入口与命令都在，安装数据库的文件齐全，没有测试、夹具与源码。
 *
 * @param manifest 随包的 package.json
 * @param files 包里的文件，相对包根
 * @param migrations 产品迁移的文件名
 * @returns 逐条的问题，空数组表示通过
 */
export function packageProblems(manifest, files, migrations) {
  const present = new Set(files);
  const required = [
    ...entryFiles(manifest).map(file => file.replace(/^\.\//, '')),
    'README.md',
    'public/collaboration-sw.js',
    ...installBaselines,
    ...migrations.map(name => `supabase/migrations/${name}`),
    ...platformSql.map(name => `docker/sql/${name}`)
  ];
  return [
    ...[...new Set(required)].filter(file => !present.has(file)).map(file => `missing ${file}`),
    ...files.filter(file => unexpected.test(file)).map(file => `unexpected ${file}`)
  ];
}

/** 随包复制的平台 SQL，相对 `docker/sql`。 */
export const packedPlatformSql = Object.freeze(platformSql);

/**
 * 按内容得到的版本号：使用方的锁文件记着文件的完整性，同名同版本换内容会让安装失败，所以内容变了版本就变。
 *
 * @param platformVersion 打包时 `@aiao/*` 的版本
 * @param entries 包里的文件与内容
 */
export function contentVersion(platformVersion, entries) {
  const hash = createHash('sha256');
  for (const [file, content] of entries) hash.update(file).update('\0').update(content).update('\0');
  return `${platformVersion}-file.h${hash.digest('hex').slice(0, 10)}`;
}
