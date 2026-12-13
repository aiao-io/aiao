import { describe, expect, it } from 'vitest';
import type { ChangeSet, DataRow, Records } from './model.js';
import { compareDetailLimit, compareSummary, compareUpdate, overridesOf } from './overrides.js';

/**
 * 接替留痕的纯函数（ADMIN-US-257 步骤三）：覆盖标注与「与更新前相比」的三类不一致，含整条记录、系统字段、连续更新与明细截断。
 */

const system = (_entity: string, field: string) => field === 'updatedAt';
const row = (fields: DataRow['fields']): DataRow => ({ entity: 'Product', fields });
const update = (entityId: string, patch: DataRow['fields']): ChangeSet => ({
  namespace: 'public',
  entity: 'Product',
  entityId,
  operation: 'update',
  patch,
  inversePatch: patch
});
const remove = (entityId: string): ChangeSet => ({
  namespace: 'public',
  entity: 'Product',
  entityId,
  operation: 'delete',
  patch: null,
  inversePatch: {}
});

const version = (id: string) => ({ id, message: `Merge ${id}`, authorId: 'merger' });
const step = (id: string, changes: ChangeSet[]) => ({ ...version(id), changes });

describe('覆盖了主干的更新（overridesOf）', () => {
  it('分支改了主干在那一段也改过的字段才算覆盖：记下原起点的值、被覆盖的主干值与最后改它的主干版本；主干改了、分支没动的不算；分支改了、主干没动的不算', () => {
    const origin: Records = { p1: row({ price: 10, name: 'A', stock: 1, updatedAt: 1 }) };
    const base: Records = { p1: row({ price: 12, name: 'B', stock: 1, updatedAt: 2 }) };
    const head: Records = { p1: row({ price: 15, name: 'B', stock: 3, updatedAt: 3 }) };
    const steps = [step('m1', [update('p1', { price: 11 })]), step('m2', [update('p1', { price: 12, name: 'B' })])];
    expect(overridesOf({ origin, base, head, steps, system })).toEqual([
      { recordId: 'p1', entity: 'Product', field: 'price', origin: 10, main: 12, version: version('m2') }
    ]);
  });

  it('整条记录：分支删除了主干改过的记录、分支重新建了主干已删除的记录都算覆盖；主干没改过的记录被分支删除不算', () => {
    const origin: Records = { p1: row({ price: 10 }), p2: row({ price: 20 }), p3: row({ price: 30 }) };
    const base: Records = { p1: row({ price: 11 }), p3: row({ price: 30 }) };
    const head: Records = { p2: row({ price: 25 }) };
    const steps = [step('m1', [update('p1', { price: 11 }), remove('p2')])];
    expect(overridesOf({ origin, base, head, steps, system })).toEqual([
      {
        recordId: 'p1',
        entity: 'Product',
        field: null,
        origin: origin['p1'],
        main: base['p1'],
        version: version('m1')
      },
      { recordId: 'p2', entity: 'Product', field: null, origin: origin['p2'], main: null, version: version('m1') }
    ]);
  });

  it('从未更新过（原起点等于起点）时没有覆盖；连续更新按最初的原起点算，第一次保留的值仍被标出', () => {
    const base: Records = { p1: row({ price: 12 }) };
    const head: Records = { p1: row({ price: 15 }) };
    expect(overridesOf({ origin: base, base, head, steps: [], system })).toEqual([]);
    const origin: Records = { p1: row({ price: 10 }) };
    const later: Records = { p1: row({ price: 12, stock: 2 }) };
    const steps = [step('m1', [update('p1', { price: 12 })]), step('m2', [update('p1', { stock: 2 })])];
    const marks = overridesOf({ origin, base: later, head: row2(later, { price: 15 }), steps, system });
    expect(marks.map(mark => [mark.field, mark.version?.id])).toEqual([['price', 'm1']]);
  });
});

/** 在某份内容的 p1 上改几个字段。 */
const row2 = (records: Records, fields: DataRow['fields']): Records => ({
  p1: row({ ...records['p1'].fields, ...fields })
});

describe('与更新前相比（compareUpdate）', () => {
  const base: Records = { p1: row({ price: 10, name: 'A', stock: 1 }) };
  const source: Records = { p1: row({ price: 15, name: 'A', stock: 1 }) };
  const target: Records = { p1: row({ price: 10, name: 'B', stock: 1 }) };

  it('照常更新（期望结果与接替分支头相同）时一致；系统字段不比', () => {
    const after: Records = { p1: row({ price: 15, name: 'B', stock: 1 }) };
    expect(compareUpdate({ base, source, target, after, system })).toEqual([]);
  });

  it('更新时新增、消失与取值不同各归一类，写明更新前的值与接替分支头的值', () => {
    const after: Records = {
      p1: row({ price: 10, name: 'B', stock: 7 }),
      p9: row({ price: 99 })
    };
    const marks = compareUpdate({ base, source, target, after, system });
    expect(marks).toEqual([
      { kind: 'missing', recordId: 'p1', entity: 'Product', field: 'price', before: 15, after: 10 },
      { kind: 'added', recordId: 'p1', entity: 'Product', field: 'stock', before: 1, after: 7 },
      { kind: 'added', recordId: 'p9', entity: 'Product', field: null, before: null, after: after['p9'] }
    ]);
    const differ = compareUpdate({
      base,
      source,
      target,
      after: { p1: row({ price: 18, name: 'B', stock: 1 }) },
      system
    });
    expect(differ.map(mark => [mark.kind, mark.field, mark.before, mark.after])).toEqual([
      ['changed', 'price', 15, 18]
    ]);
  });

  it('冲突位置上接替分支头取什么都算作者的裁决，不计为不一致', () => {
    const clash: Records = { p1: row({ price: 12, name: 'A', stock: 1 }) };
    for (const price of [15, 12, 13])
      expect(
        compareUpdate({ base, source, target: clash, after: { p1: row({ price, name: 'A', stock: 1 }) }, system })
      ).toEqual([]);
  });

  it('存下的形状：三类总数照计，明细每类至多 500 处', () => {
    const many = Array.from({ length: compareDetailLimit + 3 }, (_, index) => ({
      kind: 'added' as const,
      recordId: `r${index}`,
      entity: 'Product',
      field: 'price',
      before: null,
      after: index
    }));
    const summary = compareSummary([...many, { ...many[0], kind: 'missing' }]);
    expect(summary.counts).toEqual({ added: compareDetailLimit + 3, missing: 1, changed: 0 });
    expect(summary.marks).toHaveLength(compareDetailLimit + 1);
  });
});
