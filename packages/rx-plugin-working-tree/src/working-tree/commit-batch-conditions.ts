import {
  AiaoRxError,
  compileCheckRuleGroup,
  conditionalUniqueIndexesOf,
  PropertyType,
  quoteSqlIdentifier,
  referencedCheckFields,
  sqlBooleanLiteral,
  sqlStringLiteral,
  sqlTimestampLiteral,
  type CheckRuleGroup,
  type EntityMetadata,
  type TransactionExecutor
} from '@aiao/rx';
import type { CommitBatchSchema } from './commit-batch-rows.js';
import { batchRowOf, type BatchRow, type ConditionalUniqueMembership } from './commit-batches.js';
import type { WorkingTreeEntry } from './working-tree-entry.entity.js';

type Row = Readonly<Record<string, unknown>>;
type Membership = { before: Set<string>; after: Set<string> };

const scalarOf = (value: unknown): string => {
  if (value == null) return 'NULL';
  if (value instanceof Date) return sqlTimestampLiteral(value);
  if (typeof value === 'string') return sqlStringLiteral(value);
  if (typeof value === 'boolean') return sqlBooleanLiteral(value);
  if (typeof value === 'bigint' || (typeof value === 'number' && Number.isFinite(value))) return String(value);
  throw new AiaoRxError('条件唯一索引的谓词需要可比较的标量');
};

const sqlTypes = new Map<string, string>([
  [PropertyType.integer, 'BIGINT'],
  [PropertyType.bigint, 'BIGINT'],
  [PropertyType.number, 'DOUBLE PRECISION'],
  [PropertyType.boolean, 'BOOLEAN']
]);

const readMatches = async (
  executor: TransactionExecutor,
  metadata: EntityMetadata,
  predicate: CheckRuleGroup,
  rows: readonly Row[]
): Promise<number[]> => {
  if (!rows.length) return [];
  const fields = referencedCheckFields({ name: 'conditional_unique', rule: predicate }).map(field => {
    const property = metadata.propertyMap.get(field);
    if (!property) throw new AiaoRxError(`条件唯一索引引用了不存在的字段 ${field}`);
    return { field, column: quoteSqlIdentifier(property.columnName), type: sqlTypes.get(property.type) ?? 'TEXT' };
  });
  const columns = fields.map(field => field.column);
  let ordinal = '"__rx_ord"';
  while (columns.includes(ordinal)) ordinal = quoteSqlIdentifier(`_${ordinal.slice(1, -1)}`);
  const values = rows.map((row, index) => {
    const cells = fields.map(({ field, type }) => `CAST(${scalarOf(row[field])} AS ${type})`);
    return `(${[index, ...cells].join(', ')})`;
  });
  const where = compileCheckRuleGroup(metadata, predicate, '拆分提交的条件唯一索引');
  const { rows: matched } = await executor.query(
    `WITH candidates(${[ordinal, ...columns].join(', ')}) AS (VALUES ${values.join(', ')}) ` +
      `SELECT ${ordinal} FROM candidates WHERE ${where}`
  );
  return matched.map(([index]) => Number(index));
};

/** 在当前事务里用数据库的 WHERE 语义判定改动前后的行是否占用部分索引。 */
export async function readConditionalUniqueMemberships(
  executor: TransactionExecutor,
  schema: CommitBatchSchema,
  entries: readonly WorkingTreeEntry[],
  current: ReadonlyMap<WorkingTreeEntry, Row>
): Promise<ReadonlyMap<WorkingTreeEntry, ConditionalUniqueMembership>> {
  const byMetadata = new Map<EntityMetadata, BatchRow[]>();
  const metadataOf = (namespace: string, entity: string) => schema.getEntityMetadata(entity, namespace);
  for (const entry of entries) {
    const metadata = metadataOf(entry.namespace, entry.entity);
    if (!metadata || !conditionalUniqueIndexesOf(metadata).length) continue;
    const rows = byMetadata.get(metadata) ?? [];
    rows.push(batchRowOf(entry, metadata, metadataOf, current.get(entry)));
    byMetadata.set(metadata, rows);
  }
  const result = new Map<WorkingTreeEntry, Membership>();
  for (const [metadata, rows] of byMetadata) {
    await matchIndexes(executor, metadata, rows, result);
  }
  return result;
}

async function matchIndexes(
  executor: TransactionExecutor,
  metadata: EntityMetadata,
  rows: readonly BatchRow[],
  result: Map<WorkingTreeEntry, Membership>
): Promise<void> {
  const candidates = rows.flatMap(row =>
    (['before', 'after'] as const).flatMap(side => {
      const data = row[side];
      return data ? [{ entry: row.entry, side, data }] : [];
    })
  );
  for (const { name, where } of conditionalUniqueIndexesOf(metadata)) {
    if (!where) continue;
    for (let offset = 0; offset < candidates.length; offset += 150) {
      const page = candidates.slice(offset, offset + 150);
      const matched = await readMatches(
        executor,
        metadata,
        where,
        page.map(row => row.data)
      );
      for (const index of matched) {
        const { entry, side } = page[index];
        const membership = result.get(entry) ?? { before: new Set<string>(), after: new Set<string>() };
        membership[side].add(name);
        result.set(entry, membership);
      }
    }
  }
}
