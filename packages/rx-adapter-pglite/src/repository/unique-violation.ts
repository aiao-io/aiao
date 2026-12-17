import { AiaoRxUniqueViolationError, type EntityMetadata } from '@aiao/rx';
import { getTableColumnIndexName } from '../pglite.utils.js';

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

/**
 * 把 `unique: true` 属性的唯一冲突归一成 {@link AiaoRxUniqueViolationError}，与 sqlite-core 仓储同一契约。
 *
 * @param cause - 写入时 PGlite 抛出的原始错误
 * @param metadata - 写入实体的元数据
 * @returns 归一后的错误；约束不是本实体某个唯一属性的索引（复合、条件唯一、关系外键等）时原样返回
 *
 * @remarks
 * 唯一属性的索引名是 `getTableColumnIndexName` 拼出的 `idx_<命名空间>_<表名>_<属性名>`，
 * 超过 63 字节时 PG 存的是截断后的名字，比对前按同样的规则截断。
 */
export const toUniqueViolationError = (cause: unknown, metadata: EntityMetadata): unknown => {
  if (!(cause instanceof Error)) return cause;
  const constraint = violatedUniqueConstraint(cause);
  if (constraint === undefined) return cause;
  for (const property of metadata.propertyMap.values()) {
    if (!property.unique || (property as { primary?: boolean }).primary) continue;
    if (asStoredIdentifier(getTableColumnIndexName(metadata, property)) === constraint) {
      return new AiaoRxUniqueViolationError(metadata.namespace, metadata.name, property.name, cause);
    }
  }
  return cause;
};
