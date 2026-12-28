import {
  currentTimestampValue,
  isCurrentTimestampDefault,
  PropertyType,
  type EntityMetadata,
  type EntityType,
  type IEntity,
  type IMutationContext,
  type WorktreeTableSet
} from '@aiao/rx';
import { isFunction } from '@aiao/utils';
import { GenerateSqlResult } from '../query/query_sql.js';
import type { SQLiteCompatibleType } from '../sqlite-core.interface.js';
import {
  EncryptionContext,
  get_primary_key_column,
  normalizeCreateEntity,
  quote_sql_identifier,
  ROWID,
  transformEntityValueToSql
} from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';

/**
 * 生成插入 SQL 时的选项。
 */
export interface InsertSqlOptions extends IMutationContext {
  useReplace?: boolean;
  /**
   * 重放旧的新增记录时用：调用方补过值的列（物理列名）。
   *
   * 给了就不再另外补默认值，还缺的列留空；库里已经有这一行时，这几列保持原样。
   */
  filledColumns?: ReadonlySet<string>;
  /** 没有值可写的列（物理列名）：沿用库里这一行现在的值；没有这一行就是空，非空的列会拦下这次写入 */
  keptColumns?: readonly string[];
  encryption?: EncryptionContext;
}

export const generate_upsert_clause = (primaryKeyColumn: string, columns: readonly string[]): string => {
  const conflictTarget = quote_sql_identifier(primaryKeyColumn);
  const updateColumns = columns.filter(column => column !== primaryKeyColumn);
  if (updateColumns.length === 0) return ` ON CONFLICT (${conflictTarget}) DO NOTHING`;
  const assignments = updateColumns
    .map(column => `${quote_sql_identifier(column)} = excluded.${quote_sql_identifier(column)}`)
    .join(',');
  return ` ON CONFLICT (${conflictTarget}) DO UPDATE SET ${assignments}`;
};

/**
 * 补上缺省的、库里不一定带着的默认值：加密列的，以及当前时刻
 *
 * @remarks
 * 加密列不在 DDL 里写 DEFAULT（那是明文，见 create_table_sql），而单条 INSERT 只写定义了的列：
 * 缺省的加密列只能在这里按元数据补上、随整行封成信封。补的正是 DDL 原先会写的那类默认值
 * （非函数、非 binary；`'CURRENT_TIMESTAMP'` 取本次写入的时刻），与批量 INSERT 写全列时的补法同一口径。
 *
 * 默认值是当前时刻的列也在这里补：新建的表带着这个默认值，但给已有的表加列时 SQLite 不收它，
 * 后来加的列没有默认值，不补就一直是空。
 */
const fill_defaults = (metadata: EntityMetadata, columns: Record<string, unknown>, now: Date): void => {
  for (const property of metadata.propertyMap.values()) {
    if (columns[property.columnName] !== undefined) continue;
    const value: unknown = property.default;
    if (isCurrentTimestampDefault(value)) {
      columns[property.columnName] = currentTimestampValue(property, now);
      continue;
    }
    if (property.encrypted !== true || value === undefined) continue;
    if (isFunction(value) || property.type === PropertyType.binary) continue;
    columns[property.columnName] = value;
  }
};

/**
 * 生成创建实体的 sql 语句
 */
export const generate_entity_insert_sql = async <T extends EntityType>(
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet,
  entity: InstanceType<T>,
  context?: InsertSqlOptions
): Promise<GenerateSqlResult> => {
  const tableName = get_table_name_by_metadata(metadata, tableSet);
  const entityData: Partial<IEntity> = normalizeCreateEntity(metadata, entity);
  // normalizeCreateEntity 的产物**以物理列名为键**，所以补审计字段也必须按物理列名读写。
  // 按 JS 属性名写会在 `@Property({ columnName: 'created_at' })` 下多出第二个键，
  // 两个键在 transformEntityValueToSql 里落到同一个物理列上、后写的赢 —— 表现是
  // 「只在缺省时才填」的探测永远落空，调用方传进来的 createdAt 被本机时钟静默盖掉
  // （备份恢复 / 历史导入 / sync-pull 保源时间戳全中招），而默认列名下又一切正常。
  const columns = entityData as Record<string, unknown>;
  const columnOf = (propertyName: string): string | undefined => metadata.propertyMap.get(propertyName)?.columnName;

  if (context?.userId) {
    const createdByColumn = columnOf('createdBy');
    const updatedByColumn = columnOf('updatedBy');
    if (createdByColumn !== undefined) columns[createdByColumn] = context.userId;
    if (updatedByColumn !== undefined) columns[updatedByColumn] = context.userId;
  }

  const now = new Date();
  const createdAtColumn = columnOf('createdAt');
  if (createdAtColumn !== undefined && columns[createdAtColumn] === undefined) {
    columns[createdAtColumn] = context?.createdAt ?? now;
  }
  const updatedAtColumn = columnOf('updatedAt');
  if (updatedAtColumn !== undefined && columns[updatedAtColumn] === undefined) {
    columns[updatedAtColumn] = context?.updatedAt ?? now;
  }
  if (!context?.filledColumns) fill_defaults(metadata, columns, now);

  const needSaveData = await transformEntityValueToSql(metadata, entityData, context?.encryption);
  const setColumns = Object.keys(needSaveData);
  const primaryKeyColumn = get_primary_key_column(metadata);
  const keptColumns = (context?.keptColumns ?? []).filter(column => !Object.hasOwn(needSaveData, column));
  const current_value_sql = (column: string): string =>
    `(SELECT ${quote_sql_identifier(column)} FROM ${quote_sql_identifier(tableName)} WHERE ${quote_sql_identifier(primaryKeyColumn)} = ?)`;
  const insertedColumns = [...setColumns, ...keptColumns].map(quote_sql_identifier).join(',');
  const values = [...setColumns.map(() => '?'), ...keptColumns.map(current_value_sql)].join(',');
  const params = [
    ...Object.values(needSaveData),
    ...keptColumns.map(() => needSaveData[primaryKeyColumn])
  ] as SQLiteCompatibleType[];

  let sql = `INSERT INTO ${quote_sql_identifier(tableName)} (${insertedColumns}) VALUES (${values})`;
  if (context?.useReplace) {
    const { filledColumns } = context;
    sql += generate_upsert_clause(
      primaryKeyColumn,
      filledColumns ? setColumns.filter(column => !filledColumns.has(column)) : setColumns
    );
  }
  if (context?.returning !== false) {
    sql += ` RETURNING rowid as ${ROWID}, *;`;
  } else {
    sql += ';';
  }

  return {
    sql,
    params
  };
};
