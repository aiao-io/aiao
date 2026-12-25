/**
 * @fileoverview `own-later-changes.ts` —— 别人更早的变更不盖掉本机后来的改动。
 *
 * 三条拉取路径共用这里的判断；整条链路的用例在 PGlite 的 `sync-own-later-changes.spec.ts`。
 */
import { AiaoRxBranch, encodeAiaoRxChangeEntityId, type RemoteChange } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import {
  entriesOverOwn,
  OwnChangeLookup,
  ownChangeReach,
  type OwnChangeLookupOptions,
  type OwnOverlayRequest
} from '../own-later-changes.js';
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

type Rule = { field: string; operator: string; value: unknown };
type LocalChange = { id: number; remoteId: number | null; entityId?: unknown; branchId?: string; patch?: object };

const matches = (row: object, { field, operator, value }: Rule): boolean => {
  const actual = Reflect.get(row, field) as never;
  const stored = field === 'entityId' && typeof actual !== 'string' ? encodeAiaoRxChangeEntityId(actual) : actual;
  if (operator === 'in') return (value as unknown[]).includes(stored);
  return operator === '>' ? actual > (value as never) : actual === value;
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

describe('entriesOverOwn', () => {
  const entriesOf = (foreign: RemoteChange[], own: RemoteChange[], over: Partial<OwnOverlayRequest> = {}) =>
    entriesOverOwn({
      changeRepo: changeTable([]),
      changes: foreign,
      foreign,
      own,
      reach: ON_MAIN,
      lastPushedChangeId: null,
      ...over
    });
  const written = async (...args: Parameters<typeof entriesOf>) =>
    (await entriesOf(...args)).map(({ type, change: { patch } }) => [type, patch]);

  it('写库的叠上本机后推的，给裁决看的是别人那条本身；不动入参', async () => {
    const theirs = change(1, { patch: { title: '别人的', note: '别人的备注' } });
    const [entry] = await entriesOf([theirs], [change(2, { patch: { title: '我的' } })]);
    expect(entry.change.patch).toEqual({ title: '我的', note: '别人的备注' });
    expect(entry.remote).toMatchObject({ id: 1, patch: { title: '别人的', note: '别人的备注' } });
    expect(theirs.patch).toEqual({ title: '别人的', note: '别人的备注' });
  });

  it('比自己晚的变更照落', async () => {
    const own = [change(2, { patch: { title: '我的', note: '我的' } })];
    expect(await written([change(1), change(3)], own)).toEqual([['UPDATE', { title: '第 3 条', note: '我的' }]]);
  });

  it.each(['DELETE', 'INSERT'] as const)('自己后来推的是 %s：更早的变更不落', async type => {
    expect(await written([change(1)], [change(2, { type })])).toEqual([]);
  });

  it('别人先删、自己后改：照删，修改在远端也不起作用', async () => {
    const removed = change(1, { type: 'DELETE', patch: null, inversePatch: { title: '旧' } });
    expect(await written([removed], [change(2)])).toEqual([['DELETE', null]]);
  });

  it('别的行、当前分支数据里没有的自推变更，都不参与', async () => {
    const own = [
      change(2, { entityId: 'b' }),
      change(3, { localId: 11 }),
      change(4),
      change(5, { localId: 1, branchId: 'elsewhere' })
    ];
    expect(await written([change(1)], own, { reach: ON_LEAF })).toEqual([['UPDATE', { title: '第 1 条' }]]);
    expect(await written([change(1)], [change(6, { localId: 10 })], { reach: ON_LEAF })).toEqual([
      ['UPDATE', { title: '第 6 条' }]
    ]);
  });

  it('祖先分支上分叉前还没推的排在最后；分叉后的、推过的、推送水位以内的不算', async () => {
    const changeRepo = changeTable([
      { id: 2, remoteId: null, patch: { note: '推送水位以内' } },
      { id: 9, remoteId: 70, patch: { note: '推过了' } },
      { id: 10, remoteId: null, patch: { title: '还没推的' } },
      { id: 11, remoteId: null, patch: { title: '分叉之后' } },
      { id: 12, remoteId: null, branchId: 'leaf', patch: { title: '当前分支上的，走冲突裁决' } }
    ]);
    const own = [change(5, { localId: 3, patch: { title: '推过的' } })];
    expect(await written([change(1)], own, { reach: ON_LEAF, changeRepo, lastPushedChangeId: 2 })).toEqual([
      ['UPDATE', { title: '还没推的' }]
    ]);
  });

  it('整数主键：远端的行 id 是字符串，本地存的是数字或 bigint，照样认得', async () => {
    const changeRepo = changeTable([
      { id: 9, remoteId: null, entityId: 7, patch: { title: '数字主键' } },
      { id: 10, remoteId: null, entityId: 8n, patch: { title: 'bigint 主键' } }
    ]);
    const theirs = [change(1, { entityId: '7' }), change(2, { entityId: '8' })];
    expect(await written(theirs, [], { reach: ON_LEAF, changeRepo })).toEqual([
      ['UPDATE', { title: '数字主键' }],
      ['UPDATE', { title: 'bigint 主键' }]
    ]);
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
