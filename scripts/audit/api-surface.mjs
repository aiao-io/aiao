/**
 * scripts/audit/api-surface.mjs
 *
 * API 表面基线 / diff 工具 —— 在 PR 改动公共 API 时拦截破坏性变化。
 *
 * 工作方式：
 *   - 对每个公开包（非 private、有 src/index.ts）枚举 `exports` 声明的**全部**入口
 *     （主入口 + 子路径），用 TypeScript 编译器解析各自的源文件，展开 export * / re-export，
 *     得到真实可见的 `{ name, kind: 'type' | 'value' | 'both' }[]`；
 *   - 对比 requirements/api-baseline/<pkg>.json：
 *       removed / kind changed  → 破坏性，PR 必须附迁移说明；
 *       added only              → 基线漂移，跑 --update 同步即可；
 *       完全一致                → 通过。
 *
 * 解析用 tsconfig.base.json 的 paths，不用 node_modules —— 本地与 CI 结果一致。
 *
 * 用法：
 *   pnpm audit:api-surface             # --check（默认，CI 门禁）
 *   pnpm audit:api-surface:update      # 重新生成基线
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { scanPackages } from './lib/package-discovery.mjs';

import { auditAssetWhitelistScope, resolveScanEntries } from './subpath-inventory.mjs';

/**
 * API 表面基线 / diff。
 *
 * 对每个公开包的每个公开入口，从其**源文件**提取导出符号表面（名称 + 种类），
 * 生成排序后的黄金快照 `requirements/api-baseline/<pkg>.json`，格式为
 * `{ entries: { ".": [...], "./testing": [...] } }`。
 *
 * 用法：
 *   node scripts/audit/api-surface.mjs            # 默认 --check
 *   node scripts/audit/api-surface.mjs --check    # 对比基线，出现未声明变化时失败退出
 *   node scripts/audit/api-surface.mjs --update    # 重新生成基线（预期变更时使用）
 *
 * 设计取舍：
 * - 基于源文件（路径稳定），而非 dist 产物 —— 普通包与 ng-packagr 包的构建输出目录不同，
 *   源入口则始终一致，且无需先构建即可运行。
 * - 入口 → 源文件的唯一真相源是 `package.json` › `exports` › `@aiao/source`（主入口除外，
 *   固定取 `src/index.ts`）。声明与入口同处一地，不会像「另一份 paths 清单」那样各自漂移；
 *   没有该条件的子路径入口一律硬失败，不从 `import`/`types` 反推，也不降级为「零导出」。
 * - 跨包引用用 `tsconfig.base.json` 的 paths 解析（而非 node_modules），保证本地与 CI
 *   提取结果一致；无法解析的导出符号直接报错，不降级猜测种类。
 * - 无导出表面的资产入口（wasm / CJS）按 `ASSET_SUBPATHS` 白名单显式跳过 —— 这类入口
 *   的内容由供应链审计脚本另行守护，不在 API 表面的职责范围内。
 * - 通过 TS 编译器解析 `export *` / re-export，得到入口真实可见的导出集合。
 * - 只记录名称与种类（type/value/both），不做完整签名快照 —— 目标是捕获「导出被
 *   增删或改变种类」这类信号，触发人工审查，而非替代类型契约测试。
 * - 判定分级：入口移除 / 符号 removed / 种类 changed = 破坏性（需迁移说明）；
 *   仅新增入口或新增符号 = 基线漂移（更新基线即可）。两者都拦 CI，但对 PR 作者的要求不同。
 */

const root = process.cwd();
const packagesDir = join(root, 'packages');
const baselineDir = join(root, 'requirements', 'api-baseline');

// 不纳入 API 基线的包：测试夹具 / 非产品公开 API。
const EXCLUDED = new Set(['rx-test']);

/**
 * **无导出表面**的资产入口白名单 —— 这些 `exports` 子路径指向二进制 / CJS 文件，
 * 没有 TS 源可解析，因此显式跳过表面扫描，其内容改由供应链审计脚本守护。
 *
 * 白名单是**收窄**的：其余子路径入口一律必须声明 `@aiao/source` 并进基线，
 * 新增一个既不在白名单、又没有源入口声明的子路径 → 门禁红（见 `resolveScanEntries()`）。
 * 反向也守：白名单登记了包里已不存在的入口，或登记的包已退出扫描范围，同样门禁红。
 *
 * `rx-adapter-miniprogram` 原先随包分发的 wa-sqlite glue + wasm 已改为直接依赖
 * `@subframe7536/sqlite-wasm`，资产不再经本仓库的 `exports` 暴露；仅剩
 * `./alipay-random-worker.js`：支付宝小程序 Worker 脚本，手写 ES5、无 import / export，
 * 由应用作为 Worker 文件加载（协议见 `src/hosts/alipay-random.ts`），无 TS 导出表面。
 *
 * `rx-adapter-wa-sqlite` 的两个 wasm 是随包分发的 wa-sqlite 引擎，来源与产物里的哈希分别由
 * `wa-sqlite-integrity.mjs`、`wa-sqlite-bundle.mjs` 核对。
 *
 * `@aiao/rx-test/*`（全部子路径）不在此列——整包已由 EXCLUDED 排除，非产品 API。
 * 三个 model 绑定包的 CSS 资产入口同理：三包的 `tailwind.css`（Tailwind `@source` 注册）与
 * `rx-model-react` / `rx-model-vue` 的 `index.css`（vite 抽出的编译后组件样式 bundle）
 * 都无 TS 导出表面，前者由消费方的 Tailwind 管线消费、后者由消费方直接引入，无供应链风险面。
 * 看板核心包的 `board.css` 与三个看板绑定包同名的 `board-view.css`（三端共用样式的交付入口）同理。
 * 后台外壳核心包的 `admin.css`（三端共享的样式契约）与三个外壳绑定包的 `tailwind.css` 同理。
 * @type {Map<string, string[]>}
 */
const ASSET_SUBPATHS = new Map([
  ['rx-adapter-miniprogram', ['./alipay-random-worker.js']],
  ['rx-adapter-wa-sqlite', ['./wa-sqlite-async.wasm', './wa-sqlite.wasm']],
  ['rx-admin', ['./admin.css']],
  ['rx-admin-angular', ['./tailwind.css']],
  ['rx-admin-react', ['./tailwind.css']],
  ['rx-admin-vue', ['./tailwind.css']],
  ['rx-model-angular', ['./tailwind.css']],
  ['rx-model-react', ['./index.css', './tailwind.css']],
  ['rx-plugin-board', ['./board.css']],
  ['rx-plugin-board-angular', ['./board-view.css']],
  ['rx-plugin-board-react', ['./board-view.css']],
  ['rx-plugin-board-vue', ['./board-view.css']],
  ['rx-model-vue', ['./index.css', './tailwind.css']]
]);

const mode = process.argv.includes('--update') ? 'update' : 'check';

/**
 * 列出需要纳入 API 表面扫描的公开包。
 * 规则：
 *   - 必须位于 packages/ 下、是目录；
 *   - 必须有 src/index.ts（主入口解析目标固定）；
 *   - 必须有 package.json，且 private !== true；
 *   - 默认排除 rx-test（测试夹具，不属于产品 API）。
 * @returns {string[]} 包名（目录名）排序后
 */
function listPublicPackages() {
  return scanPackages(
    packagesDir,
    directory => !EXCLUDED.has(basename(directory)) && existsSync(join(directory, 'src/index.ts'))
  )
    .map(record => basename(record.directory))
    .sort();
}

/**
 * 用 TS 编译器解析入口文件真实可见的导出，返回 `{ name, kind }[]`。
 * kind: 'type' | 'value' | 'both'
 */
const baseConfig = ts.readConfigFile(join(root, 'tsconfig.base.json'), ts.sys.readFile);
if (baseConfig.error) {
  throw new Error(
    `无法读取 tsconfig.base.json：${ts.flattenDiagnosticMessageText(baseConfig.error.messageText, '\n')}`
  );
}
const workspacePaths = baseConfig.config.compilerOptions?.paths ?? {};

/** 收集包 src 下的 `.d.ts`（如 vue-shims），作为 program 根文件以加载 ambient module 声明。 */
function listAmbientDeclarations(srcDir) {
  return readdirSync(srcDir, { recursive: true })
    .filter(name => typeof name === 'string' && name.endsWith('.d.ts'))
    .map(name => join(srcDir, name));
}

/**
 * 判断某个导出符号是否经**仅类型**的导出/导入语法转出。
 *
 * 必要性：`kind` 若只读声明处的 flags，`export { Klass }` 与 `export type { Klass }`
 * 会得到同一个 `both` —— 而后者抽掉了运行时的值，所有 `new Klass()` / `extends Klass`
 * 的使用者当场炸。这正是本门禁要拦的破坏性变化，不能对它失明。
 *
 * 两种 AST 形状都要认：语句级 `export type { A, B } from '...'`（ExportDeclaration.isTypeOnly）
 * 与逐 specifier 的 `export { type A, b }`（ExportSpecifier.isTypeOnly）；`import type` 后
 * 再本地 `export { A }` 时，导出符号自己的声明是普通 ExportSpecifier，type-only 在它指向的
 * 导入别名上，所以沿别名链逐跳看，链上任何一跳仅类型，运行时就没有这个值。
 * @param {import('typescript').Symbol} symbol 入口模块上的导出符号（别名解析**之前**的那个）
 * @param {import('typescript').TypeChecker} checker 同一 program 的类型检查器
 */
function isTypeOnlyExport(symbol, checker) {
  for (
    let alias = symbol;
    alias && alias.flags & ts.SymbolFlags.Alias;
    alias = checker.getImmediateAliasedSymbol(alias)
  ) {
    if (declaredTypeOnly(alias)) return true;
  }
  return false;
}

function declaredTypeOnly(alias) {
  const declarations = alias.declarations ?? [];
  // 同名符号有多处声明时，只要有一处是值形式转出，运行时就有这个值。
  return declarations.length > 0 && declarations.every(isTypeOnlyAliasDeclaration);
}

function isTypeOnlyAliasDeclaration(declaration) {
  if (ts.isExportSpecifier(declaration) || ts.isImportSpecifier(declaration)) {
    return declaration.isTypeOnly || declaration.parent.parent.isTypeOnly;
  }
  if (ts.isImportClause(declaration)) return declaration.isTypeOnly;
  return ts.isNamespaceImport(declaration) && declaration.parent.isTypeOnly;
}

/**
 * 用 TypeScript 编译器解析入口文件真实可见的导出，返回 `{ name, kind }[]`。
 * kind: 'type' | 'value' | 'both'
 * @param {string} entryFile 入口路径（如 packages/rx/src/index.ts）
 * @param {string} srcDir 同包 src/ 目录，用于加载 .d.ts ambient 声明
 */
export function extractExports(entryFile, srcDir) {
  const program = ts.createProgram([entryFile, ...listAmbientDeclarations(srcDir)], {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ESNext,
    customConditions: ['@aiao/source'],
    baseUrl: root,
    paths: workspacePaths,
    jsx: ts.JsxEmit.Preserve,
    noEmit: true,
    skipLibCheck: true,
    allowJs: false
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entryFile);
  if (!source) throw new Error(`无法加载入口文件：${entryFile}`);

  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) return [];

  const flags = ts.SymbolFlags;
  const results = [];
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    let resolved = symbol;
    if (symbol.flags & flags.Alias) resolved = checker.getAliasedSymbol(symbol);
    // 别名解析失败时 TS 返回无声明的 unknown symbol（带 Property flag），
    // 若不拦截会被误记为 value —— 这里必须硬失败。
    if (!resolved.declarations?.length) {
      throw new Error(`导出符号 ${symbol.getName()} 无法解析（re-export 目标缺失或路径未配置）`);
    }
    // `export type { X }` 只转类型，运行时没有这个值 —— 声明处是不是 class 都一样；
    // 纯值（常量、函数）这样转出后只剩 `typeof X` 可用，同样记为 type，不能因声明处没有 Type flag 退回 value。
    const typeOnly = isTypeOnlyExport(symbol, checker);
    const isValue = !typeOnly && Boolean(resolved.flags & flags.Value);
    const isType =
      typeOnly || Boolean(resolved.flags & (flags.Type | flags.Interface | flags.TypeAlias | flags.TypeParameter));
    const kind =
      isType && isValue ? 'both'
      : isValue ? 'value'
      : 'type';
    results.push({ name: symbol.getName(), kind });
  }
  return results.sort((a, b) => a.name.localeCompare(b.name));
}

function baselinePath(pkg) {
  return join(baselineDir, `${pkg}.json`);
}

/**
 * 读取基线文件，返回 `{ [subpath]: exports[] }`。
 *
 * 旧的单入口格式（`{ exports: [] }`）不做兼容读取——留一条兼容分支就等于允许一半的包
 * 停在旧格式；这里直接报错，让作者跑一次 `--update` 全量重写。
 * @returns {Record<string, Array<{ name: string, kind: string }>> | null} 无基线文件时为 null
 */
function loadBaseline(pkg) {
  const p = baselinePath(pkg);
  if (!existsSync(p)) return null;
  const parsed = JSON.parse(readFileSync(p, 'utf8'));
  if (typeof parsed.entries !== 'object' || parsed.entries === null) {
    throw new Error('基线为旧的单入口格式，请运行 --update 全量重写为 { entries: { ... } }');
  }
  return parsed.entries;
}

/** 按子路径排序序列化，让 diff 只反映真实变化而非枚举顺序。 */
function serialize(entriesBySubpath) {
  const sorted = Object.fromEntries(Object.entries(entriesBySubpath).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify({ entries: sorted }, null, 2)}\n`;
}

/**
 * 计算新旧两个导出列表的差集：
 *   - removed：上一版有、这一版没；
 *   - added：上一版没、这一版有；
 *   - changed：name 都在但 kind 不同（type/value/both 任一变化都算）。
 * @param {Array<{ name: string, kind: 'type' | 'value' | 'both' }>} previous
 * @param {Array<{ name: string, kind: 'type' | 'value' | 'both' }>} current
 */
function diff(previous, current) {
  const prevMap = new Map(previous.map(e => [e.name, e.kind]));
  const currMap = new Map(current.map(e => [e.name, e.kind]));
  const removed = previous.filter(e => !currMap.has(e.name)).map(e => e.name);
  const added = current.filter(e => !prevMap.has(e.name)).map(e => e.name);
  const changed = current
    .filter(e => prevMap.has(e.name) && prevMap.get(e.name) !== e.kind)
    .map(e => `${e.name} (${prevMap.get(e.name)} → ${e.kind})`);
  return { removed, added, changed };
}

/**
 * 在入口维度与符号维度上同时求差。
 *
 * 入口整体消失是破坏性的最强信号（使用者的 import 直接解析失败），必须与
 * 「入口还在、少了个符号」区分输出；入口新增则只是漂移。
 * @param {Record<string, Array<{ name: string, kind: string }>>} previous
 * @param {Record<string, Array<{ name: string, kind: string }>>} current
 */
function diffEntries(previous, current) {
  const removedEntries = Object.keys(previous)
    .filter(subpath => !(subpath in current))
    .sort();
  const addedEntries = Object.keys(current)
    .filter(subpath => !(subpath in previous))
    .sort();
  const perEntry = Object.keys(current)
    .filter(subpath => subpath in previous)
    .sort()
    .map(subpath => ({ subpath, ...diff(previous[subpath], current[subpath]) }))
    .filter(d => d.removed.length > 0 || d.added.length > 0 || d.changed.length > 0);
  return { removedEntries, addedEntries, perEntry };
}

/**
 * SC-014 的可执行形式：`contracts/core-api.md` §0 那张表逐行搬到这里。
 *
 * 那张表的「门禁宿主」一栏指着本脚本，而基线 diff 只回答「增没增」，从不回答「增的这个
 * 叫什么」——命名规则因此一直只是文档里的一句话。下面是它缺的那一半。
 *
 * **正向规则（核心新增导出的前缀）读 diff，反向规则（禁用词）读当前全集。** 这不是不一致：
 * 反向规则若也读 diff，失效路径是现成的——新增 `IndexHint` → 门禁红 → 有人跑 `--update` →
 * 它进了基线 → `added` 空了 → 规则从此永远绿，而那个名字还在表面上。正向规则没有这条路可走
 * （「哪些名字属于本特性」在全集里读不出来），代价写在明处：它只在名字**第一次出现**的那次
 * 运行里有效。
 */
const NAMING = {
  /** 适用范围「`packages/rx` 核心共享契约」= 这一个包 */
  corePackage: 'rx',
  /**
   * 核心新增导出允许的前缀
   *
   * `Worktree` 是 epic-006 术语表里的检出位（US-313）：快照原语的形状由核心声明、两种后端各自实现。
   */
  corePrefixes: ['Commit', 'WorkingTree', 'Worktree'],
  /**
   * 前缀规则的**逐名**例外，不是放宽前缀。
   *
   * 这三个是插件系统的扩展点上下文，与它们早已在基线里的同族 `AiaoRxBranchCreationContext`
   * 逐字同形；改叫 `WorkingTree*` 会让核心的插件系统看起来认识工作树，而它恰恰不认识
   * （`AiaoRxBranchSwitchPreconditions` 的 TSDoc 把这条「核心搬运、插件解释」的分工写死了）。
   * 用户侧那个 `WorkingTree*` 的名字在能力插件里：`WorkingTreeSwitchBranchOptions` 是本别名
   * 的再导出。
   *
   * 列成名单而不是加一条 `AiaoRxBranch` 前缀：加前缀之后第四个同族名字会静默通过，而这份名单
   * 逼着下一个人把理由重讲一遍。
   */
  corePrefixExceptions: [
    'AiaoRxBranchRemovalContext',
    'AiaoRxBranchSwitchContext',
    'AiaoRxBranchSwitchPreconditions',
    // `SwitchBranchOptions`（已在 grandfathered 名单里）的两个伴生名：`prepare` 的入参形状，
    // 与「这次调用没有分支要校验」的具名空实现。理由与上面三个同族：适配器契约刻意不认识工作树，
    // 叫 `WorkingTree*` 会让 `IAiaoRxAdapter` 看起来知道谁在用它。
    // `SKIP_BRANCH_SWITCH_PREPARE` 另有一层：它是 SCREAMING 形，而前缀判定是大小写敏感的
    // `startsWith('WorkingTree')`——任何常量名都不可能满足它，只能逐名登记。
    'SwitchBranchPrepareContext',
    'SKIP_BRANCH_SWITCH_PREPARE',
    // US-025 阶段 E 的增量合并原语。正向前缀规则的适用范围写的是「核心共享契约」，
    // 实现上却读整个 diff —— 于是任何与工作树无关的核心新增导出都会撞上它。
    // 这十二个是树查询外移到 `@aiao/rx-plugin-tree` 所需的 merge 引擎入口，
    // 叫 `Commit*` / `WorkingTree*` 只会让核心看起来把合并判定当成提交能力的一部分。
    // 按本表自己的规矩逐名登记，不放宽成前缀。
    'applyExternalEntityUpdate',
    'getEntityId',
    'IncrementalUpdateContext',
    'isStaleEntityEvent',
    'isStaleEntityRemoveEvent',
    'prepareIncrementalUpdate',
    'UpdateClassification',
    'UpdateDataCache',
    // active 哨兵 `'*active*'` 的分支 id 校验。它兑现的是 `ACTIVE_BRANCH_KEY` 那段 TSDoc
    // 立下的「`*` 不是合法命名字符」——此前只是注释，创建与导入路径没有一处兑现它。
    // 三条创建路径（`version/create-branch.ts` / `syncBranches` / pglite 适配器）都要调，
    // 必须在公开面上。与工作树无关，叫 `Commit*` / `WorkingTree*` 只会让核心看起来
    // 把「分支名合法性」当成提交能力的一部分。
    'assertUsableBranchId',
    'InvalidBranchIdError',
    // 创建边界的字段规范化。与早已在基线里的 `normalizeUpdateEntity` 是同一件事的两侧：
    // 两个适配器各带过一份按下标配对 `foreignKeyNames` / `foreignKeyColumnNames` 平行数组的
    // 副本，两边长度不等就把 A 的值写进 B 的列且完全无声。收进核心走 keyed 的
    // `foreignKeyRelationMap` 之后，适配器只剩 re-export。与工作树无关，
    // 叫 `Commit*` / `WorkingTree*` 等于宣称核心把「写 INSERT 前整理字段」当成提交能力。
    'normalizeCreateEntity',
    // 捕获挂载点注册表（`capture/capture-mount-points.ts`）。同族的三个类型
    // （`WorkingTreeCaptureMountPoint` / `...Ordinal` / `WorkingTreeWritePrimitiveSignature`）
    // 已按本规则改名带上前缀，不在这里；下面三个是**同一张表**的常量与谓词，形态上
    // 满足不了大小写敏感的 `startsWith('WorkingTree')`——SCREAMING 与 camelCase 都不行。
    // 登记的是形态豁免，不是「与工作树无关」：它们恰恰是工作树的表面。
    'WORKING_TREE_CAPTURE_MOUNT_POINTS',
    'WORKING_TREE_CAPTURE_MOUNT_POINT_METHODS',
    'isWorkingTreeCaptureMountPoint',
    // 指纹计算。自带 Repository 的插件必须给 `createTask` 传 `getFingerprint`，
    // 而指纹正是 QueryManager 判定「结果变没变」的依据——各写一份就是两套「变了」的定义。
    'Fingerprint',
    'getFingerprintByEntities',
    'getFingerprintByEntity',
    'getFingerprintPrimitive',
    // `@aiao/rx/testing` 的测试台符号。这个子路径依赖 vitest（可选 peer），不进生产主入口，
    // 也就不在「核心共享契约」的射程内——而正向规则读的是整个 diff，照样会把它们捞上来。
    // 叫成 `Commit*` / `WorkingTree*` 等于宣称核心把「造一个合并测试任务」当成提交能力。
    'collectEmissions',
    'cloneEntityClasses',
    'createHarnessQueryTask',
    'EntityCache',
    'HarnessSchemaOverrides',
    'HarnessTaskOptions',
    'METADATA',
    // 分支切换接管钩子的三个伴生名。与上面 T126 那三项同族、同文件：
    // `AiaoRxBranchSwitchTakeoverContext` 与 `AiaoRxBranchSwitchContext` 逐字段同形，差别只有
    // 「没有 `executor`」——接管方要拉远端快照、逐页落库，那些塞不进那次切换事务，
    // 必须自己开事务，这正是它不能共用前者的原因。理由与 T126 那三项一字不差：核心只搬运，
    // 叫 `WorkingTree*` 会让 `AiaoRxSystemContribution` 看起来认识工作树，而九个注册点没有一个提到它。
    // 这份名单当初写明「加前缀之后第四个同族名字会静默通过，而这份名单逼着下一个人把理由
    // 重讲一遍」——这就是那第四、五、六个，理由已重讲于上。
    'AiaoRxBranchSwitchTakeoverContext',
    'AiaoRxBranchSwitchTakeover',
    'AiaoRxBranchSwitchFailureContext',
    // FR-037 的能力闩。能力位是 `AiaoRxSystemContribution.capability` 的通用机制，工作树只是
    // 它的使用者之一；叫 `WorkingTree*` 等于宣称核心把「能力启用」当成提交能力专有的事。
    // `CAPABILITY_ENABLED_EVENT` 另有一层与 `WORKING_TREE_CAPTURE_MOUNT_POINTS` 相同的形态豁免：
    // SCREAMING 形永远满足不了大小写敏感的 `startsWith('WorkingTree')`。
    'CAPABILITY_ENABLED_EVENT',
    'CapabilityEnabledEvent',
    // `getEntityMutations` 的入参形状。那个函数本就在基线里（grandfathered 之前就公开），
    // 而它的选项类型此前没导出——包外要给这个对象起名只能写
    // `Parameters<typeof getEntityMutations>[0]`，或者照抄一份结构。抄出来的那份不会跟着改，
    // 于是字段改名的那天，抄件在类型层仍然绿。与工作树、提交能力都无关：
    // 它装的是「这批要写、那批要删」，叫 `Commit*` 等于宣称核心把批量写盘当成提交能力。
    'EntityMutationsOptions',
    // 本地 / 远端适配器的具名交集（`IAiaoRxAdapter & AiaoRxAdapterLocalBase` 与其远端对偶）。
    // 上不上公开面不是风格问题，是编译期的硬约束：这个交集会经**推断**出来的返回类型跨包传播，
    // 而匿名交集在下游包做声明发射时没法经 `@aiao/rx` 命名——`@aiao/source` 条件把裸说明符
    // 解析到 `src/index.ts`，发射器于是退回一条指向 `packages/rx/src/` 的相对路径，把核心包
    // 源码拽进下游的编译程序（ng-packagr 给每个入口点强制 `rootDir`，当场判 TS6059，一次 181 条）。
    // 具名别名让发射器有一个可经 barrel 命名的符号，逃逸不再发生。
    // 理由与 T126 那三项同族：适配器契约刻意不认识工作树，叫 `WorkingTree*` 会让 `IAiaoRxAdapter`
    // 看起来知道谁在用它。逐名登记，不放宽成 `AiaoRxAdapter` 前缀。
    'LocalAiaoRxAdapter',
    'RemoteAiaoRxAdapter',
    // `EntityMetadata` 背后的那个接口。它**事实上早已在公开面上**——`EntityMetadata` 就是
    // `Readonly<EntityMetadataType>`，这里只是让它可被命名。必须可命名的理由与上面两个同源：
    // `Readonly<…>` 这层别名在进入联合或被泛型实例化时会丢掉，展开成对底层接口的引用，
    // 届时底层接口若不能经本 barrel 命名，下游的声明发射同样退回 `packages/rx/src/` 的相对路径。
    // 装的是实体元数据，与提交能力毫无关系，叫 `Commit*` / `WorkingTree*` 只会是个谎。
    'EntityMetadataType',
    // US-040 恢复时的身份核对：SQLite 一族的 `restore()` 在恢复事务提交前调用，别的身份的归档整笔回滚。
    // 判定原语（身份键、水位行格式、`assertIdentityBinding`）都是核心的 `@internal`，适配器只能经公开面拿到，
    // 而在适配器里另写一份就是打开库与恢复库两套口径。它与早在基线里的 `assertAiaoRxBackupCompatible` 同族
    // （恢复端的兼容性判定），与工作树、提交能力都无关，叫 `Commit*` / `WorkingTree*` 只会让人以为身份绑定
    // 是提交能力的一部分。逐名登记，不放宽成前缀。
    'assertAiaoRxRestoreIdentity',
    // metadata-only 分支首次物化的来源契约（2026-09-26 评审 P1）。同步插件实现、
    // 工作树插件消费，两者互不依赖，于是接口、登记槽与两端必须逐字相同的分页指纹只能住在核心。
    // 理由与 `AiaoRxBranchSwitchTakeover` 那三项同族：核心只搬运，叫 `WorkingTree*` 会让实现方
    // （同步插件）看起来认识工作树，而它只认识「冻结一个水位、分页交出、在屏障里结算」。
    // `canonicalMaterializationJson` 是两端比对意图、复算指纹的同一把尺：工作树判续用、
    // 同步插件判漂移都用它，各写一份就是两种「同一份意图」。
    'BranchMaterializationBarrierContext',
    'BranchMaterializationIntent',
    'BranchMaterializationPage',
    'BranchMaterializationPagePayload',
    'BranchMaterializationPageRequest',
    'BranchMaterializationProjectionContext',
    'BranchMaterializationSource',
    'branchMaterializationPageFingerprint',
    'canonicalMaterializationJson',
    // US-217 本地数据库备份 / 恢复的共享契约。manifest、归档帧格式、兼容性判定与错误码必须
    // 被 PGlite 与 SQLite 系各适配器逐字共用——各写一份就是几种互不相认的备份格式，所以只能住在核心。
    // 备份与提交能力、工作树都无关，叫 `Commit*` / `WorkingTree*` 只会是个谎。
    // `createSha256` / `Sha256Hasher` 是归档校验要的增量哈希，核心原有的一次性 sha256 满足不了流式输入。
    'assertAiaoRxBackupCompatible',
    'classifyBackupIoError',
    'computeAiaoRxSchemaFingerprint',
    'createSha256',
    'isAiaoRxBackupError',
    'parseAiaoRxBackupManifest',
    'RX_BACKUP_CHUNK_SIZE',
    'RX_BACKUP_FORMAT',
    'RX_BACKUP_FORMAT_VERSION',
    'RX_BACKUP_SCOPE',
    'AiaoRxBackupArchiveItem',
    'AiaoRxBackupArchiveReader',
    'AiaoRxBackupArchiveWriter',
    'AiaoRxBackupCompatibility',
    'AiaoRxBackupEntryHeader',
    'AiaoRxBackupError',
    'AiaoRxBackupErrorCode',
    'AiaoRxBackupErrorDetails',
    'AiaoRxBackupManifest',
    'AiaoRxBackupOptions',
    'AiaoRxBackupResult',
    'AiaoRxBackupScope',
    'AiaoRxBackupTrailer',
    'AiaoRxRestoreOptions',
    'AiaoRxRestoreResult',
    'Sha256Hasher',
    // 同一契约里各适配器共用的执行件：从 AiaoRx 实例取认证域与结构指纹（写 manifest、判兼容都要），
    // Web Locks 独占协议（备份源与恢复目标的「唯一持有者」判定），以及只让排队段受超时 / 取消控制
    // 的串行执行。各适配器各写一份，同一种并发冲突就会在不同后端落到不同 code 或不同锁名上。
    'getAiaoRxBackupAuthDomain',
    'getAiaoRxBackupConstraintFingerprint',
    'getAiaoRxBackupSchemaFingerprint',
    'hasAiaoRxBackupWebLocks',
    'AiaoRxBackupHeldLock',
    'AiaoRxBackupQueueOptions',
    'runAiaoRxBackupWhenQueued',
    'tryAcquireAiaoRxBackupLock',
    // US-026 实例级实体同步覆盖。`AiaoRxOptions.syncOverrides` 的条目形状、配置错误与判别原因
    // 是调用方写配置、按原因分支时必须能命名的符号；解析器（`rx.entitySync`）是核心与
    // 七个同步 / 缓存 / 历史插件共用的「这个实体按什么策略走」的唯一来源——插件各自读装饰器
    // 正是本故事要消灭的旁路。它们是同步配置的契约，与工作树、提交能力都无关，
    // 叫 `Commit*` / `WorkingTree*` 等于宣称实例覆盖是提交能力的一部分。
    'EntitySyncOverride',
    'EntitySyncTarget',
    'EntitySyncResolver',
    'createEntitySyncResolver',
    'isEntitySyncResolver',
    'toEntitySyncResolver',
    'AiaoRxSyncOverrideError',
    'AiaoRxSyncOverrideErrorReason',
    // US-027 实体操作权限模型。`EntityMetadataOptions.permissions` 的声明类型、按操作就近继承后的读取、
    // 公开写入口的判定原语与 `PermissionDeniedError` 是调用方写声明、按违规清单分支时必须能命名的符号；
    // `assertSystemEntityPermissions` 与 `SYSTEM_ENTITY_PERMISSIONS` 让插件贡献的系统表与核心 4 张表
    // 按同一份声明校验。它们是实体声明与写入口的契约，与工作树、提交能力都无关，
    // 叫 `Commit*` / `WorkingTree*` 等于宣称操作权限是提交能力的一部分。
    'assertEntityOperationAllowed',
    'assertMutationsAllowed',
    'assertSystemEntityPermissions',
    'ENTITY_OPERATIONS',
    'EntityOperation',
    'EntityOperationPermission',
    'EntityPermissionOptions',
    'getEntityPermission',
    'PermissionDeniedError',
    'PermissionViolation',
    'SYSTEM_ENTITY_PERMISSIONS',
    // US-028 可排序实体。`EntityMetadataOptions.manualOrder` 声明后的排序键字段名、键校验原语、
    // 默认排序归一化、`Repository.reorder()` 的目标形状与 `SortOrderError` 是调用方写声明、
    // 自行组装查询、按失败原因分支时必须能命名的符号；适配器（PGlite 的 `COLLATE "C"`）也靠
    // `isManualOrderEntity` / `SORT_ORDER_FIELD` 识别排序键。它们是实体声明与写入口的契约，
    // 与工作树、提交能力都无关，叫 `Commit*` / `WorkingTree*` 等于宣称手动排序是提交能力的一部分。
    // 阶段 D 的分组声明形状 `ManualOrderOptions` 与取分组字段的 `manualOrderGroupFields` 同理——
    // PGlite 靠后者给文本分组字段补 `COLLATE "C"`。阶段 E 的 `reorderTargetForMove` 把拖放下标换算成
    // `ReorderTarget`，三端 todo 页共用，是 `Repository.reorder()` 入参的构造原语，理由同上。
    // US-031 阶段 B 的 `reorderTargetForDrop` 是它的树页面形态（「放到某行上方 / 下方」，被拖行可来自别的组），
    // 三端菜单与文件管理器共用，同属 `Repository.reorder()` 入参的构造原语。
    'assertSortOrderKey',
    'isManualOrderEntity',
    'ISortableEntity',
    'manualOrderGroupFields',
    'ManualOrderOptions',
    'normalizeManualOrderBy',
    'ReorderBetween',
    'ReorderTarget',
    'reorderTargetForDrop',
    'reorderTargetForMove',
    'ReorderToGroupEnd',
    'SORT_ORDER_FIELD',
    'SortOrderError',
    'SortOrderErrorReason',
    'SortOrderKey',
    // US-218 阶段 B 推送回执与被拒上报。`RemoteChangeResult` / `RemoteChangeRejection` / `RemoteEntityRef`
    // 是 `RemoteMergeResult` 逐实体回执的形状，适配器实现 `mergeChanges` 时必须能命名；
    // `SyncRejectionReport` / `SyncRejection` 是 `SyncState.lastRejections` 的元素类型，三端绑定与
    // 调用方按 `reason` 分支时必须能命名。它们是同步契约，与工作树、提交能力都无关，
    // 叫 `Commit*` / `WorkingTree*` 等于宣称推送回执是提交能力的一部分。
    'RemoteChangeRejection',
    'RemoteChangeResult',
    'RemoteEntityRef',
    'SyncRejection',
    'SyncRejectionReport',
    // US-312 簿记字段清单。`remoteId` 与审计时间是核心定义的列（实体基类、同步回填），清单因此在核心：
    // 工作树插件的 `UNTRACKED_BOOKKEEPING_FIELDS` 就是它，历史插件的分支对比与合并预览按同一份不把它们
    // 算作差异或覆盖——历史插件依赖不到工作树插件，两处各存一份迟早分叉。它说的是实体行上哪些列不表达
    // 用户意图，叫 `Commit*` / `WorkingTree*` 等于宣称分支对比是提交能力的一部分。
    'ENTITY_BOOKKEEPING_FIELDS',
    // US-313 从 `@aiao/rx/testing` 提到主入口：同一页面开第二个实例（只读检出位的快照库、失败现场的导入库）
    // 都要它绕开「一个实体类只能注册到一个实例」。它是实体登记的通用工具，与提交能力无关。
    // `CloneEntityClassesOptions` 是它的入参形状，理由与 `EntityMutationsOptions` 同族：包外要给这个对象起名，
    // 不导出就只能写 `Parameters<typeof cloneEntityClasses>[1]` 或照抄一份结构。
    'cloneEntityClasses',
    'CloneEntityClassesOptions',
    // US-313 的只读实例（`AiaoRxOptions.readOnly`）在公开写入口抛它。只读是实例层的属性，与同族的
    // `AiaoRxMissingPluginError` 等实例错误并列；叫 `WorkingTree*` 等于宣称只读实例是工作树能力的一部分。
    'AiaoRxReadOnlyError',
    // US-035 本地库与身份的绑定（`AiaoRxOptions.identity`）。身份是实例层的属性，与同族的
    // `AiaoRxReadOnlyError` 等并列；叫 `Commit*` / `WorkingTree*` 等于宣称本地库绑定身份是提交能力的一部分。
    // 只登记应用必须用到的五个：声明身份的类型、未登录的身份值、按身份算库名（现行与 0.0.29 各一个，后者只用来
    // 找到那个版本建的库）、身份对不上时抛的错。
    // 键的算法、水位行名与两处核对是核心与同步插件之间的内部约定，不进公开面。
    'AiaoRxIdentity',
    'RX_ANONYMOUS_SUBJECT',
    'getAiaoRxIdentityDatabaseName',
    'getLegacyAiaoRxIdentityDatabaseName',
    'AiaoRxIdentityMismatchError',
    // US-226 待推数的计数口径：同一事务的变更算一条记录，不在事务里的各算一条。数的是核心的变更日志
    // （`transactionId` 是 `AiaoRxChange` 的核心列），分组计数走适配器契约的 `count({ groupBy })`。
    // 历史插件的 `pushableCount$` 与同步插件的仓库状态共用它，各数一套就会对不上。它是同步契约，
    // 与工作树、提交能力都无关，叫 `Commit*` / `WorkingTree*` 等于宣称待推计数是提交能力的一部分。
    // `AiaoRxChangeCounter` / `AiaoRxChangeWhere` 是它的入参形状，理由与 `EntityMutationsOptions` 同族：
    // 包外要给它们起名，不导出就只能写 `Parameters<typeof countAiaoRxChangeRecords>[0]` 或照抄一份结构。
    'countAiaoRxChangeRecords',
    'AiaoRxChangeCounter',
    'AiaoRxChangeWhere',
    // US-228 多对多关联行的确定性 id。`junctionEntityId` 是关系缓存新建关联行、本地适配器与测试核对行 id、
    // 服务端写关联行时共用的同一个公式；`JUNCTION_ID_NAMESPACE` 是它的协议常量，`JunctionName` /
    // `JunctionEndpointKey` 是入参形状。`JunctionEndpointsLookup` 是 `createEntitySyncResolver` 第三个参数的形状
    // （中间表的同步跟随两端），与上面 US-026 的解析器同族。它们是实体关系与同步配置的契约，与工作树、
    // 提交能力都无关，叫 `Commit*` / `WorkingTree*` 等于宣称多对多关联是提交能力的一部分。
    'junctionEntityId',
    'JUNCTION_ID_NAMESPACE',
    'JunctionName',
    'JunctionEndpointKey',
    'JunctionEndpointsLookup',
    // US-038 外键成环的推送。`RemoteMergeOptions` 是远端 `mergeChanges` 第四个参数的形状，`RemoteDeferredForeignKey`
    // 是其中「先写空、再补写」的外键；与同族的 `RemoteMergeResult` / `RemoteChangeResult` 一样是远端适配器契约，
    // 第三方远端适配器实现它时必须能命名。它们与工作树、提交能力都无关，叫 `Commit*` / `WorkingTree*` 只会是个谎。
    'RemoteMergeOptions',
    'RemoteDeferredForeignKey',
    // US-029 按作用域的成员写权限。`EntityMetadataOptions.access` 的声明类型与规则形式 `{ requires }` 是调用方写声明时
    // 必须能命名的；读取作用域与规则的三个函数给界面派生与开发者工具用；规则违规的形状与判别函数让调用方按
    // 违规清单分支（与 US-027 的 `PermissionViolation` 同族）。`rx.grants` 的类型、快照的值与它的两个字面量联合、
    // 授权行的形状是应用设入与订阅时必须能命名的；`AiaoRxGrantState` 与核心另外四张系统表一样公开。
    // 它们是实体声明与写入口的契约，与工作树、提交能力都无关，叫 `Commit*` / `WorkingTree*` 等于宣称成员权限是提交能力的一部分。
    'EntityAccessOptions',
    'EntityAccessScope',
    'EntityAccessScopeOptions',
    'EntityOperationRule',
    'getEntityAccessScope',
    'getEntityPermissionRule',
    'isEntityOperationRule',
    'isPermissionRuleViolation',
    'PermissionRuleViolation',
    'PermissionRuleViolationReason',
    'AiaoRxGrant',
    'AiaoRxGrants',
    'AiaoRxGrantSnapshot',
    'AiaoRxGrantSource',
    'AiaoRxGrantState',
    'AiaoRxGrantStatus',
    // US-039 整库一个作用域（`AiaoRxOptions.access` 与实体的 `access: { scope: 'database' }`）。`AiaoRxAccessOptions` 是实例选项的
    // 类型，与同族的 `AiaoRxIdentity` 一样是声明实例时必须能命名的；`EntityAccessScope` 改成按 `kind` 区分的联合之后，
    // `EntityPropertyAccessScope` / `EntityDatabaseAccessScope` 是它的两支，界面派生与开发者工具按 `kind` 收窄时要能命名；
    // `EntityMetadataValidationInstance` 是 `validateEntityMetadata` 第五个参数的形状，理由与 `EntityMutationsOptions` 同族。
    // 它们是实体声明与写入口的契约，与工作树、提交能力都无关，叫 `Commit*` / `WorkingTree*` 等于宣称成员权限是提交能力的一部分。
    'EntityDatabaseAccessScope',
    'EntityMetadataValidationInstance',
    'EntityPropertyAccessScope',
    'AiaoRxAccessOptions',
    // 实体写入撞上唯一约束时，本地适配器把原生错误归一成它，`rx-model` 的实体详情据此把冲突落到对应字段上。
    // 与同族的 `AiaoRxCheckViolationError` / `AiaoRxExclusionViolationError` 并列，是写入口的约束错误；
    // 叫 `Commit*` / `WorkingTree*` 等于宣称唯一约束是提交能力的一部分。
    'AiaoRxUniqueViolationError',
    // US-105 唯一冲突归一的两半：`uniqueConstraintsOf` 从元数据列出实体的唯一约束，`toEntityUniqueViolationError` 用适配器
    // 给的比对找出被违反的那条；`EntityUniqueConstraint` / `UniqueConstraintKind` 是清单项的形状，适配器按 `kind` 拼物理索引名。
    // SQLite 与 PGlite 适配器共用它，各列一份清单就会对同一条约束给出两种字段。理由与上面的错误类同族：它们是实体声明与
    // 写入口的契约，叫 `Commit*` / `WorkingTree*` 等于宣称唯一约束是提交能力的一部分。
    'uniqueConstraintsOf',
    'toEntityUniqueViolationError',
    'EntityUniqueConstraint',
    'UniqueConstraintKind',
    // 唯一值换手：切换分支、合并、撤销重做、导入恢复与拉取重放一批时，几条记录之间交接同一个唯一值。`orderUniqueWrites`
    // 从元数据与库里现在的值排次序，排不开或下级会被级联带歪的，交回 `VerifiedWritePlan`，由适配器给的 `UniqueWriteTarget`
    // 边写边核对；`mergeRowChanges` 把经过的临时值从变更日志里并掉。SQLite 与 PGlite 适配器共用它们，各写一份就会对同一批
    // 写出两种结果，所以住在核心、适配器必须能命名。`AiaoRxUniqueHandoverError` 是排不开时调用方接的错误，与
    // `AiaoRxUniqueViolationError` 并列。它们是重放写入的契约，不只工作树用；叫 `Commit*` / `WorkingTree*` 等于宣称
    // 切分支与拉取的写入次序是提交能力的一部分。
    // 前十个随换手的头两次改动进的基线，当时漏了登记，这里补上。
    'CurrentRowsReader',
    'LiftedUniqueConstraint',
    'opaqueUniqueIndexesOf',
    'orderUniqueWrites',
    'AiaoRxUniqueHandoverError',
    'uniqueWriteFieldsOf',
    'UniqueWritePlan',
    'UniqueWriteRowPatch',
    'UniqueWriteStep',
    'writesUpdatesBeforeInserts',
    'LoggedRowChange',
    'MergedRowChanges',
    'mergeRowChanges',
    'UniqueWriteTarget',
    'VerifiedWritePlan',
    // ADMIN-US-288 主干单分区批读（Storefront 同步优化计划 P5，`bucketExchange`）。同步插件的 `prefetchBuckets`
    // 一次合并多仓首页的读取请求，Supabase 远端适配器的 `readBucketPages` 用一次 `rx_sync_exchange` 交出各仓首页；
    // 两者互不依赖，请求、逐仓页（快照 / 增量 / 撤权 / 单仓错误）与「远端身份不匹配」的结果形状只能住在核心——
    // 各写一份就是两种「同一页」的口径。与同族的 `RemoteMergeOptions` / `RemoteChangeResult` 一样是远端适配器契约，
    // 第三方远端适配器实现它时必须能命名。它们与工作树、提交能力都无关，叫 `Commit*` / `WorkingTree*` 只会是个谎。
    'BucketReadPage',
    'BucketReadRequest',
    'BucketReadResult',
    // US-042 从此设备移除此账户数据：按身份移除本机的全部库。它编排的是本地库与身份的绑定（US-035 的
    // `AiaoRxIdentity` / `getAiaoRxIdentityDatabaseName` 同族）、各标签页的连接释放与适配器契约里的 `dropStorage()`，
    // 应用调用、按结果分支（`removed` / `pending` / `blocked`）与给选项起名时必须能命名这几个符号。
    // 与工作树、提交能力都无关，叫 `Commit*` / `WorkingTree*` 等于宣称移除本机数据是提交能力的一部分。
    // `AiaoRxStorageState` 是适配器契约 `inspectStorage()`（US-243）的返回形状，与 `dropStorage()` 同属本机存储的可选能力，
    // 第三方本地适配器实现它时必须能命名；理由同上。
    'removeAiaoRxIdentityData',
    'AiaoRxIdentityDataRemoval',
    'AiaoRxIdentityDataRemovalOptions',
    'AiaoRxPendingDatabase',
    'AiaoRxStorageState',
    // 拉到的改动与本机没推的合成一行之后，同步插件要在写库之前判它落不落得下：满不满足检查规则、占的唯一值别的行有没有、
    // 与别的行撞不撞区间排他。判错一次，整批拉取就撞上约束回滚，所以口径只能有一份：条件唯一索引的 `where`、
    // 写入排序比的唯一值与区间端点，核心早就这样算。它们说的是实体声明的约束，理由与上面的 `uniqueConstraintsOf` 同族，
    // 叫 `Commit*` / `WorkingTree*` 等于宣称约束是提交能力的一部分。
    'matchCheckRuleGroup',
    'uniqueKeyOf',
    'breaksExclusion',
    // 拉取往本机日志补记的一条算在哪个位置：同步插件写，历史插件切换、对比、合并分支时读。和 `LOCAL_ONLY_REMOTE_ID` 一样
    // 是变更日志自己的记法，与提交能力无关；写和读各存一份口径，对不上就会把一直都在的行当成刚建的删掉。
    'changePositionOf',
    'RESTATED_LOCAL_ID',
    // US-045 旧库自动补列。`MigrationExecutor` / `MigrationColumn` 是应用写迁移时 `up()` 收到的句柄与
    // `addColumn` 的列定义，`AiaoRxColumnDrift*` 是应用接住补不了的列时要读的错误，都要能命名。
    // 其余是判定原语：哪些列能补、缺列与多列怎么报、一次升级里迁移动过哪些表与列（`MigrationSchemaLog`）、
    // 复合外键引用着的旧列上缺的唯一索引能不能补（`planReferencedIndexes`）、
    // 建索引时名字还被旧的占着怎么让开、旧数据满不满足（`planIndexRebuild`、`assertUniqueValues`）、
    // 迁移删列时跟着没了的索引有哪些（`lostIndexes`）、应用自己的哪些触发器与视图要先让开（`mentionsIdentifier`）、
    // 重放旧的新增记录时缺值填什么（列上自己的默认值什么时候要读、怎么按表交接）、默认值算不算当前时刻、当前时刻存成什么。
    // SQLite 系与 PGlite 的适配器、工作树插件的导入核对都要用同一份，各写一份就是两种「这一列能补」。
    // 它们与工作树、提交能力都无关，叫 `Commit*` / `WorkingTree*` 只会是个谎。逐名登记，不放宽成前缀。
    'appObjectsReason',
    'assertEntityColumns',
    'assertIndexesReplaceable',
    'assertUniqueValues',
    'canRebuildIndex',
    'changesTableStructure',
    'ColumnDefaults',
    'columnDefaultsKey',
    'ColumnDriftStatements',
    'CountDuplicates',
    'currentTimestampValue',
    'DanglingReferences',
    'declaredColumnNames',
    'EntityColumnDefaults',
    'EntityTableColumns',
    'fillReplayedValues',
    'hasUniqueValues',
    'isCurrentTimestampDefault',
    'lacksColumnValues',
    'lostIndexes',
    'mentionsIdentifier',
    'MigrationColumn',
    'migrationColumnDefault',
    'migrationColumnProperty',
    'MigrationExecutor',
    'MigrationSchemaLog',
    'NO_COLUMN_DEFAULTS',
    'plainIndexesUsing',
    'planIndexRebuild',
    'planReferencedIndexes',
    'RebuildableIndex',
    'RebuiltIndexes',
    'referencedColumnReason',
    'ReferencedColumns',
    'referencedColumnsOf',
    'ReferencedIndexBuild',
    'ReferencedIndexDeclaration',
    'ReferencedIndexPlan',
    'ReferencedIndexReader',
    'ReferencedKey',
    'referencedKeyOf',
    'replayedMissingValue',
    'resolveSchemaEntities',
    'sameColumns',
    'SchemaEntities',
    'StoredIndex',
    'StoredNames',
    'undroppableColumnError',
    'UnindexedReason',
    'UnindexedReference',
    'AiaoRxColumnDrift',
    'AiaoRxColumnDriftColumn',
    'AiaoRxColumnDriftError',
    'AiaoRxColumnDriftReason'
  ],
  /** 全部包都不许有的新前缀 */
  bannedPrefixes: ['Index', 'Workspace'],
  /** 全部包都不许有的名字：复用旧选项类型、复活 staging 词汇 */
  bannedNames: ['SwitchBranchOptions', 'stagedChange', 'unstageChange', 'stagedCount'],
  /**
   * 本特性之前就在基线里的那几个，逐名放行。
   *
   * 少了这份名单，门禁从第一次运行起就是红的——而一条恒红的门禁与没有门禁是同一件事。
   * 名单是封闭的：这里不接受新增。
   */
  grandfathered: {
    rx: ['SwitchBranchOptions'],
    'rx-plugin-workspace': ['WorkspaceCacheEntry', 'WorkspaceCacheId', 'WorkspaceCorruptedEntry', 'WorkspaceFlushError']
  }
};

/**
 * 按 `contracts/core-api.md` §0 判一个包的导出命名。
 *
 * @param {{ pkg: string, currentNames: readonly string[], addedNames: readonly string[] }} input
 *   `currentNames` 是该包当前全部入口的导出名（去重后），`addedNames` 是相对基线新增的那些。
 * @returns {string[]} 违规说明，每条一个名字；合规时为空数组
 */
export function auditNaming({ pkg, currentNames, addedNames }) {
  const grandfathered = new Set(NAMING.grandfathered[pkg] ?? []);
  const problems = [];

  if (pkg === NAMING.corePackage) {
    for (const name of addedNames) {
      if (NAMING.corePrefixes.some(prefix => name.startsWith(prefix))) continue;
      if (NAMING.corePrefixExceptions.includes(name)) continue;
      problems.push(`核心新增导出 ${name} 不是 ${NAMING.corePrefixes.map(p => `${p}*`).join(' / ')} 前缀`);
    }
  }

  for (const name of new Set(currentNames)) {
    if (grandfathered.has(name)) continue;
    const prefix = NAMING.bannedPrefixes.find(candidate => name.startsWith(candidate));
    if (prefix !== undefined) problems.push(`${name} 用了禁用前缀 ${prefix}*`);
    else if (NAMING.bannedNames.includes(name)) problems.push(`${name} 是禁用名（旧选项类型 / staging 词汇）`);
  }

  return problems;
}

/** CLI 主流程：枚举包 → 提取表面 → 与基线比对（或重写基线）。 */
function main() {
  const packages = listPublicPackages();
  if (mode === 'update' && !existsSync(baselineDir)) mkdirSync(baselineDir, { recursive: true });

  // —— 第一遍：枚举入口并解析源文件位置 ——
  // 入口清单错了，基线内容就是错的，因此两种模式下都先拦住：`--update` 若带着「解析不了的
  // 入口」继续写基线，等于把一个入口静默从快照里删掉。
  const scanPlan = new Map();
  const planProblems = [];
  for (const pkg of packages) {
    const { entries, skippedAssets, problems } = resolveScanEntries(
      join(packagesDir, pkg),
      ASSET_SUBPATHS.get(pkg) ?? []
    );
    scanPlan.set(pkg, { entries, skippedAssets });
    for (const problem of problems) planProblems.push(`${pkg} ${problem}`);
  }
  for (const problem of auditAssetWhitelistScope(packages, ASSET_SUBPATHS)) planProblems.push(problem);

  if (planProblems.length > 0) {
    console.log('❌ `exports` 入口与源入口声明不一致：');
    for (const problem of planProblems) console.log(`   ${problem}`);
    console.log('   → 有导出表面的子路径请在 package.json 的 exports 里补 `@aiao/source` 指向 .ts 源文件；');
    console.log('     无导出表面的资产入口请登记进 api-surface.mjs 的 ASSET_SUBPATHS。');
    process.exit(1);
  }

  let naming = 0; // 命名违规（SC-014 / core-api.md §0）—— 改名，不是更新基线
  let breaking = 0; // 入口移除 / 符号 removed / 种类 changed —— 需迁移说明
  let drift = 0; // 仅新增入口或新增符号 —— 更新基线即可
  let errors = 0; // 解析失败 / 缺基线
  let updated = 0;
  let scannedEntries = 0;
  let skippedAssetEntries = 0;

  for (const pkg of packages) {
    const { entries, skippedAssets } = scanPlan.get(pkg);
    const srcDir = join(packagesDir, pkg, 'src');
    skippedAssetEntries += skippedAssets.length;
    for (const subpath of skippedAssets) {
      console.log(`⏭️  ${pkg}${subpath.slice(1)}: 资产入口，无导出表面（内容由供应链审计守护）`);
    }

    const current = {};
    let failed = false;
    for (const { subpath, sourceFile } of entries) {
      try {
        current[subpath] = extractExports(sourceFile, srcDir);
      } catch (error) {
        console.log(`❌ ${pkg} ${subpath}: 解析失败（${relative(root, sourceFile)}）— ${error.message}`);
        failed = true;
        break;
      }
    }
    if (failed) {
      errors++;
      continue;
    }
    scannedEntries += entries.length;
    const symbolCount = Object.values(current).reduce((sum, list) => sum + list.length, 0);

    if (mode === 'update') {
      writeFileSync(baselinePath(pkg), serialize(current));
      console.log(`📝 ${pkg}: 基线已更新（${entries.length} 个入口 / ${symbolCount} 个导出）`);
      updated++;
      continue;
    }

    let baseline;
    try {
      baseline = loadBaseline(pkg);
    } catch (error) {
      console.log(`❌ ${pkg}: ${error.message}`);
      errors++;
      continue;
    }
    if (!baseline) {
      console.log(`⚠️  ${pkg}: 无基线文件，请先运行 --update`);
      errors++;
      continue;
    }

    const { removedEntries, addedEntries, perEntry } = diffEntries(baseline, current);
    // 命名门禁独立于「破坏性 / 漂移」那条轴：一个名字既可以只是新增（漂移）又同时犯规，
    // 而两者的处置相反——漂移跑 `--update` 就完了，犯规必须改名。合成一条的话，`--update`
    // 会把犯规的名字直接写进基线，从此再也不红。
    const namingProblems = auditNaming({
      pkg,
      currentNames: Object.values(current).flatMap(list => list.map(e => e.name)),
      addedNames: perEntry
        .flatMap(d => d.added)
        .concat(addedEntries.flatMap(subpath => current[subpath].map(e => e.name)))
    });
    if (namingProblems.length > 0) {
      naming++;
      console.log(`❌ ${pkg}: 命名违规（core-api.md §0）`);
      for (const problem of namingProblems) console.log(`   ${problem}`);
    }
    const hasBreaking = removedEntries.length > 0 || perEntry.some(d => d.removed.length > 0 || d.changed.length > 0);
    const hasDrift = addedEntries.length > 0 || perEntry.some(d => d.added.length > 0);

    if (!hasBreaking && !hasDrift) {
      console.log(`✅ ${pkg}: 表面无变化（${entries.length} 个入口 / ${symbolCount} 个导出）`);
      continue;
    }

    if (hasBreaking) {
      breaking++;
      console.log(`❌ ${pkg}: 破坏性 API 变化`);
    } else {
      drift++;
      console.log(`🟡 ${pkg}: 仅新增入口 / 导出（基线漂移）`);
    }
    if (removedEntries.length > 0) console.log(`   入口移除（破坏性）：${removedEntries.join(', ')}`);
    if (addedEntries.length > 0) console.log(`   入口新增：${addedEntries.join(', ')}`);
    for (const { subpath, removed, added, changed } of perEntry) {
      if (removed.length > 0) console.log(`   ${subpath} 移除（破坏性）：${removed.join(', ')}`);
      if (changed.length > 0) console.log(`   ${subpath} 种类变化（破坏性）：${changed.join(', ')}`);
      if (added.length > 0) console.log(`   ${subpath} 新增：${added.join(', ')}`);
    }
  }

  if (mode === 'update') {
    if (errors > 0) {
      console.log(`\n❌ ${errors} 个包解析失败，基线未完整重写。`);
      process.exit(1);
    }
    console.log(`\n✅ 已更新 ${updated} 个包的 API 基线（共 ${scannedEntries} 个入口）。`);
    process.exit(0);
  }

  if (naming + breaking + drift + errors > 0) {
    console.log('');
    if (errors > 0) console.log(`📋 ${errors} 处解析失败 / 缺少基线文件 / 基线格式过期，请先排查 / 运行 --update。`);
    if (naming > 0) {
      console.log(
        `📋 ${naming} 个包存在命名违规（SC-014 / contracts/core-api.md §0）：` +
          `**改名**，不要跑 \`--update\`——更新基线只会把这个名字变成既成事实。`
      );
    }
    if (breaking > 0) {
      console.log(
        `📋 ${breaking} 个包存在破坏性变化（入口或符号移除 / 种类变化）：更新基线之外，` +
          `还需在 PR 中提供迁移说明（breaking note）。`
      );
    }
    if (drift > 0) {
      console.log(
        `📋 ${drift} 个包仅新增入口 / 导出：运行 \`node scripts/audit/api-surface.mjs --update\` 同步基线即可。`
      );
    }
    process.exit(1);
  }

  console.log(
    `\n✅ 全部 ${packages.length} 个公开包、${scannedEntries} 个公开入口的 API 表面与基线一致、命名合规` +
      `（另跳过 ${skippedAssetEntries} 个无导出表面的资产入口）。`
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
