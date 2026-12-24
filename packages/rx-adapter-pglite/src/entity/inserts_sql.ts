import type { EntityMetadata, EntityType, IEntity, IQueryContext, WorktreeTableSet } from '@aiao/rx';
import {
  type EncryptionContext,
  getSqlValue,
  normalizeCreateEntity,
  quoteIdentifier,
  transformEntityValueToSql
} from '../pglite.utils.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';
import { fillEncryptedDefaults } from './encrypted-defaults.js';
import { isSequenceAssignedPrimaryColumn } from './insert_sql.js';

/**
 * 主键已经存在时怎么办
 *
 * - `error`：照常报主键冲突（普通实体的新建）
 * - `ignore`：保留库里那一行，什么都不改。多对多中间表的行 id 由两端确定性派生（US-228），
 *   同 id 就是同一对，库里已有这一对时新建退化成空操作，不报错、也不多记一条变更
 */
export type InsertConflictMode = 'error' | 'ignore';

const generateEntityInsertsSql = async <T extends EntityType>(
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet,
  entities: InstanceType<T>[],
  context?: IQueryContext,
  encryption?: EncryptionContext,
  conflict: InsertConflictMode = 'error'
): Promise<string> => {
  const createdBy = Boolean(context?.userId && metadata.propertyMap.has('createdBy'));
  const updatedBy = Boolean(context?.userId && metadata.propertyMap.has('updatedBy'));
  const rows: Record<string, unknown>[] = [];
  const columns = new Set<string>();
  const now = new Date();

  for (const entity of entities) {
    const entityData: Record<string, unknown> = normalizeCreateEntity(metadata, entity);
    if (createdBy) entityData['createdBy'] = context?.userId;
    if (updatedBy) entityData['updatedBy'] = context?.userId;
    // 加密列的 DDL 不带 DEFAULT：缺省的逐行补上再封信封，不能留给 `DEFAULT` 关键字（那会写成 NULL）
    fillEncryptedDefaults(metadata, entityData, now);
    // 主键交给 transformEntityValueToSql 取：entityData 按物理列名为键，自定义主键列下没有 `id`
    const transformed = await transformEntityValueToSql(metadata, entityData as Partial<IEntity>, encryption);
    rows.push(transformed);
    Object.entries(transformed).forEach(([column, value]) => {
      if (value !== undefined && !(value === null && isSequenceAssignedPrimaryColumn(metadata, column))) {
        columns.add(column);
      }
    });
  }

  const setColumns = [...columns];
  const valueGroups = rows.map(row => {
    const values = setColumns.map(column => {
      const value = row[column];
      if (value === undefined || (value === null && isSequenceAssignedPrimaryColumn(metadata, column))) {
        return 'DEFAULT';
      }
      return getSqlValue(value);
    });
    return `(${values.join(',')})`;
  });
  const quotedColumns = setColumns.map(quoteIdentifier).join(',');
  const primaryColumn = metadata.propertyMap.get('id')?.columnName ?? 'id';
  const conflictClause = conflict === 'ignore' ? ` ON CONFLICT (${quoteIdentifier(primaryColumn)}) DO NOTHING` : '';

  return `INSERT INTO ${getTableNameByMetadata(metadata, tableSet)} (${quotedColumns}) VALUES ${valueGroups.join(',')}${conflictClause};`;
};

export default generateEntityInsertsSql;
