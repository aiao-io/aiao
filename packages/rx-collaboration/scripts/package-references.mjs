// 随包文件之间的引用（`package-manifest.mjs` 用）：从几个文件出发能走到包里的哪些文件，经过谁。
import path from 'node:path';
import ts from 'typescript';

const literal = node => (node && ts.isStringLiteralLike(node) ? node.text : undefined);
const isImportMetaUrl = node => ts.isPropertyAccessExpression(node) && node.getText() === 'import.meta.url';
/** `import(…)`，或只取路径不载入的 `import.meta.resolve(…)`。 */
const isImportCall = ({ expression }) =>
  expression.kind === ts.SyntaxKind.ImportKeyword || expression.getText() === 'import.meta.resolve';
/** 带协议或从根写起的地址，不是相对当前文件的。 */
const absolute = /^([a-z][a-z\d+.-]*:|\/)/i;

/** `new URL('…', import.meta.url)` 指向的文件，统一以点开头：`a.js` 与 `./a.js` 是同一个。 */
function besideFile(node) {
  const target = literal(node);
  return target === undefined || absolute.test(target) ? undefined : `./${target}`;
}

/** 一个节点引用的东西，写法照源码：静态与按需的引入、`import.meta.resolve('…')`、类型里的 `import('…')`、按 `new URL('…', import.meta.url)` 读的文件。 */
function targetOf(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return literal(node.moduleSpecifier);
  if (ts.isImportTypeNode(node)) return literal(node.argument.literal);
  if (ts.isCallExpression(node) && isImportCall(node)) return literal(node.arguments[0]);
  if (ts.isNewExpression(node) && node.arguments?.[1] && isImportMetaUrl(node.arguments[1]))
    return besideFile(node.arguments[0]);
  return undefined;
}

/** 一个 `.js`、`.mjs` 或 `.d.ts` 引用的包内文件，相对包根。类型声明里的 `./a.js` 指 `./a.d.ts`，按包名引用的入口也只取它的类型声明。 */
function referencesOf(file, text, named) {
  const declaration = file.endsWith('.d.ts');
  const filesFor = target => {
    if (!target.startsWith('.')) return (named.get(target) ?? []).filter(own => own.endsWith('.d.ts') === declaration);
    const beside = path.posix.join(path.posix.dirname(file), target);
    return [declaration ? beside.replace(/\.js$/, '.d.ts') : beside];
  };
  const found = [];
  const visit = node => {
    const target = targetOf(node);
    if (target) found.push(...filesFor(target));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
  return found;
}

/**
 * 包里每个编译产物、脚本与类型声明引用了哪些文件。拼出来的路径认不到。
 *
 * @param contents 包里的文件与内容，文件相对包根
 * @param named 按包名写的入口到它指向的文件，如 `@aiao/rx-collaboration/auth`
 */
export const packageReferences = (contents, named) =>
  new Map(
    [...contents]
      .filter(([file]) => /\.(m?js|d\.ts)$/.test(file))
      .map(([file, content]) => [file, referencesOf(file, String(content), named)])
  );

/**
 * 从几个文件出发，沿引用能走到的全部文件，含它们自己；包里没有的也列出。
 *
 * @param starts 起点，相对包根
 * @param references `packageReferences()` 的结果
 * @returns 文件到引用它的那个文件；起点对应 undefined
 */
export function reachableFiles(starts, references) {
  const found = new Map(starts.map(file => [file, undefined]));
  for (const file of found.keys())
    for (const target of references.get(file) ?? []) if (!found.has(target)) found.set(target, file);
  return found;
}

/** `reachableFiles()` 的结果里，从起点走到这个文件经过的文件，依次写出。 */
export function pathTo(file, found) {
  const steps = [];
  for (let step = file; step; step = found.get(step)) steps.unshift(step);
  return steps.join(' -> ');
}
