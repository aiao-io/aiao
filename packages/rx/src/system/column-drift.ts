/**
 * @fileoverview 已有表的列与实体声明的比对（US-045），两种后端共用。
 *
 * 「库里有哪些列」与「怎么写语句」是方言，由适配器给出；声明了哪些列、什么算对不上、哪些能自动补只有这一份，
 * 免得同一个应用在两种后端上一边打得开、一边打不开。
 */
import { isFunction } from '@aiao/utils';
import {
  type AiaoRxColumnDrift,
  type AiaoRxColumnDriftColumn,
  AiaoRxColumnDriftError,
  type AiaoRxColumnDriftReason,
  AiaoRxError
} from '../AiaoRxError.js';
import { isAdvancedIndex } from '../entity/advanced-index.js';
import { isConditionalUniqueIndex } from '../entity/conditional-unique-index.js';
import { ENTITY_BASE_METADATA_OPTIONS } from '../entity/entity-base.js';
import { getEntityColumnName } from '../entity/entity-field.utils.js';
import type { EntityType } from '../entity/entity.interface.js';
import { PropertyType, RelationKind } from '../entity/metadata-options.interface.js';
import type { EntityIndexMetadata, EntityMetadata } from '../entity/metadata.interface.js';
import type { EntityPropertyMetadata } from '../entity/property-types.interface.js';
import type { EntityRelationMetadata } from '../entity/relation-types.interface.js';
import { getEntityMetadata } from '../rx-utils.js';
import type { MigrationColumn } from '../transaction/transaction-executor.interface.js';

/** 实体声明的全部物理列名：属性在前、外键在后，与建表的列序一致；不含 `gc_` 生成列。 */
export const declaredColumnNames = (metadata: EntityMetadata): string[] => [
  ...Array.from(metadata.propertyMap.values(), property => property.columnName),
  ...metadata.foreignKeyColumnNames
];

/**
 * 从 `EntityBase` 之外的基类继承来的列名，排好序；没有就是 `undefined`。
 *
 * @param metadata - 实体元数据
 *
 * @remarks
 * 结构指纹取实体的 `properties` 与 `relations`，那只是本类声明的。只给基类加字段时子类的指纹不变，
 * 旧库一直走快速路径，可写检出位的第二套表也不重建，所以引导指纹与表集指纹要另外带上这一份。
 * 只继承 `EntityBase` 的实体没有这一份，表集指纹与以前逐字相同，已经开着的检出位不会因此整套重建。
 *
 * @internal
 */
export const inheritedColumnNames = (metadata: EntityMetadata): readonly string[] | undefined => {
  const own = new Set([
    ...(ENTITY_BASE_METADATA_OPTIONS.properties ?? []).map(({ name }) => name),
    ...metadata.properties.map(({ columnName }) => columnName),
    ...metadata.relations.map(relation => ('columnName' in relation ? relation.columnName : undefined))
  ]);
  const inherited = declaredColumnNames(metadata).filter(column => !own.has(column));
  return inherited.length > 0 ? inherited.sort() : undefined;
};

/** 外键列落在本表上的关系。 */
type ForeignKeyRelation = Extract<EntityRelationMetadata, { kind: RelationKind.ONE_TO_ONE | RelationKind.MANY_TO_ONE }>;

/**
 * 旧行在这一列上全是同一个值（默认值或空），它参与的唯一索引会不会因此撞上。
 *
 * 组合索引也算：撞不撞要看别的列存了什么，那是数据的事，同一个应用不该在有的设备上打得开、有的打不开。
 */
const uniqueIndexReason = (
  metadata: EntityMetadata,
  column: string,
  filled: boolean
): AiaoRxColumnDriftReason | undefined => {
  const unique = plainIndexesUsing(metadata, [column]).filter(index => index.unique);
  if (filled && unique.length > 0) return 'unique-default';
  return unique.some(({ normalized }) => normalized) ? 'unique-normalized' : undefined;
};

const relationReason = (relation: ForeignKeyRelation): AiaoRxColumnDriftReason | undefined => {
  if (!relation.nullable) return 'required';
  return 'default' in relation && relation.default !== undefined ? 'relation-default' : undefined;
};

/** 补出来的列，旧行得到的是不是常量默认值；加密、函数与二进制的默认值写不进建表语句，旧行是空。 */
const fillsExistingRows = ({ encrypted, default: value, type }: EntityPropertyMetadata): boolean =>
  encrypted !== true && value !== undefined && value !== null && !isFunction(value) && type !== PropertyType.binary;

/**
 * 重放一条没给这个字段的新增记录时，该不该留空，而不是补默认值。
 *
 * @param property - 属性元数据
 *
 * @remarks
 * 没给值的多半是加字段之前写下的记录。可空字段的函数默认值与加密默认值在补列时写不进旧行，旧行是空；
 * 重放时再算一个，同一行每切一次分支就换一个值，加密的还要先解锁才写得进去。必填字段不能为空，照旧补默认值。
 * 用户新建记录不经过这里，默认值由 `save()` 补。
 *
 * @internal
 */
export const replaysMissingValueAsNull = (property: EntityPropertyMetadata): boolean =>
  property.nullable === true && (property.encrypted === true || isFunction(property.default));

const propertyReason = (property: EntityPropertyMetadata): AiaoRxColumnDriftReason | undefined => {
  if ('primary' in property && property.primary) return 'primary-key';
  // 加密字段的默认值从来不写进建表语句：可空的补出来是空，非空的没有值可填
  if (property.encrypted === true) return property.nullable ? undefined : 'encrypted-required';
  const value: unknown = property.default;
  if (value === 'CURRENT_TIMESTAMP' || value === 'now()') return 'current-time-default';
  if (value === undefined || value === null) return property.nullable ? undefined : 'required';
  if (!fillsExistingRows(property)) return property.nullable ? undefined : 'function-default';
  return property.unique ? 'unique-default' : undefined;
};

/**
 * 缺的这一列为什么不能自动补；能补就是 `undefined`。
 *
 * @param metadata - 实体元数据
 * @param column - 声明里的物理列名
 *
 * @remarks
 * 只看声明，不看表里有没有数据：同一个应用在每台设备上结论相同。
 */
export const columnDriftReason = (metadata: EntityMetadata, column: string): AiaoRxColumnDriftReason | undefined => {
  const composite = (metadata.foreignKeys ?? []).flatMap(({ properties }) => properties);
  if (composite.some(name => getEntityColumnName(metadata, name) === column)) return 'composite-foreign-key';
  const relation = Array.from(metadata.foreignKeyRelationMap.values()).find(({ columnName }) => columnName === column);
  if (relation) {
    return relationReason(relation as ForeignKeyRelation) ?? uniqueIndexReason(metadata, column, false);
  }
  const property = Array.from(metadata.propertyMap.values()).find(({ columnName }) => columnName === column);
  if (!property) throw new AiaoRxError(`实体 ${metadata.namespace}/${metadata.name} 没有声明列 ${column}`);
  return propertyReason(property) ?? uniqueIndexReason(metadata, column, fillsExistingRows(property));
};

/**
 * 用到任一给定列的普通索引（含组合索引），给补列之后建索引用。
 *
 * @param metadata - 实体元数据
 * @param columns - 刚补上的物理列名
 *
 * @remarks
 * 条件唯一索引与高级索引不在内：它们是存储约束，已有的表上只查漂移，由迁移处理（US-030）。
 */
export const plainIndexesUsing = (metadata: EntityMetadata, columns: readonly string[]): EntityIndexMetadata[] =>
  Array.from(metadata.indexMap.values()).filter(index => {
    if (isConditionalUniqueIndex(index) || isAdvancedIndex(metadata, index)) return false;
    const fields = index.properties?.length ? index.properties : [index.name];
    return fields.some(field => columns.includes(getEntityColumnName(metadata, field) ?? field));
  });

/**
 * 把迁移里写明的一列写成属性声明，适配器据此按建表的同一套规则生成列类型与取值检查。
 *
 * @param metadata - 这一列所在的实体
 * @param column - 迁移里的列定义
 * @param foreignKeyStatements - 这一列是外键时，补它要执行的语句；写进报错
 * @throws {@link AiaoRxError} 实体把这一列声明成关系的外键：定义里没有引用谁，补出来就少了外键约束
 */
export const migrationColumnProperty = (
  metadata: EntityMetadata,
  column: MigrationColumn,
  foreignKeyStatements: () => readonly string[]
): EntityPropertyMetadata => {
  if (metadata.foreignKeyColumnNames.includes(column.name)) {
    throw new AiaoRxError(
      `addColumn 补不了外键列 ${metadata.namespace}/${metadata.name}.${column.name}，` +
        `改用 executor.query 依次执行：\n${foreignKeyStatements().join('\n')}`
    );
  }
  return { ...column, columnName: column.name, nullable: true } as EntityPropertyMetadata;
};

const entityKey = (namespace: string, name: string): string => `${namespace}/${name}`;

/** `ensureSchema` 要看的实体。 */
export interface SchemaEntities {
  /** 迁移点名的实体：表还没建的建表，都按表里现有的列重建变更触发器 */
  readonly requested: readonly EntityType[];
  /** 它们的外键与中间表一路引用到的其余实体，只在表还没建时建 */
  readonly referenced: readonly EntityType[];
}

/**
 * 找出 `ensureSchema` 要看的实体。
 *
 * @param EntityTypes - 迁移点名的实体
 * @param registered - 已注册的业务实体，只在里面找；系统实体不在内，它们的表早就建好了
 * @throws {@link AiaoRxError} 点名的实体没有注册，或者是系统实体
 */
export const resolveSchemaEntities = (
  EntityTypes: readonly EntityType[],
  registered: readonly EntityType[]
): SchemaEntities => {
  const known = new Map(
    registered.map(EntityType => {
      const { namespace, name } = getEntityMetadata(EntityType);
      return [entityKey(namespace, name), EntityType] as const;
    })
  );
  const requested = new Set(
    EntityTypes.map(EntityType => {
      const { namespace, name } = getEntityMetadata(EntityType);
      const registeredType = known.get(entityKey(namespace, name));
      if (!registeredType) throw new AiaoRxError(`${entityKey(namespace, name)} 不是这个实例注册的业务实体`);
      return registeredType;
    })
  );
  const found = new Set(requested);
  // Set 遍历时能走到新加进来的项，一路找到没有新的为止
  for (const EntityType of found) {
    const metadata = getEntityMetadata(EntityType);
    const targets = [
      ...Array.from(metadata.relationMap.values()).filter(({ kind }) => kind !== RelationKind.ONE_TO_MANY),
      ...(metadata.foreignKeys ?? [])
    ];
    for (const target of targets) {
      const junction = 'junctionEntityType' in target ? target.junctionEntityType : undefined;
      const referenced =
        junction ?? known.get(entityKey(target.mappedNamespace ?? metadata.namespace, target.mappedEntity));
      if (referenced) found.add(referenced);
    }
  }
  return { requested: [...requested], referenced: [...found].filter(EntityType => !requested.has(EntityType)) };
};

/** 一张表的现状，由适配器读目录得出。 */
export interface EntityTableColumns {
  readonly metadata: EntityMetadata;
  /** 声明了、表里没有的列；写的是声明的名字。表还没建时不用填 */
  readonly missing: readonly string[];
  /** 表里有、没有声明，又非空且没有默认值的列 */
  readonly extra: readonly string[];
}

/**
 * 应用迁移这一次补上的列：迁移之前缺、现在有了，不管是用 `addColumn`、手写 `ALTER TABLE` 还是改名得来的。
 *
 * @param before - 迁移之前的现状；那时表还没建（或还叫别的名字）就是 `undefined`
 * @param after - 迁移之后的现状
 *
 * @remarks
 * 迁移只管加列，声明里要求的索引由平台在收尾时补建。以前的升级就补上的列不在内：那时没建的唯一索引，
 * 旧数据可能早就不满足了。
 */
export const migratedColumns = (before: EntityTableColumns | undefined, after: EntityTableColumns): string[] =>
  (before?.missing ?? []).filter(column => !after.missing.includes(column));

/** 两种语句的写法，由适配器给出。 */
export interface ColumnDriftStatements {
  /** 把缺的列补成可空列 */
  readonly add: (metadata: EntityMetadata, column: string) => readonly string[];
  /** 删掉多出来的列；这个库删不掉它就给空数组。只在一定会抛错时调用 */
  readonly drop: (metadata: EntityMetadata, column: string) => Promise<readonly string[]>;
}

const missingColumn = (
  metadata: EntityMetadata,
  column: string,
  statements: ColumnDriftStatements
): AiaoRxColumnDriftColumn => {
  const reason = columnDriftReason(metadata, column);
  return { column, ...(reason && { reason }), statements: statements.add(metadata, column) };
};

const describeDrift = async (
  { metadata, missing, extra }: EntityTableColumns,
  statements: ColumnDriftStatements
): Promise<AiaoRxColumnDrift> => {
  const undeclared: AiaoRxColumnDriftColumn[] = [];
  for (const column of extra) undeclared.push({ column, statements: await statements.drop(metadata, column) });
  return {
    entity: metadata.name,
    namespace: metadata.namespace,
    tableName: metadata.tableName,
    missing: missing.map(column => missingColumn(metadata, column, statements)),
    extra: undeclared
  };
};

/**
 * 有平台处理不了的列就抛错，一次列全；缺的列都能自动补时不抛。
 *
 * @param tables - 每张已有的表的现状
 * @param statements - 本方言的语句写法
 * @throws {@link AiaoRxColumnDriftError} 至少有一列缺着又不能自动补，或者多出来又会拒绝新增
 */
export const assertEntityColumns = async (
  tables: readonly EntityTableColumns[],
  statements: ColumnDriftStatements
): Promise<void> => {
  const isBlocked = ({ metadata, missing, extra }: EntityTableColumns) =>
    extra.length > 0 || missing.some(column => columnDriftReason(metadata, column) !== undefined);
  if (!tables.some(isBlocked)) return;
  const drifts: AiaoRxColumnDrift[] = [];
  for (const table of tables) {
    if (table.missing.length > 0 || table.extra.length > 0) drifts.push(await describeDrift(table, statements));
  }
  throw new AiaoRxColumnDriftError(drifts);
};
