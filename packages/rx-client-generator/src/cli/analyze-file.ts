/**
 * @fileoverview 实体文件分析器
 * 使用 ts-morph 解析实体类文件，提取装饰器元数据
 *
 * @module rx-client-generator/cli/analyze-file
 */

import type { EntityMetadataOptions } from '@aiao/rx';
import { OnDeleteAction, PropertyType, RelationKind } from '@aiao/rx';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import {
  type ClassDeclaration,
  type Decorator,
  type ExportDeclaration,
  type GetAccessorDeclaration,
  type Identifier,
  type ImportDeclaration,
  ModuleDeclarationKind,
  type Symbol as MorphSymbol,
  Node,
  Project,
  ScriptTarget,
  type SourceFile,
  SyntaxKind,
  ts
} from 'ts-morph';
import {
  type EntitySourceGetter,
  REPOSITORY_TYPE_GRAPH_REPOSITORY,
  REPOSITORY_TYPE_REPOSITORY,
  REPOSITORY_TYPE_TREE_REPOSITORY
} from '../core/AiaoRxClientGenerator.js';
import { describeMissingGeneratorForPackage } from '../core/known-repository-generators.js';
import { getEntityMetadataOptions } from '../core/metadata.utils.js';
import type { IRepositoryGenerator } from '../generators/RepositoryGenerator.interface.js';

/** 分析实体文件的可选上下文。 */
export interface AnalyzeFileOptions {
  /** 已装载的 Repository 生成器，用于补齐它们自带的抽象基类元数据。 */
  repositoryGenerators?: readonly IRepositoryGenerator[];
}

interface AnalyzeFileResult {
  decoratorName: string;
  metadataOptions: EntityMetadataOptions;
  extendMetadataOptions: EntityMetadataOptions[];
  implements: string[];
  sourceGetters: EntitySourceGetter[];
}

interface EntityDecoratorInfo {
  metadataOptions: EntityMetadataOptions;
  name: string;
}

interface StaticObject {
  [key: string]: StaticValue;
}

type StaticValue = boolean | number | string | null | StaticObject | StaticValue[];

const ENTITY_DECORATOR_PACKAGES = new Map([
  ['Entity', '@aiao/rx'],
  ['GraphEntity', '@aiao/rx-plugin-graph'],
  ['TreeEntity', '@aiao/rx-plugin-tree']
]);
const ENTITY_DECORATOR_NAMES = new Set(ENTITY_DECORATOR_PACKAGES.keys());
const ENTITY_DECORATOR_MODULES = new Set(ENTITY_DECORATOR_PACKAGES.values());
const packageNameCache = new Map<string, string | undefined>();
const require = createRequire(import.meta.url);

const createConstantMap = (value: object): ReadonlyMap<string, string> => {
  const record = value as Record<string, unknown>;
  const result = new Map<string, string>();
  for (const key of Object.keys(record)) {
    const constant = record[key];
    if (typeof constant === 'string') {
      result.set(key, constant);
    }
  }
  return result;
};

const CORE_PACKAGE = '@aiao/rx';
const SAFE_CONSTANTS = new Map<string, ReadonlyMap<string, string>>([
  ['OnDeleteAction', createConstantMap(OnDeleteAction)],
  ['PropertyType', createConstantMap(PropertyType)],
  ['RelationKind', createConstantMap(RelationKind)]
]);
const SAFE_CONSTANT_NAMES = [...SAFE_CONSTANTS.keys()].join(' / ');

let globalProject: Project | undefined;

/** 清除复用的 ts-morph Project 与符号来源缓存。 */
export const clearGlobalProject = (): void => {
  globalProject = undefined;
  packageNameCache.clear();
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const findClosestTsConfig = (filePath: string): string | undefined => {
  let current = dirname(filePath);
  while (true) {
    const tsConfigPath = resolve(current, 'tsconfig.json');
    if (existsSync(tsConfigPath)) return tsConfigPath;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
};

const resolvePackageSource = (packageName: string, fromPath: string): string | undefined => {
  let packageJsonPath: string;
  try {
    packageJsonPath = require.resolve(`${packageName}/package.json`, { paths: [dirname(fromPath), process.cwd()] });
  } catch {
    return undefined;
  }

  const packageRoot = dirname(packageJsonPath);
  const sourceEntry = resolve(packageRoot, 'src/index.ts');
  if (existsSync(sourceEntry)) return sourceEntry;

  const manifest: unknown = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  if (!isRecord(manifest) || typeof manifest.types !== 'string') return undefined;
  return resolve(packageRoot, manifest.types);
};

/** 创建能解析实体依赖的 ts-morph Project，并预载全部输入文件。 */
export const createAnalysisProject = (filePaths: readonly string[]): Project => {
  const tsConfigFilePath = filePaths[0] ? findClosestTsConfig(filePaths[0]) : undefined;
  const project =
    tsConfigFilePath ?
      new Project({ skipAddingFilesFromTsConfig: true, tsConfigFilePath })
    : new Project({
        compilerOptions: {
          experimentalDecorators: true,
          module: ts.ModuleKind.NodeNext,
          moduleResolution: ts.ModuleResolutionKind.NodeNext,
          paths: Object.fromEntries(
            [...ENTITY_DECORATOR_MODULES].flatMap(packageName => {
              const source = filePaths[0] ? resolvePackageSource(packageName, filePaths[0]) : undefined;
              return source ? [[packageName, [source]]] : [];
            })
          ),
          skipLibCheck: true,
          target: ts.ScriptTarget.ES2022
        }
      });

  project.addSourceFilesAtPaths([...filePaths]);
  project.resolveSourceFileDependencies();
  return project;
};

/**
 * 求值失败时，若该节点来自某个已知插件包，顺带提示要装载的生成器。
 *
 * @remarks
 * 插件包的抽象基类（树的 `TreeAdjacencyListEntityBase`）元数据由生成器自带，
 * 没装载生成器时这里只能看到一个无法静态求值的装饰器参数 —— 光报「求不出来」
 * 会把人引向「是不是我的常量写错了」，所以要点破真正的原因。
 */
const createEvaluationError = (node: Node, reason: string): Error => {
  const sourceFile = node.getSourceFile();
  const { column, line } = sourceFile.getLineAndColumnAtPos(node.getStart());
  const expression = node.getText().replaceAll(/\s+/g, ' ').slice(0, 200);
  const packageName = getPackageName(sourceFile.getFilePath());
  return new Error(
    `Cannot statically evaluate entity metadata at ${sourceFile.getFilePath()}:${line}:${column}: ${reason} ` +
      `[${node.getKindName()}: ${expression}]${packageName === undefined ? '' : describeMissingGeneratorForPackage(packageName)}`
  );
};

/** 带模块说明符的 import / export 声明。 */
type ModuleReferenceDeclaration = ExportDeclaration | ImportDeclaration;

/** 一条解析失败的 import / re-export：哪个文件里的哪个模块说明符。 */
interface UnresolvedImport {
  filePath: string;
  specifier: string;
}

const isModuleReferenceDeclaration = (node: Node): node is ModuleReferenceDeclaration =>
  Node.isImportDeclaration(node) || Node.isExportDeclaration(node);

/**
 * 沿 import / re-export 链找第一条模块解析不到的环节。
 *
 * @remarks
 * 模块解析不到时，TS 把导入绑定指向一个没有声明的 `unknown` 符号；「模块在、只是没有这个导出」
 * 得到的符号形态完全一样，所以不能看符号，只能回到别名声明：模块说明符没有对应的源文件才算解析失败。
 * 模块在时顺着同名导出继续找（命名导入、`export { X } from`），默认导入与命名空间导入到此为止。
 */
const findUnresolvedImport = (
  symbol: MorphSymbol | undefined,
  visited = new Set<MorphSymbol>()
): UnresolvedImport | undefined => {
  if (!symbol || visited.has(symbol)) return undefined;
  visited.add(symbol);

  for (const declaration of symbol.getDeclarations()) {
    const host = declaration.getFirstAncestor(isModuleReferenceDeclaration);
    const specifier = host?.getModuleSpecifierValue();
    if (!host || specifier === undefined) continue;

    const target = host.getModuleSpecifierSourceFile();
    if (!target) return { filePath: host.getSourceFile().getFilePath(), specifier };
    if (!Node.isImportSpecifier(declaration) && !Node.isExportSpecifier(declaration)) continue;

    const exported = target.getExportSymbols().find(candidate => candidate.getName() === declaration.getName());
    const unresolved = findUnresolvedImport(exported, visited);
    if (unresolved) return unresolved;
  }
  return undefined;
};

/**
 * 标识符（或以它开头的属性访问链）来自一条解析失败的 import 时，返回补在报错末尾的成因说明，否则返回空串。
 *
 * @remarks
 * 枚举与实体装饰器都按符号解析来源。import 解析失败时拿不到来源，只报「X must resolve to ...」
 * 会让人以为是自己写错了，实际多半是 `@aiao/rx` 没装，或从出事的文件解析不到它。
 * 模块解析相对于出事的文件，所以经 re-export 转手时点明的是失败那一环所在的文件。
 */
const describeUnresolvedImport = (node: Node): string => {
  let root = node;
  while (Node.isPropertyAccessExpression(root)) {
    root = root.getExpression();
  }
  const unresolved = Node.isIdentifier(root) ? findUnresolvedImport(root.getSymbol()) : undefined;
  if (!unresolved) return '';
  return (
    ` (the import from "${unresolved.specifier}" in ${unresolved.filePath} could not be resolved; ` +
    'check that it is installed and resolvable from that file under the tsconfig.json used for analysis)'
  );
};

/**
 * 按绑定符号找枚举：沿别名链解析到声明，只认 `@aiao/rx` 导出的那几个枚举。
 *
 * @remarks
 * 只按名字查表会把同名的局部对象（`const PropertyType = {...}`）或别的模块的同名枚举
 * 静默换成核心枚举的值，生成的字段类型与源码不一致；按符号解析同时让别名导入
 * （`import { PropertyType as Kind }`）与实体装饰器一样可用。
 */
const resolveSafeConstants = (owner: Node): ReadonlyMap<string, string> | undefined => {
  const symbol = resolveAliasedSymbol(owner.getSymbol());
  const constants = symbol ? SAFE_CONSTANTS.get(symbol.getName()) : undefined;
  const fromCore = symbol
    ?.getDeclarations()
    .some(declaration => getPackageName(declaration.getSourceFile().getFilePath()) === CORE_PACKAGE);
  return fromCore ? constants : undefined;
};

const evaluatePropertyAccess = (node: Node): StaticValue => {
  if (!Node.isPropertyAccessExpression(node)) {
    throw createEvaluationError(node, 'Expected an approved enum member');
  }

  const owner = node.getExpression();
  if (!Node.isIdentifier(owner)) {
    throw createEvaluationError(node, 'Only direct enum property access is allowed');
  }

  const constants = resolveSafeConstants(owner);
  if (!constants) {
    throw createEvaluationError(
      node,
      `${owner.getText()} must resolve to ${SAFE_CONSTANT_NAMES} exported by ${CORE_PACKAGE}${describeUnresolvedImport(owner)}`
    );
  }
  const member = node.getName();
  const value = constants.get(member);
  if (value === undefined) {
    throw createEvaluationError(node, `Unsupported constant ${owner.getText()}.${member}`);
  }
  return value;
};

const getStaticPropertyName = (node: Node): string => {
  if (Node.isIdentifier(node)) {
    return node.getText();
  }
  if (Node.isStringLiteral(node) || Node.isNumericLiteral(node)) {
    return String(node.getLiteralValue());
  }
  throw createEvaluationError(node, 'Unsupported object property name');
};

const evaluateStaticExpression = (node: Node): StaticValue => {
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node) || Node.isNumericLiteral(node)) {
    return node.getLiteralValue();
  }
  if (Node.isTrueLiteral(node) || Node.isFalseLiteral(node)) {
    return node.getLiteralValue();
  }
  if (Node.isNullLiteral(node)) {
    return null;
  }
  if (
    Node.isParenthesizedExpression(node) ||
    Node.isAsExpression(node) ||
    Node.isSatisfiesExpression(node) ||
    Node.isTypeAssertion(node)
  ) {
    return evaluateStaticExpression(node.getExpression());
  }
  if (Node.isPrefixUnaryExpression(node)) {
    const value = evaluateStaticExpression(node.getOperand());
    if (typeof value !== 'number') {
      throw createEvaluationError(node, 'Unary plus and minus require a numeric literal');
    }
    if (node.getOperatorToken() === SyntaxKind.MinusToken) {
      return -value;
    }
    if (node.getOperatorToken() === SyntaxKind.PlusToken) {
      return value;
    }
    throw createEvaluationError(node, 'Only unary plus and minus are allowed');
  }
  if (Node.isArrayLiteralExpression(node)) {
    return node.getElements().map(element => evaluateStaticExpression(element));
  }
  if (Node.isObjectLiteralExpression(node)) {
    const result: StaticObject = {};
    for (const property of node.getProperties()) {
      if (!Node.isPropertyAssignment(property)) {
        throw createEvaluationError(property, 'Only explicit object property assignments are allowed');
      }
      const nameNode = property.getNameNode();
      if (Node.isComputedPropertyName(nameNode)) {
        throw createEvaluationError(property, 'Computed property names are not allowed');
      }
      Object.defineProperty(result, getStaticPropertyName(nameNode), {
        configurable: true,
        enumerable: true,
        value: evaluateStaticExpression(property.getInitializerOrThrow()),
        writable: true
      });
    }
    return result;
  }
  if (Node.isPropertyAccessExpression(node)) {
    return evaluatePropertyAccess(node);
  }

  throw createEvaluationError(node, 'Unsupported metadata expression');
};

const getMetadataOptions = (node: Node): EntityMetadataOptions => {
  const value = evaluateStaticExpression(node);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw createEvaluationError(node, 'Entity metadata must be an object literal');
  }
  if (typeof value.name !== 'string') {
    throw createEvaluationError(node, 'Entity metadata name must be a string');
  }
  return { ...value, name: value.name as EntityMetadataOptions['name'] };
};

const getPackageName = (filePath: string): string | undefined => {
  const cached = packageNameCache.get(filePath);
  if (cached !== undefined || packageNameCache.has(filePath)) return cached;

  let current = dirname(filePath);
  while (true) {
    const packageJsonPath = resolve(current, 'package.json');
    if (existsSync(packageJsonPath)) {
      const manifest: unknown = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
      const packageName = isRecord(manifest) && typeof manifest.name === 'string' ? manifest.name : undefined;
      packageNameCache.set(filePath, packageName);
      return packageName;
    }
    const parent = dirname(current);
    if (parent === current) {
      packageNameCache.set(filePath, undefined);
      return undefined;
    }
    current = parent;
  }
};

/**
 * 内置实体基类的元数据由生成器直接持有，不再静态求值它们的装饰器实参。
 *
 * @remarks
 * 只有 `@aiao/rx` 的 `EntityBase` 是内置的；插件包的抽象基类由生成器自带的
 * {@link IRepositoryGenerator.abstractEntityMetadata} 在 {@link createMetadataResolvers} 里并进来。
 * 不在表里的包一律走常规静态求值。
 */
const BUILTIN_METADATA_RESOLVERS = new Map<string, (className: string) => EntityMetadataOptions[] | undefined>([
  ['@aiao/rx', getEntityMetadataOptions]
]);

type MetadataResolver = (className: string) => EntityMetadataOptions[] | undefined;

/**
 * 把生成器自带的抽象基类元数据并入内置表，键为生成器声明的包名。
 *
 * @remarks
 * 只认同时给出 {@link IRepositoryGenerator.entityBaseModuleSpecifier} 与
 * {@link IRepositoryGenerator.abstractEntityMetadata} 的生成器：少了包名就只能按类名匹配，
 * 用户自己写的同名类会被插件的元数据顶替。
 *
 * 同一包名上叠加时保留原解析器兜底 —— 这不是错误兜底，而是让插件补充自己的基类
 * 而不必重述该包里已内置的那些。
 */
const createMetadataResolvers = (
  repositoryGenerators: readonly IRepositoryGenerator[]
): ReadonlyMap<string, MetadataResolver> => {
  if (repositoryGenerators.length === 0) return BUILTIN_METADATA_RESOLVERS;

  const resolvers = new Map(BUILTIN_METADATA_RESOLVERS);
  for (const { abstractEntityMetadata, entityBaseModuleSpecifier } of repositoryGenerators) {
    if (!abstractEntityMetadata || !entityBaseModuleSpecifier) continue;
    const previous = resolvers.get(entityBaseModuleSpecifier);
    resolvers.set(
      entityBaseModuleSpecifier,
      className => abstractEntityMetadata.get(className) ?? previous?.(className)
    );
  }
  return resolvers;
};

const getBuiltinMetadataOptions = (
  declaration: ClassDeclaration,
  resolvers: ReadonlyMap<string, MetadataResolver>
): EntityMetadataOptions[] | undefined => {
  const packageName = getPackageName(declaration.getSourceFile().getFilePath());
  const resolve = packageName ? resolvers.get(packageName) : undefined;
  const className = declaration.getName();
  return resolve && className ? resolve(className) : undefined;
};

const resolveAliasedSymbol = (symbol: MorphSymbol | undefined): MorphSymbol | undefined => {
  const visited = new Set<MorphSymbol>();
  while (symbol && !visited.has(symbol)) {
    visited.add(symbol);
    const aliased = symbol.getAliasedSymbol();
    if (!aliased || aliased === symbol) return symbol;
    symbol = aliased;
  }
  return symbol;
};

const getDecoratorCallee = (decorator: Decorator): Node => {
  const expression = decorator.getExpression();
  return Node.isCallExpression(expression) ? expression.getExpression() : expression;
};

const getDecoratorSymbolNode = (callee: Node): Node | undefined => {
  if (Node.isIdentifier(callee)) return callee;
  if (Node.isPropertyAccessExpression(callee)) return callee.getNameNode();
  return undefined;
};

interface DecoratorReferenceTraversal {
  exports: Set<string>;
  symbols: Set<MorphSymbol>;
}

const referencesEntityDecoratorExport = (
  sourceFile: SourceFile,
  exportName: string,
  traversal: DecoratorReferenceTraversal
): boolean => {
  const key = `${sourceFile.getFilePath()}:${exportName}`;
  if (traversal.exports.has(key)) return false;
  traversal.exports.add(key);

  const exportedSymbol = sourceFile.getExportSymbols().find(symbol => symbol.getName() === exportName);
  if (exportedSymbol && referencesEntityDecoratorSymbol(exportedSymbol, traversal)) return true;

  return sourceFile.getExportDeclarations().some(declaration => {
    const moduleName = declaration.getModuleSpecifierValue();
    const namedExport = declaration
      .getNamedExports()
      .find(specifier => (specifier.getAliasNode()?.getText() ?? specifier.getName()) === exportName);
    const sourceName = namedExport?.getName() ?? exportName;
    if (namedExport === undefined && declaration.getNamedExports().length > 0) return false;
    if (moduleName && ENTITY_DECORATOR_MODULES.has(moduleName)) {
      return ENTITY_DECORATOR_NAMES.has(sourceName);
    }
    const target = declaration.getModuleSpecifierSourceFile();
    return target ? referencesEntityDecoratorExport(target, sourceName, traversal) : false;
  });
};

const referencesEntityDecoratorSymbol = (symbol: MorphSymbol, traversal: DecoratorReferenceTraversal): boolean => {
  if (traversal.symbols.has(symbol)) return false;
  traversal.symbols.add(symbol);

  for (const declaration of symbol.getDeclarations()) {
    if (Node.isImportSpecifier(declaration)) {
      const importDeclaration = declaration.getImportDeclaration();
      const moduleName = importDeclaration.getModuleSpecifierValue();
      const importedName = declaration.getName();
      if (ENTITY_DECORATOR_MODULES.has(moduleName) && ENTITY_DECORATOR_NAMES.has(importedName)) return true;
      const target = importDeclaration.getModuleSpecifierSourceFile();
      if (target && referencesEntityDecoratorExport(target, importedName, traversal)) return true;
    }
    if (Node.isExportSpecifier(declaration)) {
      const exportDeclaration = declaration.getExportDeclaration();
      const moduleName = exportDeclaration.getModuleSpecifierValue();
      const exportedName = declaration.getName();
      if (moduleName && ENTITY_DECORATOR_MODULES.has(moduleName) && ENTITY_DECORATOR_NAMES.has(exportedName)) {
        return true;
      }
      const target = exportDeclaration.getModuleSpecifierSourceFile();
      if (target && referencesEntityDecoratorExport(target, exportedName, traversal)) return true;
    }
  }

  const aliased = symbol.getAliasedSymbol();
  return aliased && aliased !== symbol ? referencesEntityDecoratorSymbol(aliased, traversal) : false;
};

const resolveEntityDecoratorName = (decorator: Decorator): string | undefined => {
  const callee = getDecoratorCallee(decorator);
  const symbolNode = getDecoratorSymbolNode(callee);
  const sourceSymbol = symbolNode?.getSymbol();
  const symbol = resolveAliasedSymbol(sourceSymbol);
  const name = symbol?.getName();
  const expectedPackage = name ? ENTITY_DECORATOR_PACKAGES.get(name) : undefined;
  const declarationPackages = new Set(
    (symbol?.getDeclarations() ?? []).map(declaration => getPackageName(declaration.getSourceFile().getFilePath()))
  );

  if (expectedPackage && declarationPackages.has(expectedPackage)) return name;

  const syntaxName = decorator.getName();
  const referencesEntityDecorator =
    sourceSymbol ? referencesEntityDecoratorSymbol(sourceSymbol, { exports: new Set(), symbols: new Set() }) : false;
  if (ENTITY_DECORATOR_NAMES.has(syntaxName) || referencesEntityDecorator) {
    throw createEvaluationError(
      decorator,
      `${syntaxName} must resolve to an entity decorator exported by ${[...ENTITY_DECORATOR_MODULES].join(' or ')}` +
        describeUnresolvedImport(callee)
    );
  }
  return undefined;
};

const applyRepositoryType = (decorator: EntityDecoratorInfo): EntityDecoratorInfo => {
  switch (decorator.name) {
    case 'Entity':
      decorator.metadataOptions.repository ??= REPOSITORY_TYPE_REPOSITORY;
      break;
    case 'TreeEntity':
      decorator.metadataOptions.repository = REPOSITORY_TYPE_TREE_REPOSITORY;
      break;
    case 'GraphEntity':
      decorator.metadataOptions.repository = REPOSITORY_TYPE_GRAPH_REPOSITORY;
      break;
  }
  return decorator;
};

const extractEntityDecorators = (node: Node): EntityDecoratorInfo[] => {
  if (!Node.isDecoratable(node)) return [];

  return node.getDecorators().flatMap(decorator => {
    const name = resolveEntityDecoratorName(decorator);
    if (!name) return [];

    const expression = decorator.getExpression();
    if (!Node.isCallExpression(expression)) {
      throw createEvaluationError(decorator, `${name} must be called with one metadata object`);
    }

    const args = expression.getArguments();
    if (args.length !== 1) {
      throw createEvaluationError(decorator, `${name} requires exactly one metadata object`);
    }

    return [applyRepositoryType({ name, metadataOptions: getMetadataOptions(args[0]) })];
  });
};

const transpileGetter = (source: string): string => {
  const output = ts.transpileModule(`class EntitySource {\n${source}\n}`, {
    compilerOptions: { target: ScriptTarget.ES2022 }
  }).outputText;
  const bodyStart = output.indexOf('{');
  const bodyEnd = output.lastIndexOf('}');
  if (bodyStart < 0 || bodyEnd <= bodyStart) {
    throw new Error('Failed to transpile entity getter');
  }
  return output.slice(bodyStart + 1, bodyEnd).trim();
};

/** 全局作用域里的声明：lib 等脚本文件的顶层，或模块里的 `declare global`。 */
const isGlobalDeclaration = (declaration: Node): boolean =>
  !ts.isExternalModule(declaration.getSourceFile().compilerNode) ||
  declaration
    .getAncestors()
    .some(
      ancestor => Node.isModuleDeclaration(ancestor) && ancestor.getDeclarationKind() === ModuleDeclarationKind.Global
    );

const isInside = (node: Node, container: Node): boolean =>
  node === container || node.getFirstAncestor(ancestor => ancestor === container) !== undefined;

/** 类型位置的标识符转译后就不存在了，不构成运行时引用。 */
const isTypePosition = (identifier: Node, getter: Node): boolean => {
  for (let current = identifier.getParent(); current && current !== getter; current = current.getParent()) {
    if (Node.isTypeNode(current)) return true;
  }
  return false;
};

const isRuntimeReference = (identifier: Identifier, getter: GetAccessorDeclaration): boolean => {
  if (identifier === getter.getNameNode()) return false;
  const parent = identifier.getParent();
  if (Node.isPropertyAccessExpression(parent) && parent.getNameNode() === identifier) return false;
  return !isTypePosition(identifier, getter);
};

const referencedSymbol = (identifier: Identifier): MorphSymbol | undefined => {
  const parent = identifier.getParent();
  return Node.isShorthandPropertyAssignment(parent) ? parent.getValueSymbol() : identifier.getSymbol();
};

/**
 * 生成器只把 getter 自身的代码搬进生成的实体类，模块里的其他绑定（同文件的 helper、
 * import 进来的值，包括恰好也被生成物导入的核心导出）不会跟过去——生成能成功，
 * 读取 getter 时才抛 ReferenceError。这里找出 getter 里第一个这样的引用。
 *
 * @remarks
 * 可携带的只有 `this`、getter 自己的局部变量、全局对象与实体类自身；
 * 只在类型位置出现的模块类型转译后即消失，不算引用。
 */
const findForeignBinding = (getter: GetAccessorDeclaration, entity: ClassDeclaration): Identifier | undefined =>
  getter.getDescendantsOfKind(SyntaxKind.Identifier).find(identifier => {
    if (!isRuntimeReference(identifier, getter)) return false;
    const declarations = referencedSymbol(identifier)?.getDeclarations() ?? [];
    return declarations.some(
      declaration => declaration !== entity && !isInside(declaration, getter) && !isGlobalDeclaration(declaration)
    );
  });

const toSourceGetter = (getter: GetAccessorDeclaration, entity: ClassDeclaration): EntitySourceGetter => {
  const foreign = findForeignBinding(getter, entity);
  if (foreign) {
    const sourceFile = foreign.getSourceFile();
    const { column, line } = sourceFile.getLineAndColumnAtPos(foreign.getStart());
    throw new Error(
      `Cannot preserve entity getter at ${sourceFile.getFilePath()}:${line}:${column}: ` +
        `${entity.getName() ?? '<anonymous>'}.${getter.getName()} references "${foreign.getText()}", which is declared ` +
        'outside the getter. Generated getters only keep their own code: use this, local variables and globals.'
    );
  }
  return {
    name: getter.getName(),
    returnType: getter.getReturnTypeNode()?.getText() ?? getter.getReturnType().getText(getter),
    runtime: transpileGetter(getter.getText()),
    docs: getter
      .getJsDocs()
      .map(doc => doc.getDescription().trim())
      .filter(Boolean)
  };
};

/** 分析实体文件并返回可生成的静态元数据。 */
export default (filePath: string, project?: Project, options?: AnalyzeFileOptions): AnalyzeFileResult[] => {
  const metadataResolvers = createMetadataResolvers(options?.repositoryGenerators ?? []);
  if (!project) {
    globalProject ??= createAnalysisProject([filePath]);
    project = globalProject;
  }

  const sourceFile = project.getSourceFile(filePath) ?? project.addSourceFileAtPath(filePath);
  project.resolveSourceFileDependencies();
  const classes = sourceFile.getClasses();

  const collectClassMetadata = (
    declaration: ClassDeclaration,
    visited = new Set<string>()
  ): EntityMetadataOptions[] => {
    const className = declaration.getName();
    const builtinMetadata = getBuiltinMetadataOptions(declaration, metadataResolvers);
    if (builtinMetadata) return builtinMetadata;

    const key = `${declaration.getSourceFile().getFilePath()}:${declaration.getStart()}`;
    if (visited.has(key)) {
      throw createEvaluationError(declaration, `Circular class inheritance detected for ${className ?? '<anonymous>'}`);
    }
    visited.add(key);

    const extendsClause = declaration.getExtends();
    const baseClass = declaration.getBaseClass();
    if (extendsClause && !baseClass) {
      throw createEvaluationError(declaration, `Cannot resolve base class ${extendsClause.getExpression().getText()}`);
    }

    const parentMetadata = baseClass ? collectClassMetadata(baseClass, visited) : [];
    const decorators = extractEntityDecorators(declaration);
    if (decorators.length > 1) {
      throw createEvaluationError(declaration, `Class ${className ?? '<anonymous>'} has multiple entity decorators`);
    }
    const metadataOptions = decorators[0]?.metadataOptions;
    return metadataOptions ? [...parentMetadata, metadataOptions] : parentMetadata;
  };

  const result: AnalyzeFileResult[] = [];
  for (const declaration of classes) {
    const className = declaration.getName();
    if (!className) continue;

    const decorators = extractEntityDecorators(declaration);
    if (decorators.length > 1) {
      throw createEvaluationError(declaration, `Class ${className} has multiple entity decorators`);
    }
    const entityDecorator = decorators[0];
    if (!entityDecorator) continue;

    const baseClass = declaration.getBaseClass();
    const extendsClause = declaration.getExtends();
    if (extendsClause && !baseClass) {
      throw createEvaluationError(declaration, `Cannot resolve base class ${extendsClause.getExpression().getText()}`);
    }

    result.push({
      decoratorName: entityDecorator.name,
      metadataOptions: entityDecorator.metadataOptions,
      implements: declaration.getImplements().map(implemented => implemented.getText()),
      extendMetadataOptions: baseClass ? collectClassMetadata(baseClass) : [],
      sourceGetters: declaration.getGetAccessors().map(getter => toSourceGetter(getter, declaration))
    });
  }
  return result;
};
