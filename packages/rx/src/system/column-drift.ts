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

/**
 * 默认值是不是「当前时刻」：`'CURRENT_TIMESTAMP'` 与 `'now()'` 两种写法。它们不是要存进去的文本。
 *
 * @param value - 属性声明的默认值
 */
export const isCurrentTimestampDefault = (value: unknown): boolean =>
  value === 'CURRENT_TIMESTAMP' || value === 'now()';

/**
 * 默认值是当前时刻的字段，写入时存什么：时间字段存 `Date`，其余存 ISO 时间的文本。
 *
 * @param property - 属性元数据
 * @param now - 这次写入的时刻
 *
 * @internal
 */
export const currentTimestampValue = ({ type }: EntityPropertyMetadata, now: Date): Date | string =>
  type === PropertyType.date ? now : now.toISOString();

/** 补出来的列，旧行得到的是不是常量默认值；加密、函数、二进制与当前时刻的默认值不写进旧行，旧行是空。 */
const fillsExistingRows = ({ encrypted, default: value, type }: EntityPropertyMetadata): boolean =>
  encrypted !== true &&
  value !== undefined &&
  value !== null &&
  !isFunction(value) &&
  !isCurrentTimestampDefault(value) &&
  type !== PropertyType.binary;

/**
 * 重放一条没给这个字段的新增记录时，该不该留空，而不是补默认值。
 *
 * @param property - 属性元数据
 *
 * @remarks
 * 没给值的多半是加字段之前写下的记录。可空字段的函数默认值、加密默认值与当前时刻在补列时不写进旧行，旧行是空；
 * 重放时再算一个，同一行每切一次分支就换一个值，加密的还要先解锁才写得进去。必填字段不能为空，照旧补默认值。
 * 用户新建记录不经过这里，默认值由 `save()` 补。
 *
 * @internal
 */
export const replaysMissingValueAsNull = (property: EntityPropertyMetadata): boolean =>
  property.nullable === true &&
  (property.encrypted === true || isFunction(property.default) || isCurrentTimestampDefault(property.default));

/**
 * 重放一条没给这个字段的新增记录时，这一列写什么。
 *
 * @param property - 属性元数据
 * @param now - 这次写入的时刻，默认值是当前时刻的必填字段取它
 * @returns `undefined` 是不写这一列
 *
 * @internal
 */
export const replayedMissingValue = (property: EntityPropertyMetadata, now: Date): unknown => {
  const value: unknown = property.default;
  const currentTimestamp = isCurrentTimestampDefault(value);
  if (replaysMissingValueAsNull(property)) {
    // 库里的列可能带着当前时刻的默认值，不写这一列库就会把现在的时刻填进去，所以写明是空
    return currentTimestamp && property.encrypted !== true ? null : undefined;
  }
  if (currentTimestamp) return currentTimestampValue(property, now);
  return isFunction(value) ? value() : value;
};

const propertyReason = (property: EntityPropertyMetadata): AiaoRxColumnDriftReason | undefined => {
  if ('primary' in property && property.primary) return 'primary-key';
  // 加密字段的默认值从来不写进建表语句：可空的补出来是空，非空的没有值可填
  if (property.encrypted === true) return property.nullable ? undefined : 'encrypted-required';
  const value: unknown = property.default;
  // 可空的补成空，不把升级时刻当成旧行的时间；以后新建的行照样得到当前时刻
  if (isCurrentTimestampDefault(value)) return property.nullable ? undefined : 'current-time-default';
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
 * @param column - 迁移里的列定义
 */
export const migrationColumnProperty = (column: MigrationColumn): EntityPropertyMetadata =>
  ({ ...column, columnName: column.name, nullable: true }) as EntityPropertyMetadata;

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
      if (!registeredType) {
        throw new AiaoRxError(
          `${entityKey(namespace, name)} 不是这个实例注册的业务实体；实体已经停用的话，把旧迁移里对它的 ensureSchema 和写入一起删掉`
        );
      }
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

/** 删掉一列的语句；这个库删不掉它时没有语句，另给数据库报的原因。 */
export type DropColumnStatements = Pick<AiaoRxColumnDriftColumn, 'statements' | 'blockedBy'>;

/** 两种语句的写法，由适配器给出。 */
export interface ColumnDriftStatements {
  /** 把缺的列补成可空列 */
  readonly add: (metadata: EntityMetadata, column: string) => readonly string[];
  /** 删掉多出来的列。只在一定会抛错时调用 */
  readonly drop: (table: EntityTableColumns, column: string) => Promise<DropColumnStatements>;
}

/** 外键列引用的实体还没有表时，它的 `命名空间/名字`。 */
const tableToCreate = (
  { namespace, foreignKeyRelationMap }: EntityMetadata,
  column: string,
  missingTables: readonly EntityType[]
): string | undefined => {
  const relation = Array.from(foreignKeyRelationMap.values()).find(
    candidate => 'columnName' in candidate && candidate.columnName === column
  );
  if (!relation) return undefined;
  const target = entityKey(relation.mappedNamespace ?? namespace, relation.mappedEntity);
  return missingTables
    .map(EntityType => getEntityMetadata(EntityType))
    .map(metadata => entityKey(metadata.namespace, metadata.name))
    .find(key => key === target);
};

const missingColumn = (
  metadata: EntityMetadata,
  column: string,
  statements: ColumnDriftStatements,
  missingTables: readonly EntityType[]
): AiaoRxColumnDriftColumn => {
  const reason = columnDriftReason(metadata, column);
  // 缺主键列多半是主键改了名。补一个可空列、再删掉旧的，全部行的标识就没了，所以不给语句
  if (reason === 'primary-key') return { column, reason, statements: [] };
  const requiresTable = tableToCreate(metadata, column, missingTables);
  return {
    column,
    ...(reason && { reason }),
    ...(requiresTable && { requiresTable }),
    statements: statements.add(metadata, column)
  };
};

const describeDrift = async (
  table: EntityTableColumns,
  statements: ColumnDriftStatements,
  missingTables: readonly EntityType[]
): Promise<AiaoRxColumnDrift> => {
  const { metadata, missing, extra } = table;
  const undeclared: AiaoRxColumnDriftColumn[] = [];
  for (const column of extra) undeclared.push({ column, ...(await statements.drop(table, column)) });
  return {
    entity: metadata.name,
    namespace: metadata.namespace,
    tableName: metadata.tableName,
    missing: missing.map(column => missingColumn(metadata, column, statements, missingTables)),
    extra: undeclared
  };
};

/**
 * 有平台处理不了的列就抛错，一次列全；缺的列都能自动补时不抛。
 *
 * @param tables - 每张已有的表的现状
 * @param statements - 本方言的语句写法
 * @param missingTables - 表还没建的实体；外键引用到它们的，报错里说先建表
 * @throws {@link AiaoRxColumnDriftError} 至少有一列缺着又不能自动补，或者多出来又会拒绝新增
 */
export const assertEntityColumns = async (
  tables: readonly EntityTableColumns[],
  statements: ColumnDriftStatements,
  missingTables: readonly EntityType[]
): Promise<void> => {
  const isBlocked = ({ metadata, missing, extra }: EntityTableColumns) =>
    extra.length > 0 || missing.some(column => columnDriftReason(metadata, column) !== undefined);
  if (!tables.some(isBlocked)) return;
  const drifts: AiaoRxColumnDrift[] = [];
  for (const table of tables) {
    if (table.missing.length > 0 || table.extra.length > 0) {
      drifts.push(await describeDrift(table, statements, missingTables));
    }
  }
  throw new AiaoRxColumnDriftError(drifts);
};
