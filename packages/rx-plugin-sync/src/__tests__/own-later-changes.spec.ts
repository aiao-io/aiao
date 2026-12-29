/**
 * @fileoverview `own-later-changes.ts` —— 别人更早的变更不盖掉本机后来的改动。
 *
 * 三条拉取路径共用这里的判断；整条链路的用例在 PGlite 的 `sync-own-later-changes.spec.ts`。
 */
import {
  AiaoRxBranch,
  AiaoRxSync,
  encodeAiaoRxChangeEntityId,
  Entity,
  EntityBase,
  getAiaoRxChangeKey,
  PropertyType,
  type RemoteChange
} from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import {
  entriesOverOwn,
  isSameValue,
  OwnChangeLookup,
  ownChangeReach,
  type OwnChangeLookupOptions,
  type OwnLaterRequest
} from '../own-later-changes.js';
import { OwnChanges } from '../pending-log.js';
import { resolveConflictsAndBuildActions, writesNothing } from '../pull-conflict-utils.js';
import type { SyncManager } from '../SyncManager.js';

const change = (id: number, over: Partial<RemoteChange> = {}): RemoteChange =>
  ({
    id,
    namespace: 'public',
    entity: 'Doc',
    entityId: 'a',
    branchId: 'main',
    type: 'UPDATE',
    patch: { title: `第 ${id} 条` },
    inversePatch: null,
    ...over
  }) as RemoteChange;

const ON_MAIN = new Map([['main', Infinity]]);
/** 从 main 的本地 10 号变更分出来的 `leaf` */
const ON_LEAF = new Map([
  ['leaf', Infinity],
  ['main', 10]
]);

describe('ownChangeReach', () => {
  const managerOf = (branches: object[]) => {
    const find = vi.fn(async () => branches);
    const getRepository = (EntityType: unknown) => {
      expect(EntityType).toBe(AiaoRxBranch);
      return { find };
    };
    return {
      sm: { getLocalRepositories: async () => ({ adapter: { getRepository } }) } as unknown as SyncManager,
      find
    };
  };

  it('main 上全算数，不读分支表', async () => {
    const { sm, find } = managerOf([]);
    expect(await ownChangeReach(sm, ['main'])).toEqual(ON_MAIN);
    expect(find).not.toHaveBeenCalled();
  });

  it('祖先分支只到分叉点', async () => {
    const { sm } = managerOf([
      { id: 'leaf', fromChangeId: 30 },
      { id: 'mid', fromChangeId: 20 },
      { id: 'main', fromChangeId: null }
    ]);
    expect([...(await ownChangeReach(sm, ['leaf', 'mid', 'main']))]).toEqual([
      ['leaf', Infinity],
      ['mid', 30],
      ['main', 20]
    ]);
  });

  it('没有分叉点：父分支的都不算，再往上照父分支的分叉点算', async () => {
    const { sm } = managerOf([
      { id: 'leaf', fromChangeId: null },
      { id: 'mid', fromChangeId: 20 }
    ]);
    expect([...(await ownChangeReach(sm, ['leaf', 'mid', 'main']))]).toEqual([
      ['leaf', Infinity],
      ['mid', 0],
      ['main', 20]
    ]);
  });
});

type Rule = { field: string; operator: string; value: unknown } | { combinator: 'and' | 'or'; rules: Rule[] };
type LocalChange = {
  id: number;
  remoteId: number | null;
  localId?: number;
  entityId?: unknown;
  branchId?: string;
  type?: RemoteChange['type'];
  patch?: object | null;
  inversePatch?: object | null;
};

const matches = (row: object, rule: Rule): boolean => {
  if ('rules' in rule)
    return rule.combinator === 'or' ?
        rule.rules.some(each => matches(row, each))
      : rule.rules.every(each => matches(row, each));
  const { field, operator, value } = rule;
  const actual = Reflect.get(row, field) as never;
  const stored = field === 'entityId' && typeof actual !== 'string' ? encodeAiaoRxChangeEntityId(actual) : actual;
  if (operator === 'in') return (value as unknown[]).includes(stored);
  if (operator === '>') return actual > (value as never);
  return operator === '<=' ? actual <= (value as never) : actual === value;
};

/** 本地变更表；行 id 按真实库的样子存：字符串存原文，数字存带类型的信封 */
const changeTable = (rows: LocalChange[]): OwnChangeLookupOptions['changeRepo'] => {
  const stored = rows.map(row => ({
    namespace: 'public',
    entity: 'Doc',
    entityId: 'a',
    branchId: 'main',
    type: 'UPDATE',
    rejectedAt: null,
    revertChangeId: null,
    ...row
  }));
  const find = async (options: { where: { rules: Rule[] } }) =>
    stored.filter(row => options.where.rules.every(rule => matches(row, rule)));
  return { find } as never;
};

/** 当前分支看得到的、没推的改动 */
const pendingIn = (rows: LocalChange[], reach = ON_MAIN, lastPushedChangeId: number | null = null): OwnChanges => {
  const pushed = [...reach.keys()].map(branchId => ({
    namespace: 'public',
    entity: 'Doc',
    branchId,
    lastPushedChangeId
  }));
  const getRepository = (EntityType: unknown) =>
    EntityType === AiaoRxSync ? { find: async () => pushed } : changeTable(rows);
  return new OwnChanges({ executor: { getRepository } as never, reach });
};

/** 标了 `readonly` 的列建好之后不能改 */
@Entity({
  name: 'Doc',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'code', type: PropertyType.string, readonly: true, nullable: true },
    { name: 'stamp', type: PropertyType.date, readonly: true, nullable: true },
    { name: 'rank', type: PropertyType.number, readonly: true, nullable: true },
    { name: 'flags', type: PropertyType.json, readonly: true, nullable: true }
  ]
})
class Doc extends EntityBase {}

describe('isSameValue', () => {
  const at = '2026-12-25T09:00:00.000Z';
  const { bigint, binary, boolean, date, integer, json, keyValue, number, numberArray, string, stringArray } =
    PropertyType;

  it.each([
    ['空值不分写法', string, null, undefined],
    ['数字与文本', number, 12.5, '12.50'],
    ['整数与文本', integer, 7, '7'],
    ['64 位整数与文本', bigint, 9007199254740993n, '9007199254740993'],
    ['64 位整数与数字', bigint, 5n, 5],
    ['布尔与 1', boolean, true, 1],
    ['布尔与 0', boolean, false, 0],
    ['日期与文本', date, new Date(at), at],
    ['日期带时区偏移', date, new Date(at), '2026-12-25T17:00:00+08:00'],
    ['二进制', binary, new Uint8Array([1, 2]), new Uint8Array([1, 2])],
    ['字符串数组与文本', stringArray, ['a', 'b'], '["a","b"]'],
    ['数字数组与文本', numberArray, [1, 2.5], '[1,2.50]'],
    ['json 与文本，键的次序不同', json, { a: 1, b: [null] }, '{"b":[null],"a":1}'],
    ['json 的 null 与文本', json, null, 'null'],
    ['json 文本标量', json, '粥', '"粥"'],
    ['json 里像数字的文本：SQLite 读出来已经是数字', json, 5, '"5"'],
    ['键值里的日期', keyValue, { due: new Date(at) }, { due: at }],
    ['外键：整数主键一边是数字、一边是文本', undefined, 7, '7']
  ])('%s：同一个，两边换过来也一样', (_what, type, left, right) => {
    expect([isSameValue(type, left, right), isSameValue(type, right, left)]).toEqual([true, true]);
  });

  it.each([
    ['1970 年与空', date, new Date(0), null],
    ['0 与空', number, 0, null],
    ['0 与空文本', number, 0, ''],
    ['不是数字的文本', number, 0, '没有'],
    ['布尔与别的数字', boolean, true, 2],
    ['假与空', boolean, false, null],
    ['二进制内容不同', binary, new Uint8Array([1, 2]), new Uint8Array([1, 3])],
    ['json 里的布尔与 1', json, { limit: true }, { limit: 1 }],
    ['json 里的布尔与别的数字', json, { limit: true }, '{"limit":10}'],
    ['json 标量的布尔与 1', json, true, 1],
    ['json 里的数字与文本', json, { limit: 1 }, { limit: '1' }],
    ['json 数组与同键的对象', json, ['a'], { 0: 'a' }],
    ['json 少了一项', json, { a: 1, b: null }, { a: 1 }],
    ['json 文本像数字，写法不同', json, '1.1', '1.10'],
    ['json 文本是超出精度的长编号', json, '1234567890123456788', '1234567890123456789'],
    ['普通文本不当 json 读', string, '粥', '"粥"'],
    ['普通文本不当数字读', string, '7', '7.0']
  ])('%s：不是同一个，两边换过来也一样', (_what, type, left, right) => {
    expect([isSameValue(type, left, right), isSameValue(type, right, left)]).toEqual([false, false]);
  });
});

describe('entriesOverOwn', () => {
  /** 本地已有的行 */
  const rowsWith =
    (...ids: unknown[]): OwnLaterRequest['rows'] =>
    () =>
      ({
        find: async ({ where }: { where: { rules: Rule[] } }) =>
          ids.map(id => ({ id })).filter(row => matches(row, where.rules[0]))
      }) as never;
  const entriesOf = (foreign: RemoteChange[], own: RemoteChange[], over: Partial<OwnLaterRequest> = {}) =>
    entriesOverOwn({
      changeRepo: changeTable([]),
      EntityType: Doc,
      rows: rowsWith('a'),
      changes: foreign,
      foreign,
      own,
      reach: ON_MAIN,
      pending: pendingIn([]),
      ...over
    });
  const written = async (...args: Parameters<typeof entriesOf>) =>
    (await entriesOf(...args)).map(({ type, change: { patch } }) => [type, patch]);

  it('写库的去掉本机后来改过的字段，逆补丁一起去；给裁决看的是别人那条本身；不动入参', async () => {
    const values = { title: '别人的', note: '别人的备注' };
    const theirs = change(1, { patch: values, inversePatch: { title: '旧', note: '旧备注' } });
    const [entry] = await entriesOf([theirs], [change(2, { patch: { title: '我的', extra: '只有我改' } })]);
    expect(entry.change).toEqual({ patch: { note: '别人的备注' }, inversePatch: { note: '旧备注' } });
    expect(entry.remote).toMatchObject({ id: 1, patch: values });
    expect(entry.whenRemoteWins?.patch).toEqual({ title: '我的', note: '别人的备注', extra: '只有我改' });
    expect(theirs.patch).toEqual({ title: '别人的', note: '别人的备注' });
  });

  it('全被本机后来改过：没有要写的，仍然交回去裁决', async () => {
    const entries = await entriesOf([change(1)], [change(2)]);
    expect(entries.map(writesNothing)).toEqual([true]);
  });

  it('别人的新增：本地没有这一行，带上本机的完整值；已经有了，只写没被改过的字段', async () => {
    const theirs = [change(1, { type: 'INSERT', patch: { id: 'a', title: '别人的', note: '别人的备注' } })];
    const own = [change(2, { patch: { title: '我的' } })];
    expect(await written(theirs, own, { rows: rowsWith() })).toEqual([
      ['INSERT', { id: 'a', title: '我的', note: '别人的备注' }]
    ]);
    expect(await written(theirs, own)).toEqual([['UPDATE', { id: 'a', note: '别人的备注' }]]);
  });

  it('比自己晚的变更照落', async () => {
    const own = [change(2, { patch: { title: '我的', note: '我的' } })];
    expect(await written([change(1), change(3)], own)).toEqual([['UPDATE', { title: '第 3 条' }]]);
  });

  it.each(['DELETE', 'INSERT'] as const)('自己后来推的是 %s：更早的变更不落', async type => {
    expect(await written([change(1)], [change(2, { type })])).toEqual([]);
  });

  it('别人先删、自己后改：照删，修改在远端也不起作用', async () => {
    const removed = change(1, { type: 'DELETE', patch: null, inversePatch: { title: '旧' } });
    expect(await written([removed], [change(2)])).toEqual([['DELETE', null]]);
  });

  it('别处建了又删：压缩时整个抵消，可本机也建过同一个编号，这一行还在，照样删掉', async () => {
    const pair = [
      change(2, { type: 'INSERT' }),
      change(3, { type: 'DELETE', patch: null, inversePatch: { title: '第 2 条' } })
    ];
    const mine = change(1, { type: 'INSERT' });
    const [entry, ...others] = await entriesOf(pair, [mine]);
    expect(others).toEqual([]);
    expect(entry).toMatchObject({ type: 'DELETE', foreign: true, remote: { id: 3 } });
    expect(entry.change).toEqual({ patch: null, inversePatch: { title: '第 2 条' } });
    // 本地没有这一行：没有什么要删；本机删掉之后又建的，更早的不落
    expect(await entriesOf(pair, [mine], { rows: rowsWith() })).toEqual([]);
    expect(await entriesOf(pair, [mine, change(4, { type: 'INSERT' })])).toEqual([]);
  });

  it('没有整个抵消的，不去读本地的行', async () => {
    const rows = vi.fn();
    await entriesOf([change(2, { type: 'INSERT' }), change(3, { entityId: 'b' })], [], { rows });
    expect(rows).not.toHaveBeenCalled();
  });

  it('别的行、当前分支数据里没有的自推变更，都不参与', async () => {
    const own = [
      change(2, { entityId: 'b' }),
      change(3, { localId: 11 }),
      change(4),
      change(5, { localId: 1, branchId: 'elsewhere' })
    ];
    expect(await written([change(1)], own, { reach: ON_LEAF })).toEqual([['UPDATE', { title: '第 1 条' }]]);
    expect(await written([change(1)], [change(6, { localId: 10 })], { reach: ON_LEAF })).toEqual([['UPDATE', {}]]);
  });

  it('自推的照抄、补记过：本地 id 比分叉点大，照本机日志里的位置算；日志里对不上同一行的不算', async () => {
    const own = [change(6, { localId: 12 })];
    const landed = async (logged: LocalChange) =>
      written([change(1)], own, { reach: ON_LEAF, changeRepo: changeTable([logged]) });
    expect(await landed({ id: 12, localId: 3, remoteId: 6 })).toEqual([['UPDATE', {}]]);
    expect(await landed({ id: 12, localId: 11, remoteId: 6 })).toEqual([['UPDATE', { title: '第 1 条' }]]);
    expect(await landed({ id: 12, localId: 3, remoteId: 6, entityId: 'b' })).toEqual([
      ['UPDATE', { title: '第 1 条' }]
    ]);
  });

  it('祖先分支上没推的，别人也在祖先分支上改：不去掉，交给冲突裁决', async () => {
    const pending = pendingIn([{ id: 10, remoteId: null, patch: { title: '还没推的' } }], ON_LEAF);
    expect(await written([change(1)], [], { reach: ON_LEAF, pending })).toEqual([['UPDATE', { title: '第 1 条' }]]);
  });

  it('别人在下级分支上改：祖先分支上分叉前还没推的排在最后；分叉后的、推过的、推送水位以内的不算', async () => {
    const rows: LocalChange[] = [
      { id: 2, remoteId: null, patch: { a: '推送水位以内' } },
      { id: 9, remoteId: 70, patch: { b: '推过了' } },
      { id: 10, remoteId: null, patch: { title: '还没推的' } },
      { id: 11, remoteId: null, patch: { c: '分叉之后' } },
      { id: 12, remoteId: null, branchId: 'leaf', patch: { d: '当前分支上的，走冲突裁决' } }
    ];
    const theirs = change(1, { branchId: 'leaf', patch: { a: 1, b: 1, c: 1, d: 1, title: '别人的' } });
    const own = [change(5, { localId: 3, patch: { title: '推过的' } })];
    const [entry] = await entriesOf([theirs], own, {
      reach: ON_LEAF,
      pending: pendingIn(rows, ON_LEAF, 2)
    });
    expect(entry.change.patch).toEqual({ a: 1, b: 1, c: 1, d: 1 });
    expect(entry.whenRemoteWins?.patch).toMatchObject({ title: '还没推的' });
  });

  describe('祖先分支上没推的，推送时自己抵消掉的不算', () => {
    const inserted = { type: 'INSERT', remoteId: null, patch: { id: 'a', title: '我的' }, inversePatch: null } as const;
    const removed = { type: 'DELETE', remoteId: null, patch: null, inversePatch: { title: '我的' } } as const;
    const landed = async (rows: LocalChange[], reach = ON_LEAF) =>
      (await entriesOf([change(1, { branchId: 'leaf' })], [], { reach, pending: pendingIn(rows, reach) })).length;

    it('新建又删除：远端永远收不到，别人的照落', async () => {
      expect(
        await landed([
          { id: 5, ...inserted },
          { id: 6, ...removed }
        ])
      ).toBe(1);
    });

    it('分出来之后才删的，推送时一样抵消', async () => {
      expect(
        await landed([
          { id: 9, ...inserted },
          { id: 12, ...removed }
        ])
      ).toBe(1);
    });

    it('抵消之后同一个 id 又改过：只算后来那次', async () => {
      const cancelled = [
        { id: 5, ...inserted },
        { id: 6, ...removed }
      ];
      const pending = pendingIn([...cancelled, { id: 8, remoteId: null, patch: { title: '我后来改的' } }], ON_LEAF);
      const theirs = change(1, { branchId: 'leaf', patch: { title: '别人的', note: '别人的备注' } });
      expect(await written([theirs], [], { reach: ON_LEAF, pending })).toEqual([['UPDATE', { note: '别人的备注' }]]);
      // 又新建的那次在分叉之后：不在当前分支的数据里，之前抵消掉的那对也不能替它挡
      expect(await landed([...cancelled, { id: 12, ...inserted }])).toBe(1);
    });

    it('远端有过的行：删除、删掉又重建再删，都要推，照样挡', async () => {
      expect(await landed([{ id: 6, ...removed }])).toBe(0);
      const rebuilt = [
        { id: 5, ...removed },
        { id: 6, ...inserted },
        { id: 7, ...removed }
      ];
      expect(await landed(rebuilt)).toBe(0);
    });

    it('每条分支各推各的：不跨分支抵消', async () => {
      const reach = new Map([
        ['leaf', Infinity],
        ['mid', 20],
        ['main', 10]
      ]);
      expect(
        await landed(
          [
            { id: 5, ...inserted },
            { id: 15, ...removed, branchId: 'mid' }
          ],
          reach
        )
      ).toBe(0);
    });
  });

  it('别人删掉又重建、自己后来改过：写成修改时，逆补丁也只有写到的字段', async () => {
    const theirs = [
      change(1, { type: 'DELETE', patch: null, inversePatch: { title: '旧', note: '旧备注', gone: '重建时没给' } }),
      change(2, { type: 'INSERT', patch: { title: '别人的', note: '别人的备注' } })
    ];
    const [entry] = await entriesOf(theirs, [change(3, { patch: { title: '我的' } })]);
    expect(entry).toMatchObject({ type: 'UPDATE' });
    expect(entry.change).toEqual({ patch: { note: '别人的备注' }, inversePatch: { note: '旧备注' } });
  });

  describe('重建的行带着只读字段，修改写不进去', () => {
    const at = '2026-12-25T09:00:00.000Z';
    const local = { id: 'a', code: 'X1', stamp: new Date(at), rank: 2, flags: { limit: true }, updatedBy: '我' };
    const rows: OwnLaterRequest['rows'] = () => ({ find: async () => [local] }) as never;
    const rebuilt = (values: object) =>
      written(
        [change(1, { type: 'INSERT', patch: { id: 'a', title: '别人的', updatedBy: '别人', ...values } as never })],
        [change(2, { patch: { title: '我的' } })],
        { rows }
      );

    it('和本地不同：保留整条新建，本机后来的值叠在上面', async () => {
      const values = { code: 'X2', stamp: at };
      expect(await rebuilt(values)).toEqual([['INSERT', { id: 'a', title: '我的', updatedBy: '别人', ...values }]]);
      expect((await rebuilt({ code: 'X1', stamp: '2026-12-25T10:00:00.000Z' }))[0][0]).toBe('INSERT');
      expect((await rebuilt({ flags: { limit: 10 } }))[0][0]).toBe('INSERT');
    });

    it('只是写法不同：算一样', async () => {
      const values = { rank: '2.00', flags: '{"limit":true}' };
      expect(await rebuilt(values)).toEqual([['UPDATE', { id: 'a', updatedBy: '别人', ...values }]]);
    });

    it('和本地一样，或只有簿记字段不同：照样只写没被改过的字段', async () => {
      const values = { code: 'X1', stamp: at };
      expect(await rebuilt(values)).toEqual([['UPDATE', { id: 'a', updatedBy: '别人', ...values }]]);
    });
  });

  it('整数主键：远端的行 id 是字符串，本地存的是数字或 bigint，照样认得', async () => {
    const rows = [
      { id: 9, remoteId: null, entityId: 7, patch: { title: '数字主键' } },
      { id: 10, remoteId: null, entityId: 8n, patch: { title: 'bigint 主键' } }
    ];
    const theirs = ['7', '8'].map((entityId, index) => change(index + 1, { entityId, branchId: 'leaf' }));
    const entries = await entriesOf(theirs, [], { reach: ON_LEAF, pending: pendingIn(rows, ON_LEAF) });
    expect(entries.map(entry => entry.whenRemoteWins?.patch)).toEqual([
      { title: '数字主键' },
      { title: 'bigint 主键' }
    ]);
  });
});

describe('本机还有没推的改动', () => {
  const pendingOf = (rows: LocalChange[], ids: string[]) => pendingIn(rows).against(Doc, ids);

  const appliedWhen = async (type: 'KEEP_REMOTE' | 'KEEP_LOCAL') => {
    const [entry] = await entriesOverOwn({
      changeRepo: changeTable([]),
      EntityType: Doc,
      rows: () => ({ find: async () => [] }) as never,
      changes: [change(1, { patch: { note: '别人的备注' } })],
      foreign: [change(1, { patch: { note: '别人的备注' } })],
      own: [change(2, { patch: { title: '推过的', listId: 'p2' } })],
      reach: ON_MAIN,
      pending: pendingIn([])
    });
    const rows = [{ id: 9, remoteId: null, patch: { title: '还没推的' } }];
    const { applyActions } = await resolveConflictsAndBuildActions([entry], await pendingOf(rows, ['a']), {
      changeRepo: changeTable([]),
      conflictResolver: { resolve: async () => ({ type }) },
      dispatchEvent: () => undefined,
      repoLabel: 'public:Doc',
      deferLocalChangeSupersession: true
    });
    return [...applyActions.updates.values()].map(({ patch }) => patch);
  };

  it('判远端赢：没推的那个字段还原成推过的值，没牵涉到的不写', async () => {
    expect(await appliedWhen('KEEP_REMOTE')).toEqual([{ title: '推过的', note: '别人的备注' }]);
  });

  it('判本机赢：别人改过、本机没动过的字段照样写', async () => {
    expect(await appliedWhen('KEEP_LOCAL')).toEqual([{ note: '别人的备注' }]);
  });

  it('整数主键：按远端那一侧的写法出键，两边对得上', async () => {
    const pending = await pendingOf([{ id: 9, remoteId: null, entityId: 7, patch: {} }], ['7', '8']);
    expect([...pending.keys()]).toEqual([getAiaoRxChangeKey(change(1, { entityId: '7' }))]);
  });
});

describe('OwnChangeLookup', () => {
  const lookupOf = (receipts: LocalChange[], log: RemoteChange[], limit = 1000) => {
    const readAfter = vi.fn(async (sinceId: number) => log.filter(({ id }) => id > sinceId).slice(0, limit));
    const changeRepo = changeTable(receipts);
    return { lookup: new OwnChangeLookup({ changeRepo, clientId: 'me', branchIds: ['main'], readAfter }), readAfter };
  };
  const mine = (id: number, localId: number, over: Partial<RemoteChange> = {}) =>
    change(id, { localId, clientId: '刷新前的我', ...over });

  it('推过同一行：从远端读出那几条，中间隔着别的也找得到；同一次拉取里不重读', async () => {
    const log = [change(1), change(2), mine(5, 50), change(6), mine(9, 90)];
    const receipts = [
      { id: 50, remoteId: 5 },
      { id: 90, remoteId: 9 }
    ];
    const { lookup, readAfter } = lookupOf(receipts, log, 1);
    expect(await lookup.missingFrom([log[0]])).toEqual([log[2], log[4]]);
    expect(await lookup.missingFrom([log[1]])).toEqual([log[2], log[4]]);
    expect(readAfter.mock.calls).toEqual([[4], [8]]);
  });

  it('每页改的是不同的行：读回一整段，后面几页用得上的也记下', async () => {
    const rows = ['a', 'b', 'c', 'd'];
    const log = [
      ...rows.map((entityId, index) => change(index + 1, { entityId })),
      ...rows.map((entityId, index) => mine(index + 5, index + 50, { entityId }))
    ];
    const receipts = rows.map((entityId, index) => ({ id: index + 50, remoteId: index + 5, entityId }));
    const { lookup, readAfter } = lookupOf(receipts, log);
    for (const [index] of rows.entries()) {
      expect(await lookup.missingFrom([log[index]])).toEqual([log[index + 4]]);
    }
    expect(readAfter).toHaveBeenCalledTimes(1);
  });

  it('这一页里就有、推在别人之前、推的是别的行别的分支：不请求远端', async () => {
    const receipts = [
      { id: 10, remoteId: 1 },
      { id: 11, remoteId: null },
      { id: 12, remoteId: 7, entityId: 'b' },
      { id: 13, remoteId: 8, branchId: 'elsewhere' },
      { id: 14, remoteId: 3 }
    ];
    const { lookup, readAfter } = lookupOf(receipts, []);
    expect(await lookup.missingFrom([change(2), mine(3, 14)])).toEqual([]);
    expect(await lookup.missingFrom([])).toEqual([]);
    expect(readAfter).not.toHaveBeenCalled();
  });

  it('这一页的区间里缺了自己推的：按条件交不出来，去读', async () => {
    const own = mine(3, 30);
    const { lookup } = lookupOf([{ id: 30, remoteId: 3 }], [change(2), own, change(4)]);
    expect(await lookup.missingFrom([change(2), change(4)])).toEqual([own]);
  });

  it('回执对不上远端：换绑前旧库留下的、被别人取代的，都不算自己推的', async () => {
    const receipts = [
      { id: 50, remoteId: 5 },
      { id: 70, remoteId: 7000 }
    ];
    const { lookup } = lookupOf(receipts, [change(1), change(5, { localId: 3, clientId: '别人' })]);
    expect(await lookup.missingFrom([change(1)])).toEqual([]);
  });
});
