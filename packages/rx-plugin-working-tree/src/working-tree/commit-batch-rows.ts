import {
  AiaoRxError,
  decodeAiaoRxChangeEntityId,
  getEntityMetadata,
  getEntityStatus,
  type AiaoRx,
  type EntityType,
  type TransactionExecutor
} from '@aiao/rx';
import type { WorkingTreeEntry } from './working-tree-entry.entity.js';

type Row = Readonly<Record<string, unknown>>;

export type CommitBatchSchema = Pick<AiaoRx['schemaManager'], 'getEntityType' | 'getEntityMetadata'>;

/** 读取增量补丁里省略的复合键字段。每类实体分页查询，使用提交事务内的当前值。 */
export const readCommitBatchRows = async (
  executor: TransactionExecutor,
  schema: CommitBatchSchema,
  entries: readonly WorkingTreeEntry[]
): Promise<Map<WorkingTreeEntry, Row>> => {
  const byType = new Map<EntityType, WorkingTreeEntry[]>();
  for (const entry of entries) {
    if (entry.operation !== 'update') continue;
    const type = schema.getEntityType(entry.entity, entry.namespace);
    if (!type) continue;
    const metadata = getEntityMetadata(type);
    const needsCurrent = [...metadata.indexMap.values()].some(
      index => index.unique && (index.where !== undefined || (index.properties?.length ?? 0) > 1)
    );
    if (!needsCurrent && !metadata.foreignKeys.length) continue;
    const rows = byType.get(type) ?? [];
    rows.push(entry);
    byType.set(type, rows);
  }
  const current = new Map<WorkingTreeEntry, Row>();
  for (const [type, rows] of byType) {
    for (let offset = 0; offset < rows.length; offset += 500) {
      await readPage(executor, type, rows.slice(offset, offset + 500), current);
    }
  }
  return current;
};

const readPage = async (
  executor: TransactionExecutor,
  type: EntityType,
  entries: readonly WorkingTreeEntry[],
  result: Map<WorkingTreeEntry, Row>
): Promise<void> => {
  const ids = new Map(entries.map(entry => [decodeAiaoRxChangeEntityId(entry.entityId), entry]));
  const rows = await executor.getRepository(type).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: [...ids.keys()] }] },
    limit: entries.length
  });
  for (const row of rows) {
    const entry = ids.get(row.id);
    if (entry) result.set(entry, getEntityStatus(row).origin as Row);
  }
  if (entries.some(entry => !result.has(entry))) {
    throw new AiaoRxError(`拆分提交时找不到 ${entries[0].entity} 的当前行，无法补齐复合键`);
  }
};
