import { PropertyType, RelationKind, type EntityMetadata } from '@aiao/rx';
import { isGeneratedComputedProperty } from '../generators/entity-properties.js';
import type { RepositoryGeneratorSymbols } from '../generators/RepositoryGenerator.interface.js';
import type { AiaoRxClientGenerator } from './AiaoRxClientGenerator.js';
import { DEFAULT_ENTITY_BASE_MODULE, getFlatMapInterfaceName } from './AiaoRxClientGenerator.utils.js';
import type { MethodDeclarationStructure, OptionalKind, PropertyDeclarationStructure } from './ts-morph-browser.js';

const NAMESPACE_PUBLIC = 'public';
const REPOSITORY_TYPE_REPOSITORY = 'Repository';
// `EntityBase`（基类签名）与 `ENTITY_STATIC_TYPES`（静态类型成员）每个声明文件都会导入
const FIXED_RX_TYPE_IMPORTS = ['ENTITY_STATIC_TYPES', 'EntityBase', 'EntityType', 'IEntity', 'RuleGroupBase', 'UUID'];
const FIXED_RXJS_TYPE_IMPORTS = ['Observable'];

interface GeneratedSymbol {
  entity: string;
  kind: string;
  scope: string;
  source: string;
  symbol: string;
}

class GeneratedSymbolTable {
  readonly #symbols = new Map<string, GeneratedSymbol>();

  add(symbol: GeneratedSymbol): void {
    const key = `${symbol.scope}\0${symbol.symbol}`;
    const existing = this.#symbols.get(key);
    if (existing) {
      const collisionKind = symbol.kind === 'split output file' ? 'colliding output file' : symbol.kind;
      throw new Error(
        `Generated symbol collision for entity "${symbol.entity}": ${collisionKind} "${symbol.symbol}" from ` +
          `${existing.source} conflicts with ${symbol.source}`
      );
    }
    this.#symbols.set(key, symbol);
  }
}

const hasKeyValueInterface = (property: EntityMetadata['properties'][number]): boolean =>
  property.type === PropertyType.keyValue && 'properties' in property && property.properties.length > 0;

/**
 * 收集一个实体上所有会被写入的生成器符号，按 `entity-definition` 的生成轮次取。
 *
 * @remarks
 * 扩展类型的实体先跑一轮基类 `Repository` 再跑自身生成器，两轮各自报一次；
 * 不实现 `declareSymbols` 的生成器不占名，其产物只在落盘阶段的成员校验里兜底。
 */
const declaredSymbols = (
  generator: AiaoRxClientGenerator,
  metadata: EntityMetadata
): { generatorName: string; symbols: RepositoryGeneratorSymbols }[] => {
  const repoType = metadata.repository || REPOSITORY_TYPE_REPOSITORY;
  const rounds =
    repoType === REPOSITORY_TYPE_REPOSITORY ?
      [generator.getRepositoryGenerator(REPOSITORY_TYPE_REPOSITORY)]
    : [generator.getRepositoryGenerator(REPOSITORY_TYPE_REPOSITORY), generator.getRepositoryGenerator(repoType)];

  return rounds.flatMap(repoGenerator => {
    const symbols = repoGenerator?.declareSymbols?.(metadata);
    return symbols ? [{ generatorName: repoGenerator!.name, symbols }] : [];
  });
};

const addEntityMemberSymbols = (
  table: GeneratedSymbolTable,
  generator: AiaoRxClientGenerator,
  metadata: EntityMetadata
): void => {
  const scope = `entity:${metadata.name}:instance`;
  const addMember = (symbol: string, source: string): void => {
    table.add({ entity: metadata.name, kind: 'instance member', scope, source, symbol });
  };

  metadata.properties.forEach(property =>
    addMember(property.name, `entity property "${metadata.name}.${property.name}"`)
  );
  Array.from(metadata.computedPropertyMap.values())
    .filter(property => isGeneratedComputedProperty(metadata, property))
    .forEach(property => addMember(property.name, `computed property "${metadata.name}.${property.name}"`));
  generator
    .getSourceGetters(metadata)
    .forEach(getter => addMember(getter.name, `source getter "${metadata.name}.${getter.name}"`));

  metadata.relationMap.forEach(relation => {
    const source = `relation "${metadata.name}.${relation.name}" derived member`;
    addMember(`${relation.name}$`, source);
    if (relation.kind === RelationKind.ONE_TO_ONE || relation.kind === RelationKind.MANY_TO_ONE) {
      addMember(`${relation.name}Id`, source);
    }
  });

  declaredSymbols(generator, metadata).forEach(({ generatorName, symbols }) =>
    symbols.instanceMembers?.forEach(symbol =>
      addMember(symbol, `Repository generator "${generatorName}" instance property "${symbol}"`)
    )
  );
};

const addEntityTypeSymbols = (
  table: GeneratedSymbolTable,
  generator: AiaoRxClientGenerator,
  metadata: EntityMetadata
): void => {
  const scope = generator.config.splitFiles ? `types:${metadata.name}` : 'types:index';
  const exportedScope = generator.config.splitFiles ? 'types:index:exports' : scope;
  const addType = (symbol: string, source: string, exported = false): void => {
    table.add({
      entity: metadata.name,
      kind: 'top-level type',
      scope,
      source,
      symbol
    });
    if (exported && exportedScope !== scope) {
      table.add({ entity: metadata.name, kind: 'top-level type', scope: exportedScope, source, symbol });
    }
  };

  addType(metadata.name, `entity declaration "${metadata.name}"`, true);
  addType(`${metadata.name}InitData`, `entity "${metadata.name}" initialization interface`, true);
  addType(`${metadata.name}StaticTypes`, `entity "${metadata.name}" static types interface`, true);

  declaredSymbols(generator, metadata).forEach(({ generatorName, symbols }) =>
    symbols.types?.forEach(({ exported, name }) =>
      addType(name, `Repository generator "${generatorName}" type "${name}"`, exported)
    )
  );

  const properties = [
    ...metadata.properties,
    ...Array.from(metadata.computedPropertyMap.values()).filter(property =>
      isGeneratedComputedProperty(metadata, property)
    )
  ];
  properties.forEach(property => {
    if (!hasKeyValueInterface(property)) return;
    addType(
      getFlatMapInterfaceName(property, metadata),
      `keyValue property "${metadata.name}.${property.name}" interface`,
      true
    );
  });
};

const addFixedDeclarationImportSymbols = (table: GeneratedSymbolTable, generator: AiaoRxClientGenerator): void => {
  // split 模式一个实体一个 `.d.ts` 作用域；合并模式所有实体共用 `types:index`。
  const scopes: [string, EntityMetadata[]][] =
    generator.config.splitFiles ?
      Array.from(generator.metadataSet, metadata => [`types:${metadata.name}`, [metadata]])
    : [['types:index', Array.from(generator.metadataSet)]];
  scopes.forEach(([scope, scopeMetadata]) => {
    const addImport = (symbol: string, source: string): void =>
      table.add({ entity: symbol, kind: 'declaration import', scope, source, symbol });
    FIXED_RX_TYPE_IMPORTS.forEach(symbol => addImport(symbol, `fixed AiaoRX import "${symbol}"`));
    FIXED_RXJS_TYPE_IMPORTS.forEach(symbol => addImport(symbol, `fixed RxJS import "${symbol}"`));
    // 插件基类接口（如树的 `ITreeEntity`）不是固定的 AiaoRx 导入：它随生成器的
    // `entityBaseModuleSpecifier` 从插件包取，只有该作用域里确实有这类实体时才占名。
    const entityInterfaces = new Set(
      scopeMetadata.flatMap(metadata =>
        declaredSymbols(generator, metadata).flatMap(({ symbols }) => symbols.entityInterfaces ?? [])
      )
    );
    entityInterfaces.forEach(symbol => addImport(symbol, `entity base interface import "${symbol}"`));
    // 插件基类（`extends` 的第一项）同样按名导入；与固定导入同名同源的（核心 `EntityBase`）不重复占名
    baseClassImports(generator, scopeMetadata)
      .filter(({ module, symbol }) => module !== DEFAULT_ENTITY_BASE_MODULE || !FIXED_RX_TYPE_IMPORTS.includes(symbol))
      .forEach(({ symbol }) => addImport(symbol, `entity base class import "${symbol}"`));
  });
};

/** 一组实体的 `extends` 基类导入，按（名字，模块）去重。 */
const baseClassImports = (
  generator: AiaoRxClientGenerator,
  metadataList: readonly EntityMetadata[]
): { module: string; symbol: string }[] => {
  const imports = new Map<string, { module: string; symbol: string }>();
  metadataList.forEach(metadata => {
    const symbol = metadata.extends[0];
    if (!symbol) return;
    const module =
      generator.getRepositoryGenerator(metadata.repository || REPOSITORY_TYPE_REPOSITORY)?.entityBaseModuleSpecifier ??
      DEFAULT_ENTITY_BASE_MODULE;
    imports.set(JSON.stringify([module, symbol]), { module, symbol });
  });
  return [...imports.values()];
};

/**
 * 运行时模块里的绑定：`extends` 基类的导入与 `let <实体名>`。
 *
 * @remarks
 * 合并模式全部实体共用 `index.js` 一个作用域，split 模式一个实体一个文件。实体名与基类导入同名时
 * 产物是 `import { EntityBase }` + `let EntityBase`，模块加载即 SyntaxError，必须在生成前拒绝。
 * `Entity` / `__decorateClass` / `PropertyType` / `RelationKind` / `ENTITIES` 已由实体名保留字挡住。
 */
const addRuntimeSymbols = (table: GeneratedSymbolTable, generator: AiaoRxClientGenerator): void => {
  const scopes: [string, EntityMetadata[]][] =
    generator.config.splitFiles ?
      Array.from(generator.metadataSet, metadata => [`runtime:${metadata.name}`, [metadata]])
    : [['runtime:index', Array.from(generator.metadataSet)]];
  scopes.forEach(([scope, scopeMetadata]) => {
    baseClassImports(generator, scopeMetadata).forEach(({ symbol }) =>
      table.add({
        entity: symbol,
        kind: 'runtime import',
        scope,
        source: `entity base class import "${symbol}"`,
        symbol
      })
    );
    scopeMetadata.forEach(({ name }) =>
      table.add({
        entity: name,
        kind: 'runtime binding',
        scope,
        source: `entity class binding "${name}"`,
        symbol: name
      })
    );
  });
};

const addAiaoRxInterfaceSymbols = (table: GeneratedSymbolTable, metadataSet: ReadonlySet<EntityMetadata>): void => {
  const groups = new Map<string, EntityMetadata[]>();
  metadataSet.forEach(metadata => {
    const namespace = metadata.namespace || NAMESPACE_PUBLIC;
    const key = namespace === NAMESPACE_PUBLIC ? `${namespace}:${metadata.name}` : namespace;
    const group = groups.get(key);
    if (group) {
      group.push(metadata);
      return;
    }
    groups.set(key, [metadata]);
  });

  groups.forEach(group => {
    const first = group[0]!;
    const namespace = first.namespace || NAMESPACE_PUBLIC;
    const symbol = namespace === NAMESPACE_PUBLIC ? first.name : namespace;
    const source =
      namespace === NAMESPACE_PUBLIC ?
        `entity "${first.name}" AiaoRX interface member "${symbol}"`
      : `namespace "${namespace}" AiaoRX interface member "${symbol}"`;
    table.add({
      entity: first.name,
      kind: 'AiaoRX interface member',
      scope: 'module:@aiao/rx:AiaoRx',
      source,
      symbol
    });
  });
};

const addSplitFileSymbols = (table: GeneratedSymbolTable, metadataSet: ReadonlySet<EntityMetadata>): void => {
  metadataSet.forEach(metadata => {
    const addFile = (fileName: string, fileKind: string): void => {
      table.add({
        entity: metadata.name,
        kind: 'split output file',
        scope: 'split-files',
        source: `entity "${metadata.name}" split ${fileKind} file`,
        symbol: fileName.toLowerCase()
      });
    };
    addFile(`${metadata.name}.js`, 'JavaScript');
    addFile(`${metadata.name}.d.ts`, 'declaration');
  });
};

/** 在创建输出 Project 前校验能由元数据确定的全部生成符号。 */
export const validateGeneratedOutputSymbols = (generator: AiaoRxClientGenerator): void => {
  const table = new GeneratedSymbolTable();
  // 运行时撞名让模块根本加载不了，先报它
  addRuntimeSymbols(table, generator);
  addFixedDeclarationImportSymbols(table, generator);
  generator.metadataSet.forEach(metadata => {
    addEntityMemberSymbols(table, generator, metadata);
    addEntityTypeSymbols(table, generator, metadata);
  });
  addAiaoRxInterfaceSymbols(table, generator.metadataSet);
  if (generator.config.splitFiles) addSplitFileSymbols(table, generator.metadataSet);
};

type ClassProperty = OptionalKind<PropertyDeclarationStructure>;
type ClassMethod = OptionalKind<MethodDeclarationStructure>;

/** 校验 Repository 插件实际写入的成员；同侧 method/method 视为合法重载。 */
export const validateGeneratedClassMembers = (
  entity: string,
  properties: readonly ClassProperty[],
  methods: readonly ClassMethod[],
  sources: WeakMap<object, string>
): void => {
  const members = new Map<string, { kind: 'method' | 'property'; source: string }>();
  const keyOf = (name: string, isStatic: boolean | undefined): string => `${isStatic ? 'static' : 'instance'}\0${name}`;

  properties.forEach(property => {
    const key = keyOf(property.name, property.isStatic);
    const source = sources.get(property) ?? `generated property "${property.name}"`;
    const existing = members.get(key);
    if (existing) {
      throw new Error(
        `Generated symbol collision for entity "${entity}": ${property.isStatic ? 'static' : 'instance'} member ` +
          `"${property.name}" from ${existing.source} conflicts with ${source}`
      );
    }
    members.set(key, { kind: 'property', source });
  });

  methods.forEach(method => {
    const key = keyOf(method.name, method.isStatic);
    const source = sources.get(method) ?? `generated method "${method.name}"`;
    const existing = members.get(key);
    if (existing?.kind === 'property') {
      throw new Error(
        `Generated symbol collision for entity "${entity}": ${method.isStatic ? 'static' : 'instance'} member ` +
          `"${method.name}" from ${existing.source} conflicts with ${source}`
      );
    }
    members.set(key, { kind: 'method', source: existing?.source ?? source });
  });
};
