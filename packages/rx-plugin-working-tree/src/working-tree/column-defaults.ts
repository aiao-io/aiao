/**
 * @fileoverview 一批新增里缺字段的那些表，各列给旧行的值（US-045 AC#12）。
 */
import {
  type ColumnDefaults,
  columnDefaultsKey,
  type EntityColumnDefaults,
  type EntityMetadata,
  lacksColumnValues,
  NO_COLUMN_DEFAULTS,
  type TransactionExecutor
} from '@aiao/rx';

/** 一条新增：所属实体，与记录里的值。 */
export interface InsertedRow {
  readonly metadata: EntityMetadata;
  readonly values: Readonly<Record<string, unknown>>;
}

/**
 * 读出这批新增用得到的列默认值（见 {@link ColumnDefaults}）。
 *
 * @param executor - 主库上一个事务的执行器
 * @param rows - 要写的新增
 * @returns 每条都给全了字段的表不在里面，也不去读它的表结构
 *
 * @remarks
 * 挂在可写检出位上时，要写的表是按现在的声明新建的，可空的字段在那里就是可空的，与主表的列是不是非空无关。
 */
export const columnDefaultsOf = async (
  executor: Pick<TransactionExecutor, 'columnDefaults' | 'tableSet'>,
  rows: Iterable<InsertedRow>
): Promise<EntityColumnDefaults> => {
  const defaults = new Map<string, ColumnDefaults>();
  if (!executor.columnDefaults) return defaults;
  for (const { metadata, values } of rows) {
    const key = columnDefaultsKey(metadata);
    if (defaults.has(key) || !lacksColumnValues(metadata, values)) continue;
    const ofMain = await executor.columnDefaults(metadata);
    defaults.set(key, executor.tableSet.isMain ? ofMain : { ...ofMain, notNull: NO_COLUMN_DEFAULTS.notNull });
  }
  return defaults;
};
