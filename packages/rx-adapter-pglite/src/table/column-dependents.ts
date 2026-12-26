import type { EntityMetadata, WorktreeTableSet } from '@aiao/rx';
import { getSchemaName } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';

/** `n` 是不带 `CASCADE` 就删不掉的那种依赖；索引、检查这些随列一起删的不在内。 */
const COLUMN_DEPENDENTS_SQL = `
  SELECT DISTINCT pg_describe_object(d.classid, d.objid, d.objsubid) AS "object"
  FROM pg_catalog.pg_depend AS d
  JOIN pg_catalog.pg_class AS t ON t.oid = d.refobjid AND t.relname = $2::text::name
  JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace AND n.nspname = $1::text::name
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid AND a.attname = $3::text::name
  WHERE d.refclassid = 'pg_catalog.pg_class'::regclass AND d.deptype = 'n'
  ORDER BY 1
`;

/**
 * 库里还有哪些东西用着这一列，数据库因此不让删：视图、生成列等。
 *
 * @param reader - 当前事务的连接
 * @param metadata - 列所在的实体
 * @param column - 物理列名
 * @param tableSet - 哪一套业务表
 * @returns 数据库对它们的描述，例如 `rule _RETURN on view app.notes`
 *
 * @remarks
 * 数据库的报错只说有别的东西依赖着它，名字写在附加信息里，桌面宿主传回来时没有这一段。
 */
export const columnDependents = async (
  reader: PGliteRowReader,
  metadata: EntityMetadata,
  column: string,
  tableSet: WorktreeTableSet
): Promise<string[]> => {
  const bindings = [getSchemaName(metadata, tableSet), metadata.tableName, column];
  const { rows } = await reader.query<{ object: string }>(COLUMN_DEPENDENTS_SQL, bindings);
  return rows.map(({ object }) => object);
};
