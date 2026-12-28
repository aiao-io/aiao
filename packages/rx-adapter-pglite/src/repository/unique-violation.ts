import {
  type AiaoRxEntityId,
  AiaoRxUniqueHandoverError,
  compileAdvancedIndex,
  compileConditionalUniqueIndex,
  type EntityMetadata,
  type EntityUniqueConstraint,
  isAdvancedIndex,
  toEntityUniqueViolationError,
  toStorageConstraintViolationError
} from '@aiao/rx';
import { getTableColumnIndexName } from '../pglite.utils.js';
import { entityIndexName } from '../table/create_table_sql.js';

/** PostgreSQL 标识符上限（`NAMEDATALEN - 1`）：更长的索引名在建索引时被截断。 */
const MAX_IDENTIFIER_BYTES = 63;
const utf8 = new TextEncoder();
/** 写入撞上已有的索引，或建唯一索引时发现表里已有重复：两种都是 `23505`，消息不同 */
const PG_UNIQUE_VIOLATION_PATTERN =
  /(?:duplicate key value violates unique constraint|could not create unique index) "([^"]+)"/;

/** 按 UTF-8 字节截到 PG 标识符上限、不拆字符，与 PG 建索引时的截断一致。 */
const asStoredIdentifier = (name: string): string => {
  let result = '';
  let bytes = 0;
  for (const character of name) {
    bytes += utf8.encode(character).length;
    if (bytes > MAX_IDENTIFIER_BYTES) break;
    result += character;
  }
  return result;
};

/**
 * 唯一冲突（SQLSTATE `23505`）违反的约束名。
 *
 * SQLSTATE 是 `23505` 时先取错误对象的 `constraint` 字段；worker 模式丢了字段、或错误被再包装
 * （桌面端 host 转发时 `code` 换成了自己的错误码）时，从消息里取，见 {@link PG_UNIQUE_VIOLATION_PATTERN}。与 CHECK、区间排他的双重识别同口径。
 */
const violatedUniqueConstraint = (cause: Error): string | undefined => {
  const { code, constraint } = cause as Error & { code?: unknown; constraint?: unknown };
  if (code === '23505' && typeof constraint === 'string' && constraint.length > 0) return constraint;
  return PG_UNIQUE_VIOLATION_PATTERN.exec(cause.message)?.[1];
};

/**
 * 一条高级索引在库里的名字。
 *
 * @param metadata - 实体元数据
 * @param name - 声明时的索引名
 * @returns 索引名，不带 schema；`dialects` 不含 PostgreSQL 时库里没有这条索引，为 `undefined`
 */
export const advancedIndexNameOf = (metadata: EntityMetadata, name: string): string | undefined =>
  compileAdvancedIndex(metadata, metadata.indexMap.get(name)!, 'postgres')?.name;

/** 约束的索引名，未截短；几种声明方式各有拼法，与建表用的是同一组函数。 */
const uniqueIndexNameOf = (metadata: EntityMetadata, { kind, name }: EntityUniqueConstraint): string | undefined => {
  switch (kind) {
    case 'property':
      return getTableColumnIndexName(metadata, metadata.propertyMap.get(name)!);
    case 'relation':
      return getTableColumnIndexName(metadata, metadata.relationMap.get(name)!);
    case 'index':
      return entityIndexName(metadata, { name });
    case 'conditional':
      return compileConditionalUniqueIndex(metadata, metadata.indexMap.get(name)!).name;
    case 'advanced':
      return advancedIndexNameOf(metadata, name);
  }
};

/**
 * 唯一约束的索引在库里的名字：按 PG 的规则截断过。
 *
 * @param metadata - 实体元数据
 * @param constraint - 实体的一条唯一约束
 * @returns 索引名，不带 schema；`advanced` 的 `dialects` 不含 PostgreSQL 时库里没有这条索引，为 `undefined`
 */
export const storedUniqueIndexNameOf = (
  metadata: EntityMetadata,
  constraint: EntityUniqueConstraint
): string | undefined => {
  const name = uniqueIndexNameOf(metadata, constraint);
  return name && asStoredIdentifier(name);
};

/**
 * 把唯一冲突归一成 `AiaoRxUniqueViolationError`，与 SQLite 同一契约。
 *
 * @param cause - 写入时 PGlite 抛出的原始错误
 * @param metadata - 写入实体的元数据
 * @returns 归一后的错误；不是唯一冲突，或对不上本实体的唯一约束（主键、高级索引、其他表）时原样返回
 *
 * @remarks
 * 索引名超过 63 字节时 PG 存的是截断后的名字，比对前按同样的规则截断。
 */
export const toUniqueViolationError = (cause: unknown, metadata: EntityMetadata): unknown => {
  if (!(cause instanceof Error)) return cause;
  const violated = violatedUniqueConstraint(cause);
  if (violated === undefined) return cause;
  return toEntityUniqueViolationError(
    cause,
    metadata,
    constraint => storedUniqueIndexNameOf(metadata, constraint) === violated
  );
};

/**
 * 写入违约归一：唯一冲突、CHECK 与区间排他各归各的错误类，其余原样返回。
 *
 * @param cause - 写入时 PGlite 抛出的原始错误
 * @param metadata - 写入实体的元数据
 * @param rows - 适配器自己发出的行（CHECK 的冲突值取自它们）
 * @returns 归一后的错误，或原错误
 *
 * @remarks
 * 仓储的单条写入与 `rx_adapter_mutations` 的批量写入都走这一个函数，同一种冲突不会因写入路径不同而报不同的错。
 */
export const toWriteViolationError = (cause: unknown, metadata: EntityMetadata, rows: readonly object[]): unknown => {
  const unique = toUniqueViolationError(cause, metadata);
  if (unique !== cause) return unique;
  return toStorageConstraintViolationError(cause, metadata, rows as ReadonlyArray<Readonly<Record<string, unknown>>>);
};

/** 冲突的是不是这条高级唯一索引（表达式、生成列、`method`、`dialects`）：它们不在唯一约束清单里 */
const violatesAdvancedIndex = (violated: string, metadata: EntityMetadata, name: string): boolean => {
  const index = metadata.indexMap.get(name)!;
  if (index.unique !== true || !isAdvancedIndex(metadata, index)) return false;
  return advancedIndexNameOf(metadata, name) === violated;
};

/**
 * 重放写入的违约归一：比 {@link toWriteViolationError} 多认高级唯一索引的冲突。
 *
 * @param cause - 写入时 PGlite 抛出的原始错误
 * @param metadata - 写入实体的元数据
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
  rows: readonly object[],
  ids: readonly AiaoRxEntityId[]
): unknown => {
  const violation = toWriteViolationError(cause, metadata, rows);
  if (violation !== cause || !(cause instanceof Error)) return violation;
  const violated = violatedUniqueConstraint(cause);
  if (violated === undefined) return cause;
  const index = [...metadata.indexMap.keys()].find(name => violatesAdvancedIndex(violated, metadata, name));
  if (!index) return cause;
  const reason = '这一批全部写完之后，仍有另一条记录占着同一个值';
  return new AiaoRxUniqueHandoverError(metadata.namespace, metadata.name, index, ids, reason, { cause });
};
