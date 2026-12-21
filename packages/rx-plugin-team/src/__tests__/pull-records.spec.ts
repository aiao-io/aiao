/**
 * 三方字段级合并与变更单元的正反向应用（US-322）：规则与 Admin `mergeRecords()` 的用例逐条对齐，记录换成平台的三元组。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamResolution } from '../pull-protocol.js';
import {
  applyTeamUnits,
  canonicalJson,
  mergeTeamRecords,
  revertTeamUnits,
  teamDeltaOf,
  teamDigestOf,
  teamRecordKeyText,
  teamSummaryOf,
  teamTouchedKeys,
  teamUnitsOf,
  type TeamChangeUnit,
  type TeamRecord
} from '../pull-records.js';

const price = (entityId: string, fields: Record<string, unknown>): TeamRecord => ({
  namespace: 'public',
  entity: 'Price',
  entityId,
  fields
});
const mapOf = (...records: TeamRecord[]) => new Map(records.map(record => [teamRecordKeyText(record), record]));
const system = (_key: unknown, field: string) => field === 'updatedAt' || field === 'id';
const p1 = teamRecordKeyText(price('p1', {}));
const at = (entityId: string, field: string | null) => ({ namespace: 'public', entity: 'Price', entityId, field });

/** 三方合并 p1 一条记录。 */
const mergeOne = (
  base: TeamRecord | null,
  source: TeamRecord | null,
  target: TeamRecord | null,
  resolutions: TeamResolution[] = []
) =>
  mergeTeamRecords({
    base: base ? mapOf(base) : new Map(),
    source: source ? mapOf(source) : new Map(),
    target: target ? mapOf(target) : new Map(),
    keys: [p1],
    resolutions,
    system
  });

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
function failure(work: () => unknown): TeamCommitError {
  let error: unknown;
  try {
    work();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

const unit = (overrides: Partial<TeamChangeUnit>): TeamChangeUnit => ({
  unitId: 'u',
  transactionId: null,
  namespace: 'public',
  entity: 'Price',
  entityId: 'p1',
  operation: 'insert',
  patch: null,
  inversePatch: null,
  origin: 'local',
  ...overrides
});

describe('mergeTeamRecords：三方字段级合并', () => {
  it('只有一侧改了字段：取改过的一侧；两侧改了不同字段：都保留', () => {
    const merged = mergeOne(
      price('p1', { amount: 100, sku: 'A' }),
      price('p1', { amount: 120, sku: 'A' }),
      price('p1', { amount: 100, sku: 'B' })
    );
    expect(merged.conflicts).toEqual([]);
    expect(merged.result.get(p1)?.fields).toEqual({ amount: 120, sku: 'B' });
  });

  it('C04 回归例：B=100、S=120、T=110 是冲突；选择来源得 120、选择目标得 110、手动填写得 999', () => {
    const sides = [price('p1', { amount: 100 }), price('p1', { amount: 120 }), price('p1', { amount: 110 })] as const;
    const open = mergeOne(...sides);
    expect(open.conflicts).toEqual([{ ...at('p1', 'amount'), base: 100, source: 120, target: 110 }]);
    expect(mergeOne(...sides, [{ ...at('p1', 'amount'), choice: 'source' }]).result.get(p1)?.fields).toEqual({
      amount: 120
    });
    expect(mergeOne(...sides, [{ ...at('p1', 'amount'), choice: 'target' }]).result.get(p1)?.fields).toEqual({
      amount: 110
    });
    const custom = mergeOne(...sides, [{ ...at('p1', 'amount'), choice: 'custom', value: 999 }]);
    expect(custom.conflicts).toEqual([]);
    expect(custom.result.get(p1)?.fields).toEqual({ amount: 999 });
  });

  it('两侧改成同一个值不是冲突；删除字段与 null 不同', () => {
    expect(mergeOne(price('p1', { a: 1 }), price('p1', { a: 2 }), price('p1', { a: 2 })).conflicts).toEqual([]);
    const removed = mergeOne(price('p1', { a: 1 }), price('p1', {}), price('p1', { a: null }));
    expect(removed.conflicts).toEqual([{ ...at('p1', 'a'), base: 1, target: null }]);
  });

  it('系统字段从不冲突：来源改过取来源，否则取目标；记录级只看业务字段', () => {
    const merged = mergeOne(
      price('p1', { amount: 1, updatedAt: 't0' }),
      price('p1', { amount: 2, updatedAt: 's1' }),
      price('p1', { amount: 1, updatedAt: 't1' })
    );
    expect(merged.conflicts).toEqual([]);
    expect(merged.result.get(p1)?.fields).toEqual({ amount: 2, updatedAt: 's1' });
    const targetOnly = mergeOne(
      price('p1', { amount: 1, updatedAt: 't0' }),
      price('p1', { amount: 1, updatedAt: 't0' }),
      price('p1', { amount: 1, updatedAt: 't1' })
    );
    expect(targetOnly.result.get(p1)?.fields).toEqual({ amount: 1, updatedAt: 't1' });
  });

  it('一侧删除、另一侧修改是整条记录的冲突；可以选择删除、保留或手动给出整条记录', () => {
    const sides = [price('p1', { amount: 1 }), null, price('p1', { amount: 2 })] as const;
    expect(mergeOne(...sides).conflicts).toEqual([{ ...at('p1', null), base: { amount: 1 }, target: { amount: 2 } }]);
    expect(mergeOne(...sides, [{ ...at('p1', null), choice: 'source' }]).result.has(p1)).toBe(false);
    expect(mergeOne(...sides, [{ ...at('p1', null), choice: 'target' }]).result.get(p1)?.fields).toEqual({
      amount: 2
    });
    const custom = mergeOne(...sides, [{ ...at('p1', null), choice: 'custom', value: { amount: 3 } }]);
    expect(custom.result.get(p1)?.fields).toEqual({ amount: 3 });
    expect(mergeOne(...sides, [{ ...at('p1', null), choice: 'custom', value: null }]).result.has(p1)).toBe(false);
    expect(
      failure(() => mergeOne(...sides, [{ ...at('p1', null), choice: 'custom', value: 7 }])).details['problem']
    ).toBe('invalid_resolution');
  });

  it('两侧各自插入不同内容的同一条记录：整条记录冲突；只有一侧插入：取它', () => {
    expect(mergeOne(null, price('p1', { a: 1 }), price('p1', { a: 2 })).conflicts).toHaveLength(1);
    expect(mergeOne(null, price('p1', { a: 1 }), null).result.get(p1)?.fields).toEqual({ a: 1 });
  });

  it('冲突选择重复、指向的位置不是冲突、手动填写缺少取值：拒绝', () => {
    const sides = [price('p1', { amount: 100 }), price('p1', { amount: 120 }), price('p1', { amount: 110 })] as const;
    const pick: TeamResolution = { ...at('p1', 'amount'), choice: 'source' };
    expect(failure(() => mergeOne(...sides, [pick, pick])).details['problem']).toBe('duplicate_resolution');
    expect(failure(() => mergeOne(...sides, [pick, { ...at('p1', 'sku'), choice: 'target' }])).details['problem']).toBe(
      'unused_resolution'
    );
    expect(failure(() => mergeOne(...sides, [{ ...at('p1', 'amount'), choice: 'custom' }])).details['problem']).toBe(
      'invalid_resolution'
    );
  });

  it('结果与冲突的顺序只取决于内容，不取决于键的插入顺序', () => {
    const a = price('a', { x: 1 });
    const b = price('b', { x: 1 });
    const keys = [teamRecordKeyText(b), teamRecordKeyText(a)];
    const merged = mergeTeamRecords({
      base: mapOf(b, a),
      source: mapOf(price('b', { x: 2 }), price('a', { x: 2 })),
      target: mapOf(price('a', { x: 3 }), price('b', { x: 3 })),
      keys,
      resolutions: [],
      system
    });
    expect(merged.conflicts.map(conflict => conflict.entityId)).toEqual(['a', 'b']);
  });
});

describe('变更单元的正反向应用', () => {
  it('插入、修改与删除正向应用后再反向撤回，回到原来的内容', () => {
    const records = mapOf(price('p1', { amount: 100, sku: 'A' }));
    const units = [
      unit({ operation: 'update', patch: { amount: 120 }, inversePatch: { amount: 100 } }),
      unit({ entityId: 'p2', operation: 'insert', patch: { amount: 5 } }),
      unit({ operation: 'delete', inversePatch: { amount: 120, sku: 'A' } })
    ];
    applyTeamUnits(records, units);
    expect([...records.values()]).toEqual([price('p2', { amount: 5 })]);
    revertTeamUnits(records, units);
    expect([...records.values()]).toEqual([price('p1', { amount: 100, sku: 'A' })]);
    expect(teamTouchedKeys(units)).toEqual([p1, teamRecordKeyText(price('p2', {}))]);
  });

  it('插入已存在的记录、修改或删除不存在的记录：历史不一致，拒绝', () => {
    const records = mapOf(price('p1', { amount: 1 }));
    expect(failure(() => applyTeamUnits(records, [unit({ patch: { amount: 1 } })])).details['problem']).toBe(
      'unit_not_applicable'
    );
    expect(
      failure(() => applyTeamUnits(new Map(), [unit({ operation: 'update', patch: {}, inversePatch: {} })])).code
    ).toBe('ancestry');
    expect(failure(() => revertTeamUnits(records, [unit({ operation: 'delete', inversePatch: {} })])).code).toBe(
      'ancestry'
    );
  });
});

describe('结果增量、合并提交的单元与摘要指纹', () => {
  const target = mapOf(price('p1', { amount: 110, sku: 'A' }), price('p3', { amount: 1 }));
  const result = mapOf(price('p1', { amount: 999, sku: 'A' }), price('p2', { amount: 5 }));
  const keys = [...new Set([...target.keys(), ...result.keys()])];

  it('增量分出新增、修改与删除，摘要是三类的条数；修改的单元只带变了的字段', () => {
    const delta = teamDeltaOf(target, result, keys);
    expect(teamSummaryOf(delta)).toEqual({ inserted: 1, updated: 1, deleted: 1 });
    const units = teamUnitsOf(delta, () => 'id');
    expect(units.map(item => [item.entityId, item.operation, item.patch, item.inversePatch])).toEqual([
      ['p1', 'update', { amount: 999 }, { amount: 110 }],
      ['p2', 'insert', { amount: 5 }, null],
      ['p3', 'delete', null, { amount: 1 }]
    ]);
    expect(units.every(item => item.transactionId === 'id' && item.origin === 'local')).toBe(true);
    const applied = new Map(target);
    applyTeamUnits(applied, units);
    expect([...applied.values()]).toEqual([...result.values()]);
  });

  it('摘要指纹只取决于结果：同一份增量同一个指纹，结果不同指纹不同；单元 ID 不进指纹', async () => {
    const delta = teamDeltaOf(target, result, keys);
    const same = await teamDigestOf(teamDeltaOf(target, mapOf(...[...result.values()].reverse()), keys));
    expect(await teamDigestOf(delta)).toMatch(/^[0-9a-f]{64}$/);
    expect(same).toBe(await teamDigestOf(delta));
    const other = mapOf(price('p1', { amount: 120, sku: 'A' }), price('p2', { amount: 5 }));
    expect(await teamDigestOf(teamDeltaOf(target, other, keys))).not.toBe(await teamDigestOf(delta));
  });

  it('字段「不存在」与「为 null」不算两种内容：只差在这一点的记录不进增量，摘要指纹也不分；真有改动的记录原样交回', async () => {
    const plain = mapOf(price('p1', { amount: 1 }), price('p2', { amount: 2 }));
    const nulled = mapOf(price('p1', { amount: 1, note: null }), price('p2', { amount: 3, note: null }));
    const delta = teamDeltaOf(plain, nulled, [...plain.keys()]);
    expect(delta.updates).toEqual([
      { before: price('p2', { amount: 2 }), after: price('p2', { amount: 3, note: null }) }
    ]);
    const onlyNull = teamDeltaOf(plain, mapOf(price('p1', { amount: 1, note: null })), [
      teamRecordKeyText(price('p1', {}))
    ]);
    expect(teamSummaryOf(onlyNull)).toEqual({ inserted: 0, updated: 0, deleted: 0 });
    // 指纹不看 null 与「不存在」的差别：撤回合并提交得到的「null」与原来的「不存在」指纹相同
    const digest = (before: TeamRecord, after: TeamRecord) =>
      teamDigestOf({ inserts: [], updates: [{ before, after }], deletes: [] });
    expect(await digest(price('p2', { amount: 2, note: null }), price('p2', { amount: 3 }))).toBe(
      await digest(price('p2', { amount: 2 }), price('p2', { amount: 3, note: null }))
    );
    expect(await digest(price('p2', { amount: 2 }), price('p2', { amount: 3 }))).not.toBe(
      await digest(price('p2', { amount: 2 }), price('p2', { amount: 4 }))
    );
  });

  it('规范化的 JSON：键序与值为 undefined 的键不算', () => {
    expect(canonicalJson({ b: 1, a: [1, { d: undefined, c: 2 }] })).toBe('{"a":[1,{"c":2}],"b":1}');
    expect(canonicalJson(undefined)).toBe('undefined');
  });
});
