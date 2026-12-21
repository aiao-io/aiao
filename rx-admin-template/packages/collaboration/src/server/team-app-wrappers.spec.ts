/**
 * 一条 Admin 命令范围内的 Admin 存储包装（`team-app-wrappers.ts`，ADMIN-US-290 阶段 C 起）：修订号只加一次，用量记在收尾里累加。
 */
import type { TeamHookReads } from '@aiao/rx-plugin-team/server';
import { describe, expect, it } from 'vitest';
import { adminKey, emptyAdminState, memoryAdminExtension, type AdminAppState } from './team-app-store.js';
import { deferredUsage, oncePerCommand, type UsageHolder } from './team-app-wrappers.js';
import { deskPartition } from './team-server.testing.js';

describe('一条 Admin 命令的修订号只加一次（C6）', () => {
  const reads = {} as TeamHookReads;
  const storeOf = (state: AdminAppState) => memoryAdminExtension(state).attach(state, reads, 'write');

  it('经平台几步执行（如草稿送审：改标题、转待审核、生成预览）：修订号只加一，当前预览取最后一步的', async () => {
    const state = emptyAdminState();
    const plain = storeOf(state);
    await plain.putPullMeta(deskPartition, 'p1', { revision: 3, candidateId: 'c0', subscribers: ['u'] });
    const once = oncePerCommand(storeOf(state));
    for (const [revision, candidateId] of [
      [4, 'c0'],
      [5, null],
      [6, 'c1']
    ] as const)
      await once.putPullMeta(deskPartition, 'p1', { revision, candidateId, subscribers: ['u'] });
    expect(state.pullMeta[adminKey(deskPartition, 'p1')]).toEqual({
      revision: 4,
      candidateId: 'c1',
      subscribers: ['u']
    });
    // 下一条 Admin 命令再加一
    const next = oncePerCommand(storeOf(state));
    await next.putPullMeta(deskPartition, 'p1', { revision: 5, candidateId: 'c1', subscribers: ['u'] });
    expect(state.pullMeta[adminKey(deskPartition, 'p1')]?.revision).toBe(5);
  });

  it('这条命令里新建的 PR 从 0 起，之后至多加一（一键合并：建、合并）', async () => {
    const state = emptyAdminState();
    const once = oncePerCommand(storeOf(state));
    await once.putPullMeta(deskPartition, 'p2', { revision: 0, candidateId: null, subscribers: ['u'] });
    await once.putPullMeta(deskPartition, 'p2', { revision: 1, candidateId: 'c', subscribers: ['u'] });
    await once.putPullMeta(deskPartition, 'p2', { revision: 2, candidateId: 'c', subscribers: ['u'] });
    expect(state.pullMeta[adminKey(deskPartition, 'p2')]).toEqual({
      revision: 1,
      candidateId: 'c',
      subscribers: ['u']
    });
  });

  it('别的读写原样委托', async () => {
    const state = emptyAdminState();
    const once = oncePerCommand(storeOf(state));
    await once.putReviewMeta(deskPartition, 'p1', 1, { id: 'r', source: null, revision: 1, stageId: '' });
    expect(await once.reviewMeta(deskPartition, 'p1')).toEqual({
      1: { id: 'r', source: null, revision: 1, stageId: '' }
    });
    expect(typeof once.newId()).toBe('string');
  });

  it('取锁读 pull_meta 的调用原样委托（包装不能把它丢成不加锁的读，C6）', async () => {
    const state = emptyAdminState();
    const plain = storeOf(state);
    await plain.putPullMeta(deskPartition, 'p1', { revision: 1, candidateId: null, subscribers: ['u'] });
    for (const store of [
      oncePerCommand(storeOf(state)),
      deferredUsage(storeOf(state), { versions: 0, storage: 0, members: {}, cap: null })
    ])
      expect(await store.lockPullMeta(deskPartition, ['p1', 'none'])).toEqual({
        p1: { revision: 1, candidateId: null, subscribers: ['u'] }
      });
  });
});

describe('用量交给收尾累加（deferredUsage）', () => {
  const reads = {} as TeamHookReads;
  const holderOf = (): UsageHolder => ({ versions: 0, storage: 0, members: {}, cap: null });

  it('平台那一步里的用量只记在 holder 里，存储的用量不动；写入者的分支用量按人累加，上限取最后一次给的', async () => {
    const state = emptyAdminState();
    const holder = holderOf();
    const store = deferredUsage(memoryAdminExtension(state).attach(state, reads, 'write'), holder);
    const cap = { versions: 10, storage: 100, memberVersions: 5, memberBytes: 50 };
    expect(
      await store.addUsage(deskPartition, { versions: 1, storage: 10 }, { userId: 'u', versions: 1, bytes: 10 }, null)
    ).toBeNull();
    expect(
      await store.addUsage(deskPartition, { versions: 2, storage: 5 }, { userId: 'u', versions: 0, bytes: 5 }, cap)
    ).toBeNull();
    expect(await store.addUsage(deskPartition, { versions: 0, storage: 0 }, null, undefined)).toBeNull();
    expect(holder).toEqual({ versions: 3, storage: 15, members: { u: { versions: 1, bytes: 15 } }, cap });
    expect(state.workbenches).toEqual({});
  });

  it('别的读写原样委托', async () => {
    const state = emptyAdminState();
    const store = deferredUsage(memoryAdminExtension(state).attach(state, reads, 'write'), holderOf());
    await store.putReviewMeta(deskPartition, 'p1', 1, { id: 'r', source: null, revision: 1, stageId: '' });
    expect(await store.reviewMeta(deskPartition, 'p1')).toEqual({
      1: { id: 'r', source: null, revision: 1, stageId: '' }
    });
    expect(typeof store.newId()).toBe('string');
  });
});
