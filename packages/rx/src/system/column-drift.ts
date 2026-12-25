/**
 * @fileoverview 已有表的列与实体声明的比对（US-045），两种后端共用。
 *
 * 「库里有哪些列」与「怎么写语句」是方言，由适配器给出；声明了哪些列、什么算对不上只有这一份，
 * 免得同一个应用在两种后端上一边打得开、一边打不开。
 */
import { type AiaoRxColumnDrift, AiaoRxColumnDriftError } from '../AiaoRxError.js';
import { ENTITY_BASE_METADATA_OPTIONS } from '../entity/entity-base.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';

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

/** 一张表的现状，由适配器读目录得出。 */
export interface EntityTableColumns {
  readonly metadata: EntityMetadata;
  /** 声明了、表里没有的列；写的是声明的名字。表还没建时不用填 */
  readonly missing: readonly string[];
  /** 表里有、没有声明，又非空且没有默认值的列 */
  readonly extra: readonly string[];
}

/** 两种语句的写法，由适配器给出。 */
export interface ColumnDriftStatements {
  /** 把缺的列补成可空列 */
  readonly add: (metadata: EntityMetadata, column: string) => readonly string[];
  /** 删掉多出来的列 */
  readonly drop: (metadata: EntityMetadata, column: string) => readonly string[];
}

/**
 * 有对不上的列就抛错，一次列全。
 *
 * @param tables - 每张已有的表的现状
 * @param statements - 本方言的语句写法
 * @throws {@link AiaoRxColumnDriftError} 至少有一张表对不上
 */
export const assertEntityColumns = (tables: readonly EntityTableColumns[], statements: ColumnDriftStatements): void => {
  const drifts = tables
    .filter(({ missing, extra }) => missing.length > 0 || extra.length > 0)
    .map(({ metadata, missing, extra }): AiaoRxColumnDrift => ({
      entity: metadata.name,
      namespace: metadata.namespace,
      tableName: metadata.tableName,
      missing: missing.map(column => ({ column, statements: statements.add(metadata, column) })),
      extra: extra.map(column => ({ column, statements: statements.drop(metadata, column) }))
    }));
  if (drifts.length > 0) throw new AiaoRxColumnDriftError(drifts);
};
