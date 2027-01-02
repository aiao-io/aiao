// 打包后的 package.json 与包内容的规则（`pack.mjs` 用）：纯函数，用例在 tests/package-manifest.spec.ts。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { packageReferences, pathTo, reachableFiles } from './package-references.mjs';

/** 仓库里的一个 package.json，路径相对仓库根。 */
const manifestOf = file => JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'));
/** 只给测试用的命令：在一次性栈上跑全栈用例。 */
const testCommands = ['rx-admin-collaboration-e2e'];
/** 只给测试用的入口与命令：`./testing`、它下面的各个入口，与 {@link testCommands}。 */
const isTesting = entry => entry === './testing' || entry.startsWith('./testing/') || testCommands.includes(entry);
/** 由使用方提供的依赖：各装一份会得到两套实体登记、两个会话客户端或两份 RxJS。`@aiao/*` 全部属于这一类。 */
const hostDependencies = ['@supabase/supabase-js', 'rxjs'];
/** 平台包 `@aiao/rx-model` 的包根要用的表格库：它在 rx-model 里是可选 peer，协作包从包根引入，所以必须有。 */
const tableLibraries = ['@visactor/vtable', '@visactor/vtable-editors'];
/** 只有测试入口要的平台包与库，都声明成可选 peer。 */
const testingPlatform = ['@aiao/rx-adapter-pglite'];
/** 库不限版本：可选 peer 的范围对装着这个库的每个应用都生效，写了范围，不用测试入口、装着别的版本的应用也装不上这个包。 */
const testingLibraries = { '@playwright/test': '*', 'happy-dom': '*', typescript: '*', vitest: '*' };
const isPlatform = name => name.startsWith('@aiao/');
const pick = (record, keep) => Object.fromEntries(Object.entries(record).filter(([name]) => keep(name)));
const sortKeys = record => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));

/** 去掉只在本仓库里用的源码条件：包里没有 `src`。样式与 package.json 这类单个文件的入口原样保留。 */
function packedEntry(target) {
  return typeof target === 'string' ? target : pick(target, condition => condition !== '@aiao/source');
}

/** 包要声明的全部平台包，含只有测试入口要的。 */
export const platformPackages = source => [...Object.keys(source.dependencies).filter(isPlatform), ...testingPlatform];

/**
 * 仓库里的 package.json 换成随包交付的那一份：入口只留编译产物，`@aiao/*` 等改为 peer，仍然 `private`（只以文件安装，不发布）。
 *
 * @param source 仓库里的 package.json
 * @param options `version` 是这一份包的版本，`platformVersion` 是打包时 `@aiao/*` 的版本，`unreleased` 是 `unreleasedMark()` 的结果
 */
export function packedManifest(source, { version, platformVersion, unreleased }) {
  const exports = Object.fromEntries(
    Object.entries(source.exports).map(([entry, target]) => [entry, packedEntry(target)])
  );
  const model = manifestOf('packages/rx-model/package.json').peerDependencies;
  const isPeer = name => isPlatform(name) || hostDependencies.includes(name);
  const root = manifestOf('package.json').devDependencies;
  return {
    name: source.name,
    version,
    private: true,
    type: source.type,
    main: source.main,
    types: source.types,
    exports,
    bin: source.bin,
    dependencies: sortKeys({
      ...pick(source.dependencies, name => !isPeer(name)),
      // 服务端入口的类型声明引用 pg 的类型，pg 自己不带
      '@types/pg': root['@types/pg'],
      tslib: root.tslib
    }),
    peerDependencies: sortKeys({
      ...Object.fromEntries(platformPackages(source).map(name => [name, platformVersion])),
      ...pick(source.dependencies, name => hostDependencies.includes(name)),
      ...pick(model, name => tableLibraries.includes(name)),
      ...testingLibraries
    }),
    peerDependenciesMeta: Object.fromEntries(
      [...testingPlatform, ...Object.keys(testingLibraries)].map(name => [name, { optional: true }])
    ),
    engines: { node: '>=22' },
    ...(unreleased ? { aiaoUnreleased: unreleased } : {})
  };
}

/**
 * 用到了声明的平台版本里没有的能力时怎么办：默认停下并逐条列出；带开关时放行，返回写进随包 package.json 的标记。
 *
 * @param uses `unreleasedUses()` 的结果
 * @param options `platformVersion` 是文件包声明的 `@aiao/*` 版本，`allowed` 是带没带 `--allow-unreleased`
 * @returns 标记；没有用到时为 undefined，带不带开关都一样
 */
export function unreleasedMark(uses, { platformVersion, allowed }) {
  if (uses.length === 0) return undefined;
  const lines = uses.map(({ entry, name, reason, at }) => ({
    use: `${[entry, name].filter(Boolean).join(' ')}: ${reason}`,
    where: at.length ? ` (${at.join(', ')})` : ''
  }));
  if (allowed) return { platform: platformVersion, uses: lines.map(({ use }) => use) };
  throw new Error(
    [
      `The package would declare @aiao/* ${platformVersion}, but that release does not have what it uses:`,
      ...lines.map(({ use, where }) => `  - ${use}${where}`),
      'Release the platform and pack that version. For a local build against an unreleased platform, add --allow-unreleased: the version and package.json will say so.'
    ].join('\n')
  );
}

/**
 * 打出带标记的包之后告诉使用方要做什么。随包的平台 SQL 已经在包里，不用另装；其余的（平台包的能力、从 `@aiao/rx-plugin-team` 读的
 * SQL）只在没发布的平台包里有。
 *
 * @param mark `unreleasedMark()` 返回的标记
 */
export function unreleasedAdvice({ platform, uses }) {
  const list = lines => lines.map(use => `  - ${use}`).join('\n');
  const shipped = uses.filter(use => use.startsWith('docker/sql/'));
  const missing = uses.filter(use => !shipped.includes(use));
  return [
    ...(missing.length ?
      [`Not in @aiao/* ${platform}, so the host needs an unreleased platform build:`, list(missing)]
    : []),
    ...(shipped.length ?
      [`Unreleased SQL included in this package. Installing it upgrades the database past ${platform}:`, list(shipped)]
    : [])
  ].join('\n');
}

/**
 * 协作函数里带着发布之后改过的平台代码时提醒打包的人：类型没变，所以不拦。
 *
 * @param version 文件包声明的 `@aiao/*` 版本
 * @param packages `changedPlatform()` 的结果
 */
export const changedPlatformAdvice = (version, packages) =>
  [
    `The Edge Function in this package contains platform code changed after v${version}, while the host uses @aiao/* ${version}:`,
    ...packages.map(name => `  - ${name}`),
    'The types still match, so this is not an error. Check that the function works with the released client packages.'
  ].join('\n');

/** 入口或命令指向的文件，相对包根。 */
const filesOf = target =>
  [...new Set(typeof target === 'string' ? [target] : Object.values(target))].map(file => file.replace(/^\.\//, ''));
/** 与编译产物一起编译出来的类型声明，或者反过来；别的文件就是它自己。 */
const twinOf = file => (file.endsWith('.d.ts') ? file.replace(/\.d\.ts$/, '.js') : file.replace(/\.js$/, '.d.ts'));
const platformSql = [
  '01-rx-system-tables.sql',
  '02-rx-sync-functions.sql',
  '04-rx-utils-functions.sql',
  'production/rx-change-grants.sql',
  'production/rx-change-log-rebuild.sql',
  'production/rx-change-log-downgrade.sql',
  'production/rx-sync-access-upgrade.sql'
];
/** 核对基线，相对包根：独占一个库的与宿主模式的。 */
export const installBaselines = Object.freeze([
  'supabase/install-baseline.json',
  'supabase/install-baseline-host.json'
]);
/** 部署时从包里复制的文件，相对包根：协作函数的入口、在本机运行它的主服务，与每个迁移的回滚说明。 */
export const deploymentFiles = Object.freeze([
  'supabase/functions/admin-collaboration/index.ts',
  'scripts/edge-runtime/main/index.ts',
  'supabase/migrations.json'
]);
/** 打好的协作函数，相对包根。打包时从源码现打：工作区里的那一份可能没有，也可能是旧的。 */
export const edgeBundle = 'supabase/functions/admin-collaboration/dist/collaboration.js';
/** 测试入口要读的夹具，相对包根；`dist/` 与 `src/` 同级，两边用同一个相对路径读它们。 */
export const packedFixtures = Object.freeze(['tests/fixtures/collaboration-schema.json', 'tests/fixtures/themes.css']);
/** 一次性栈的 compose 文件、它挂载的文件与起停脚本，相对 `docker`；命令 `rx-admin-collaboration-e2e` 用。 */
export const packedStackFiles = Object.freeze([
  'docker-compose.ci.yml',
  'ci/kong.yml',
  'ci/roles.sql',
  'sql/00-realtime-schema.sql',
  'supabase-ci-identity.sh',
  'supabase-ci-up.sh',
  'supabase-ci-url.sh',
  'supabase-ci-down.sh'
]);
/** 命令 `rx-admin-collaboration-e2e` 的脚本，相对包根。 */
export const packedScripts = Object.freeze(
  [
    'browser-server',
    'compose-fixtures',
    'deployed-fixtures',
    'e2e',
    'e2e-app',
    'e2e-fixtures',
    'e2e-own-stack',
    'e2e-services',
    'isolated-stack',
    'projections-ready',
    'stack-directory',
    'verify-install-stack'
  ].map(name => `scripts/${name}.mjs`)
);
/** 不该在包里的：用例、源码、依赖，与应用的目录 `shop/`（管理台模板的商城原来放在这里，它不归协作包交付）。 */
const unexpected = /(\.(spec|test|bench)\.|\.golden\.json$|^(src|shop)\/|(^|\/)node_modules\/)/;
/** 只给测试用的文件：测试助手、夹具、起栈命令的脚本，与 `./testing` 入口自己。 */
const testOnly = /(\.testing\.|-fixture\.|^tests\/|^dist\/testing\.|^scripts\/[^/]+\.mjs$)/;

/**
 * 测试助手、夹具与起栈的脚本只能从 `./testing*` 入口或测试用的命令走到：正式入口或命令引用到就报出，没有一处测试用到的也不该在包里。
 * 类型声明也查，使用方的类型检查会顺着它读到测试文件。
 */
function testFileProblems(manifest, files, references) {
  const named = [...Object.entries(manifest.exports), ...Object.entries(manifest.bin)];
  const testing = named.filter(([entry]) => isTesting(entry)).flatMap(([, target]) => filesOf(target));
  // 编译产物与它的类型声明一起随包，走到一个就带着另一个：只在实现里引入的没有声明引用它，它的声明引用的却也得在包里
  const paired = new Map([...references].map(([file, targets]) => [file, [...targets, twinOf(file)]]));
  const used = reachableFiles(testing, paired);
  const production = named.filter(([entry]) => !isTesting(entry));
  const reached = production.flatMap(([entry, target]) => {
    const found = reachableFiles(filesOf(target), references);
    // 只报从正式文件跨进测试文件的那一处，不列测试文件自己又引用了谁
    const crossed = [...found].filter(([file, from]) => testOnly.test(file) && !testOnly.test(from ?? ''));
    return crossed.map(([file]) => `${entry} reaches a test file: ${pathTo(file, found)}`);
  });
  const unused = files.filter(file => testOnly.test(file) && !used.has(file));
  return [...reached, ...unused.map(file => `unexpected ${file}`)];
}

/**
 * 核对要交付的文件：入口、命令与它们引用的文件都在，安装数据库、部署函数与起一次性栈的文件齐全，没有用例、源码与商城的文件，正式入口与命令用不到
 * 测试助手、夹具和起栈的脚本。
 *
 * @param manifest 随包的 package.json
 * @param contents 包里的文件与内容，文件相对包根
 * @param migrations 产品迁移的文件名
 * @returns 逐条的问题，空数组表示通过
 */
export function packageProblems(manifest, contents, migrations) {
  const files = [...contents.keys()];
  const named = Object.entries(manifest.exports).map(([entry, target]) => [
    manifest.name + entry.slice(1),
    filesOf(target)
  ]);
  const references = packageReferences(contents, new Map(named));
  const entries = [...Object.values(manifest.exports), ...Object.values(manifest.bin)].flatMap(filesOf);
  const required = [
    'README.md',
    'public/collaboration-sw.js',
    ...installBaselines,
    ...deploymentFiles,
    edgeBundle,
    ...migrations.map(name => `supabase/migrations/${name}`),
    ...platformSql.map(name => `docker/sql/${name}`),
    ...packedStackFiles.map(name => `docker/${name}`)
  ];
  const absent = file => !contents.has(file);
  return [
    ...required.filter(absent).map(file => `missing ${file}`),
    ...[...reachableFiles(entries, references)]
      .filter(([file]) => absent(file))
      .map(([file, from]) => `missing ${file}${from ? ` (used by ${from})` : ''}`),
    ...files.filter(file => unexpected.test(file)).map(file => `unexpected ${file}`),
    ...testFileProblems(manifest, files, references)
  ];
}

/**
 * 样式入口换成随包的那一份：类名在编译产物里，改成扫描 `dist`，跳过测试助手。
 *
 * @param styles 仓库里的 tailwind.css
 */
export function packedStyles(styles) {
  const scanned = "@source './src/client/**/*.ts';";
  if (!styles.includes(scanned)) throw new Error(`tailwind.css no longer contains ${scanned}: update packedStyles()`);
  const packed = ["@source './dist/client/**/*.js';", "@source not './dist/client/**/*.testing.js';"].join('\n');
  return styles.replaceAll(scanned, packed);
}

/** 随包复制的平台 SQL，相对 `docker/sql`。 */
export const packedPlatformSql = Object.freeze(platformSql);
/** 安装时从 `@aiao/rx-plugin-team` 读的团队 SQL，与 `src/server/install.ts` 的 `teamScripts` 相同；不随包复制，使用方装的是 npm 上的那一份。 */
const teamSql = [
  'sql/01-teams.sql',
  'sql/02-members-scopes.sql',
  'sql/03-invitations.sql',
  'sql/04-members.sql',
  'sql/05-realtime.sql',
  'sql/06-commits.sql',
  'sql/07-pulls.sql'
];
/** 安装数据库会执行、内容要与声明的平台版本一致的 SQL，相对仓库根。 */
export const installSql = Object.freeze([
  ...platformSql.map(name => `docker/sql/${name}`),
  ...teamSql.map(name => `packages/rx-plugin-team/${name}`)
]);

/**
 * 按内容得到的版本号：使用方的锁文件记着文件的完整性，同名同版本换内容会让安装失败，所以内容变了版本就变。
 *
 * @param platformVersion 打包时 `@aiao/*` 的版本
 * @param entries 包里的文件与内容
 * @param options `unreleased` 表示用了这个平台版本里没有的能力：换一种写法，按 `-file.h` 认版本的使用方会拒收
 */
export function contentVersion(platformVersion, entries, { unreleased = false } = {}) {
  const hash = createHash('sha256');
  for (const [file, content] of entries) hash.update(file).update('\0').update(content).update('\0');
  return `${platformVersion}-${unreleased ? 'unreleased' : 'file'}.h${hash.digest('hex').slice(0, 10)}`;
}
