/**
 * 记录标识与冲突位置在 Admin 与平台之间的翻译（ADMIN-US-290 阶段 C，构建计划 C20、§3.5、T9）：Admin 的记录只以标识为键
 * （`记录/字段`、`记录/$record`），平台的以（命名空间、实体、主键）为键：平台翻回 Admin 的一半；Admin 翻成平台的一半在客户端
 * （`team-commands.spec.ts`，ADMIN-US-290 阶段 E2）。
 */
import type { TeamConflict, TeamResolution } from '@aiao/rx-plugin-team';
import { describe, expect, it } from 'vitest';
import type { Records } from '../model.js';
import {
  adminChangesOf,
  adminConflictOf,
  adminKeyOf,
  adminRecordsOf,
  adminResolutionOf,
  recordIndexOf,
  teamRecordsOf
} from './team-keys.js';

const price = (entityId: string) => ({ namespace: 'public', entity: 'Price', entityId });

describe('按记录标识找实体的索引（T25 的锚定讨论）', () => {
  it('找得到的交回实体，不在索引里的为 null', () => {
    const index = recordIndexOf([price('p1'), price('p2'), { namespace: 'public', entity: 'Shop', entityId: 's1' }]);
    expect(index.locate('p1')).toEqual({ namespace: 'public', entity: 'Price' });
    expect(index.locate('s1')).toEqual({ namespace: 'public', entity: 'Shop' });
    expect(index.locate('missing')).toBeNull();
  });

  it('同一个记录标识落在两个实体里：不猜，查它才报错', () => {
    const ambiguous = recordIndexOf([price('x1'), { namespace: 'public', entity: 'Shop', entityId: 'x1' }]);
    expect(() => ambiguous.locate('x1')).toThrow(/x1/);
    expect(recordIndexOf([price('x1'), price('x1')]).locate('x1')).toEqual({ namespace: 'public', entity: 'Price' });
  });
});

describe('冲突选择的键（T9）', () => {
  it('平台的选择翻回 Admin 的键与取值', () => {
    const field: TeamResolution = { ...price('p1'), field: 'amount', choice: 'custom', value: 3 };
    expect(adminResolutionOf(field)).toEqual({ key: 'p1/amount', choice: 'custom', value: 3 });
    const record: TeamResolution = { ...price('p1'), field: null, choice: 'custom', value: { amount: 3 } };
    expect(adminResolutionOf(record)).toEqual({
      key: 'p1/$record',
      choice: 'custom',
      value: { entity: 'Price', fields: { amount: 3 } }
    });
    expect(adminResolutionOf({ ...price('p1'), field: null, choice: 'target' })).toEqual({
      key: 'p1/$record',
      choice: 'target'
    });
    expect(adminKeyOf({ ...price('p9'), field: null })).toBe('p9/$record');
  });
});

describe('冲突、记录与增量（T9）', () => {
  it('冲突：字段级的三处取值原样，整条记录的取值换成 { entity, fields }；不存在的一侧不出现', () => {
    const field: TeamConflict = { ...price('p1'), field: 'amount', base: 1, source: 2, target: 3 };
    expect(adminConflictOf(field)).toEqual({
      key: 'p1/amount',
      recordId: 'p1',
      field: 'amount',
      base: 1,
      source: 2,
      target: 3
    });
    const record: TeamConflict = { ...price('p2'), field: null, base: { amount: 1 }, target: { amount: 4 } };
    expect(adminConflictOf(record)).toEqual({
      key: 'p2/$record',
      recordId: 'p2',
      field: null,
      base: { entity: 'Price', fields: { amount: 1 } },
      target: { entity: 'Price', fields: { amount: 4 } }
    });
  });

  it('记录：Admin 以标识为键，平台按清单补命名空间；往返不变，同一标识两个实体时报错', () => {
    const records: Records = { p1: { entity: 'Price', fields: { amount: 1 } }, s1: { entity: 'Shop', fields: {} } };
    const team = teamRecordsOf(records, () => 'public');
    expect(team).toEqual([
      { ...price('p1'), fields: { amount: 1 } },
      { namespace: 'public', entity: 'Shop', entityId: 's1', fields: {} }
    ]);
    expect(adminRecordsOf(team)).toEqual(records);
    expect(() => adminRecordsOf([...team, { ...team[1], entity: 'Price', entityId: 's1' }])).toThrow(/s1/);
  });

  it('增量换成 Admin 候选的字段级变更：按记录标识排序，修改只列变了的字段', () => {
    const changes = adminChangesOf({
      inserts: [{ ...price('p3'), fields: { amount: 3, name: 'c' } }],
      updates: [
        {
          before: { ...price('p1'), fields: { amount: 1, name: 'a', note: 'x' } },
          after: { ...price('p1'), fields: { amount: 2, name: 'a', tag: 't' } }
        }
      ],
      deletes: [{ ...price('p2'), fields: { amount: 9 } }]
    });
    expect(changes).toEqual([
      {
        ...price('p1'),
        operation: 'update',
        patch: { amount: 2, tag: 't' },
        inversePatch: { amount: 1, note: 'x' }
      },
      { ...price('p2'), operation: 'delete', patch: null, inversePatch: { amount: 9 } },
      { ...price('p3'), operation: 'insert', patch: { amount: 3, name: 'c' }, inversePatch: null }
    ]);
  });
});
