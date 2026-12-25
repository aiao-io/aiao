/**
 * @fileoverview `own-later-changes.ts` —— 别人更早的变更不盖掉本机后推的变更。
 *
 * 三条拉取路径共用这里的判断；整条链路的用例在 PGlite 的 `working-tree-sync-entries.spec.ts`。
 */
import { AiaoRxBranch, type RemoteChange } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import {
  findOwnAhead,
  keepOwnLater,
  overlayOwnUpdates,
  ownChangeReach,
  type OwnAheadRequest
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

  it('祖先分支只到分叉点；祖父分支不超过父分支的分叉点', async () => {
    const { sm } = managerOf([
      { id: 'leaf', fromChangeId: 20 },
      { id: 'mid', fromChangeId: 30 },
      { id: 'main', fromChangeId: null }
    ]);
    expect(await ownChangeReach(sm, ['leaf', 'mid', 'main'])).toEqual(
      new Map([
        ['leaf', Infinity],
        ['mid', 20],
        ['main', 20]
      ])
    );
  });

  it('分支没有分叉点：祖先分支上推的都不算', async () => {
    const { sm } = managerOf([{ id: 'leaf', fromChangeId: null }]);
    expect((await ownChangeReach(sm, ['leaf', 'main'])).get('main')).toBe(0);
  });
});

describe('keepOwnLater', () => {
  it('后推的修改叠在更早的变更上，不动入参', () => {
    const theirs = change(1, { patch: { title: '别人的', note: '别人的备注' } });
    const [kept] = keepOwnLater([theirs], [change(2, { patch: { title: '我的' } })], ON_MAIN);
    expect(kept).toMatchObject({ id: 1, patch: { title: '我的', note: '别人的备注' } });
    expect(theirs.patch).toEqual({ title: '别人的', note: '别人的备注' });
  });

  it('只叠后推的：比自己晚的变更原样落', () => {
    const later = change(3);
    expect(keepOwnLater([change(1), later], [change(2, { patch: { title: '我的' } })], ON_MAIN)).toEqual([
      change(1, { patch: { title: '我的' } }),
      later
    ]);
  });

  it.each(['DELETE', 'INSERT'] as const)('自己后来推的是 %s：更早的变更不落', type => {
    expect(keepOwnLater([change(1)], [change(2, { type })], ON_MAIN)).toEqual([]);
  });

  it('别人先删、自己后改：照删，修改在远端也不起作用', () => {
    const removed = change(1, { type: 'DELETE', patch: null });
    expect(keepOwnLater([removed], [change(2)], ON_MAIN)).toEqual([removed]);
  });

  it('别的行、当前分支数据里没有的自推变更，都不参与', () => {
    const reach = new Map([
      ['leaf', Infinity],
      ['main', 10]
    ]);
    const own = [
      change(2, { entityId: 'b' }),
      change(3, { localId: 11 }),
      change(4),
      change(5, { localId: 1, branchId: 'elsewhere' })
    ];
    expect(keepOwnLater([change(1)], own, reach)).toEqual([change(1)]);
    expect(keepOwnLater([change(1)], [change(6, { localId: 10 })], reach)).toEqual([
      change(1, { patch: { title: '第 6 条' } })
    ]);
  });
});

it('overlayOwnUpdates：只叠修改，一条都不少', () => {
  const own = [change(2, { patch: { title: '我的' } }), change(3, { type: 'DELETE', patch: null })];
  expect(overlayOwnUpdates([change(1)], own, ON_MAIN)).toEqual([change(1, { patch: { title: '我的' } })]);
});

describe('findOwnAhead', () => {
  type Rule = { field: string; operator: string; value: unknown };
  type Receipt = { id: number; remoteId: number | null; entityId?: string; branchId?: string };

  const matches = (row: object, { field, operator, value }: Rule): boolean => {
    const actual = Reflect.get(row, field) as never;
    if (operator === 'in') return (value as unknown[]).includes(actual);
    return operator === '>' ? actual > (value as never) : actual === value;
  };

  const requestOf = (receipts: Receipt[], log: RemoteChange[], limit = 1000) => {
    const rows = receipts.map(row => ({ namespace: 'public', entity: 'Doc', entityId: 'a', branchId: 'main', ...row }));
    const find = async (options: { where: { rules: Rule[] } }) =>
      rows.filter(row => options.where.rules.every(rule => matches(row, rule)));
    const readAfter = vi.fn(async (sinceId: number) => log.filter(({ id }) => id > sinceId).slice(0, limit));
    const request = { changeRepo: { find }, clientId: 'me', branchIds: ['main'], readAfter };
    return { request: request as unknown as OwnAheadRequest, readAfter };
  };

  const mine = (id: number, localId: number) => change(id, { localId, clientId: '刷新前的我' });

  it('页尾之后推过同一行：从远端读出那几条，中间隔着别的也找得到', async () => {
    const log = [change(1), mine(5, 50), change(6), mine(9, 90)];
    const { request, readAfter } = requestOf(
      [
        { id: 50, remoteId: 5 },
        { id: 90, remoteId: 9 }
      ],
      log,
      1
    );
    expect(await findOwnAhead(request, [log[0]])).toEqual([log[1], log[3]]);
    expect(readAfter.mock.calls).toEqual([[4], [8]]);
  });

  it('没有落在页尾之后的回执、或推的是别的行别的分支：不请求远端', async () => {
    const { request, readAfter } = requestOf(
      [
        { id: 10, remoteId: 1 },
        { id: 11, remoteId: null },
        { id: 12, remoteId: 7, entityId: 'b' },
        { id: 13, remoteId: 8, branchId: 'elsewhere' }
      ],
      []
    );
    expect(await findOwnAhead(request, [change(2)])).toEqual([]);
    expect(await findOwnAhead(request, [])).toEqual([]);
    expect(readAfter).not.toHaveBeenCalled();
  });

  it('回执对不上远端：换绑前旧库留下的、被别人取代的，都不算自己推的', async () => {
    const { request } = requestOf(
      [
        { id: 50, remoteId: 5 },
        { id: 70, remoteId: 7000 }
      ],
      [change(1), change(5, { localId: 3, clientId: '别人' })]
    );
    expect(await findOwnAhead(request, [change(1)])).toEqual([]);
  });
});
