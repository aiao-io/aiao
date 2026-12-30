import type { EntityMetadata, IEntity, IMutationContext, WorktreeTableSet } from '@aiao/rx';
import { PropertyType } from '@aiao/rx';
import {
  type EncryptionContext,
  normalizeCreateEntity,
  quoteIdentifier,
  transformEntityValueToSql
} from '../pglite.utils.js';
import { primaryKeyColumnSql } from '../primary-key-column.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';
import { fillInsertDefaults } from './encrypted-defaults.js';

export interface InsertSqlOptions extends IMutationContext {
  encryption?: EncryptionContext;
  /** 没给值的列已经由调用方补过默认值，剩下的就该留空：重放旧的新增记录时用 */
  defaultsFilled?: boolean;
  /** 没有值可写的列（物理列名）：沿用库里这一行现在的值；没有这一行就是空，非空的列会拦下这次写入 */
  keptColumns?: readonly string[];
}

/**
 * 该列是否为由数据库序列赋值的主键（`integer primary` → 建表时写成 `serial`）。
 *
 * @remarks
 * 这类主键的值必须**整列缺席**于 INSERT，序列才会赋值。显式绑定 `null` 会覆盖
 * `DEFAULT nextval(...)`，直接违反 NOT NULL。SQLite 侧不会暴露这个问题——那边
 * `INTEGER PRIMARY KEY` 是 rowid 别名，插 NULL 会自动取号。
 *
 * 触发路径：`AiaoRxMigration`（`id` 为 `integer primary`、无默认值）既可能由仓库单条写入，
 * 也可能作为首装初始数据批量写入；两条路径必须保持相同的序列语义。
 */
export const isSequenceAssignedPrimaryColumn = (metadata: EntityMetadata, column: string): boolean => {
  const propertyName = metadata.columnNameToPropertyName?.get(column) ?? column;
  const property = metadata.propertyMap.get(propertyName);
  if (!property) return false;
  return Reflect.get(property, 'primary') === true && property.type === PropertyType.integer;
};

export default async (
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet,
  entity: object,
  context?: InsertSqlOptions
): Promise<{ sql: string; params: unknown[]; columns: string[] }> => {
  const entityData: Record<string, unknown> = normalizeCreateEntity(metadata, entity);

  if (context?.userId) {
    if (metadata.propertyMap.has('createdBy')) entityData['createdBy'] = context.userId;
    if (metadata.propertyMap.has('updatedBy')) entityData['updatedBy'] = context.userId;
  }
  // 加密列的 DDL 不带 DEFAULT，旧库的列上可能没有当前时刻这个默认值：缺省的在这里补上（见 encrypted-defaults）
  if (!context?.defaultsFilled) fillInsertDefaults(metadata, entityData, new Date());

  // 主键不在这里取：entityData 按物理列名为键，自定义主键列下没有 `id`，由 transformEntityValueToSql 两种键都认
  const transformed = await transformEntityValueToSql(metadata, entityData as Partial<IEntity>, context?.encryption);
  const entries = Object.entries(transformed).filter(([column, value]) => {
    if (value === undefined) return false;
    // 序列主键留空由数据库取号；绑 null 会覆盖 DEFAULT nextval(...) 并违反 NOT NULL
    if (value === null && isSequenceAssignedPrimaryColumn(metadata, column)) return false;
    return true;
  });
  const tableName = getTableNameByMetadata(metadata, tableSet);
  const currentValueSql = (column: string): string => {
    const primaryKey = primaryKeyColumnSql(metadata);
    const position = entries.findIndex(([key]) => quoteIdentifier(key) === primaryKey) + 1;
    return `(SELECT ${column} FROM ${tableName} WHERE ${primaryKey} = $${position})`;
  };
  const keptColumns = (context?.keptColumns ?? []).map(quoteIdentifier);
  const columns = [...entries.map(([column]) => quoteIdentifier(column)), ...keptColumns].join(',');
  const params = entries.map(([, value]) => value);
  const values = [...params.map((_, index) => `$${index + 1}`), ...keptColumns.map(currentValueSql)].join(',');
  const returning = context?.returning === false ? '' : ' RETURNING *';

  return {
    sql: `INSERT INTO ${tableName} (${columns}) VALUES (${values})${returning};`,
    params,
    // 按给的值写入的物理列名（未加引号）。upsert 的 ON CONFLICT 列集合必须由它决定，
    // 而不是另行从 metadata 推算 —— 两边各算各的就会对不上（PGL-010）。
    columns: entries.map(([column]) => column)
  };
};
