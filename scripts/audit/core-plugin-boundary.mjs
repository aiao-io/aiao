/**
 * scripts/audit/core-plugin-boundary.mjs
 *
 * 核心包与待抽出插件之间的**边界门禁**：`packages/rx/src/` 下的核心代码，对
 * `commit/` 与 `working-tree/` 这两个即将成为 `@aiao/rx-plugin-working-tree` 的目录，
 * 只能有**登记在案**的依赖。
 *
 * 同一道门禁还查框架绑定包（`rx-angular` / `rx-react` / `rx-vue`）不依赖任何 `@aiao/rx-plugin-*`，
 * 见 {@link auditFrameworkBindings}。
 *
 * 触发路径：`pnpm audit:core-boundary`。
 *
 * 为什么要机械门禁，而不是抽包那天再一次性 grep：抽包是分阶段做的（先在核心内部把边界
 * 理顺，再建包搬迁）。中间这段时间里，核心多长出一条指向 `working-tree/` 的 import
 * **不产生任何编译错误**——它今天还在同一个包里。等到搬迁那天才发现，那条依赖已经
 * 长进了别的改动里，拆它要连带回滚不相干的东西。
 *
 * **双向判定**：未登记的依赖报出来，登记了却已经不存在的条目**同样**报出来。只报单向的话，
 * 这张表会变成只增不减的历史垃圾堆，而它的全部价值在于「还剩几条」是可信的。
 *
 * 不扫 `__tests__/`：spec 按定义要够得着被测实现，`__tests__/commit/**` 就是 `commit/` 的测试。
 * 哪些 spec 搬走、哪些留在核心并改写断言面，是搬迁那一步的事，不是本门禁的判据。
 *
 * 不用 TypeScript 解析器：判据全部落在词法层（谁 import 了哪个相对路径），而 scripts/ 下的
 * 审计脚本一律是零依赖 .mjs。注释与字符串的涂白层直接复用
 * `working-tree-suite-callsites.mjs` 已导出的那一份——再抄一份词法扫描器，两份迟早会分叉。
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { blankStringLiterals, stripComments } from './working-tree-suite-callsites.mjs';

/** 被扫描的核心源码根，相对仓库根。 */
export const CORE_SOURCE_ROOT = 'packages/rx/src';

/** 即将随插件走的两个目录；相对 {@link CORE_SOURCE_ROOT}。 */
export const PLUGIN_DIRS = Object.freeze(['commit', 'working-tree']);

/** 不参与扫描的目录；相对 {@link CORE_SOURCE_ROOT} 的**顶层**路径。 */
export const SCAN_EXCLUDED_DIRS = Object.freeze(['__tests__', ...PLUGIN_DIRS]);

/**
 * 任意深度都不扫的目录**名**。
 *
 * @remarks
 * 只有 `__tests__` 在这里，{@link PLUGIN_DIRS} 不在——两者的排除理由不同：
 *
 * - `__tests__` 排除的理由是「里面的代码不是核心的依赖」。测试文件里贴一段
 *   「核心不该这么写」的反例是常事，嵌在哪一层都一样不该算数，所以按名字认。
 * - `commit` / `working-tree` 排除的理由是「这两个顶层目录即将随插件搬走」。
 *   {@link resolveCrossing} 只看说明符首段，`version/commit/x.js` 归的是 `version`
 *   而不是插件目录；跟着改成按名字排除，扫描范围会凭空塌掉一块，那块里真长出跨界
 *   依赖也再报不出来——门禁静默变窄，比它报错难发现得多。
 */
export const EXCLUDED_DIR_NAMES = Object.freeze(['__tests__']);

/**
 * 尚未拆除的跨界依赖，键是 `来源文件·被依赖模块`（两者都相对 {@link CORE_SOURCE_ROOT}），
 * 值是**它今天还在这里的理由**。
 *
 * @remarks
 * 每一条都要能被读成一句话：「这条依赖要到哪一步才拆得掉，为什么现在拆不掉」。
 * 登记一条的成本必须高于顺手拆掉它——否则这张表会变成绕过门禁的快捷方式。
 *
 * 阶段 2（建包搬迁）已完成，这张表**现在是空的**，也应当一直是空的：核心不再 import
 * `commit/` 与 `working-tree/` 里的任何东西。新登记一条的门槛因此比阶段 1 时更高——
 * 它意味着核心又长回了一条对插件的依赖，绝大多数时候正确的动作是拆掉它而不是登记它。
 */
export const PENDING_BOUNDARY_CROSSINGS = Object.freeze({});

/** 扫描到的一条跨界依赖。 */
const crossingKeyOf = (fromFile, toModule) => `${fromFile}·${toModule}`;

/** `from '…'` 与 `import('…')` 两种形态的模块说明符。 */
const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(\s*)(['"])([^'"]+)\1/g;

/**
 * 从一份源码里取出全部模块说明符
 *
 * @param source - 源文件内容
 * @returns 去重前的说明符，按出现顺序
 *
 * @remarks
 * 先涂白注释：本仓库的 TSDoc 里大量出现 `见 `../working-tree/xxx.ts`` 这类**指路**文字，
 * 它们不是依赖。把注释算进来，这张登记表会被文档改动推着变，于是没人再信它。
 *
 * 字符串字面量同理要排掉——模板字面量里整段 `import x from './working-tree/y.js'`
 * （门禁夹具、迁移指南、codemod 的期望输出里都会出现）不是依赖。**但不能先涂白再匹配**：
 * 说明符自己就是字面量，涂白之后连真 import 的路径都没了。用与
 * `working-tree-callsite-drift.mjs` 的 `findDeclarations` 同一套偏移互换法：
 * `scan()` 的两种模式都输出**与入参等长**的串，所以正则跑在「涂注释、留字符串」的那一份上，
 * 再拿 `match.index` 去「留注释、涂字符串」的同一位看一眼——`from` / `import` 的首字母还在
 * 就是真代码，被涂成空白就说明整条 import 躺在某个字面量里面。
 */
export const findSpecifiers = source => {
  const code = stripComments(source);
  const blanked = blankStringLiterals(source);
  const found = [];
  for (const match of code.matchAll(SPECIFIER_RE)) {
    if (blanked[match.index] !== code[match.index]) continue;
    found.push(match[2]);
  }
  return found;
};

/**
 * 判定一个说明符是否落进 {@link PLUGIN_DIRS}，是则返回它相对核心根的路径
 *
 * @param fromFile - 来源文件，相对 {@link CORE_SOURCE_ROOT}
 * @param specifier - 原样的模块说明符
 * @returns 命中时为被依赖模块的相对路径；否则 `undefined`
 *
 * @remarks
 * 只认相对说明符。包名（`rxjs` / `@aiao/utils`）到不了这两个目录，而 `@aiao/rx` 自指
 * 在核心包内部不存在——真出现了，它会以另一种形态（循环自依赖）被 lint 拦下。
 */
export const resolveCrossing = (fromFile, specifier) => {
  if (!specifier.startsWith('.')) return undefined;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  if (resolved.startsWith('..')) return undefined;
  const [top] = resolved.split('/');
  return PLUGIN_DIRS.includes(top) ? resolved : undefined;
};

/**
 * 扫一份源码，报出它对插件目录的全部依赖
 *
 * @param fromFile - 来源文件，相对 {@link CORE_SOURCE_ROOT}
 * @param source - 源文件内容
 * @returns 去重后的跨界键，按字典序
 */
export const auditSource = (fromFile, source) => {
  const keys = new Set();
  for (const specifier of findSpecifiers(source)) {
    const resolved = resolveCrossing(fromFile, specifier);
    if (resolved) keys.add(crossingKeyOf(fromFile, resolved));
  }
  return [...keys].sort();
};

/**
 * 列出核心根下要扫的 `.ts` 文件
 *
 * @param coreRoot - {@link CORE_SOURCE_ROOT} 的绝对路径
 * @returns 相对 `coreRoot` 的文件路径，按字典序
 */
export const collectCoreFiles = async coreRoot => {
  const walk = async relDir => {
    const entries = await readdir(path.join(coreRoot, relDir), { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const rel = relDir ? path.posix.join(relDir, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.includes(entry.name) || SCAN_EXCLUDED_DIRS.includes(rel)) continue;
        files.push(...(await walk(rel)));
      } else if (entry.name.endsWith('.ts')) {
        files.push(rel);
      }
    }
    return files;
  };
  return (await walk('')).sort();
};

/**
 * 跑一遍边界门禁
 *
 * @param options.coreRoot - 核心源码根的绝对路径
 * @param options.registry - 登记表；缺省即 {@link PENDING_BOUNDARY_CROSSINGS}
 * @returns `{ unregistered, stale }`，两者都空即通过
 */
export const auditBoundary = async ({ coreRoot, registry = PENDING_BOUNDARY_CROSSINGS }) => {
  const files = await collectCoreFiles(coreRoot);
  const found = new Set();
  for (const file of files) {
    const source = await readFile(path.join(coreRoot, file), 'utf8');
    for (const key of auditSource(file, source)) found.add(key);
  }
  const registered = new Set(Object.keys(registry));
  return {
    unregistered: [...found].filter(key => !registered.has(key)).sort(),
    stale: [...registered].filter(key => !found.has(key)).sort()
  };
};

/** 框架绑定包，相对仓库根；它们只认核心，插件的 hooks 住在各自的 `rx-plugin-*-<框架>` 包里。 */
export const FRAMEWORK_BINDING_PACKAGES = Object.freeze([
  'packages/rx-angular',
  'packages/rx-react',
  'packages/rx-vue'
]);

/** 插件包名前缀。 */
const PLUGIN_PACKAGE_PREFIX = '@aiao/rx-plugin-';

/** 会让安装方、或本包的测试拿到插件的全部依赖字段。 */
const DEPENDENCY_FIELDS = Object.freeze([
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies'
]);

const collectBindingSources = async (packageDir, relDir = 'src') => {
  const entries = await readdir(path.join(packageDir, relDir), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const rel = path.posix.join(relDir, entry.name);
    if (entry.isDirectory()) files.push(...(await collectBindingSources(packageDir, rel)));
    else if (/\.tsx?$/.test(entry.name)) files.push(rel);
  }
  return files;
};

const auditBindingPackage = async (root, packagePath) => {
  const packageDir = path.join(root, packagePath);
  const manifest = JSON.parse(await readFile(path.join(packageDir, 'package.json'), 'utf8'));
  const found = DEPENDENCY_FIELDS.flatMap(field =>
    Object.keys(manifest[field] ?? {})
      .filter(name => name.startsWith(PLUGIN_PACKAGE_PREFIX))
      .map(name => `${packagePath}/package.json·${field}·${name}`)
  );
  for (const file of await collectBindingSources(packageDir)) {
    const specifiers = findSpecifiers(await readFile(path.join(packageDir, file), 'utf8'));
    for (const specifier of specifiers) {
      if (specifier.startsWith(PLUGIN_PACKAGE_PREFIX)) found.push(`${packagePath}/${file}·import·${specifier}`);
    }
  }
  return found;
};

/**
 * 查框架绑定包有没有依赖插件
 *
 * @param options.root - 仓库根的绝对路径
 * @param options.packages - 要查的包目录；缺省即 {@link FRAMEWORK_BINDING_PACKAGES}
 * @returns 去重后的违规键 `文件·字段或 import·插件说明符`，按字典序；空即通过
 *
 * @remarks
 * 绑定包只要有一条插件 peer，每个用绑定的应用就都得装上那个插件，用不用都一样。图插件曾经如此
 * （0.1.0 拆成 `rx-plugin-graph-{angular,react,vue}`）。这里**没有**登记表：正确的动作只有一个，
 * 把那组 hooks 放进插件自己的绑定包。
 *
 * 与核心边界不同，`__tests__/` 也扫：测试替插件背书，就得在 devDependencies 里留着它。
 */
export const auditFrameworkBindings = async ({ root, packages = FRAMEWORK_BINDING_PACKAGES }) => {
  const found = [];
  for (const packagePath of packages) found.push(...(await auditBindingPackage(root, packagePath)));
  return [...new Set(found)].sort();
};

const main = async () => {
  const bindings = await auditFrameworkBindings({ root: path.resolve('.') });
  const { unregistered, stale } = await auditBoundary({ coreRoot: path.resolve(CORE_SOURCE_ROOT) });

  if (unregistered.length > 0) {
    console.error(`\n核心代码新增了 ${unregistered.length} 条未登记的插件目录依赖：\n`);
    for (const key of unregistered) console.error(`  ✗ ${key.replace('·', '  →  ')}`);
    console.error(
      '\n要么拆掉它（核心不该依赖将随插件走的代码），' +
        '\n要么在 PENDING_BOUNDARY_CROSSINGS 里登记，并写清它要到哪一步才拆得掉。\n'
    );
  }
  if (stale.length > 0) {
    console.error(`\nPENDING_BOUNDARY_CROSSINGS 里有 ${stale.length} 条已经不存在的依赖：\n`);
    for (const key of stale) console.error(`  ✗ ${key.replace('·', '  →  ')}`);
    console.error('\n依赖已拆除，把对应条目从登记表里删掉——留着它等于谎报「还剩几条」。\n');
  }
  if (bindings.length > 0) {
    console.error(`\n框架绑定包里有 ${bindings.length} 条插件依赖：\n`);
    for (const key of bindings) console.error(`  ✗ ${key.replaceAll('·', '  →  ')}`);
    console.error('\n把这组 hooks 放进插件自己的绑定包（rx-plugin-<名字>-<框架>），绑定包只依赖核心。\n');
  }
  if (unregistered.length > 0 || stale.length > 0 || bindings.length > 0) process.exitCode = 1;
  else {
    console.log(`核心↔插件边界通过：${Object.keys(PENDING_BOUNDARY_CROSSINGS).length} 条待拆依赖，全部登记在案。`);
    console.log(`框架绑定↔插件边界通过：${FRAMEWORK_BINDING_PACKAGES.length} 个绑定包都不依赖插件。`);
  }
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
