/**
 * @fileoverview 离线补发途中和之后的撤销、重做。
 *
 * 补发按同一条水位线结清出站队列，途中水位线还没动。撤销与重做不产生新的变更：放行一条补发已经越过的，本机与远端就对不上了，
 * 这个差异也不算待推。所以补发和推送一样要认领「正在推」，结束之后历史侧要重查一次。
 */
import { countQueryCacheOutbox, flushQueryCacheOutbox } from '@aiao/rx-plugin-sync';
import { combineLatest, firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedIdAt, seedRowAt } from '../seed.ts';
import { createReviewHttpSqlite, META, ORIGINAL, TARGET_ID } from './fixtures/review-http-sqlite-harness.ts';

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

  it('水位线不动，重做的那一步下一轮补发得上去', async () => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-A' });
    await ctx.repository.update(ctx.toEntity(OTHER), { title: 'offline-B' });
    const history = await undoInTab(TARGET_ID, 1);

    const gate = ctx.proxy.holdNext(({ method }) => method === 'PATCH');
    const flushing = flush();
    await gate.started;
    await history.redo().finally(gate.release);

    expect(await flushing).toMatchObject({ replayed: 1, watermark: null, failures: [] });
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(2);
    // REST 没有逐条回执，发过的乙再判一次：远端已经是本机写的值
    expect(await flush()).toMatchObject({ replayed: 1, discarded: 1, conflicts: [OTHER_ID], failures: [] });
    expect(await titles(TARGET_ID)).toEqual(['offline-A', 'offline-A']);
    expect(await titles(OTHER_ID)).toEqual(['offline-B', 'offline-B']);
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(0);
  });

  it('重做的那一行这一轮判负：修本地缓存时不盖掉重做回来的值', async () => {
    await tab.updateOffline(ORIGINAL, { title: 'offline-1' });
    await tab.updateOffline({ ...ORIGINAL, title: 'offline-1' }, { title: 'offline-2' });
    // 这一轮读到的最大编号在重做的那条后面
    await ctx.repository.update(ctx.toEntity(OTHER), { title: 'offline-B' });
    const history = await undoInTab(TARGET_ID, 2);
    await ctx.patchRemote('remote-newer');

    const gate = ctx.proxy.holdNextByIds();
    const flushing = flush();
    await gate.started;
    await history.redo().finally(gate.release);

    expect(await flushing).toMatchObject({ replayed: 1, discarded: 1, watermark: null, failures: [] });
    expect(ctx.readSqliteTitle()).toBe('offline-2');
    expect(await countQueryCacheOutbox(ctx.rx)).toBe(3);
  });
});
