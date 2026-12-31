/**
 * 源码与文档的核对函数，子入口 `@aiao/rx-collaboration/testing/source`：协作包核对自己的源码与文档，使用协作包的应用拿同一组函数核对
 * 应用自己的（功能权限的入口与绕过界面负例 ADMIN-US-242、权限组合 ADMIN-US-241、停用说法 ADMIN-US-228、安装入口 ADMIN-US-281；应用自己的
 * 页面还有漏翻译的文案、文字的对比度、站内链接与命令的去向；应用自己的用例文件里声明了哪些用例）。
 * 只在 Node 的单测与核对脚本里用。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { retiredTermsZh } from './glossary.js';
import { permissions } from './model.js';
import type { SpaceFeature } from './space-features.js';

export { declaredCases } from './declared-cases.testing.js';
export type { DeclaredCases } from './declared-cases.testing.js';

/** 一份源码：相对路径与内容。 */
export interface Source {
  readonly path: string;
  readonly text: string;
}

/** 一个目录下的非测试源码（`.ts`、`.tsx`、`.vue`，不含 `*.spec.*` 与 `*.testing.ts`）。 */
export function sourcesIn(root: string, prefix: string): Source[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(path => /\.(ts|tsx|vue)$/.test(path) && !/\.spec\.|\.testing\.ts$|\.d\.ts$/.test(path))
    .sort()
    .map(path => ({ path: `${prefix}${path}`, text: readFileSync(`${root}${path}`, 'utf8') }));
}

/**
 * 登记完整性（AC#7）：表里每一行登记的入口标识都在源码里（作为 testid 或菜单标识的字面量），改了入口没改表就失败。
 *
 * @returns 找不到的入口，形如「功能键: 入口标识」
 */
export function missingEntries(features: readonly SpaceFeature[], sources: readonly Source[]): string[] {
  return features.flatMap(feature =>
    feature.entries
      .filter(id => !sources.some(source => source.text.includes(`'${id}'`) || source.text.includes(`"${id}"`)))
      .map(id => `${feature.key}: ${id}`)
  );
}

// 本文件核对的是应用交来的源码与文档，长短不由这里定：正则不写会反复回溯的形状（相邻的 `\s*`、找不到收尾时从每个开头各扫一遍）。
/** 按 id 找成员列表里的一行：`members.find(m => m.id === …)`（可跨行），第 2 组是比较的对象。 */
const memberListRead = /members\s*\.find\(\s*(?:\(\s*)?(\w+)\s*(?:\)\s*)?=>\s*\1\.id\s*===\s*([\w.?!]+)\s*\)/g;
/** 比较的对象是当前用户的 id（`…user….id`）：读的是自己那一行的权限。 */
const isOwnId = (value: string) => value.endsWith('.id') && value.slice(0, -'.id'.length).includes('user');
/** 绕过功能权限表、直接按单项权限决定入口：`.can('edit')`、`permits('merge')`、`has('review')`。 */
const directCheck = /(?:\.can|\bpermits|\bhas)\(\s*'(?:read|edit|comment|review|merge|manage)'\s*\)/g;

/** 一处按个数豁免的读成员列表：不是入口显隐，写明理由。 */
export interface MemberListExemption {
  readonly file: string;
  readonly count: number;
  readonly reason: string;
}

/** 一处匹配所在的行号（从 1 起）。 */
const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length;

/**
 * 源码扫描（AC#7）：工作台内没有入口再读成员列表判定权限，也没有入口绕过功能权限表直接看单项权限。
 *
 * @returns 违规位置，形如「文件:行 说明」
 */
export function permissionScan(sources: readonly Source[], exemptions: readonly MemberListExemption[] = []): string[] {
  return sources.flatMap(({ path, text }) => {
    const reads = [...text.matchAll(memberListRead)].filter(match => isOwnId(match[2]));
    const allowed = exemptions.find(item => item.file === path)?.count ?? 0;
    const overReads = reads.length > allowed ? reads.slice(allowed) : [];
    return [
      ...overReads.map(match => `${path}:${lineOf(text, match.index)} 读成员列表判定权限，改为按功能判定（feature）`),
      ...[...text.matchAll(directCheck)].map(
        match => `${path}:${lineOf(text, match.index)} 入口直接判定单项权限 ${match[0]}，没有经功能权限表`
      )
    ];
  });
}

/**
 * 绕过界面负例的登记（AC#5、AC#7）：表里隐藏或停用的每一行的每条命令，都要在全栈用例的探针表里有一项。
 *
 * @returns 缺负例的位置，形如「功能键 › 命令」
 */
export function missingBypass(features: readonly SpaceFeature[], spec: string): string[] {
  const probed = new Set([...spec.matchAll(/^[^\S\n]*'([a-z-]+ › [a-z_]+)':/gm)].map(match => match[1]));
  return features
    .filter(feature => feature.denied.kind !== 'workbench')
    .flatMap(feature => feature.commands.map(command => `${feature.key} › ${command}`))
    .filter(key => !probed.has(key));
}

/**
 * 一个源文件里由权限名组成的数组字面量所在的行号（元素全是权限名、至少一个；展开已有常量 `[...rolePresets.admin]` 不算）。
 * 属性 `commands` 的值不算：功能权限表在那里列服务端命令名，`review`、`merge` 两条命令与权限同名，不是权限组合。
 */
export function permissionArrays(file: string, source: string): number[] {
  const kind =
    /\.tsx$/.test(file) ? ts.ScriptKind.TSX
    : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS
    : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const names: readonly string[] = permissions;
  const isName = (node: ts.Expression) =>
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && names.includes(node.text);
  const isCommandList = (node: ts.ArrayLiteralExpression) =>
    ts.isPropertyAssignment(node.parent) &&
    node.parent.initializer === node &&
    node.parent.name.getText(sourceFile) === 'commands';
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isArrayLiteralExpression(node) &&
      node.elements.length > 0 &&
      node.elements.every(isName) &&
      !isCommandList(node)
    )
      lines.push(sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return lines;
}

/** 一处允许的带插值汉字模板：不会显示在界面上，写明理由，只对指定文件的原文生效。 */
export interface InterpolatedExemption {
  readonly file: string;
  readonly source: string;
  readonly reason: string;
}

const han = /\p{Script=Han}/u;
const isText = (node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
const isTx = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'tx';

/**
 * 一个源文件里漏翻译的文案：含汉字的字面量必须是词条表的键；带插值的汉字模板无法作键；`tx` 的占位符取值不会再被翻译，其中直接出现的
 * 汉字字面量必须先包一层 `tx`。
 *
 * @param file - 报告里显示的路径
 * @param source - 源码
 * @param catalog - 词条表：中文原文到英文
 * @param exemptions - 允许的带插值模板
 * @returns 违规位置，形如「文件:行 说明」
 */
export function untranslatedTexts(
  file: string,
  source: string,
  catalog: Readonly<Record<string, string>>,
  exemptions: readonly InterpolatedExemption[] = []
): string[] {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const problems: string[] = [];
  const report = (node: ts.Node, message: string) => {
    const line = parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1;
    problems.push(`${file}:${line} ${message}`);
  };
  const untranslatedValues = (node: ts.Node): void => {
    if (isTx(node)) return;
    if (isText(node) && han.test(node.text))
      report(node, `占位符取值里的汉字字面量没有先经 tx 翻译：${JSON.stringify(node.text)}`);
    ts.forEachChild(node, untranslatedValues);
  };
  const visit = (node: ts.Node): void => {
    if (isText(node) && han.test(node.text)) {
      if (!Object.hasOwn(catalog, node.text)) report(node, `缺少英文词条：${JSON.stringify(node.text)}`);
    } else if (ts.isTemplateExpression(node)) {
      const text = [node.head.text, ...node.templateSpans.map(span => span.literal.text)].join('');
      const code = node.getText(parsed);
      const allowed = exemptions.some(item => item.file === file && item.source === code);
      if (han.test(text) && !allowed) report(node, `带插值的汉字模板字符串无法作词条键：${code}`);
    } else if (isTx(node) && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
      ts.forEachChild(node.arguments[1], untranslatedValues);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return problems;
}

/** 语气色：浅色主题里它们在白底上的对比度只有 1.8～2.9，不到 WCAG AA 的 4.5:1，只能给不读出来的装饰图标。 */
const toneText = /(?<![\w:-])text-(?:warning|info|success|error)(?:\/\d+)?(?![\w-])/;
/** 比 70% 更淡的正文色：emerald、retro、nord 主题里不到 4.5:1。 */
const faintText = /(?<![\w:-])text-base-content\/(?:[1-6]\d|\d)(?!\d)/;
/** 语气底色配套的前景色：只在同一种实心底色上够对比，离开它（没有底色，或底色带透明度）在深色主题里看不清。 */
const pairedText = /(?<![\w:-])text-(warning|info|success|error)-content(?![\w-])/;
/** daisyUI 的浅底样式默认拿语气色写字，要一并写上正文色。 */
const softStyle = /(?<![\w-])(?:badge|alert)-soft(?![\w-])/;
/**
 * 主色写字（含悬停时变主色与 daisyUI 的 `link-*`；掺了主色的混色另查）：cupcake、emerald、retro 等主题的主色在自己的底色上只有 1.2～3.4，
 * 用户还能在外观设置里把主色改成任意颜色。
 */
const primaryText =
  /(?<![\w-])(?:text-primary|link-(?:primary|secondary|accent|neutral|info|success|warning|error))(?![\w-])/;
/** 混色写字，第 1 组是混色的写法。 */
const mixedText = /(?<![\w-])text-\[color-mix\(([^\]]*)/g;
/** daisyUI 菜单的标题行默认是 40% 的正文色（light 主题里 2.5），要一并写上够深的正文色。 */
const menuTitle = /(?<![\w-])menu-title(?![\w-])/;

/** 一段类名写的文字对比度不够的原因；够时没有。 */
function contrastProblem(classes: string): string | null {
  if (toneText.test(classes)) return '语气色写字';
  if (faintText.test(classes)) return '正文色太淡';
  const mixes = [...classes.matchAll(mixedText)].map(match => match[1]);
  if (primaryText.test(classes) || mixes.some(mix => mix.includes('--color-primary'))) return '主色写字';
  const paired = pairedText.exec(classes)?.[1];
  if (paired && !new RegExp(`(?<![\\w-])(?:bg|badge|btn|alert)-${paired}(?![\\w/-])`).test(classes))
    return '前景色没有配套的底色';
  if (menuTitle.test(classes) && !/(?<![\w-])text-base-content(?![\w-])/.test(classes)) return '菜单标题太淡';
  if (softStyle.test(classes) && !/(?<![\w-])text-base-content(?![\w/-])/.test(classes)) return '浅底样式用语气色写字';
  return null;
}

/** 类名交给了谁：跨过条件表达式、模板串与括号，取外面那个调用的函数名；不在调用里（图标表里的一项）时没有。 */
function receiverOf(node: ts.Node): string | null {
  let at = node.parent;
  while (
    ts.isConditionalExpression(at) ||
    ts.isTemplateExpression(at) ||
    ts.isTemplateSpan(at) ||
    ts.isParenthesizedExpression(at)
  )
    at = at.parent;
  if (ts.isVariableDeclaration(at)) return at.name.getText();
  if (!ts.isCallExpression(at)) return null;
  return ts.isPropertyAccessExpression(at.expression) ? at.expression.name.text : at.expression.getText();
}

/** 图标是装饰（`icon()` 一律带 `aria-hidden`），`classList.remove` 是去掉颜色：这两处不算写字。 */
const notText = new Set(['icon', 'remove']);

/**
 * 一个源文件里文字对比度不够的地方：语气与主色只体现在图标、边框与底色上，文字保持正文颜色，不比 70% 更淡。
 *
 * @param file - 报告里显示的路径
 * @param source - 源码
 * @returns 违规位置，形如「文件:行 原因」
 */
export function contrastProblems(file: string, source: string): string[] {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    ts.forEachChild(node, visit);
    if (!ts.isStringLiteralLike(node) && !ts.isTemplateHead(node) && !ts.isTemplateMiddleOrTemplateTail(node)) return;
    const problem = contrastProblem(node.text);
    if (!problem) return;
    const receiver = receiverOf(node);
    if (receiver === null || notText.has(receiver)) return;
    found.push(`${file}:${parsed.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${problem}`);
  };
  visit(parsed);
  return found;
}

/**
 * 一个源文件里没有经 `siteHref()` 写的站内链接与没有经 `routerPath()` 读的地址路径：应用部署在子路径下时会打不开。
 *
 * @param file - 报告里显示的路径
 * @param source - 源码
 * @param allowed - 逐条列出的例外：整行原文（去掉首尾空白）
 * @returns 违规位置，形如「文件:行 原文」
 */
export function linkProblems(file: string, source: string, allowed: readonly string[] = []): string[] {
  return source.split('\n').flatMap((text, index) => {
    const line = text.trim();
    if (!/\.href = |setAttribute\('href'|location\.pathname/.test(line)) return [];
    return /siteHref\(|routerPath\(/.test(line) || allowed.includes(line) ? [] : [`${file}:${index + 1} ${line}`];
  });
}

/** 一份用例里跳过、待修或只跑一条的声明；用例里按条件跳过的 `test.skip(条件, …)` 不算。 */
export const disabledCase = /\b(?:test|describe)\.(?:fixme|only)\(|\b(?:test|describe)\.skip\(\s*['`]/;

/** 发协作命令与读回执的写法：只有 `CommandRoute` 能用，别处一律经控制器（ADMIN-US-290）。 */
export const commandCalls = {
  /** 用命令入口的客户端发命令 */
  send: /\bapi\s*\.\s*command\s*\(/,
  /** 读 Admin 的回执 */
  receipt: /\b(?:reader|reads)\s*\.\s*receipt\s*\(/,
  /** 自己拼命令入口的地址 */
  address: /\/commands[`'"]/
} as const;

/** 行首的围栏（三个以上反引号或波浪号，允许缩进，列表里的代码块也算）。 */
const fence = /^\s*(`{3,}|~{3,})/;

/**
 * 删掉一行里的行内代码：一串 n 个反引号到下一串恰好 n 个反引号为止；找不到收尾的反引号原样保留。
 *
 * @param line - 一行原文
 * @returns 去掉行内代码之后的文字
 */
function withoutInlineCode(line: string): string {
  let result = '';
  let rest = line;
  for (let open = /`+/.exec(rest); open; open = /`+/.exec(rest)) {
    const ticks = open[0];
    const after = rest.slice(open.index + ticks.length);
    const close = new RegExp(`(?<!\`)${ticks}(?!\`)`).exec(after);
    result += rest.slice(0, open.index) + (close ? '' : ticks);
    rest = close ? after.slice(close.index + ticks.length) : after;
  }
  return result + rest;
}

/**
 * 去掉每一段「开头…收尾」（含两端）之后剩下的各段文字；从某个开头起找不到收尾时，后面原样算作最后一段。
 *
 * @param text - 原文
 * @param open - 开头
 * @param close - 收尾
 * @returns 剩下的各段，至少一段
 */
function outside(text: string, open: string, close: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (let start = text.indexOf(open); start >= 0; start = text.indexOf(open, from)) {
    const end = text.indexOf(close, start + open.length);
    if (end < 0) break;
    parts.push(text.slice(from, start));
    from = end + close.length;
  }
  return [...parts, text.slice(from)];
}

/** 注释与标签换成空格。标签按注释隔开的每一段分别找，删掉注释后两侧不会拼成新标签。 */
const withoutMarkup = (line: string) =>
  outside(line, '<!--', '-->')
    .map(part => part.replace(/<\/?[A-Za-z][^<>]*>/g, ' '))
    .join(' ');

/**
 * 文档里给人读的文字：围栏代码块整块清空，行内代码与链接地址删掉，HTML 注释与标签换成空格（删掉的两侧不会拼成新词或新标签），
 * 代码标识因此不参与核对。
 * 行数不变，报出的行号与原文一致。
 *
 * @param text - 文档原文
 * @returns 每一行的正文
 */
function proseLines(text: string): string[] {
  let open: string | undefined;
  return text.split('\n').map(line => {
    const marker = fence.exec(line)?.[1];
    if (open) {
      const closes = marker?.[0] === open[0] && marker.length >= open.length;
      if (closes) open = undefined;
      return '';
    }
    if (marker) {
      open = marker;
      return '';
    }
    return outside(withoutMarkup(withoutInlineCode(line)), '](', ')').join(']');
  });
}

/**
 * 一份文档里含停用说法的行。
 *
 * @param path - 报告里显示的路径
 * @param text - 文档原文
 * @returns 每行一条：`路径:行号 「停用说法」 正文`
 */
export function documentProblems(path: string, text: string): string[] {
  return proseLines(text).flatMap((line, index) => {
    const retired = [...new Set(retiredTermsZh(line).map(hit => hit.retired))];
    return retired.length ? [`${path}:${index + 1} 「${retired.join('」「')}」 ${line.trim()}`] : [];
  });
}

/** 一条具名导入，第 1 组是花括号里的名字。 */
const namedImport = /import\s*\{([^{}]*)\}\s*from/g;
const importsMigrations = (text: string) =>
  [...text.matchAll(namedImport)].some(([, names]) => /\bapplyMigrations\b/.test(names));

const bypasses: readonly [string, (text: string) => boolean][] = [
  ['导入 applyMigrations', importsMigrations],
  ['调用 applyMigrations', text => /\.applyMigrations\s*\(/.test(text)],
  ['旧的 migrate 目标', text => /(admin|rx)-collaboration:migrate\b/.test(text)],
  ['旧的 bootstrap --migrate', text => /bootstrap\.js['"]?(?:\s*,)?\s*['"]?--migrate\b/.test(text)],
  ['平台的整套初始化脚本 init-db.sh', text => text.includes('init-db.sh')],
  ['平台的测试夹具 03-business-tables.sql', text => text.includes('03-business-tables.sql')]
];
const sourceFile = /\.(ts|mts|mjs|js|sh)$/;

/** 功能权限表里由应用自己的外壳渲染、不在协作包源码里的入口标识（侧栏的实体菜单项）：应用要自己核对它在。 */
export const appRenderedEntries: readonly string[] = ['space-entity-nav-link'];

/** 逐个文件找绕过安装清单的入口，返回「文件：原因」。 */
export function findBypasses(root: string, directories: readonly string[], allow: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const walk = (relative: string) => {
    const absolute = path.join(root, relative);
    for (const name of readdirSync(absolute)) {
      if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
      const child = path.posix.join(relative, name);
      if (statSync(path.join(root, child)).isDirectory()) walk(child);
      else if (sourceFile.test(name) && !allow.has(child)) {
        const text = readFileSync(path.join(root, child), 'utf8');
        for (const [reason, bypassed] of bypasses) if (bypassed(text)) found.push(`${child}：${reason}`);
      }
    }
  };
  for (const directory of directories) walk(directory);
  return found;
}

/** 一份 Tailwind 入口里启用的 daisyUI 主题，以及对主题色值的覆盖（色名不带 `--color-`）。 */
export interface EnabledThemes {
  readonly names: readonly string[];
  readonly overrides: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

const themeHeader = /@plugin 'daisyui\/theme' \{\s*name: '([\w-]+)';/;
const colorName = /--color-([\w-]{1,64}):/;

/**
 * 以 `end` 收尾的每一段里，`pattern` 第一处匹配的第 1 组与它后面的文字；没有匹配、后面没有文字、最后没有收尾的一段都不算。
 *
 * @param text - 原文
 * @param end - 收尾
 * @param pattern - 开头，第 1 组是名字
 * @returns 每段一项：名字与后面的文字
 */
function headedParts(text: string, end: string, pattern: RegExp): (readonly [name: string, rest: string])[] {
  const parts = text.split(end).slice(0, -1);
  return parts.flatMap(part => {
    const match = pattern.exec(part);
    const rest = match ? part.slice(match.index + match[0].length) : '';
    return match && rest ? [[match[1], rest] as const] : [];
  });
}

/**
 * 读一份 Tailwind 入口（CSS 文本）启用的主题。
 *
 * @param css - 含 `@plugin 'daisyui/index.js'` 的样式入口
 * @returns 启用的主题与色值覆盖；没有启用主题时报错
 */
export function themesOf(css: string): EnabledThemes {
  const list = headedParts(css, ';', /(themes):/)[0];
  if (!list) throw new Error('这份样式没有启用 daisyUI 主题');
  const names = list[1].split(',').map(name => name.trim().split(' ')[0]);
  const overrides = Object.fromEntries(
    headedParts(css, '}', themeHeader).map(([name, body]) => [
      name,
      Object.fromEntries(headedParts(body, ';', colorName).map(([color, value]) => [color, value.trimStart()]))
    ])
  );
  return { names, overrides };
}

/** 协作界面核对过对比度的主题（`theme-contrast.spec.ts`）：应用启用的主题与覆盖值不能超出它。 */
export const testedThemes = (): EnabledThemes =>
  themesOf(readFileSync(new URL('../tests/fixtures/themes.css', import.meta.url), 'utf8'));
