import type { EntityMetadata, WorktreeTableSet } from '@aiao/rx';
import type { RowId } from '../sqlite-core.interface.js';
import { ROWID } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import { generate_sql, GenerateSqlResult } from './query_sql.js';
/**
 * 生成 findByRowIds 查询
 */
export const find_by_row_ids_sql = (
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet,
  rowIds: RowId[]
): GenerateSqlResult => {
  const where = rowIds.length === 0 ? '1 = 0' : `${ROWID} IN (${rowIds.map(() => '?').join(',')})`;
  const sql = generate_sql({
    tableName: get_table_name_by_metadata(metadata, tableSet),
    where,
    metadata
  });
  return { sql, params: rowIds };
};
