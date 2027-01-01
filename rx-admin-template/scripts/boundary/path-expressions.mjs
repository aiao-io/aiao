/**
 * 在语法树上算出一个表达式指向哪个路径，给越界检查用：`path.join(workspaceRoot, 'packages', name)`、
 * `new URL('../../docker/a', import.meta.url)`、从别的模块导入的目录常量，算得出就算，算不出的部分写成 `*`。
 *
 * 结果是 `{ anchored, path, counted }`：`anchored` 为真时 `path` 相对仓库根，否则起点不明，`path` 只是写出来的那段文字，
 * 里面从仓库根算起的部分写成 `{workspaceRoot}/…`；`counted` 是表达式里用到的常量自己的目标，它们在定义处已经记过。
 *
 * 算不到的有：对象的属性、循环变量、解构出来的值、经另一个模块再导出的名字。
 */
import path from 'node:path';
import ts from 'typescript';

/** 仓库根本身的去处；从仓库根往下拼的部分算不出时是 `仓库根/*`。 */
export const workspace = '仓库根';
const { dirname, normalize } = path.posix;
const JOINERS = new Set(['join', 'resolve']);
/** 只换表示方式、不换位置的函数与属性。 */
const SAME_PLACE_CALLS = new Set(['fileURLToPath', 'pathToFileURL', 'realpathSync']);
const SAME_PLACE_PROPERTIES = new Set(['href', 'pathname']);
/** 拼接并化简。`*` 可能不止一级目录，它后面的 `..` 抵不掉它。 */
const join = (...parts) =>
  normalize(
    parts
      .filter(Boolean)
      .join('/')
      .replace(/([^/]*\*[^/]*)(?:\/\.\.)+(?=\/|$)/g, '$1')
  );
const importedName = specifier => (specifier.propertyName ?? specifier.name).text;

function unwrap(node) {
  const wrapped =
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isAwaitExpression(node);
  return wrapped ? unwrap(node.expression) : node;
}

/** 调用的是哪个路径函数：`join(…)`、`path.join(…)`、`path.posix.join(…)`；数组的 `join` 不算。 */
function pathFunction(call) {
  if (ts.isIdentifier(call.expression)) return call.expression.text;
  const member =
    ts.isPropertyAccessExpression(call.expression) && /^path(\.posix)?$/.test(call.expression.expression.getText());
  return member ? call.expression.name.text : undefined;
}

/** 一个路径表达式的组成部分；不是路径表达式时为 undefined。 */
export function partsOf(expression) {
  const node = unwrap(expression);
  if (ts.isTemplateExpression(node)) return node.templateSpans.map(span => span.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
    return [node.left, node.right];
  if (ts.isNewExpression(node) && node.expression.getText() === 'URL') return [...(node.arguments ?? [])];
  if (ts.isPropertyAccessExpression(node) && SAME_PLACE_PROPERTIES.has(node.name.text)) return [node.expression];
  if (!ts.isCallExpression(node)) return undefined;
  const name = pathFunction(node);
  return JOINERS.has(name) || SAME_PLACE_CALLS.has(name) || name === 'dirname' ? [...node.arguments] : undefined;
}

const text = value => ({ anchored: false, path: value, counted: [] });
const countedIn = values => values.flatMap(value => value?.counted ?? []);

/** 写进一段文字里的样子。 */
const written = value => (value.anchored ? `{workspaceRoot}/${value.path}` : value.path);

/** 首尾相接（模板字符串、`+`）：开头算不出时丢掉，中间算不出时写成 `*`。后面跟着别的参数或第二个路径时，整段是文字，不是一个路径。 */
function concatenate(values) {
  const [first, ...rest] = values[0]?.path === '' ? values.slice(1) : values;
  const tail = rest.map(value => (value ? written(value) : '*')).join('');
  const counted = countedIn(values);
  if (!first) return { anchored: false, path: tail.replace(/^\//, ''), counted };
  if (!first.anchored || /[\s:]/.test(tail)) return { anchored: false, path: `${written(first)}${tail}`, counted };
  return { anchored: true, path: normalize(`${first.path}${tail}`), counted };
}

/** `path.join` / `path.resolve`：后面的参数是绝对路径时从它重新开始。 */
function joinAll(values) {
  const start = Math.max(
    0,
    values.findLastIndex(value => value?.anchored)
  );
  const [first, ...rest] = values.slice(start);
  const tail = rest.map(value => value?.path ?? '*');
  return { anchored: first?.anchored ?? false, path: join(first?.path ?? '', ...tail), counted: countedIn(values) };
}

function resolveUrl(relative, base) {
  if (!base) return relative;
  const directory = base.path.endsWith('/') ? base.path : dirname(base.path);
  const target = join(directory, relative?.path ?? '*');
  return { anchored: base.anchored, path: target, counted: countedIn([relative, base]) };
}

/** 名字是在被引用，还是属性名、声明名。 */
export function isUse(identifier) {
  const { parent } = identifier;
  if (ts.isShorthandPropertyAssignment(parent)) return true;
  return parent.name !== identifier && parent.propertyName !== identifier;
}

/** 收集一个绑定（名字或解构）声明的名字。 */
function collect(name, declaration, names) {
  if (ts.isIdentifier(name)) return names.set(name.text, declaration);
  for (const element of name.elements) if (ts.isBindingElement(element)) collect(element.name, element, names);
  return names;
}

function importedNames(statement, names) {
  const bindings = statement.importClause?.namedBindings;
  if (!bindings) return;
  for (const binding of ts.isNamedImports(bindings) ? bindings.elements : [bindings])
    names.set(binding.name.text, binding);
}

/** 一个声明里的函数：`function f(…) {…}` 或 `const f = (…) => …`。 */
function functionOf(declaration) {
  const node = declaration?.initializer ? unwrap(declaration.initializer) : declaration;
  return node && ts.isFunctionLike(node) && node.body ? node : undefined;
}

/** 函数返回的表达式；函数体是语句时取最外层的 `return`。 */
const returnedBy = body => (ts.isBlock(body) ? body.statements.find(ts.isReturnStatement)?.expression : body);

/** 一个作用域自己声明的名字 → 声明。 */
function declaredIn(scope) {
  const names = new Map();
  const lists = [scope.initializer, ...(scope.statements ?? []).map(statement => statement.declarationList)];
  for (const list of lists)
    if (list && ts.isVariableDeclarationList(list))
      for (const item of list.declarations) collect(item.name, item, names);
  for (const statement of scope.statements ?? [])
    if (ts.isFunctionDeclaration(statement) && statement.name) names.set(statement.name.text, statement);
  if (ts.isFunctionLike(scope)) for (const parameter of scope.parameters) collect(parameter.name, parameter, names);
  if (ts.isSourceFile(scope))
    for (const statement of scope.statements) if (ts.isImportDeclaration(statement)) importedNames(statement, names);
  return names;
}

/**
 * @param {object} options
 * @param {string} options.root 名叫 `workspaceRoot`、取值在文件里看不到时，它指的目录
 * @param {(specifier: string, from: string) => ts.SourceFile | undefined} options.moduleOf 相对导入指向的源文件
 * @param {(value: { anchored: boolean, path: string }, file: string) => string[]} options.targetsOf 一个路径越界的目标
 */
export function createPathEvaluator({ root, moduleOf, targetsOf }) {
  const scopes = new WeakMap();
  const values = new Map();

  const namesIn = scope => {
    if (!scopes.has(scope)) scopes.set(scope, declaredIn(scope));
    return scopes.get(scope);
  };

  const declarationOf = identifier => {
    let scope = identifier.parent;
    while (scope && !namesIn(scope).has(identifier.text)) scope = scope.parent;
    return scope && namesIn(scope).get(identifier.text);
  };

  /** 模块里叫这个名字的声明；那边也是导入的就接着追。 */
  const exportedBy = (binding, name) => {
    const { moduleSpecifier } = ts.findAncestor(binding, ts.isImportDeclaration);
    const module = moduleOf(moduleSpecifier.text, binding.getSourceFile().fileName);
    const found = module && namesIn(module).get(name);
    return found && ts.isImportSpecifier(found) ? exportedBy(found, importedName(found)) : found;
  };

  /** 名字（或 `import * as x` 之后的 `x.name`）的声明，导入的追到它所在的模块。 */
  const originOf = node => {
    if (ts.isIdentifier(node)) {
      const declaration = declarationOf(node);
      const isImported = declaration && ts.isImportSpecifier(declaration);
      return isImported ? exportedBy(declaration, importedName(declaration)) : declaration;
    }
    const namespace = ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression);
    const binding = namespace && declarationOf(node.expression);
    return binding && ts.isNamespaceImport(binding) ? exportedBy(binding, node.name.text) : undefined;
  };

  /** 名字指向的函数；不是函数时为 undefined。 */
  const helperOf = node => functionOf(originOf(node));

  /** 把一次调用的实参填进路径函数拼出的路径；只有一个实参、一处 `*` 才填得准，否则留着 `*`。 */
  const fill = (target, call) => {
    const argument = call.arguments.length === 1 ? evaluate(call.arguments[0]) : undefined;
    const parts = target.split('*');
    return argument && parts.length === 2 ? parts.join(argument.path) : target;
  };

  /** 路径函数的一次调用返回的路径。 */
  const returnedValue = call => {
    const helper = helperOf(call.expression);
    const returned = helper && returnedBy(helper.body);
    const value = returned && evaluate(returned);
    return value && { ...value, path: fill(value.path, call) };
  };

  /** 常量的取值；常量是数组时取里面第一个离开模板的元素。 */
  const valueOf = declaration => {
    const initializer = declaration.initializer && unwrap(declaration.initializer);
    if (!initializer || !ts.isIdentifier(declaration.name)) return undefined;
    if (!ts.isArrayLiteralExpression(initializer))
      return evaluate(initializer) ?? (ts.isCallExpression(initializer) ? returnedValue(initializer) : undefined);
    const { fileName } = initializer.getSourceFile();
    return initializer.elements.map(evaluate).find(value => value && targetsOf(value, fileName).length > 0);
  };

  const constantValue = node => {
    const origin = originOf(node);
    const value = origin && valueOf(origin);
    if (!value) return undefined;
    const source = origin.getSourceFile();
    const targets = targetsOf(value, source.fileName);
    // 别的模块的常量，这个文件里每用一处都要记；只有仓库根不记，拿它当工作目录不算越界
    const counted = source === node.getSourceFile() ? targets : targets.filter(target => target === workspace);
    return { ...value, counted };
  };

  const identifierValue = identifier => {
    const value = constantValue(identifier);
    if (value) return value;
    // 函数参数与 `@nx/devkit` 给的仓库根，取值在这个文件里看不到，按名字认
    return identifier.text === 'workspaceRoot' ? { anchored: true, path: root, counted: [workspace] } : undefined;
  };

  const propertyValue = node => {
    const { fileName } = node.getSourceFile();
    if (ts.isMetaProperty(node.expression)) {
      const places = { url: fileName, filename: fileName, dirname: dirname(fileName) };
      return places[node.name.text] && { ...text(places[node.name.text]), anchored: true };
    }
    if (SAME_PLACE_PROPERTIES.has(node.name.text)) return evaluate(node.expression);
    return constantValue(node);
  };

  const templateValue = node =>
    concatenate([
      text(node.head.text),
      ...node.templateSpans.flatMap(span => [evaluate(span.expression), text(span.literal.text)])
    ]);

  const callValue = node => {
    const name = pathFunction(node);
    const parts = partsOf(node)?.map(evaluate);
    if (!parts) return undefined;
    if (JOINERS.has(name)) return joinAll(parts);
    return name === 'dirname' && parts[0] ? { ...parts[0], path: dirname(parts[0].path) } : parts[0];
  };

  const compute = node => {
    if (ts.isStringLiteralLike(node)) return text(node.text);
    if (ts.isIdentifier(node)) return identifierValue(node);
    if (ts.isTemplateExpression(node)) return templateValue(node);
    if (ts.isPropertyAccessExpression(node)) return propertyValue(node);
    if (ts.isCallExpression(node)) return callValue(node);
    const parts = partsOf(node)?.map(evaluate);
    if (!parts?.some(Boolean)) return undefined;
    return ts.isNewExpression(node) ? resolveUrl(...parts) : concatenate(parts);
  };

  /** 算出表达式的路径；不是路径表达式、或者开头和后面都算不出时为 undefined。 */
  function evaluate(expression) {
    const node = unwrap(expression);
    if (values.has(node)) return values.get(node);
    values.set(node, undefined); // 互相引用的声明到此为止
    values.set(node, compute(node));
    return values.get(node);
  }

  /** 表达式里有没有用到这个函数的、取值算不出的参数。 */
  const usesParameter = (node, helper) => {
    if (!ts.isIdentifier(node)) return ts.forEachChild(node, child => usesParameter(child, helper)) ?? false;
    const declaration = isUse(node) && declarationOf(node);
    const parameter = declaration && ts.findAncestor(declaration, ts.isParameter);
    return parameter?.parent === helper && evaluate(node) === undefined;
  };
  return { evaluate, fill, helperOf, usesParameter };
}
