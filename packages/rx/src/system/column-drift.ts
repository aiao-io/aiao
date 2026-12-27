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
  type AiaoRxColumnDriftExtraColumn,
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
 * 从 `EntityBase` 之外的基类继承来的列的声明，按列名排好序；没有就是 `undefined`。
 *
 * @param metadata - 实体元数据
 *
 * @remarks
 * 结构指纹取实体的 `properties` 与 `relations`，那只是本类声明的。只改基类的字段时子类的指纹不变，
 * 旧库一直走快速路径，可写检出位的第二套表也不重建，所以引导指纹与表集指纹要另外带上这一份。
 * 要整个声明，不能只要列名：字段从必填改成可空，第二套表不重建的话还是非空的，重放旧记录时写空就失败。
 * 只继承 `EntityBase` 的实体没有这一份，表集指纹与以前逐字相同，已经开着的检出位不会因此整套重建。
 *
 * @internal
 */
export const inheritedColumns = (
  metadata: EntityMetadata
): readonly (EntityPropertyMetadata | EntityRelationMetadata)[] | undefined => {
  const own = new Set([
    ...(ENTITY_BASE_METADATA_OPTIONS.properties ?? []).map(({ name }) => name),
    ...metadata.properties.map(({ columnName }) => columnName),
    ...metadata.relations.map(relation => ('columnName' in relation ? relation.columnName : undefined))
  ]);
  const inherited = [...metadata.propertyMap.values(), ...metadata.foreignKeyRelationMap.values()].flatMap(column => {
    const name = 'columnName' in column ? column.columnName : undefined;
    return name === undefined || own.has(name) ? [] : [{ name, column }];
  });
  if (inherited.length === 0) return undefined;
  return inherited.sort((a, b) => (a.name < b.name ? -1 : 1)).map(({ column }) => column);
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

/** 字段是唯一的，或者用在一个唯一索引里；带条件的也算。索引里写字段名、列名都行，与建索引时一样。 */
const isInUniqueIndex = (metadata: EntityMetadata, { columnName, unique }: EntityPropertyMetadata): boolean =>
  unique === true ||
  Array.from(metadata.indexMap.values()).some(index => {
    const fields = index.properties?.length ? index.properties : [index.name];
    return index.unique && fields.some(field => (getEntityColumnName(metadata, field) ?? field) === columnName);
  });

/**
 * 迁移补的这一列，默认值要不要也写在列上：实体给它声明了常量默认值的，要写。
 *
 * 新装的设备上，建表时列就带着这个默认值，重放加字段之前的旧记录时按它补；补出来的列上没有的话，同一版发布，
 * 两台设备就不一样。必填的也写：现在按声明的补，看不出差别，后来的版本把它改成可空，没有的就补成空了。
 *
 * 唯一的、用在唯一索引里的不写：几行旧记录都补成同一个值就撞上了，那条分支再也切不过去；去掉声明里的默认值也没用，它已经在列上。
 *
 * @param metadata - 实体元数据
 * @param column - 迁移里的列定义；类型与声明不同的、取值里没有这个默认值的不写
 * @returns 要取默认值的那个字段；不用写就是 `undefined`
 *
 * @internal
 */
export const migrationColumnDefault = (
  metadata: EntityMetadata,
  column: MigrationColumn
): EntityPropertyMetadata | undefined => {
  const declared = Array.from(metadata.propertyMap.values()).find(({ columnName }) => columnName === column.name);
  if (!declared || declared.type !== column.type || isInUniqueIndex(metadata, declared)) return undefined;
  if (declared.encrypted === true || column.encrypted === true || declared.type === PropertyType.binary)
    return undefined;
  const value: unknown = declared.default;
  if (value === undefined || value === null || isFunction(value) || isCurrentTimestampDefault(value)) return undefined;
  const isAllowed = column.enum === undefined || column.enum.some(option => option === value);
  return isAllowed ? declared : undefined;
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

/**
 * 列还被外键引用着时，删不掉它的原因：PostgreSQL 不让删；SQLite 让删，删完外键两头的表都写不了。
 *
 * @param tables - 外键在哪些表上
 *
 * @internal
 */
export const referencedColumnReason = (tables: readonly string[]): string =>
  `referenced by a foreign key of ${tables.join(', ')}`;

/**
 * 迁移里的 `dropColumn` 删不掉一列时的报错。
 *
 * @param metadata - 列所在的实体
 * @param column - 物理列名
 * @param reason - 数据库的原话，{@link referencedColumnReason}，或者 `appObjectsReason`
 *
 * @internal
 */
export const undroppableColumnError = (
  { namespace, name }: EntityMetadata,
  column: string,
  reason: string
): AiaoRxError =>
  new AiaoRxError(
    `删不掉 ${namespace}/${name} 的列 ${column}：${reason}。库停在升级之前。\n` +
      `点名了应用自己的触发器、视图的：建在这张表上，或者语句里提到这张表、这一列，不管用没用到都要让开。` +
      `在同一条迁移里先删掉它们，删完列再照新的结构建回来（视图上的触发器会跟着视图没了，也要建），例如：\n` +
      `  DROP TRIGGER IF EXISTS "note_audit"（PGlite 后面加上 ON "app"."note"）\n` +
      `  CREATE TRIGGER "note_audit" …\n` +
      `点名了索引的，先删掉它；生成列用着的，先删掉那个生成列；表上的约束、别的表的外键用着这一列的，把字段声明回来，或者重建那张表。` +
      `再重新连接。`
  );

/** 本方言的写法与判断，由适配器给出。 */
export interface ColumnDriftStatements {
  /** 把缺的列补成可空列，外键也带上。应用会抄进迁移，在每台设备上跑，所以不能照这一台库的现状写；唯一的列不会来问 */
  readonly add: (metadata: EntityMetadata, column: string) => readonly string[];
  /** 这个库删不掉多出来的这一列的原因；删得掉就是 `undefined`。只在一定会抛错时调用，不改库 */
  readonly undroppable: (metadata: EntityMetadata, column: string) => Promise<string | undefined>;
}

/**
 * 外键列引用的是另一个业务实体时，它的 `命名空间/名字`。
 *
 * 不管报错的这个库里它的表建没建：语句会在别的设备上跑，跳过了几个版本的库里可能还没有。
 */
const tableToEnsure = (
  { namespace, name, foreignKeyRelationMap }: EntityMetadata,
  column: string,
  registered: readonly EntityType[]
): string | undefined => {
  const relation = Array.from(foreignKeyRelationMap.values()).find(
    candidate => 'columnName' in candidate && candidate.columnName === column
  );
  if (!relation) return undefined;
  const target = entityKey(relation.mappedNamespace ?? namespace, relation.mappedEntity);
  if (target === entityKey(namespace, name)) return undefined;
  return registered
    .map(EntityType => getEntityMetadata(EntityType))
    .map(metadata => entityKey(metadata.namespace, metadata.name))
    .find(key => key === target);
};

/** 这一列自己唯一，或者用在唯一索引里。 */
const isUniqueColumn = (metadata: EntityMetadata, column: string): boolean => {
  const property = Array.from(metadata.propertyMap.values()).find(({ columnName }) => columnName === column);
  const relation = Array.from(metadata.foreignKeyRelationMap.values()).find(
    ({ columnName }) => columnName === column
  ) as ForeignKeyRelation | undefined;
  return (
    property?.unique === true ||
    relation?.unique === true ||
    relation?.kind === RelationKind.ONE_TO_ONE ||
    plainIndexesUsing(metadata, [column]).some(({ unique }) => unique)
  );
};

const missingColumn = (
  metadata: EntityMetadata,
  column: string,
  statements: ColumnDriftStatements,
  registered: readonly EntityType[]
): AiaoRxColumnDriftColumn => {
  const reason = columnDriftReason(metadata, column);
  // 缺主键列多半是主键改了名。补一个可空列、再删掉旧的，全部行的标识就没了，所以不给语句
  if (reason === 'primary-key') return { column, reason, statements: [] };
  // 唯一索引的名字可能还被改过名的旧列占着，占没占每台设备不一样，写不出一条都对的语句：只能用 `addColumn`
  if (isUniqueColumn(metadata, column)) return { column, ...(reason && { reason }), statements: [] };
  const requiresTable = tableToEnsure(metadata, column, registered);
  return {
    column,
    ...(reason && { reason }),
    ...(requiresTable && { requiresTable }),
    statements: statements.add(metadata, column)
  };
};

const undeclaredColumn = async (
  metadata: EntityMetadata,
  column: string,
  statements: ColumnDriftStatements
): Promise<AiaoRxColumnDriftExtraColumn> => {
  const blockedBy = await statements.undroppable(metadata, column);
  return { column, ...(blockedBy !== undefined && { blockedBy }) };
};

const describeDrift = async (
  { metadata, missing, extra }: EntityTableColumns,
  statements: ColumnDriftStatements,
  registered: readonly EntityType[]
): Promise<AiaoRxColumnDrift> => {
  const undeclared: AiaoRxColumnDriftExtraColumn[] = [];
  for (const column of extra) undeclared.push(await undeclaredColumn(metadata, column, statements));
  return {
    entity: metadata.name,
    namespace: metadata.namespace,
    tableName: metadata.tableName,
    missing: missing.map(column => missingColumn(metadata, column, statements, registered)),
    extra: undeclared
  };
};

/**
 * 有平台处理不了的列就抛错，一次列全；缺的列都能自动补时不抛。
 *
 * @param tables - 每张已有的表的现状
 * @param statements - 本方言的写法与判断
 * @param registered - 全部业务实体；缺的外键列引用到它们的，报错里说先建表
 * @throws {@link AiaoRxColumnDriftError} 至少有一列缺着又不能自动补，或者多出来又会拒绝新增
 */
export const assertEntityColumns = async (
  tables: readonly EntityTableColumns[],
  statements: ColumnDriftStatements,
  registered: readonly EntityType[]
): Promise<void> => {
  const isBlocked = ({ metadata, missing, extra }: EntityTableColumns) =>
    extra.length > 0 || missing.some(column => columnDriftReason(metadata, column) !== undefined);
  if (!tables.some(isBlocked)) return;
  const drifts: AiaoRxColumnDrift[] = [];
  for (const table of tables) {
    if (table.missing.length > 0 || table.extra.length > 0) {
      drifts.push(await describeDrift(table, statements, registered));
    }
  }
  throw new AiaoRxColumnDriftError(drifts);
};
