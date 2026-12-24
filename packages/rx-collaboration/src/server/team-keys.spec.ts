/**
 * 记录标识与冲突位置在 Admin 与平台之间的翻译（ADMIN-US-290 阶段 C，构建计划 C20、§3.5、T9）：Admin 的记录只以标识为键
 * （`记录/字段`、`记录/$record`），平台的以（命名空间、实体、主键）为键。阶段 C 由命令入口翻译冲突选择的键，阶段 E2 由客户端直接用。
 */
import type { TeamConflict, TeamResolution } from '@aiao/rx-plugin-team';
import { describe, expect, it } from 'vitest';
import { CollaborationError, type Records } from '../model.js';
import {
  adminChangesOf,
  adminConflictOf,
  adminKeyOf,
  adminRecordsOf,
  adminResolutionOf,
  changedRecordsOf,
  platformResolutionOf,
  recordIndexOf,
  teamRecordsOf
} from './team-keys.js';

const price = (entityId: string) => ({ namespace: 'public', entity: 'Price', entityId });
const index = recordIndexOf([price('p1'), price('p2'), { namespace: 'public', entity: 'Shop', entityId: 's1' }]);

/** 断言抛出协作错误并交出码与说明。 */
function refusal(work: () => unknown): { code: string; message: string } {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(CollaborationError);
    const { code, message } = error as CollaborationError;
    return { code, message };
  }
  throw new Error('expected a CollaborationError');
}

describe('冲突选择的键（T9）', () => {
  it('字段与整条记录两种键都翻成平台的位置，选择与取值原样', () => {
    expect(platformResolutionOf({ key: 'p1/amount', choice: 'source' }, index)).toEqual({
      ...price('p1'),
      field: 'amount',
      choice: 'source'
    });
    expect(platformResolutionOf({ key: 'p2/amount', choice: 'custom', value: 7 }, index)).toEqual({
      ...price('p2'),
      field: 'amount',
      choice: 'custom',
      value: 7
    });
    expect(platformResolutionOf({ key: 's1/$record', choice: 'custom', value: null }, index)).toEqual({
      namespace: 'public',
      entity: 'Shop',
      entityId: 's1',
      field: null,
      choice: 'custom',
      value: null
    });
  });

  it('整条记录的手动取值：Admin 的 { entity, fields } 换成平台的字段对象；实体对不上即「记录格式错误」', () => {
    expect(
      platformResolutionOf(
        { key: 'p1/$record', choice: 'custom', value: { entity: 'Price', fields: { amount: 1 } } },
        index
      )
    ).toEqual({ ...price('p1'), field: null, choice: 'custom', value: { amount: 1 } });
    expect(
      refusal(() =>
        platformResolutionOf({ key: 'p1/$record', choice: 'custom', value: { entity: 'Shop', fields: {} } }, index)
      )
    ).toEqual({ code: 'invalid', message: '记录格式错误' });
  });

  it('字段不是标识符的键、不在改动里的记录：与现行一样回 stale「冲突位置已变化，请刷新预览」', () => {
    const stale = { code: 'stale', message: '冲突位置已变化，请刷新预览' };
    expect(refusal(() => platformResolutionOf({ key: 'p1/1amount', choice: 'source' }, index))).toEqual(stale);
    expect(refusal(() => platformResolutionOf({ key: 'p1/_amount', choice: 'source' }, index))).toEqual(stale);
    expect(refusal(() => platformResolutionOf({ key: 'missing/amount', choice: 'target' }, index))).toEqual(stale);
  });

  it('同一个记录标识落在两个实体里：不猜，直接报错', () => {
    const ambiguous = recordIndexOf([price('x1'), { namespace: 'public', entity: 'Shop', entityId: 'x1' }]);
    expect(() => platformResolutionOf({ key: 'x1/amount', choice: 'source' }, ambiguous)).toThrow(/x1/);
    expect(() => recordIndexOf([price('x1'), price('x1')])).not.toThrow();
  });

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

  it('增量改到的记录换成前后的整行：按记录标识排序，同一标识换了实体（先删后增）是一条', () => {
    const shop = { namespace: 'public', entity: 'Shop', entityId: 'p2' };
    const changed = changedRecordsOf({
      inserts: [
        { ...price('p3'), fields: { amount: 3 } },
        { ...shop, fields: { name: '店' } }
      ],
      updates: [
        { before: { ...price('p1'), fields: { amount: 1 } }, after: { ...price('p1'), fields: { amount: 2 } } }
      ],
      deletes: [
        { ...price('p4'), fields: {} },
        { ...price('p2'), fields: { amount: 9 } }
      ]
    });
    const row = (amount: number) => ({ entity: 'Price', fields: { amount } });
    expect(changed).toEqual([
      { id: 'p1', before: row(1), after: row(2) },
      { id: 'p2', before: row(9), after: { entity: 'Shop', fields: { name: '店' } } },
      { id: 'p3', before: undefined, after: row(3) },
      { id: 'p4', before: { entity: 'Price', fields: {} }, after: undefined }
    ]);
  });
});
