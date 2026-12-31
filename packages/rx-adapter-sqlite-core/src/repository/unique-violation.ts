import {
  type AiaoRxEntityId,
  AiaoRxUniqueHandoverError,
  compileAdvancedIndex,
  compileConditionalUniqueIndex,
  type EntityMetadata,
  type EntityUniqueConstraint,
  isAdvancedIndex,
  toEntityUniqueViolationError,
  toStorageConstraintViolationError,
  type WorktreeTableSet
} from '@aiao/rx';
import {
  get_entity_index_name,
  get_storage_object_name,
  get_table_name_by_metadata,
  getTableColumnIndexName
} from '../table-name-resolver.js';

const SQLITE_UNIQUE_VIOLATION_MARKER = 'UNIQUE constraint failed: ';

/**
 * SQLite 报出的冲突目标：消息里最后一个 `UNIQUE constraint failed: ` 之后的全部文字。
 *
 * @remarks
 * 各绑定会在前面加自己的前缀（回显整条 SQL、错误码），SQL 的字面量里也可能出现同样的文字，所以取最后一处；
 * 目标随后与约束的完整写法逐字比对，夹带的文字对不上。
 */
const violatedUniqueTarget = (message: string): string | undefined => {
  const start = message.lastIndexOf(SQLITE_UNIQUE_VIOLATION_MARKER);
  return start < 0 ? undefined : message.slice(start + SQLITE_UNIQUE_VIOLATION_MARKER.length);
};

/**
 * 一条高级索引在给定表集里的物理名与列。
 *
 * @param metadata - 实体元数据
 * @param name - 声明时的索引名
 * @param tableSet - 表集
 * @returns 物理名与列，表达式索引没有列；`dialects` 不含 SQLite 时库里没有这条索引，为 `undefined`
 */
export const advancedIndexOf = (
  metadata: EntityMetadata,
  name: string,
  tableSet: WorktreeTableSet
): { readonly name: string; readonly columns: readonly string[] } | undefined => {
  const compiled = compileAdvancedIndex(metadata, metadata.indexMap.get(name)!, 'sqlite');
  if (!compiled) return undefined;
  return { name: get_storage_object_name(compiled.name, metadata, tableSet), columns: compiled.columns };
};

/**
 * 唯一约束的索引在给定表集里的物理名；几种声明方式各有拼法，与建表用的是同一组函数。
 *
 * @param metadata - 实体元数据
 * @param constraint - 实体的一条唯一约束
 * @param tableSet - 表集
 * @returns 索引名；`advanced` 的 `dialects` 不含 SQLite 时库里没有这条索引，为 `undefined`
 */
export const uniqueIndexNameOf = (
  metadata: EntityMetadata,
  { kind, name }: EntityUniqueConstraint,
  tableSet: WorktreeTableSet
): string | undefined => {
  switch (kind) {
    case 'property':
      return getTableColumnIndexName(metadata, metadata.propertyMap.get(name)!, tableSet);
    case 'relation':
      return getTableColumnIndexName(metadata, metadata.relationMap.get(name)!, tableSet);
    case 'index':
      return get_entity_index_name(metadata, name, tableSet);
    case 'conditional': {
      const compiled = compileConditionalUniqueIndex(metadata, metadata.indexMap.get(name)!);
      return get_storage_object_name(compiled.name, metadata, tableSet);
    }
    case 'advanced':
      return advancedIndexOf(metadata, name, tableSet)?.name;
  }
};

/** SQLite 报冲突时的两种写法：只含列的索引报 `表.列, 表.列`，含表达式的报 `index '索引名'` */
const isTarget = (target: string, tableName: string, columns: readonly string[], indexName: string): boolean =>
  target === columns.map(column => `${tableName}.${column}`).join(', ') ||
  target === `index '${indexName.replaceAll("'", "''")}'`;

/**
 * 把唯一冲突归一成 `AiaoRxUniqueViolationError`，与 PGlite 同一契约。
 *
 * @param cause - 写入时 SQLite 抛出的原始错误
 * @param metadata - 写入实体的元数据
 * @param tableSet - 写入落在哪一套业务表：报错里的表名与索引名都跟着它走
 * @returns 归一后的错误；不是唯一冲突，或对不上本实体的唯一约束（主键、高级索引、其他表）时原样返回
 *
 * @remarks
 * SQLite 对只含列的索引报 `表.列, 表.列`，对含表达式的索引（`normalized`）报 `index '索引名'`。
 */
export const toUniqueViolationError = (
  cause: unknown,
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet
): unknown => {
  if (!(cause instanceof Error)) return cause;
  const target = violatedUniqueTarget(cause.message);
  if (target === undefined) return cause;
  const tableName = get_table_name_by_metadata(metadata, tableSet);
  return toEntityUniqueViolationError(cause, metadata, constraint => {
    const indexName = uniqueIndexNameOf(metadata, constraint, tableSet);
    return indexName !== undefined && isTarget(target, tableName, constraint.columns, indexName);
  });
};

/**
 * 写入违约归一：唯一冲突、CHECK 与区间排他各归各的错误类，其余原样返回。
 *
 * @param cause - 写入时 SQLite 抛出的原始错误
 * @param metadata - 写入实体的元数据
 * @param tableSet - 写入落在哪一套业务表
 * @param rows - 适配器自己发出的行（CHECK 的冲突值取自它们）
 * @returns 归一后的错误，或原错误
 *
 * @remarks
 * 仓储的单条写入与 `rx_adapter_mutations` 的批量写入都走这一个函数，同一种冲突不会因写入路径不同而报不同的错。
 */
export const toWriteViolationError = (
  cause: unknown,
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet,
  rows: readonly object[]
): unknown => {
  const unique = toUniqueViolationError(cause, metadata, tableSet);
  if (unique !== cause) return unique;
  return toStorageConstraintViolationError(cause, metadata, rows as ReadonlyArray<Readonly<Record<string, unknown>>>);
};

/** 冲突的是不是这条高级唯一索引（表达式、生成列、`method`、`dialects`）：它们不在唯一约束清单里 */
const violatesAdvancedIndex = (
  target: string,
  metadata: EntityMetadata,
  name: string,
  tableSet: WorktreeTableSet
): boolean => {
  const index = metadata.indexMap.get(name)!;
  if (index.unique !== true || !isAdvancedIndex(metadata, index)) return false;
  const stored = advancedIndexOf(metadata, name, tableSet);
  return !!stored && isTarget(target, get_table_name_by_metadata(metadata, tableSet), stored.columns, stored.name);
};

/**
 * 重放写入的违约归一：比 {@link toWriteViolationError} 多认高级唯一索引的冲突。
 *
 * @param cause - 写入时 SQLite 抛出的原始错误
 * @param metadata - 写入实体的元数据
 * @param tableSet - 写入落在哪一套业务表
 * @param rows - 适配器自己发出的行
 * @param ids - 这条语句写的记录
 * @returns 归一后的错误，或原错误
 *
 * @remarks
 * 占着什么值算不出来的索引撞上时，还可能是换手：调用方据错误里的 `index` 拆掉它再写一遍（见 `switch-writes.ts`）。
 * 拆过、写完重建仍撞上的，才是真的重复。单条与批量保存撞上高级索引，仍是原始错误。
 */
export const toReplayWriteError = (
  cause: unknown,
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet,
  rows: readonly object[],
  ids: readonly AiaoRxEntityId[]
): unknown => {
  const violation = toWriteViolationError(cause, metadata, tableSet, rows);
  if (violation !== cause || !(cause instanceof Error)) return violation;
  const target = violatedUniqueTarget(cause.message);
  if (target === undefined) return cause;
  const index = [...metadata.indexMap.keys()].find(name => violatesAdvancedIndex(target, metadata, name, tableSet));
  if (!index) return cause;
  const reason = '这一批全部写完之后，仍有另一条记录占着同一个值';
  return new AiaoRxUniqueHandoverError(metadata.namespace, metadata.name, index, ids, reason, { cause });
};
