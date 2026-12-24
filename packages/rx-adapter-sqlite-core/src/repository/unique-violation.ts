import {
  compileConditionalUniqueIndex,
  type EntityMetadata,
  type EntityUniqueConstraint,
  toEntityUniqueViolationError,
  toStorageConstraintViolationError,
  type WorktreeTableSet
} from '@aiao/rx';
import { get_entity_index_name, get_storage_object_name, get_table_name_by_metadata } from '../table-name-resolver.js';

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

/** 唯一索引在给定表集里的物理名；属性与关系的索引只含列，SQLite 不会报它们的索引名。 */
const uniqueIndexNameOf = (
  metadata: EntityMetadata,
  { kind, name }: EntityUniqueConstraint,
  tableSet: WorktreeTableSet
): string | undefined => {
  if (kind === 'index') return get_entity_index_name(metadata, name, tableSet);
  if (kind !== 'conditional') return undefined;
  const compiled = compileConditionalUniqueIndex(metadata, metadata.indexMap.get(name)!);
  return get_storage_object_name(compiled.name, metadata, tableSet);
};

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
    if (target === constraint.columns.map(column => `${tableName}.${column}`).join(', ')) return true;
    const indexName = uniqueIndexNameOf(metadata, constraint, tableSet);
    return indexName !== undefined && target === `index '${indexName.replaceAll("'", "''")}'`;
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
