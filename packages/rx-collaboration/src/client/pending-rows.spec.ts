import { describe, expect, it } from 'vitest';
import { foldPending, isEmptyValue, isSameRow, listedFields, type PendingUnit } from './pending-rows.js';

const unit = (
  entityId: string,
  operation: PendingUnit['operation'],
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null,
  entity = 'Asset'
): PendingUnit => ({ namespace: 'public', entity, entityId, operation, patch, inversePatch });

describe('待推送清单的折叠（ADMIN-US-229、C07）', () => {
  it('一条记录一行，按实体与记录标识排序；新增、修改、删除各自带改前与改后', () => {
    const rows = foldPending([
      unit('b', 'update', { price: 2 }, { price: 1 }),
      unit('a', 'insert', { name: '新的', price: 3 }, null),
      unit('c', 'delete', null, { name: '旧的', price: 4 }, 'AssetCategory')
    ]);
    expect(rows.map(row => [row.entity, row.recordId, row.operation])).toEqual([
      ['Asset', 'a', 'insert'],
      ['Asset', 'b', 'update'],
      ['AssetCategory', 'c', 'delete']
    ]);
    expect(rows[0]).toMatchObject({ before: null, after: { name: '新的', price: 3 }, fields: ['name', 'price'] });
    expect(rows[1]).toMatchObject({ before: { price: 1 }, after: { price: 2 }, fields: ['price'], unchanged: false });
    expect(rows[2]).toMatchObject({ before: { name: '旧的', price: 4 }, after: null });
  });

  it('同一条记录的多处变更合成一行：改前取最早的值，改后取最新的值', () => {
    const [row] = foldPending([
      unit('a', 'update', { price: 2 }, { price: 1 }),
      unit('a', 'update', { price: 3, name: '新名' }, { price: 2, name: '旧名' })
    ]);
    expect(row).toMatchObject({
      operation: 'update',
      before: { price: 1, name: '旧名' },
      after: { price: 3, name: '新名' }
    });
  });

  it('字段改回原值：仍占一行，标明没有字段差异', () => {
    const [row] = foldPending([
      unit('a', 'update', { price: 2 }, { price: 1 }),
      unit('a', 'update', { price: 1 }, { price: 2 })
    ]);
    expect(row).toMatchObject({ operation: 'update', fields: [], unchanged: true });
  });

  it('折叠结果里的 fields 不按空值归零（恢复本机副本等要照原样重放修改的地方读它）：新增、删除是全部字段，空串与 null 互改仍是改动', () => {
    const rows = foldPending([
      unit('i', 'insert', { name: '新的', memo: null, note: '' }, null),
      unit('d', 'delete', null, { name: '旧的', memo: null }, 'AssetCategory'),
      unit('u', 'update', { note: '' }, { note: null })
    ]);
    const byId = Object.fromEntries(rows.map(row => [row.recordId, row]));
    expect(byId['i']).toMatchObject({ operation: 'insert', fields: ['memo', 'name', 'note'] });
    expect(byId['d']).toMatchObject({ operation: 'delete', fields: ['memo', 'name'] });
    expect(byId['u']).toMatchObject({ operation: 'update', fields: ['note'], unchanged: false });
  });

  it('空值是 undefined、null 与空串，与界面上写「—」的取值同一口径', () => {
    expect([undefined, null, ''].map(isEmptyValue)).toEqual([true, true, true]);
    expect([0, false, ' ', [], {}, 'x'].map(isEmptyValue)).toEqual([false, false, false, false, false, false]);
  });

  it('版本里新增、工作树里又删除：一行「新增后删除」，改前改后都为空', () => {
    const [row] = foldPending([unit('a', 'insert', { name: 'x' }, null), unit('a', 'delete', null, { name: 'x' })]);
    expect(row).toMatchObject({ operation: 'insert-delete', before: null, after: null });
  });

  it('版本里删除、工作树里又以同一标识新增：一行「修改」，改前取删除前的值、改后取新值', () => {
    const [row] = foldPending([
      unit('a', 'delete', null, { name: '删除前', price: 1 }),
      unit('a', 'insert', { name: '新增后', price: 1 }, null)
    ]);
    expect(row).toMatchObject({
      operation: 'update',
      before: { name: '删除前', price: 1 },
      after: { name: '新增后', price: 1 },
      fields: ['name']
    });
  });
});

describe('相同项：修改了却没有业务字段的差异（2026-12-10）', () => {
  /** 平台的修改单元带着这一刻的 updatedAt（见 `schema.ts` 的系统字段），所以「改回原值」之后行里仍有 updatedAt 在变。 */
  const system = (_entity: string, field: string) => field === 'updatedAt';
  const editedBack = () =>
    foldPending([
      unit('a', 'update', { name: '乙', updatedAt: 't1' }, { name: '甲', updatedAt: 't0' }),
      unit('a', 'update', { name: '甲', updatedAt: 't2' }, { name: '乙', updatedAt: 't1' })
    ])[0];

  it('字段改回原值、行里只剩系统字段在变：是相同项，尽管它的 unchanged 为假', () => {
    const row = editedBack();
    expect(row).toMatchObject({ operation: 'update', fields: ['updatedAt'], unchanged: false });
    expect(isSameRow(row, system)).toBe(true);
  });

  it('什么字段都没变（unchanged）是相同项；有业务字段的差异就不是，哪怕系统字段也变了', () => {
    const [none] = foldPending([
      unit('a', 'update', { price: 2 }, { price: 1 }),
      unit('a', 'update', { price: 1 }, { price: 2 })
    ]);
    expect(isSameRow(none, system)).toBe(true);
    const [changed] = foldPending([unit('a', 'update', { price: 2, updatedAt: 't1' }, { price: 1, updatedAt: 't0' })]);
    expect(isSameRow(changed, system)).toBe(false);
  });

  it('新增、删除有业务字段的值就不是相同项，新增后删除也不是；认不出系统字段（没有数据模式清单）时只认没有任何字段差异的', () => {
    const rows = foldPending([
      unit('i', 'insert', { name: 'x', updatedAt: 't1' }, null),
      unit('d', 'delete', null, { name: 'y', updatedAt: 't0' }),
      unit('n', 'insert', { name: 'z' }, null),
      unit('n', 'delete', null, { name: 'z' })
    ]);
    expect(rows.map(row => isSameRow(row, system))).toEqual([false, false, false]);
    expect(isSameRow(editedBack(), () => false)).toBe(false);
  });

  it('新建的记录没填数据（改前改后都是「—」）也是相同项（2026-12-11）：只剩系统字段与空值；填了一个字段就不是；删除一条没有数据的记录同理', () => {
    const blank = { name: null, memo: '', price: undefined, createdAt: 't1', updatedAt: 't1' };
    const rows = foldPending([
      unit('blank', 'insert', blank, null),
      unit('filled', 'insert', { ...blank, name: '有名字' }, null),
      unit('gone', 'delete', null, { name: null, memo: '', updatedAt: 't0' }),
      unit('kept', 'delete', null, { name: '有名字', updatedAt: 't0' }),
      unit('nothing', 'insert', { name: '' }, null),
      unit('both', 'insert', { name: '甲' }, null),
      unit('both', 'delete', null, { name: '甲' })
    ]);
    const byId = Object.fromEntries(rows.map(row => [row.recordId, row]));
    // 系统字段的值不是空（时间戳），由 isSameRow 按系统字段略过；两边都是空值的字段没有可列的差异
    expect(byId['blank']).toMatchObject({ operation: 'insert', unchanged: false });
    expect(byId['nothing']).toMatchObject({ operation: 'insert', fields: ['name'] });
    const systemFields = (_entity: string, field: string) => field === 'createdAt' || field === 'updatedAt';
    expect(isSameRow(byId['blank'], systemFields)).toBe(true);
    expect(isSameRow(byId['filled'], systemFields)).toBe(false);
    expect(isSameRow(byId['gone'], systemFields)).toBe(true);
    expect(isSameRow(byId['kept'], systemFields)).toBe(false);
    // 没有数据模式清单时认不出系统字段：只有字段全是空值的才算
    expect(isSameRow(byId['nothing'], () => false)).toBe(true);
    expect(isSameRow(byId['blank'], () => false)).toBe(false);
    // 新增后删除的详情写「推送后云端不留这条记录」，不是相同项
    expect(isSameRow(byId['both'], systemFields)).toBe(false);
  });
});

describe('清单里要列出的字段（2026-12-11）', () => {
  const system = (_entity: string, field: string) => field === 'createdAt' || field === 'updatedAt';

  it('两边都是空值的字段不列：新增只列有值的字段，删除同理；0 与 false 是有值（界面上写 0 与「否」）；系统字段不算改动', () => {
    const rows = foldPending([
      unit('i', 'insert', { name: '新的', memo: null, note: '', price: 0, done: false, createdAt: 't1' }, null),
      unit('d', 'delete', null, { name: '旧的', memo: null, note: '', updatedAt: 't0' }, 'AssetCategory')
    ]);
    const byId = Object.fromEntries(rows.map(row => [row.recordId, row]));
    expect(listedFields(byId['i'], system)).toEqual(['done', 'name', 'price']);
    expect(listedFields(byId['d'], system)).toEqual(['name']);
  });

  it('更新时空串与 null 互改不算差异（界面上都是「—」），另一个字段真改了照列；改成空值是差异', () => {
    const [row] = foldPending([
      unit(
        'u',
        'update',
        { note: '', memo: '补上了', title: '', size: null },
        { note: null, memo: null, title: '旧标题', size: 3 }
      )
    ]);
    expect(listedFields(row, system)).toEqual(['memo', 'size', 'title']);
    const [same] = foldPending([unit('s', 'update', { note: '' }, { note: null })]);
    expect(same).toMatchObject({ operation: 'update', fields: ['note'], unchanged: false });
    expect(listedFields(same, system)).toEqual([]);
    expect(isSameRow(same, system)).toBe(true);
  });

  it('没有字段可列：新增后删除、改回原值（unchanged）；认不出系统字段时系统字段照列', () => {
    const rows = foldPending([
      unit('n', 'insert', { name: '甲' }, null),
      unit('n', 'delete', null, { name: '甲' }),
      unit('b', 'update', { price: 2 }, { price: 1 }),
      unit('b', 'update', { price: 1 }, { price: 2 }),
      unit('t', 'update', { updatedAt: 't1' }, { updatedAt: 't0' })
    ]);
    const byId = Object.fromEntries(rows.map(row => [row.recordId, row]));
    expect(listedFields(byId['n'], system)).toEqual([]);
    expect(listedFields(byId['b'], system)).toEqual([]);
    expect(listedFields(byId['t'], system)).toEqual([]);
    expect(listedFields(byId['t'], () => false)).toEqual(['updatedAt']);
  });
});
