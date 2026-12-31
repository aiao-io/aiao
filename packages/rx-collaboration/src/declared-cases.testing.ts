/**
 * 一份用例源码里声明了哪些具名用例，会不会运行。经 `./testing/source` 给应用核对自己的用例；打包时用它生成随包的用例清单
 * （`scripts/case-list.mjs`）。
 */
import ts from 'typescript';

/** 一份用例源码里的具名用例标题。标题带转义时，源码里的写法与转义之后的取值都在。 */
export interface DeclaredCases {
  /** 会运行的。 */
  readonly cases: readonly string[];
  /** 静态就能判定不会运行的：自己或所在分组被跳过，或者文件里有独占的写法。 */
  readonly excluded: readonly string[];
}

interface CallChain {
  readonly root: string;
  readonly modifiers: readonly string[];
}

interface Declaration {
  readonly kind: 'case' | 'group';
  readonly titles: readonly string[];
  readonly skipped: boolean;
  readonly only: boolean;
}

/** 声明用例的函数（`test` / `it`）与声明分组的函数（`describe` / `suite`；Playwright 写作 `test.describe`）。 */
const caseRoots = new Set(['test', 'it']);
const groupRoots = new Set(['describe', 'suite']);
/** 让用例不运行或不一定运行的修饰（`test.fixme`、`describe.skipIf(条件)(…)`）与选项（`{ skip: true }`）。 */
const skipNames = new Set(['skip', 'fixme', 'todo', 'skipIf', 'runIf']);
/** 独占：出现在文件里，其余用例就都不会运行。 */
const onlyNames = new Set(['only']);
/** 声明具名用例时调用链上允许出现的修饰；`test.each`、`test.step`、`test.extend` 等不是在声明一条具名用例。 */
const caseModifiers = new Set([...skipNames, ...onlyNames]);

/**
 * 一次调用的函数链：`test.describe.skip(…)` → 根 `test`、修饰 `['describe', 'skip']`；`test.skipIf(条件)(…)` 的修饰是 `['skipIf']`。
 * 链的根不是标识符（括号包着的 `(test.skip)(…)`、下标写法 `test['skip'](…)` 等）时不认作声明，返回 undefined。
 */
function callChain(call: ts.CallExpression): CallChain | undefined {
  const modifiers: string[] = [];
  let node: ts.Expression = call.expression;
  while (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node)) {
    if (ts.isPropertyAccessExpression(node)) modifiers.unshift(node.name.text);
    node = node.expression;
  }
  return ts.isIdentifier(node) ? { root: node.text, modifiers } : undefined;
}

/** 这条调用链声明的是一条用例、一个分组，还是别的东西（undefined）。 */
function declarationKind({ root, modifiers }: CallChain): Declaration['kind'] | undefined {
  if (groupRoots.has(root) || (caseRoots.has(root) && modifiers[0] === 'describe')) return 'group';
  return caseRoots.has(root) && modifiers.every(name => caseModifiers.has(name)) ? 'case' : undefined;
}

/** 选项对象里有 `names` 之一的字段，且取值不是字面量 `false`。 */
function optionMarked(argument: ts.Expression, names: ReadonlySet<string>): boolean {
  if (!ts.isObjectLiteralExpression(argument)) return false;
  return argument.properties.some(property => {
    const { name } = property;
    if (!name || !(ts.isIdentifier(name) || ts.isStringLiteral(name)) || !names.has(name.text)) return false;
    return !(ts.isPropertyAssignment(property) && property.initializer.kind === ts.SyntaxKind.FalseKeyword);
  });
}

/** 这次调用带着 `names` 里的修饰，或在标题之后的参数里带着对应的选项。 */
const marked = (call: ts.CallExpression, { modifiers }: CallChain, names: ReadonlySet<string>): boolean =>
  modifiers.some(name => names.has(name)) || call.arguments.slice(1).some(argument => optionMarked(argument, names));

/** 这次调用声明的是一个被跳过的分组。 */
function isSkippedGroup(call: ts.CallExpression): boolean {
  const chain = callChain(call);
  return chain !== undefined && declarationKind(chain) === 'group' && marked(call, chain, skipNames);
}

/** 这次调用是否位于被跳过的分组里（任意一层祖先）。 */
const insideSkippedGroup = (call: ts.CallExpression): boolean =>
  ts.findAncestor(call.parent, node => ts.isCallExpression(node) && isSkippedGroup(node)) !== undefined;

/** 用例标题：源码里的原文，以及转义处理之后的取值；不是字面量的没有。 */
function titlesOf(call: ts.CallExpression, source: ts.SourceFile): string[] {
  const [first] = call.arguments;
  if (!first || !(ts.isStringLiteralLike(first) || ts.isTemplateExpression(first))) return [];
  const written = first.getText(source).slice(1, -1);
  return ts.isTemplateExpression(first) ? [written] : [written, first.text];
}

/** `test.skipIf(条件)('标题', …)` 里的 `test.skipIf(条件)` 也是一次调用，但它只是后半段要调用的函数，不另算一条声明。 */
const isCurriedHead = (call: ts.CallExpression): boolean =>
  ts.isCallExpression(call.parent) && call.parent.expression === call;

/** 一次调用若声明了用例或分组，返回它的种类、标题，以及自己是否被跳过、是否独占；否则返回 undefined。 */
function declarationOf(call: ts.CallExpression, source: ts.SourceFile): Declaration | undefined {
  const chain = isCurriedHead(call) ? undefined : callChain(call);
  const kind = chain && declarationKind(chain);
  if (!kind) return undefined;
  return {
    kind,
    titles: kind === 'case' ? titlesOf(call, source) : [],
    skipped: marked(call, chain, skipNames) || insideSkippedGroup(call),
    only: marked(call, chain, onlyNames)
  };
}

/**
 * 一份用例源码里声明的全部具名用例。
 *
 * 按语法树判，不按文本：注释或字符串里的 `test(…)` 不算声明；自己是 `skip` / `fixme` / `todo` / `skipIf(…)` / `runIf(…)`、选项里带
 * `{ skip: true }`，或位于这样的 `describe` / `test.describe` 分组里，都算被跳过；文件里出现任何 `.only` / `{ only: true }`，全部用例都不算
 * 会运行。用例体里按环境决定的 `test.skip(条件, '原因')` 静态判定不了，照会运行的算。
 *
 * @param file 文件名，只用来认扩展名
 * @param text 源码
 */
export function declaredCases(file: string, text: string): DeclaredCases {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: Declaration[] = [];
  const visit = (node: ts.Node): void => {
    const declared = ts.isCallExpression(node) ? declarationOf(node, source) : undefined;
    if (declared) found.push(declared);
    ts.forEachChild(node, visit);
  };
  visit(source);
  const exclusive = found.some(({ only }) => only);
  const titles = (excluded: boolean) => [
    ...new Set(found.filter(({ skipped }) => (skipped || exclusive) === excluded).flatMap(item => item.titles))
  ];
  return { cases: titles(false), excluded: titles(true) };
}
