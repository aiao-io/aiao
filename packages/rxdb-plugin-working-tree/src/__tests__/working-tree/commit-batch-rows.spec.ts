import {
  Entity,
  EntityBase,
  PropertyType,
  encodeRxDBChangeEntityId,
  getEntityMetadata,
  type EntityType,
  type TransactionExecutor
} from '@aiao/rxdb';
import { describe, expect, it, vi } from 'vitest';
import { readCommitBatchRows, type CommitBatchSchema } from '../../working-tree/commit-batch-rows.js';
import type { WorkingTreeEntry } from '../../working-tree/working-tree-entry.entity.js';

vi.mock('@aiao/rxdb', async importOriginal => ({
  ...(await importOriginal<typeof import('@aiao/rxdb')>()),
  getEntityStatus: (row: { stored: object }) => ({ origin: row.stored })
}));

@Entity({
  name: 'BatchLabel',
  namespace: 'app',
  properties: [
    { name: 'label', type: PropertyType.string },
    { name: 'category', type: PropertyType.string }
  ],
  indexes: [{ name: 'label_category', properties: ['label', 'category'], unique: true }]
})
class BatchLabel extends EntityBase {}

@Entity({
  name: 'BatchNote',
  namespace: 'app',
  properties: [{ name: 'title', type: PropertyType.string, unique: true }],
  indexes: [{ name: 'title', properties: ['title'], unique: true }]
})
class BatchNote extends EntityBase {}

@Entity({
  name: 'BatchAssignment',
  namespace: 'app',
  properties: [
    { name: 'label', type: PropertyType.string },
    { name: 'category', type: PropertyType.string }
  ],
  foreignKeys: [
    {
      name: 'batch_label',
      properties: ['label', 'category'],
      mappedEntity: 'BatchLabel',
      mappedProperties: ['label', 'category']
    }
  ]
})
class BatchAssignment extends EntityBase {}

const registered = new Map<string, EntityType>([
  ['BatchLabel', BatchLabel],
  ['BatchNote', BatchNote],
  ['BatchAssignment', BatchAssignment]
]);
const schema = {
  getEntityType: (name: string) => registered.get(name),
  getEntityMetadata: (name: string) => {
    const type = registered.get(name);
    return type && getEntityMetadata(type);
  }
} as CommitBatchSchema;

const changed = (
  entity: string,
  id: string | number | bigint,
  operation: WorkingTreeEntry['operation'] = 'update'
): WorkingTreeEntry =>
  ({ entity, entityId: encodeRxDBChangeEntityId(id), namespace: 'app', operation }) as WorkingTreeEntry;

type Find = (options: {
  where: { rules: { value: readonly unknown[] }[] };
  limit: number;
}) => Promise<readonly unknown[]>;

const transactionOf = (find: Find) => {
  const getRepository = vi.fn<(type: EntityType) => { find: Find }>(() => ({ find }));
  return { executor: { getRepository } as unknown as TransactionExecutor, getRepository };
};

describe('拆分提交读取复合键', () => {
  it('单列唯一键、未注册实体和已有完整补丁的增删不查业务行', async () => {
    const { executor, getRepository } = transactionOf(vi.fn());
    expect(
      await readCommitBatchRows(executor, schema, [
        changed('BatchNote', 'note'),
        changed('Missing', 'ghost'),
        changed('BatchLabel', 'new', 'insert'),
        changed('BatchLabel', 'removed', 'delete')
      ])
    ).toEqual(new Map());
    expect(getRepository).not.toHaveBeenCalled();
  });

  it('按实体分页，保留数字和 bigint 主键的类型，并用落库值补齐列', async () => {
    const labels = Array.from({ length: 501 }, (_, index) => changed('BatchLabel', index));
    const linked = changed('BatchAssignment', 1n);
    const find = vi.fn<Find>(async ({ where }) =>
      where.rules[0].value.map(id => ({
        id,
        stored: { category: '库中的分类' },
        category: '未保存的输入'
      }))
    );
    const { executor, getRepository } = transactionOf(find);
    const result = await readCommitBatchRows(executor, schema, [...labels, linked]);
    expect(result.size).toBe(502);
    expect(result.get(labels[500])).toEqual({ category: '库中的分类' });
    expect(result.get(linked)).toEqual({ category: '库中的分类' });
    expect(getRepository.mock.calls.map(([type]) => type)).toEqual([BatchLabel, BatchLabel, BatchAssignment]);
    expect(find.mock.calls.map(([{ limit }]) => limit)).toEqual([500, 1, 1]);
    expect(find.mock.calls.at(-1)?.[0].where.rules[0].value).toEqual([1n]);
  });

  it('缺行时拒绝拆分，查询返回的其他行不能代替缺失记录', async () => {
    const { executor } = transactionOf(async () => [{ id: 'other', stored: { category: '其他分类' } }]);
    await expect(readCommitBatchRows(executor, schema, [changed('BatchLabel', 'missing')])).rejects.toThrow(
      /找不到 BatchLabel 的当前行/
    );
  });
});
