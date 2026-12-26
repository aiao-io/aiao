import { declaredColumnNames, type EntityMetadata, type EntityTableColumns, type WorktreeTableSet } from '@aiao/rx';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';

/** SQLite 的标识符不分大小写：应用手写的 `ADD COLUMN Level` 与声明的 `level` 是同一列。 */
const columnKey = (column: string): string => column.toLowerCase();

interface PhysicalColumn {
  readonly name: string;
  /** 非空又没有默认值：没列出它的新增一律失败。整数主键与生成列不算 */
  readonly required: boolean;
}

const COLUMNS_SQL = `
  SELECT t.value, c.name,
    c."notnull" = 1 AND c.pk = 0 AND c.hidden = 0 AND (c.dflt_value IS NULL OR upper(c.dflt_value) = 'NULL')
  FROM json_each(?) AS t JOIN pragma_table_xinfo(t.value) AS c`;

/**
 * 读出已有的表与声明对不对得上。
 *
 * @param executor - 当前事务的执行器
 * @param tableSet - 看哪一套表
 * @param metadatas - 要看的实体
 * @returns 每个实体一项，顺序与传入的相同；表还没建的是 `undefined`
 *
 * @remarks
 * 一次查完全部表：客户端常在 Worker 或另一个进程里，逐表查就是逐表往返。
 */
export const read_entity_columns = async (
  executor: SqlExecutor,
  tableSet: WorktreeTableSet,
  metadatas: readonly EntityMetadata[]
): Promise<(EntityTableColumns | undefined)[]> => {
  const tableOf = (metadata: EntityMetadata) => get_table_name_by_metadata(metadata, tableSet);
  const { results } = await executor.execute(COLUMNS_SQL, [JSON.stringify(metadatas.map(tableOf))]);
  const tables = new Map<string, PhysicalColumn[]>();
  for (const [table, name, required] of results.flatMap(result => result.rows)) {
    const columns = tables.get(String(table)) ?? [];
    columns.push({ name: String(name), required: Number(required) === 1 });
    tables.set(String(table), columns);
  }
  return metadatas.map(metadata => {
    const columns = tables.get(tableOf(metadata));
    if (!columns) return undefined;
    const declared = declaredColumnNames(metadata);
    const existing = new Set(columns.map(({ name }) => columnKey(name)));
    const known = new Set(declared.map(columnKey));
    return {
      metadata,
      missing: declared.filter(column => !existing.has(columnKey(column))),
      extra: columns.filter(({ name, required }) => required && !known.has(columnKey(name))).map(({ name }) => name)
    };
  });
};

/**
 * 表里有没有这一列；不看实体怎么声明。
 *
 * @param executor - 当前事务的执行器
 * @param tableSet - 看哪一套表
 * @param metadata - 表所属的实体
 * @param column - 物理列名，按 SQLite 的规则不分大小写
 * @returns 表还没建时是 `undefined`
 */
export const has_table_column = async (
  executor: SqlExecutor,
  tableSet: WorktreeTableSet,
  metadata: EntityMetadata,
  column: string
): Promise<boolean | undefined> => {
  const { results } = await executor.execute(
    'SELECT count(*), total(name = ? COLLATE NOCASE) FROM pragma_table_xinfo(?)',
    [column, get_table_name_by_metadata(metadata, tableSet)]
  );
  const [columns, matches] = results[0].rows[0].map(Number);
  return columns === 0 ? undefined : matches > 0;
};
