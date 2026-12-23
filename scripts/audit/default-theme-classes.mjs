/**
 * scripts/audit/default-theme-classes.mjs
 *
 * 默认组件的「默认主题」对照：把三端绑定包（`packages/rx-model-{angular,react,vue}/src`）里默认组件模板
 * 与源码的类名、各包样式表与 Vue `<style>` 块、以及表格主题 `table-theme.ts`，同一个基准提交逐文件比较。
 * 类名按多重集比较（只换顺序、换行或挪动位置不算改动），样式表与表格主题按全文比较。
 * 没有差异时退出码为 0 并打印一行通过信息；有差异时逐文件列出增减的类名或改动的样式文件，退出码为 1。
 *
 * 用途：改动默认组件的逻辑时，证明默认外观（Tailwind / daisyUI 类名、组件样式与 VTable 主题）没有跟着变
 * （US-403 AC#14「默认主题保持兼容」的复验入口）。基准缺省取 `git merge-base main HEAD`，
 * 所以它是分支上的对照命令，不进 CI 门禁：合并后基准就是自身，比较没有意义。
 *
 * 用法：
 *   node scripts/audit/default-theme-classes.mjs [--base <提交>]
 *
 * 类名的取法（模板与源码各自的写法都认）：
 *   - 模板（Angular `.html`、Angular 内联 `template:`、Vue `<template>`）：静态 `class="…"`；
 *     `[class]` / `[ngClass]` / `:class` 绑定表达式里的字符串与对象键；`[class.xxx]` 的类名；
 *   - 源码（`.ts` / `.tsx` / Vue `<script>`）：JSX 的 `className` / `class` 属性、
 *     `class` / `className` / `panelClass` 等对象键与 Angular `host` 的 `'[class.xxx]'`、
 *     `cn()` / `clsx()` / `classNames()` / `cx()` 的参数里出现的字符串片段。
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

/** 三端绑定包的源码目录：默认组件（列表、详情、表单、表格、弹窗、查询构建器、控件）都在这里。 */
export const BINDING_SOURCE_DIRS = [
  'packages/rx-model-angular/src',
  'packages/rx-model-react/src',
  'packages/rx-model-vue/src'
];

/** 默认表格主题（把 daisyUI CSS 变量映射成 VTable 主题），按全文比较。 */
export const TABLE_THEME_FILE = 'packages/rx-model/src/entity-table/vtable/table-theme.ts';

/** 承载类名的对象键（Angular `host`、CDK 弹窗配置等）。 */
const CLASS_KEYS = new Set(['class', 'className', 'panelClass', 'backdropClass']);
/** 拼接类名的工具函数。 */
const CLASS_HELPERS = new Set(['cn', 'clsx', 'classNames', 'cx']);

/** 不参与比较的文件：用例与测试夹具不是默认外观。 */
const isComparedFile = file =>
  !file.includes('/__tests__/') && !/\.spec\.[cm]?[jt]sx?$/.test(file) && /\.(html|vue|tsx?|s?css)$/.test(file);

/** 把一段类名文本拆成类名（去掉空串）。 */
const splitTokens = text => text.split(/\s+/).filter(token => token.length > 0);

/** 绑定表达式里的类名：引号内的字符串，以及对象写法里没加引号的键（`{ active: cond }`）。 */
const tokensFromBinding = expression => {
  const tokens = [];
  for (const match of expression.matchAll(/(['"`])(.*?)\1/g)) tokens.push(...splitTokens(match[2]));
  for (const match of expression.matchAll(/[{,]\s*([A-Za-z_][\w-]*)\s*:/g)) tokens.push(match[1]);
  return tokens;
};

/**
 * 模板文本（Angular 模板、Vue `<template>`）里的类名。
 *
 * @param {string} html 模板文本
 * @returns {string[]} 类名（按出现顺序，可重复）
 */
export function classTokensFromTemplate(html) {
  const tokens = [];
  for (const match of html.matchAll(/(?<![\w:.[\]-])class\s*=\s*(["'])(.*?)\1/gs))
    tokens.push(...splitTokens(match[2]));
  for (const match of html.matchAll(/(?:\[class\]|\[ngClass\]|v-bind:class|(?<![\w-]):class)\s*=\s*"([^"]*)"/gs)) {
    tokens.push(...tokensFromBinding(match[1]));
  }
  for (const match of html.matchAll(/\[class\.([^\]=\s]+)\]/g)) tokens.push(match[1]);
  return tokens;
}

/** 节点子树里的字符串片段（字符串字面量、模板字符串的静态部分）。 */
const stringFragments = node => {
  const fragments = [];
  const visit = child => {
    const isFragment =
      ts.isStringLiteralLike(child) ||
      ts.isTemplateHead(child) ||
      ts.isTemplateMiddle(child) ||
      ts.isTemplateTail(child);
    if (isFragment) fragments.push(child.text);
    ts.forEachChild(child, visit);
  };
  visit(node);
  return fragments;
};

/** 对象键的文本（标识符或字符串键）。 */
const propertyKey = name => (ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined);

/** 源码里承载类名的节点贡献的类名（整棵子树一并取完）；不承载类名的节点为 `undefined`。 */
const tokensFromNode = node => {
  if (ts.isJsxAttribute(node) && ['className', 'class'].includes(node.name.getText()) && node.initializer) {
    return stringFragments(node.initializer).flatMap(splitTokens);
  }
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && CLASS_HELPERS.has(node.expression.text)) {
    return node.arguments.flatMap(argument => stringFragments(argument)).flatMap(splitTokens);
  }
  if (!ts.isPropertyAssignment(node)) return undefined;
  const key = propertyKey(node.name);
  if (key === 'template') return stringFragments(node.initializer).flatMap(classTokensFromTemplate);
  if (key?.startsWith('[class.')) return [key.slice('[class.'.length, -1)];
  return key !== undefined && CLASS_KEYS.has(key) ? stringFragments(node.initializer).flatMap(splitTokens) : undefined;
};

/**
 * 源码（`.ts` / `.tsx` / Vue `<script>`）里的类名。
 *
 * @param {string} source 源码文本
 * @param {boolean} jsx 是否按 TSX 解析
 * @returns {string[]} 类名（按出现顺序，可重复）
 */
export function classTokensFromSource(source, jsx) {
  const kind = jsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(jsx ? 'source.tsx' : 'source.ts', source, ts.ScriptTarget.Latest, true, kind);
  const tokens = [];
  const visit = node => {
    const found = tokensFromNode(node);
    if (found === undefined) ts.forEachChild(node, visit);
    else tokens.push(...found);
  };
  visit(file);
  return tokens;
}

/**
 * 脚本块与样式块：标签名不区分大小写；结束标签按 HTML 的写法认，标签名之后可以有空白与属性（`</script >`、
 * `</script\n>`、`</style foo="bar">`），只写 `</script>` 会把这样结尾的整块漏掉，块里的类名改了也报不出来。
 */
const SCRIPT_BLOCK = /<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi;
const STYLE_BLOCK = /<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi;

/** Vue 单文件组件按块切开：模板、脚本与样式。 */
const splitVue = text => {
  const template = text.match(/<template>([\s\S]*)<\/template>/)?.[1] ?? '';
  const scripts = [...text.matchAll(SCRIPT_BLOCK)].map(match => match[1]);
  const styles = [...text.matchAll(STYLE_BLOCK)].map(match => match[0]);
  return { template, scripts, styles };
};

/**
 * 一个文件的默认外观指纹：类名（排序后的多重集）与样式全文。
 *
 * @param {string} file 仓库相对路径（按扩展名决定取法）
 * @param {string} text 文件内容
 * @returns {{ classes: string[], styles: string }} 指纹
 */
export function themeFingerprint(file, text) {
  if (/\.s?css$/.test(file)) return { classes: [], styles: text };
  if (file.endsWith('.html')) return { classes: classTokensFromTemplate(text).sort(), styles: '' };
  if (file.endsWith('.vue')) {
    const { template, scripts, styles } = splitVue(text);
    const classes = [
      ...classTokensFromTemplate(template),
      ...scripts.flatMap(script => classTokensFromSource(script, false))
    ];
    return { classes: classes.sort(), styles: styles.join('\n') };
  }
  return { classes: classTokensFromSource(text, file.endsWith('.tsx')).sort(), styles: '' };
}

/** 多重集之差：`after` 比 `before` 多出的元素。 */
const multisetMinus = (after, before) => {
  const remaining = new Map();
  for (const token of before) remaining.set(token, (remaining.get(token) ?? 0) + 1);
  const extra = [];
  for (const token of after) {
    const count = remaining.get(token) ?? 0;
    if (count > 0) remaining.set(token, count - 1);
    else extra.push(token);
  }
  return extra;
};

/**
 * 比较一个文件在基准与当前的默认外观。
 *
 * @param {string} file 仓库相对路径
 * @param {string | undefined} before 基准内容（基准里没有该文件时为 `undefined`）
 * @param {string | undefined} after 当前内容（当前已删除时为 `undefined`）
 * @returns {string[]} 差异描述（没有差异时为空）
 */
export function compareThemeFile(file, before, after) {
  const base = themeFingerprint(file, before ?? '');
  const head = themeFingerprint(file, after ?? '');
  const problems = [];
  const added = multisetMinus(head.classes, base.classes);
  const removed = multisetMinus(base.classes, head.classes);
  if (added.length > 0) problems.push(`${file}：新增类名 ${added.join(' ')}`);
  if (removed.length > 0) problems.push(`${file}：去掉类名 ${removed.join(' ')}`);
  if (base.styles !== head.styles) problems.push(`${file}：样式有改动`);
  return problems;
}

/** 在仓库根执行 git，返回标准输出。 */
const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** 基准提交里的文件内容；基准里没有该文件时为 `undefined`。 */
const readAtBase = (root, base, file, baseFiles) =>
  baseFiles.has(file) ? git(root, ['show', `${base}:${file}`]) : undefined;

/**
 * 当前工作区与基准提交之间默认外观的全部差异。
 *
 * @param {string} root 仓库根
 * @param {string} base 基准提交
 * @returns {string[]} 差异描述（没有差异时为空）
 */
export function findThemeChanges(root, base) {
  const listed = output => output.split('\n').filter(file => file.length > 0 && isComparedFile(file));
  const baseFiles = new Set(listed(git(root, ['ls-tree', '-r', '--name-only', base, '--', ...BINDING_SOURCE_DIRS])));
  const headFiles = listed(
    git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...BINDING_SOURCE_DIRS])
  );
  const files = [...new Set([...baseFiles, ...headFiles])].sort();
  const problems = files.flatMap(file => {
    const current = path.join(root, file);
    const after = existsSync(current) ? readFileSync(current, 'utf8') : undefined;
    return compareThemeFile(file, readAtBase(root, base, file, baseFiles), after);
  });
  const themeBefore = git(root, ['show', `${base}:${TABLE_THEME_FILE}`]);
  if (themeBefore !== readFileSync(path.join(root, TABLE_THEME_FILE), 'utf8')) {
    problems.push(`${TABLE_THEME_FILE}：表格主题有改动`);
  }
  return problems;
}

/** 命令行入口。 */
function main() {
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const baseIndex = process.argv.indexOf('--base');
  const base = baseIndex === -1 ? git(root, ['merge-base', 'main', 'HEAD']).trim() : process.argv[baseIndex + 1];
  if (base === undefined || base.length === 0) throw new Error('--base 后面要跟一个提交');
  const problems = findThemeChanges(root, base);
  if (problems.length === 0) {
    console.log(`✅ 默认组件的类名、样式与表格主题相对 ${base.slice(0, 12)} 没有改动。`);
    return;
  }
  console.error(`❌ 默认组件的外观相对 ${base.slice(0, 12)} 有改动：`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
