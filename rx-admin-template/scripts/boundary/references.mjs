/**
 * 找出一个文件里指向模板之外的引用（越界检查用）。每条引用给出行号、去处（`kind`）与写出来的目标（`target`）。
 *
 * 从目录常量往下拼的每一处、拿参数拼路径的函数的每一次调用都单独算一条，新用一次就多一条。
 *
 * 脚本、单文件组件与 JSON 走语法树：注释与说明文字不算，拼出来的路径也算得出（见 `path-expressions.mjs`）；
 * 样式、页面、compose 等按文字扫，先去掉注释。
 */
import path from 'node:path';
import ts from 'typescript';
import { createPathEvaluator, isUse, partsOf, workspace } from './path-expressions.mjs';

const { join, normalize, relative } = path.posix;
const collaboration = 'rx-collaboration';
const scriptKinds = {
  '.ts': ts.ScriptKind.TS,
  '.mts': ts.ScriptKind.TS,
  '.tsx': ts.ScriptKind.TSX,
  '.js': ts.ScriptKind.JS,
  '.mjs': ts.ScriptKind.JS,
  '.cjs': ts.ScriptKind.JS,
  '.json': ts.ScriptKind.JSON,
  '.vue': ts.ScriptKind.TS
};
const hashComment = /(?<=^|\s)#.*$/gm;
const blockComment = /\/\*[\s\S]*?\*\//g;
const pageComment = /<!--[\s\S]*?-->/g;
const comments = {
  '.css': blockComment,
  '.html': pageComment,
  '.vue': pageComment,
  '.sql': /--.*$|\/\*[\s\S]*?\*\//gm,
  '.ini': /(?<=^|\s)[;#].*$/gm
};
/** 需求门禁的用例拿 Markdown 正文当夹具，里面的链接相对的是那份文档。 */
const markdownLink = /\]\([^)]*\)/g;
const scriptBlock = /(?<=<script\b[^>]*>)[\s\S]*?(?=<\/script>)/g;
/** Nx 配置里的这几项按项归类；`projects` 是 `dependsOn` 的一部分。 */
const nxFields = {
  inputs: 'inputs',
  namedInputs: 'inputs',
  dependsOn: 'dependsOn',
  projects: 'dependsOn',
  implicitDependencies: 'implicitDependencies'
};

/** 抹掉文字但保留换行，行号不变。 */
const blank = text => text.replace(/[^\n]/g, ' ');
const outsideMatches = (text, pattern) => {
  let end = 0;
  const kept = [...text.matchAll(pattern)].map(match => {
    const before = blank(text.slice(end, match.index));
    end = match.index + match[0].length;
    return before + match[0];
  });
  return kept.join('') + blank(text.slice(end));
};
/** 按空白、引号、括号与标点切开；花括号留着，`{workspaceRoot}` 要用。 */
const tokensOf = text => [...text.matchAll(/[^\s"'`<>()[\],;=|，。、；：（）「」]+/g)].map(([token]) => token);
/** 一段文字里可能写着的几个路径：`file://`、`link:` 与 compose 挂载的冒号后面另起一个。 */
const pathsIn = token => token.replace(/^file:\/\//, '').split(/:(?=[/.{])/);
/** 路径开头算不出的一段：`*`、`${ROOT}`、`$ROOT`，前面可以紧跟着选项（`-v*`、`/@fs*`）。`**` 是通配，网址有 `//`，都不算。 */
const unknownStart = /^\/?[^/:]*(?:(?<!\*)\*|\$\{[^}]*\}|\$\w+)\//;
/** 命令与 compose 里的 `${NAME:-默认值}` 换成默认值，`$(命令)` 的结果写成 `*`。 */
const shellValues = text => text.replace(/\$\{\w+:?-([^{}]+)\}/g, '$1').replace(/\$\(([^()]*)\)/g, '$1 *');

/** 相对仓库根的一个路径归到哪一处：协作包按下一级目录分，其余平台包合在一起，别的按顶层目录；顶层就算不出的是 `仓库根/*`。 */
function areaOf(target) {
  const [top, name, ...rest] = target.split('/');
  if (['', '.'].includes(top)) return workspace;
  if (/^\*+$/.test(top)) return `${workspace}/*`;
  if (top !== 'packages') return top;
  if (name !== collaboration) return 'packages/*';
  const inner = rest.filter(part => part && !part.includes('*')).slice(0, rest[0] === 'supabase' ? 2 : 1);
  return ['packages', name, ...inner].join('/');
}

/** Nx 的 `projects` 总和 `target` 写在一起；Playwright 等别的配置也有 `projects`。 */
const hasTarget = object => object.properties.some(({ name }) => name?.text === 'target');

/** 字符串所在的 Nx 配置项；JSON 里的说明文字（`description`）返回它自己的名字，不扫。 */
function fieldOf(node) {
  const isJson = node.getSourceFile().fileName.endsWith('.json');
  const property = ts.findAncestor(node.parent, parent => {
    if (!ts.isPropertyAssignment(parent)) return false;
    const name = parent.name.text;
    if (name === 'projects') return hasTarget(parent.parent);
    return Object.hasOwn(nxFields, name) || (isJson && name === 'description');
  });
  return property?.name.text;
}

/** 这段文字是不是 Nx 命令：自己带 `nx`、和 `'nx'` 写在同一个数组里，或者是 `nx(…)` 的参数。 */
function isNxCommand(tokens, node) {
  if (tokens.includes('nx')) return true;
  if (!node) return false;
  const words = ts.isArrayLiteralExpression(node.parent) ? node.parent.elements : [];
  if (words.some(word => ts.isStringLiteralLike(word) && word.text === 'nx')) return true;
  return ts.findAncestor(node.parent, ts.isCallExpression)?.expression.getText() === 'nx';
}

/**
 * @param {object} options
 * @param {string} options.product 模板目录名，相对仓库根
 * @param {Set<string>} options.entries 协作包允许使用的入口
 * @param {Map<string, string>} options.outside 模板之外的 Nx 项目：名称 → 目录
 * @param {(file: string) => string | undefined} options.read 读模板里一个被扫描的文件，路径相对仓库根
 * @param {boolean} [options.hoisted] 模板已经提到仓库根：`{workspaceRoot}` 就是模板，平台包装在它的 `node_modules` 里
 */
export function createReferenceScanner({ product, entries, outside, read, hoisted = false }) {
  const roots = new Set(outside.values());
  const isInside = target => target === product || target.startsWith(`${product}/`);
  /** 提到仓库根之后，还指着平台的路径：平台自己的目录，与装好的平台包里面的文件（README 是给人看的，不算）。 */
  const platformPath = local => {
    const [, name, inner] = /^node_modules\/@aiao\/([^/]+)\/(.+)$/.exec(local) ?? [];
    if (name) return inner === 'README.md' ? undefined : `packages/${name}/${inner}`;
    const [top, directory] = local.split('/');
    return (top === 'docker' && directory) || roots.has(`${top}/${directory}`) ? local : undefined;
  };
  /** 相对仓库根的一个路径在模板之外时，它指向哪里；在模板里时为 undefined。 */
  const outsideTarget = resolved => {
    if (!isInside(resolved)) return resolved;
    return hoisted ? platformPath(relative(product, resolved)) : undefined;
  };
  /** 相对仓库根的一个路径写成引用；`path` 留着给路径函数填实参用。 */
  const reference = resolved => {
    const target = resolved.replace(/\/$/, '');
    const kind = areaOf(target);
    if (!kind.startsWith(workspace)) return { kind, target, path: target };
    return { kind, target: kind === workspace ? workspace : `${workspace}/${target}`, path: target };
  };
  const sources = new Map();
  const helpers = new Map();

  /** 不带 `../` 时也认得出的仓库根路径：`docker/…`、根目录的构建产物，以及确有其名的平台包与应用。 */
  const isRootPath = target => {
    const [top, name] = target.split('/');
    if (top === 'docker') return name !== undefined;
    if (top === 'dist') return name === 'apps';
    return roots.has(`${top}/${name}`) || (top === 'packages' && name === '*');
  };

  const pathReference = (text, directory) => {
    const rooted = /\{workspaceRoot\}\/(.*)$/.exec(text)?.[1];
    if (rooted !== undefined) {
      const target = outsideTarget(hoisted && !isInside(rooted) ? join(product, rooted) : normalize(rooted));
      return target && reference(target);
    }
    const written = text
      .replace(/^(\}\}\/|[!}]+)/, '')
      .replace('{projectRoot}', '.')
      .replace(unknownStart, '');
    const target = /^\.\.?(\/|$)/.test(written) && outsideTarget(join(directory, written));
    if (target) return reference(target);
    // 起点不明的相对路径（`path.join(product, '../packages/…')`）：去掉开头的 `../` 再认
    const bare = written.replace(/^(\.\.?\/)+/, '');
    if (hoisted) return platformPath(bare) && reference(platformPath(bare));
    return isRootPath(bare) ? reference(bare) : undefined;
  };

  /** 按包名用的入口。提到仓库根之后，`node_modules/` 后面的按路径归类；在那之前按包名报，不然两头都不算。 */
  const entryPattern = new RegExp(
    `${hoisted ? '(?<!node_modules/)' : ''}@aiao/${collaboration}((?:/[\\w*-]+(?:\\.\\w+)*)*)`,
    'g'
  );
  const entryReferences = text =>
    [...text.matchAll(entryPattern)]
      .filter(([, entry]) => !entries.has(`.${entry}`))
      .map(([name]) => ({ kind: name, target: name }));

  const taskReferences = (tokens, command) =>
    tokens
      .filter(token => (command ? outside.has(token.split(':')[0]) : token.startsWith(`${collaboration}:`)))
      .map(token => ({ kind: token.split(':').slice(0, 2).join(':'), target: token }));

  /** 一段文字里的全部越界引用；`directory` 是所在文件的目录，相对路径从它算起。 */
  const textReferences = (text, directory, node) => {
    const tokens = tokensOf(shellValues(text.replace(markdownLink, blank)));
    return [
      ...tokens
        .flatMap(pathsIn)
        .map(part => pathReference(part, directory))
        .filter(Boolean),
      ...entryReferences(text),
      ...taskReferences(tokens, isNxCommand(tokens, node))
    ];
  };

  const valueReferences = (value, file, node) => {
    if (!value.anchored) return textReferences(value.path, path.posix.dirname(file), node);
    const target = outsideTarget(value.path);
    return target ? [reference(target)] : [];
  };

  const sourceOf = file => {
    if (sources.has(file)) return sources.get(file);
    const text = read(file);
    const kind = scriptKinds[path.extname(file)];
    const code = file.endsWith('.vue') ? outsideMatches(text, scriptBlock) : text;
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, kind);
    sources.set(file, source);
    return source;
  };

  const moduleOf = (specifier, from) => {
    const target = join(path.posix.dirname(from), specifier);
    const file = [target, target.replace(/\.js$/, '.ts'), `${target}.ts`].find(name => read(name) !== undefined);
    return file && scriptKinds[path.extname(file)] ? sourceOf(file) : undefined;
  };

  const { evaluate, fill, helperOf, usesParameter } = createPathEvaluator({
    root: hoisted ? product : '.',
    moduleOf,
    targetsOf: (value, file) => valueReferences(value, file).map(({ target }) => target)
  });

  /** `dependsOn`、`projects`、`implicitDependencies` 里写的是项目名：`项目:目标` 或单独的项目。 */
  const projectReferences = (name, field) =>
    outside.has(name.split(':')[0]) ? [{ kind: nxFields[field], target: name }] : [];

  const stringReferences = (node, value, file) => {
    const field = fieldOf(node);
    if (field === 'description') return [];
    const found = valueReferences(value, file, node).filter(({ target }) => !value.counted.includes(target));
    if (field === undefined) return found;
    if (nxFields[field] === 'inputs') return found.map(({ target }) => ({ kind: 'inputs', target }));
    return ts.isStringLiteralLike(node) ? projectReferences(node.text, field) : found;
  };

  /** 函数拿自己的参数往模板外面拼的路径（`name => join(root, 'sql', name)`），参数的位置是 `*`。 */
  const pathsBuiltBy = helper => {
    if (helpers.has(helper)) return helpers.get(helper);
    helpers.set(helper, []); // 递归的函数到此为止
    const built = referencesUnder(helper.body);
    const paths = built.filter(({ target, node }) => target.includes('*') && usesParameter(node, helper));
    helpers.set(helper, paths);
    return paths;
  };

  /** 把实参填进路径函数拼出的路径；落在模板里的不算，实参自己已经记过的也不算。 */
  const filledReferences = (built, call, file) => {
    if (built.path === undefined) return [built];
    const filled = reference(normalize(fill(built.path, call)));
    const argued = call.arguments.map(evaluate).flatMap(value => (value ? valueReferences(value, file) : []));
    return isInside(filled.path) || argued.some(({ target }) => target === filled.target) ? [] : [filled];
  };

  /** 用到一个路径函数的一处：调用它，或者把它传给别的函数。 */
  const helperReferences = (node, file) => {
    const helper = helperOf(node);
    if (!helper) return [];
    const { parent } = node;
    const isCall = ts.isCallExpression(parent) && parent.expression === node;
    const built = pathsBuiltBy(helper);
    const references = isCall ? built.flatMap(item => filledReferences(item, parent, file)) : built;
    return references.map(item => ({ ...item, node: ts.isCallExpression(parent) ? parent : node }));
  };

  /** 语法树一部分里的越界引用，各带上它出现的节点。 */
  function referencesUnder(root) {
    const source = root.getSourceFile();
    const file = source.fileName;
    const found = [];
    const record = (references, node) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      found.push(...references.map(item => ({ node, ...item, line })));
    };
    const visitParts = node => {
      for (const part of partsOf(node) ?? [])
        if (evaluate(part)) visitParts(part);
        else visit(part);
    };
    const visitDocs = node => {
      if (ts.isImportTypeNode(node)) visit(node.argument);
      else ts.forEachChild(node, visitDocs);
    };
    const visit = node => {
      for (const doc of node.jsDoc ?? []) visitDocs(doc);
      if (ts.isIdentifier(node) && !isUse(node)) return undefined;
      const value = ts.isExpression(node) ? evaluate(node) : undefined;
      if (value) {
        record(stringReferences(node, value, file), node);
        return visitParts(node);
      }
      record(helperReferences(node, file), node);
      return ts.forEachChild(node, visit);
    };
    visit(root);
    return found;
  }

  /** `/// <reference path="…" />` 与 `types="…"`，语法树里是注释。 */
  const directiveReferences = source =>
    [...source.referencedFiles, ...source.typeReferenceDirectives].flatMap(({ fileName, pos }) => {
      const line = source.getLineAndCharacterOfPosition(pos).line + 1;
      return textReferences(fileName, path.posix.dirname(source.fileName)).map(item => ({ ...item, line }));
    });

  const syntaxReferences = file => {
    const source = sourceOf(file);
    return [...directiveReferences(source), ...referencesUnder(source)];
  };

  const plainReferences = (file, text) =>
    text
      .replace(comments[path.extname(file)] ?? hashComment, blank)
      .split('\n')
      .flatMap((line, index) =>
        textReferences(line, path.posix.dirname(file)).map(item => ({ line: index + 1, ...item }))
      );

  /** 一个文件里的越界引用，按行排好。 */
  return file => {
    const extension = path.extname(file);
    const found = extension in scriptKinds ? syntaxReferences(file) : [];
    if (extension === '.vue') found.push(...plainReferences(file, read(file).replace(scriptBlock, blank)));
    else if (!(extension in scriptKinds)) found.push(...plainReferences(file, read(file)));
    return found
      .sort((left, right) => left.line - right.line)
      .map(({ line, kind, target }) => ({ line, kind, target }));
  };
}
