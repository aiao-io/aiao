import {
  Entity,
  EntityBase,
  PropertyType,
  encodeAiaoRxChangeEntityId,
  getEntityMetadata,
  type TransactionExecutor
} from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { readConditionalUniqueMemberships } from '../../working-tree/commit-batch-conditions.js';
import type { CommitBatchSchema } from '../../working-tree/commit-batch-rows.js';
import type { WorkingTreeEntry } from '../../working-tree/working-tree-entry.entity.js';

@Entity({
  name: 'Slot',
  namespace: 'app',
  properties: [
    { name: 'slot', type: PropertyType.string },
    { name: 'active', type: PropertyType.boolean },
    { name: 'date', type: PropertyType.date, nullable: true },
    { name: 'label', type: PropertyType.string },
    { name: 'count', type: PropertyType.bigint }
  ],
  indexes: [
    {
      name: 'active_slot',
      properties: ['slot'],
      unique: true,
      where: {
        combinator: 'and',
        rules: [
          { field: 'active', operator: '=', value: true },
          { field: 'date', operator: 'notNull' },
          { field: 'label', operator: '=', value: "O'Reilly" },
          { field: 'count', operator: '>=', value: 1n }
        ]
      }
    }
  ]
})
class Slot extends EntityBase {}

const schema = {
  getEntityType: (entity: string) => (entity === 'Slot' ? Slot : undefined),
  getEntityMetadata: (entity: string) => (entity === 'Slot' ? getEntityMetadata(Slot) : undefined)
} as CommitBatchSchema;
const id = encodeAiaoRxChangeEntityId('row');
const patch = (active: boolean): WorkingTreeEntry =>
  ({
    entity: 'Slot',
    namespace: 'app',
    entityId: id,
    operation: 'update',
    patch: { active },
    inversePatch: { active: true }
  }) as unknown as WorkingTreeEntry;

const executorOf = (rows: unknown[][]) => {
  const query = vi.fn<TransactionExecutor['query']>().mockResolvedValue({ rows, rowsAffected: 0, columns: [] });
  return { query, executor: { query } as unknown as TransactionExecutor };
};

describe('条件唯一索引的拆分前后状态', () => {
  it('给数据库查询完整的前后值，字符串、日期、布尔与整数保持语义', async () => {
    const row = patch(false);
    const { query, executor } = executorOf([[0]]);
    const current = new Map([
      [row, { slot: 'S1', active: false, label: "O'Reilly", count: 9007199254740993n, date: new Date('2026-12-07') }]
    ]);
    const result = await readConditionalUniqueMemberships(executor, schema, [row], current);
    expect(result.get(row)).toEqual({ before: new Set(['active_slot']), after: new Set() });
    const [sql] = query.mock.lastCall ?? [];
    expect(sql).toContain("CAST('O''Reilly' AS TEXT)");
    expect(sql).toContain("CAST('2026-12-07T00:00:00.000Z' AS TEXT)");
    expect(sql).toContain('CAST(true AS BOOLEAN)');
    expect(sql).toContain('CAST(false AS BOOLEAN)');
    expect(sql).toContain('CAST(9007199254740993 AS BIGINT)');
    expect(sql).toContain('IS NOT NULL');
  });

  it('没有可用元数据时不查询。有条件的记录缺少该列时按 SQL NULL 比较', async () => {
    const row = patch(false);
    const { query, executor } = executorOf([]);
    expect(
      await readConditionalUniqueMemberships(executor, schema, [{ ...row, entity: 'Unknown' }], new Map())
    ).toEqual(new Map());
    expect(query).not.toHaveBeenCalled();
    expect(await readConditionalUniqueMemberships(executor, schema, [row], new Map())).toEqual(new Map());
    expect(query.mock.lastCall?.[0]).toContain('CAST(NULL AS TEXT)');
  });
});
