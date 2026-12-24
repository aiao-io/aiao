import {
  compileConditionalUniqueIndex,
  type EntityMetadata,
  type EntityUniqueConstraint,
  toEntityUniqueViolationError,
  toStorageConstraintViolationError
} from '@aiao/rx';
import { getTableColumnIndexName } from '../pglite.utils.js';
import { entityIndexName } from '../table/create_table_sql.js';

/** PostgreSQL 标识符上限（`NAMEDATALEN - 1`）：更长的索引名在建索引时被截断。 */
const MAX_IDENTIFIER_BYTES = 63;
const utf8 = new TextEncoder();
const PG_UNIQUE_VIOLATION_PATTERN = /duplicate key value violates unique constraint "([^"]+)"/;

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
 * （桌面端 host 转发时 `code` 换成了自己的错误码）时，从消息 `duplicate key value violates unique constraint "…"`
 * 里取。与 CHECK、区间排他的双重识别同口径。
 */
const violatedUniqueConstraint = (cause: Error): string | undefined => {
  const { code, constraint } = cause as Error & { code?: unknown; constraint?: unknown };
  if (code === '23505' && typeof constraint === 'string' && constraint.length > 0) return constraint;
  return PG_UNIQUE_VIOLATION_PATTERN.exec(cause.message)?.[1];
};

/** 约束的索引名，未截短；四种声明方式各有拼法，与建表用的是同一组函数。 */
const uniqueIndexNameOf = (metadata: EntityMetadata, { kind, name }: EntityUniqueConstraint): string => {
  switch (kind) {
    case 'property':
      return getTableColumnIndexName(metadata, metadata.propertyMap.get(name)!);
    case 'relation':
      return getTableColumnIndexName(metadata, metadata.relationMap.get(name)!);
    case 'index':
      return entityIndexName(metadata, { name });
    case 'conditional':
      return compileConditionalUniqueIndex(metadata, metadata.indexMap.get(name)!).name;
  }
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
    constraint => asStoredIdentifier(uniqueIndexNameOf(metadata, constraint)) === violated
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
