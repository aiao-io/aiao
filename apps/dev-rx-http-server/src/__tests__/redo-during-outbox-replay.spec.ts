/**
 * @fileoverview 离线补发途中和之后的撤销、重做。
 *
 * 补发按同一条水位线结清出站队列，途中水位线还没动。撤销与重做不产生新的变更：放行一条补发已经越过的，本机与远端就对不上了，
 * 这个差异也不算待推。所以补发和推送一样要认领「正在推」，结束之后历史侧要重查一次。
 */
import type { ConflictResolver, QueryCacheEntity } from '@aiao/rx';
import { countQueryCacheOutbox, flushQueryCacheOutbox } from '@aiao/rx-plugin-sync';
import { combineLatest, firstValueFrom, map, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { seedIdAt, seedRowAt, type RecipeRow } from '../seed.ts';
import {
  createReviewHttpSqlite,
  META,
  ORIGINAL,
  ReviewHttpCacheRecipe,
  TARGET_ID
} from './fixtures/review-http-sqlite-harness.ts';

const OTHER_ID = seedIdAt(1);
const OTHER = seedRowAt(1);
const PASSED = { reason: 'passed_by_push' };

describe('离线补发与撤销、重做', { timeout: 30000 }, () => {
  let ctx: Awaited<ReturnType<typeof createReviewHttpSqlite>>;

  const historyOf = (id: string) =>
    ctx.rx.versionManager.history({
      type: 'entity',
      namespace: META.namespace,
      entity: META.name,
      entityId: id
    });
  const flush = () => flushQueryCacheOutbox(ctx.rx, META.namespace, META.name);
  const remoteTitle = async (id: string) => (await ctx.remoteRows([id]))[0].title;
  const redoState = (id: string) => {
    const { redoCount$, redoBarrier$ } = historyOf(id);
    return firstValueFrom(combineLatest([redoCount$, redoBarrier$]));
  };

  /** 离线改甲、改乙，再只撤销甲：甲的变更号排在乙前面，补发会越过它 */
  beforeEach(async () => {
    ctx = await createReviewHttpSqlite();
    await firstValueFrom(ctx.local.upsertMany(META.name, [ORIGINAL, OTHER]));
    ctx.goOffline();
    await ctx.repository.update(ctx.toEntity(ORIGINAL), { title: 'offline-A' });
    await ctx.repository.update(ctx.toEntity(OTHER), { title: 'offline-B' });
    const history = historyOf(TARGET_ID);
    await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(1));
    await history.undo();
    expect(ctx.readSqliteTitle()).toBe(ORIGINAL.title);
  });
  afterEach(() => ctx.close());

  /** 补发发到乙、响应还没回来时做一件事 */
  const duringReplay = async (act: () => Promise<void>) => {
    const gate = ctx.proxy.holdNext(({ method }) => method === 'PATCH');
    const flushing = flush();
    await gate.started;
    await act().finally(gate.release);
    return flushing;
  };

  it('途中重做：不写本机并给出原因；自己再改一次，补发得上去', async () => {
    await duringReplay(async () => {
      await historyOf(TARGET_ID).redo();
      expect(ctx.readSqliteTitle()).toBe(ORIGINAL.title);
      expect(await redoState(TARGET_ID)).toEqual([0, PASSED]);
    });
    expect([ctx.readSqliteTitle(), await remoteTitle(TARGET_ID)]).toEqual([ORIGINAL.title, ORIGINAL.title]);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);

    ctx.goOffline();
    await ctx.repository.update(ctx.toEntity(ORIGINAL), { title: 'again-A' });
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(1);
    expect(await flush()).toMatchObject({ replayed: 1, failures: [] });
    expect([ctx.readSqliteTitle(), await remoteTitle(TARGET_ID)]).toEqual(['again-A', 'again-A']);
  });

  it('途中撤销正在补发的那一次：不撤，本机与远端一致', async () => {
    const result = await duringReplay(() => historyOf(OTHER_ID).undo());

    expect(result).toMatchObject({ replayed: 1, failures: [] });
    expect([ctx.readSqliteTitle(OTHER_ID), await remoteTitle(OTHER_ID)]).toEqual(['offline-B', 'offline-B']);
  });

  it('补发成功：不用点，越过了的重做停用并给出原因，推上去的不能再撤销', async () => {
    const { undoCount$ } = historyOf(OTHER_ID);
    expect(await firstValueFrom(undoCount$)).toBe(1);
    expect(await redoState(TARGET_ID)).toEqual([1, null]);

    expect(await flush()).toMatchObject({ replayed: 1, failures: [] });

    await vi.waitFor(async () => expect(await redoState(TARGET_ID)).toEqual([0, PASSED]));
    await vi.waitFor(async () => expect(await firstValueFrom(undoCount$)).toBe(0));
  });

  it('补发失败：途中拦住的重做恢复可用，重做之后补发得上去', async () => {
    ctx.setDenyAuth(true);
    const gate = ctx.proxy.holdNext(({ path }) => path.includes('/recipes'));
    const flushing = flush();
    await gate.started;
    const history = historyOf(TARGET_ID);
    await history.redo();
    expect(await redoState(TARGET_ID)).toEqual([0, PASSED]);
    gate.release();
    expect((await flushing).failures).not.toEqual([]);

    await vi.waitFor(async () => expect(await redoState(TARGET_ID)).toEqual([1, null]));
    await history.redo();
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(2);
    ctx.setDenyAuth(false);
    expect(await flush()).toMatchObject({ replayed: 2, failures: [] });
    expect([ctx.readSqliteTitle(), await remoteTitle(TARGET_ID)]).toEqual(['offline-A', 'offline-A']);
  });
});

describe('离线补发途中，另一个标签页重做', { timeout: 30000 }, () => {
  let ctx: Awaited<ReturnType<typeof createReviewHttpSqlite>>;
  let tab: Awaited<ReturnType<typeof ctx.openTab>>;

  const flush = () => flushQueryCacheOutbox(ctx.rx, META.namespace, META.name);
  const titles = async (id: string) => [ctx.readSqliteTitle(id), (await ctx.remoteRows([id]))[0].title];
  const historyInTab = (id: string) =>
    tab.rx.versionManager.history({ type: 'entity', namespace: META.namespace, entity: META.name, entityId: id });
  const undoInTab = async (id: string, count: number) => {
    const history = historyInTab(id);
    await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(count));
    await history.undo();
    return history;
  };

  beforeEach(async () => {
    ctx = await createReviewHttpSqlite();
    await firstValueFrom(ctx.local.upsertMany(META.name, [ORIGINAL, OTHER]));
    tab = await ctx.openTab();
    ctx.goOffline();
  });
  afterEach(() => ctx.close());

  /** 补发扣住下一个对得上的请求，期间做一件事 */
  const duringRequest = async (matches: Parameters<typeof ctx.proxy.holdNext>[0], act: () => Promise<unknown>) => {
    const gate = ctx.proxy.holdNext(matches);
    const flushing = flush();
    await gate.started;
    await act().finally(gate.release);
    return flushing;
  };
  const patching = ({ method }: { method: string }) => method === 'PATCH';
  /** 放过第一个 PATCH，扣住第二个，期间做一件事 */
  const duringSecondPatch = async (act: () => Promise<unknown>) => {
    const first = ctx.proxy.holdNext(patching);
    const flushing = flush();
    await first.started;
    const second = ctx.proxy.holdNext(patching);
    first.release();
    await second.started;
    await act().finally(second.release);
    return flushing;
  };
  const creating = ({ method, path }: { method: string; path: string }) =>
    method === 'POST' && path.endsWith('/recipes');

  it('复活的是另一行：同一轮补发完并推进水位线', async () => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-A' });
    await ctx.repository.update(ctx.toEntity(OTHER), { title: 'offline-B' });
    const history = await undoInTab(TARGET_ID, 1);

    const result = await duringRequest(patching, () => history.redo());

    expect(result).toMatchObject({ replayed: 2, discarded: 0, conflicts: [], failures: [] });
    expect(result.watermark).not.toBeNull();
    expect(await titles(TARGET_ID)).toEqual(['offline-A', 'offline-A']);
    expect(await titles(OTHER_ID)).toEqual(['offline-B', 'offline-B']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });

  /** 同一行改两次、撤销第二次；`otherFirst` 决定复活的编号在本轮读到的最大编号之前还是之后 */
  const twoEditsOneUndone = async (otherFirst: boolean) => {
    const editOther = () => ctx.repository.update(ctx.toEntity(OTHER), { title: 'offline-B' });
    if (otherFirst) await editOther();
    await tab.updateOffline(ORIGINAL, { title: 'offline-1' });
    await tab.updateOffline({ ...ORIGINAL, title: 'offline-1' }, { title: 'offline-2' });
    if (!otherFirst) await editOther();
    return undoInTab(TARGET_ID, 2);
  };

  it.each([
    ['小于本轮读到的最大编号', false],
    ['大于本轮读到的最大编号', true]
  ])('同一行已发过一条，复活的编号%s：两端都是重做回来的值', async (_where, otherFirst) => {
    const history = await twoEditsOneUndone(otherFirst);
    // 第一个 PATCH 是哪一行由变更的先后决定，两行都在发完之前重做即可
    const result = await duringRequest(patching, () => history.redo());

    expect(result).toMatchObject({ replayed: 3, discarded: 0, conflicts: [], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-2', 'offline-2']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
    expect(await flush()).toMatchObject({ originalCount: 0 });
    expect(await titles(TARGET_ID)).toEqual(['offline-2', 'offline-2']);
  });

  it('接着补发的那一步失败：下一次补发仍以重做回来的值为准，发过的不重发', async () => {
    const history = await twoEditsOneUndone(false);
    // 目标行先发、乙后发；扣住乙时重做并让之后的请求都被拒
    const failed = await duringSecondPatch(async () => {
      await history.redo();
      ctx.setDenyAuth(true);
    });
    expect(failed).toMatchObject({ replayed: 2 });
    expect(failed.failures).toHaveLength(1);

    ctx.setDenyAuth(false);
    expect(await flush()).toMatchObject({ replayed: 1, discarded: 0, conflicts: [], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-2', 'offline-2']);
    expect(await titles(OTHER_ID)).toEqual(['offline-B', 'offline-B']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });

  it('接着补发的途中又重做一次：也在同一轮发完', async () => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-1' });
    await tab.updateOffline({ ...ORIGINAL, title: 'offline-1' }, { title: 'offline-2' });
    await tab.updateOffline({ ...ORIGINAL, title: 'offline-2' }, { title: 'offline-3' });
    const history = await undoInTab(TARGET_ID, 3);
    await undoInTab(TARGET_ID, 2);

    const result = await duringRequest(patching, async () => {
      await history.redo();
      const second = ctx.proxy.holdNext(patching);
      void second.started.then(() => history.redo()).finally(second.release);
    });

    expect(result).toMatchObject({ replayed: 3, discarded: 0, conflicts: [], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-3', 'offline-3']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });

  it('途中别的客户端删掉了已发过的行：重做回来的修改不把它建回来', async () => {
    const history = await twoEditsOneUndone(true);
    // 乙先发；扣住目标行的请求时删掉它
    const result = await duringSecondPatch(async () => {
      await ctx.deleteRemote([TARGET_ID]);
      await history.redo();
    });

    expect(result).toMatchObject({ discarded: 1, failures: [] });
    expect(await ctx.remoteRows([TARGET_ID])).toEqual([]);
    expect(ctx.readSqliteTitle()).toBeUndefined();
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });

  /** 离线新建一行；另一个标签页有一条撤销掉的、编号更小的改动 */
  const createAfterUndone = async () => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-A' });
    const created = Object.assign(new ReviewHttpCacheRecipe(), {
      title: 'offline-new',
      status: ORIGINAL.status,
      price: ORIGINAL.price,
      tag: null
    });
    await ctx.repository.create(created);
    return { id: created.id, history: await undoInTab(TARGET_ID, 1) };
  };

  it.each([
    ['接着补发成功', false],
    ['接着补发失败', true]
  ])('%s：发过的新建不再重发，别的客户端删掉后不会被建回来', async (_outcome, fails) => {
    const { id, history } = await createAfterUndone();
    await duringRequest(creating, async () => {
      await history.redo();
      ctx.setDenyAuth(fails);
    });
    ctx.setDenyAuth(false);
    await ctx.deleteRemote([id]);

    expect(await flush()).toMatchObject({ failures: [] });
    expect(await ctx.remoteRows([id])).toEqual([]);
    expect(await titles(TARGET_ID)).toEqual(['offline-A', 'offline-A']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });

  it('接着补发之前别的客户端改新了发过的行：按冲突规则收敛到它', async () => {
    const history = await twoEditsOneUndone(true);
    const result = await duringSecondPatch(async () => {
      await ctx.patchRemote({ title: 'remote-newer' });
      await history.redo();
    });

    expect(result).toMatchObject({ discarded: 1, conflicts: [TARGET_ID], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['remote-newer', 'remote-newer']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });

  it('途中新写的改动不算复活：留给下一轮，这一轮照常结束', async () => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-A' });

    const result = await duringRequest(patching, () => tab.updateOffline(OTHER, { title: 'later-B' }));

    expect(result).toMatchObject({ originalCount: 1, replayed: 1, failures: [] });
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(1);
    expect(await flush()).toMatchObject({ replayed: 1, failures: [] });
    expect(await titles(OTHER_ID)).toEqual(['later-B', 'later-B']);
  });

  /** 改两次、撤销第二次、补发完，再重做 */
  const redoAfterReplay = async (beforeRedo: () => Promise<unknown> = async () => undefined) => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-1' });
    await tab.updateOffline({ ...ORIGINAL, title: 'offline-1' }, { title: 'offline-2' });
    const history = await undoInTab(TARGET_ID, 2);
    expect(await flush()).toMatchObject({ replayed: 1, failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-1', 'offline-1']);
    await beforeRedo();
    await history.redo();
    return flush();
  };

  it('补发完再重做同一行：以重做回来的值为准，不拿自己刚写的时间判它输', async () => {
    expect(await redoAfterReplay()).toMatchObject({ replayed: 1, discarded: 0, conflicts: [], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-2', 'offline-2']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });

  it('补发完、重做之前别的客户端改过这一行：按冲突规则收敛到它', async () => {
    const result = await redoAfterReplay(() => ctx.patchRemote({ title: 'remote-newer' }));
    expect(result).toMatchObject({ replayed: 0, conflicts: [TARGET_ID], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['remote-newer', 'remote-newer']);
  });

  /** 改标题、改标签，撤销改标签、补发完，再重做；`beforeWrite` 发生在这一轮探测完远端、还没写出去的时候 */
  const redoOtherColumn = async (beforeWrite: () => Promise<unknown> = async () => undefined) => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-1' });
    await tab.updateOffline({ ...ORIGINAL, title: 'offline-1' }, { tag: 'mine' });
    const history = await undoInTab(TARGET_ID, 2);
    expect(await duringRequest(() => true, beforeWrite)).toMatchObject({ replayed: 1, failures: [] });
    await history.redo();
    return flush();
  };
  const remoteTag = async () => (await ctx.remoteRows())[0].tag;

  it('补发完再重做的是另一列：同样以重做回来的值为准', async () => {
    expect(await redoOtherColumn()).toMatchObject({ replayed: 1, conflicts: [], failures: [] });
    expect(await remoteTag()).toBe('mine');
    expect(await titles(TARGET_ID)).toEqual(['offline-1', 'offline-1']);
  });

  it('那一列在写出去之前被别的客户端改过：重做不盖掉它，照冲突规则处理', async () => {
    const result = await redoOtherColumn(() => ctx.patchRemote({ tag: 'theirs' }));
    expect(result).toMatchObject({ replayed: 0, conflicts: [TARGET_ID], failures: [] });
    expect(await remoteTag()).toBe('theirs');
  });

  it('回执里没有那一列：不知道写成时是什么值，照冲突规则处理，不盖掉别人的', async () => {
    // 端口上 `update` 是可选的，HTTP 适配器一定有
    const remote = ctx.remote as Required<typeof ctx.remote>;
    const update = remote.update.bind(remote);
    vi.spyOn(remote, 'update').mockImplementation(((name: string, id: string, patch: Partial<QueryCacheEntity>) =>
      update<QueryCacheEntity>(name, id, patch).pipe(
        map(({ id: rowId, updatedAt }) => ({ id: rowId, updatedAt }))
      )) as typeof remote.update);
    await ctx.patchRemote({ tag: null });
    const start = { ...ORIGINAL, tag: null };
    await firstValueFrom(ctx.local.upsertMany(META.name, [start]));
    await tab.updateOffline(start, { title: 'offline-1' });
    await duringRequest(
      () => true,
      async () => {
        await tab.updateOffline({ ...start, title: 'offline-1' }, { tag: 'mine-older' });
        await ctx.patchRemote({ tag: 'theirs-newer' });
      }
    );

    expect(await flush()).toMatchObject({ replayed: 0, conflicts: [TARGET_ID], failures: [] });
    expect(await remoteTag()).toBe('theirs-newer');
  });

  /** 改标题、删掉，撤销删除、补发完，再重做删除；`beforeWrite` 同上 */
  const redoDelete = async (beforeWrite: () => Promise<unknown> = async () => undefined) => {
    await ctx.repository.update(ctx.toEntity(ORIGINAL), { title: 'offline-1' });
    await ctx.repository.remove(ctx.toEntity({ ...ORIGINAL, title: 'offline-1' }));
    const history = ctx.rx.versionManager.history();
    await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(2));
    await history.undo();
    expect(await duringRequest(() => true, beforeWrite)).toMatchObject({ replayed: 1, failures: [] });
    await history.redo();
    return flush();
  };

  it('补发完再重做删除：远端也删掉', async () => {
    expect(await redoDelete()).toMatchObject({ replayed: 1, conflicts: [], failures: [] });
    expect(await ctx.remoteRows()).toEqual([]);
  });

  it('远端把数字写成文本交回来：补发完再重做删除，照样删掉', async () => {
    const remote = ctx.remote as Required<typeof ctx.remote>;
    const asText = (row: object) => ({ ...row, price: (row as RecipeRow).price.toFixed(2) });
    const update = remote.update.bind(remote);
    vi.spyOn(remote, 'update').mockImplementation(((name: string, id: string, patch: Partial<QueryCacheEntity>) =>
      update<QueryCacheEntity>(name, id, patch).pipe(map(asText))) as never);
    const findByIds = remote.findByIds.bind(remote);
    vi.spyOn(remote, 'findByIds').mockImplementation(((name: string, ids: string[]) =>
      findByIds<QueryCacheEntity>(name, ids).pipe(map(rows => rows.map(asText)))) as never);

    expect(await redoDelete()).toMatchObject({ replayed: 1, conflicts: [], failures: [] });
    expect(await ctx.remoteRows()).toEqual([]);
  });

  it('再读整行时远端报错：只有这一行没发成，下一次补发接着发', async () => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-1' });
    expect(await flush()).toMatchObject({ replayed: 1, failures: [] });
    await tab.updateOffline(OTHER, { title: 'offline-B' });
    await tab.updateOffline({ ...ORIGINAL, title: 'offline-1' }, { title: 'offline-2' });
    const refused = Object.assign(new Error('500'), { status: 500 });
    vi.spyOn(ctx.remote, 'findByIds').mockReturnValueOnce(throwError(() => refused));

    const failed = await flush();
    expect(failed).toMatchObject({ replayed: 1, conflicts: [], failures: [{ entityId: TARGET_ID, error: refused }] });
    expect(failed.watermark).not.toBeNull();
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(1);

    expect(await flush()).toMatchObject({ replayed: 1, conflicts: [], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-2', 'offline-2']);
    expect(await titles(OTHER_ID)).toEqual(['offline-B', 'offline-B']);
  });

  it('补发完再重做两步，先改另一列再删掉：远端也删掉', async () => {
    await ctx.repository.update(ctx.toEntity(ORIGINAL), { title: 'offline-1' });
    await ctx.repository.update(ctx.toEntity({ ...ORIGINAL, title: 'offline-1' }), { tag: 'mine' });
    await ctx.repository.remove(ctx.toEntity({ ...ORIGINAL, title: 'offline-1', tag: 'mine' }));
    const history = ctx.rx.versionManager.history();
    await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(3));
    await history.undo();
    await history.undo();
    expect(await flush()).toMatchObject({ replayed: 1, failures: [] });
    await history.redo();
    await history.redo();

    expect(await flush()).toMatchObject({ replayed: 1, conflicts: [], failures: [] });
    expect(await ctx.remoteRows()).toEqual([]);
  });

  it('这一行还没写出去时又改了另一列、再删掉：下一轮删得掉', async () => {
    await ctx.repository.update(ctx.toEntity(ORIGINAL), { title: 'offline-1' });
    const first = await duringRequest(
      () => true,
      async () => {
        await ctx.repository.update(ctx.toEntity({ ...ORIGINAL, title: 'offline-1' }), { tag: 'mine' });
        await ctx.repository.remove(ctx.toEntity({ ...ORIGINAL, title: 'offline-1', tag: 'mine' }));
      }
    );
    expect(first).toMatchObject({ replayed: 1, failures: [] });

    expect(await flush()).toMatchObject({ replayed: 1, conflicts: [], failures: [] });
    expect(await ctx.remoteRows()).toEqual([]);
  });

  it('新建的行接连两次在补发途中改了又删掉：再补发一次，远端也删掉', async () => {
    const created = Object.assign(new ReviewHttpCacheRecipe(), {
      title: 'offline-new',
      status: ORIGINAL.status,
      price: ORIGINAL.price,
      tag: null
    });
    await ctx.repository.create(created);
    const beforeWrite = (act: () => Promise<unknown>) =>
      duringRequest(
        () => true,
        () => {
          // 上一次补发成功就算恢复在线，不设回去，这次改动会直接写到远端
          ctx.goOffline();
          return act();
        }
      );
    expect(await beforeWrite(() => ctx.repository.update(created, { title: 'offline-1' }))).toMatchObject({
      replayed: 1,
      failures: []
    });
    expect(await beforeWrite(() => ctx.repository.remove(created))).toMatchObject({ replayed: 1, failures: [] });

    expect(await flush()).toMatchObject({ replayed: 1, conflicts: [], failures: [] });
    expect(await ctx.remoteRows([created.id])).toEqual([]);
    expect(ctx.readSqliteTitle(created.id)).toBeUndefined();
  });

  it('补发途中删掉、又用原来的 id 重建：下一轮以重建的为准', async () => {
    await ctx.repository.update(ctx.toEntity(ORIGINAL), { title: 'offline-1' });
    const result = await duringRequest(
      () => true,
      async () => {
        await ctx.repository.remove(ctx.toEntity({ ...ORIGINAL, title: 'offline-1' }));
        const again = Object.assign(new ReviewHttpCacheRecipe(), {
          id: TARGET_ID,
          title: 'again',
          status: ORIGINAL.status,
          price: 999,
          tag: 'again'
        });
        await ctx.repository.create(again);
      }
    );
    expect(result).toMatchObject({ replayed: 1, failures: [] });

    expect(await flush()).toMatchObject({ replayed: 1, conflicts: [], failures: [] });
    expect((await ctx.remoteRows())[0]).toMatchObject({ title: 'again', price: 999, tag: 'again' });
    expect(ctx.readSqliteTitle()).toBe('again');
  });

  it('要删的行在写出去之前被别的客户端改过：重做删除不删掉它，照冲突规则处理', async () => {
    const result = await redoDelete(() => ctx.patchRemote({ tag: 'theirs' }));
    expect(result).toMatchObject({ replayed: 0, conflicts: [TARGET_ID], failures: [] });
    expect(await remoteTag()).toBe('theirs');
  });

  it('远端还是本机写的那一版时，自定义的冲突解决器照样说了算', async () => {
    const asked: Date[] = [];
    const conflictResolver: ConflictResolver = {
      resolve: async ({ remote }) => {
        asked.push(remote.createdAt);
        return { type: 'KEEP_REMOTE' };
      },
      resolveAll: async () => []
    };
    await tab.updateOffline(ORIGINAL, { title: 'offline-1' });
    expect(await flush()).toMatchObject({ replayed: 1, failures: [] });
    await tab.updateOffline({ ...ORIGINAL, title: 'offline-1' }, { title: 'offline-2' });

    const result = await flushQueryCacheOutbox(ctx.rx, META.namespace, META.name, { conflictResolver });

    expect(asked).toHaveLength(1);
    expect(result).toMatchObject({ replayed: 0, conflicts: [TARGET_ID], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-1', 'offline-1']);
  });

  it('这一行的请求还没发出时又改了一次：下一轮发出去，不拿自己刚写的时间判它输', async () => {
    await tab.updateOffline(OTHER, { title: 'offline-B' });
    await tab.updateOffline(ORIGINAL, { title: 'offline-1' });
    // 乙先发；扣住乙时改甲，甲这一轮发出去的仍是 offline-1，远端记的时间比 offline-2 晚
    const result = await duringRequest(patching, () =>
      tab.updateOffline({ ...ORIGINAL, title: 'offline-1' }, { title: 'offline-2' })
    );
    expect(result).toMatchObject({ replayed: 2, failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-2', 'offline-1']);

    expect(await flush()).toMatchObject({ replayed: 1, discarded: 0, conflicts: [], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-2', 'offline-2']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });

  it('重做的那一行这一轮判负：按冲突规则收敛到别的客户端的新值', async () => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-1' });
    await tab.updateOffline({ ...ORIGINAL, title: 'offline-1' }, { title: 'offline-2' });
    // 这一轮读到的最大编号在重做的那条后面
    await ctx.repository.update(ctx.toEntity(OTHER), { title: 'offline-B' });
    const history = await undoInTab(TARGET_ID, 2);
    await ctx.patchRemote({ title: 'remote-newer' });

    const gate = ctx.proxy.holdNextByIds();
    const flushing = flush();
    await gate.started;
    await history.redo().finally(gate.release);

    expect(await flushing).toMatchObject({ replayed: 1, conflicts: [TARGET_ID], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['remote-newer', 'remote-newer']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });
});

it('补发没做完，同一个实例清掉本地库再连上：新库撞号的改动照样补发', { timeout: 30000 }, async () => {
  const ctx = await createReviewHttpSqlite();
  onTestFinished(() => ctx.close());
  const flush = () => flushQueryCacheOutbox(ctx.rx, META.namespace, META.name);
  /** 在一个空库里先改甲、再改乙：变更号都从 1 编起 */
  const editBoth = async (title: string) => {
    await firstValueFrom(ctx.local.upsertMany(META.name, await ctx.remoteRows([TARGET_ID, OTHER_ID])));
    ctx.goOffline();
    await ctx.repository.update(ctx.toEntity(ORIGINAL), { title: `${title}-A` });
    await ctx.repository.update(ctx.toEntity(OTHER), { title: `${title}-B` });
    return (await ctx.pendingChanges()).map(({ id }) => id);
  };
  const before = await editBoth('old');
  const remote = ctx.remote as Required<typeof ctx.remote>;
  const refused = throwError(() => Object.assign(new Error('422'), { status: 422 }));
  const update = remote.update.bind(remote);
  vi.spyOn(remote, 'update').mockImplementationOnce(update).mockReturnValueOnce(refused);
  expect(await flush()).toMatchObject({ replayed: 1, failures: [{ entityId: OTHER_ID }] });

  await ctx.rx.disconnect('sqlite-electron');
  await ctx.local.dropStorage();
  await ctx.rx.connect('sqlite-electron');
  expect(await editBoth('new')).toEqual(before);

  expect(await flush()).toMatchObject({ originalCount: 2, replayed: 2, conflicts: [], failures: [] });
  const rows = await ctx.remoteRows([TARGET_ID, OTHER_ID]);
  expect(rows.map(({ title }) => title).sort()).toEqual(['new-A', 'new-B']);
});
