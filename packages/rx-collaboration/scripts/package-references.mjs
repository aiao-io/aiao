// 随包文件之间的引用（`package-manifest.mjs` 用）：从几个文件出发能走到包里的哪些文件，经过谁。
import path from 'node:path';
import ts from 'typescript';

const literal = node => (node && ts.isStringLiteralLike(node) ? node.text : undefined);
const isImportMetaUrl = node => ts.isPropertyAccessExpression(node) && node.getText() === 'import.meta.url';

/** 一个节点指向的包内文件，写法照源码：静态与按需的引入、类型里的 `import('…')`、按 `new URL('…', import.meta.url)` 读的文件。 */
function targetOf(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return literal(node.moduleSpecifier);
  if (ts.isImportTypeNode(node)) return literal(node.argument.literal);
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
    return literal(node.arguments[0]);
  if (ts.isNewExpression(node) && node.arguments?.[1] && isImportMetaUrl(node.arguments[1]))
    return literal(node.arguments[0]);
  return undefined;
}

/** 一个 `.js` 或 `.d.ts` 引用的包内文件，相对包根。类型声明里的 `./a.js` 指 `./a.d.ts`。 */
function referencesOf(file, text) {
  const declaration = file.endsWith('.d.ts');
  const found = [];
  const visit = node => {
    const target = targetOf(node);
    if (target?.startsWith('.')) found.push(path.posix.join(path.posix.dirname(file), target));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
  return declaration ? found.map(target => target.replace(/\.js$/, '.d.ts')) : found;
}

/**
 * 包里每个编译产物与类型声明引用了哪些文件。拼出来的路径认不到。
 *
 * @param contents 包里的文件与内容，文件相对包根
 */
export const packageReferences = contents =>
  new Map(
    [...contents]
      .filter(([file]) => /\.(js|d\.ts)$/.test(file))
      .map(([file, content]) => [file, referencesOf(file, String(content))])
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
