/**
 * @fileoverview US-330：工作树状态流——`status()` 的摘要加按实体的未提交条数，订阅即推、写入与命令之后重读、内容变了才推。
 *
 * @remarks
 * 实现目标是 `src/working-tree/live-status.ts` 与门面上的 `status$`。替身不执行 SQL：按实体分组计数那一条由布景应答，
 * 应答里故意混进驱动可能交回的字符串计数，钉住结果里的条数是数值。
 */

import { EntityLocalCreatedEvent, EntityLocalUpdatedEvent, PeerLeftEvent } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import {
  buildWorkingTreeEntityCountsSql,
  isSameWorkingTreeLiveStatus,
  readWorkingTreeLiveStatus,
  type WorkingTreeLiveStatus
} from '../../working-tree/live-status.js';
import { WorkingTreeEntry } from '../../working-tree/working-tree-entry.entity.js';
import { fakeTableRef } from '../fixtures/fake-table-ref.js';
import { createWorkingTreeScene, SCENE_BRANCH_ID, type WorkingTreeScene } from './fixtures/working-tree-scene.js';

/** 按实体分组计数那条语句；当前分支是场景的激活分支。 */
const ENTITY_COUNTS_SQL = buildWorkingTreeEntityCountsSql(fakeTableRef(WorkingTreeEntry), SCENE_BRANCH_ID);

/** 布景对分组计数的应答：两个实体，第二个的条数是驱动交回的字符串。 */
const ENTITY_COUNT_ROWS: unknown[][] = [
  ['app', 'Note', 2],
  ['app', 'Secret', '1']
];

/** 只认分组计数那一条语句的场景；别的语句照旧是空结果集。 */
const sceneWithEntityCounts = (): WorkingTreeScene =>
  createWorkingTreeScene({
    onQuery: sql => [ENTITY_COUNTS_SQL].filter(expected => expected === sql).flatMap(() => ENTITY_COUNT_ROWS)
  });

/** 分组计数那一条可以读不出来的场景：`failNext(n)` 让接下来 n 次读失败，`failures()` 是已失败的次数 */
const sceneWithFailingReads = () => {
  let due = 0;
  let failed = 0;
  const scene = createWorkingTreeScene({
    onQuery: sql => {
      if (sql !== ENTITY_COUNTS_SQL) return [];
      if (due === 0) return ENTITY_COUNT_ROWS;
      due -= 1;
      failed += 1;
      throw new Error('读不出来');
    }
  });
  scene.addEntry();
  return { scene, failNext: (times: number) => (due = times), failures: () => failed };
};

describe('readWorkingTreeLiveStatus()（US-330）', () => {
  it('干净的工作树：按实体的分布为空，不发分组计数', async () => {
    const scene = sceneWithEntityCounts();

    const status = await readWorkingTreeLiveStatus(scene.probe.executor);

    expect(status).toMatchObject({ branchId: SCENE_BRANCH_ID, entryCount: 0, clean: true, byEntity: [] });
    expect(scene.probe.statements).not.toContain(ENTITY_COUNTS_SQL);
  });

  it('有未提交条目：按实体分组计数，命名空间与实体名原样、条数是数值', async () => {
    const scene = sceneWithEntityCounts();
    scene.addEntry();
    scene.addEntry();
    scene.addEntry({ entity: 'Secret' });

    const status = await readWorkingTreeLiveStatus(scene.probe.executor);

    expect(status).toMatchObject({ entryCount: 3, clean: false });
    expect(status.byEntity).toEqual([
      { namespace: 'app', entity: 'Note', count: 2 },
      { namespace: 'app', entity: 'Secret', count: 1 }
    ]);
    expect(scene.probe.statements).toContain(ENTITY_COUNTS_SQL);
  });

  it('分组计数只数当前分支、按命名空间与实体名排序', () => {
    expect(ENTITY_COUNTS_SQL).toMatch(/ WHERE "[^"]+" = 'main' GROUP BY "[^"]+", "[^"]+" ORDER BY "[^"]+", "[^"]+"$/);
  });
});

describe('isSameWorkingTreeLiveStatus()', () => {
  const base: WorkingTreeLiveStatus = {
    branchId: SCENE_BRANCH_ID,
    entryCount: 1,
    clean: false,
    restoring: false,
    conflicted: false,
    byOrigin: { local: 1, remote_sync: 0 },
    activationRevision: 0,
    headRevision: 0,
    workingTreeRevision: 1,
    byEntity: [{ namespace: 'app', entity: 'Note', count: 1 }]
  };

  it('逐字段深比较：内容相同的两份是同一份', () => {
    expect(
      isSameWorkingTreeLiveStatus(base, { ...base, byEntity: [{ namespace: 'app', entity: 'Note', count: 1 }] })
    ).toBe(true);
  });

  it('按实体的分布变了（总数没变）也不是同一份', () => {
    expect(
      isSameWorkingTreeLiveStatus(base, { ...base, byEntity: [{ namespace: 'app', entity: 'Secret', count: 1 }] })
    ).toBe(false);
  });
});

describe('workingTree.status$（US-330）', () => {
  it('订阅即推一份；本地写入之后重读，内容变了才推', async () => {
    const scene = sceneWithEntityCounts();
    const seen: WorkingTreeLiveStatus[] = [];
    const subscription = scene.manager.status$.subscribe(status => seen.push(status));

    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ entryCount: 0, byEntity: [] });

    scene.addEntry();
    scene.database.dispatchEvent(new EntityLocalCreatedEvent([]));
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toMatchObject({
      entryCount: 1,
      byEntity: [
        { namespace: 'app', entity: 'Note', count: 2 },
        { namespace: 'app', entity: 'Secret', count: 1 }
      ]
    });

    // 内容没变的重读不推
    scene.database.dispatchEvent(new EntityLocalUpdatedEvent([]));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(seen).toHaveLength(2);
    subscription.unsubscribe();
  });

  it('别的标签页离开之后重读：它最后几笔写入可能没来得及转发，等不到实体事件', async () => {
    const scene = sceneWithEntityCounts();
    const seen: WorkingTreeLiveStatus[] = [];
    const subscription = scene.manager.status$.subscribe(status => seen.push(status));
    await vi.waitFor(() => expect(seen).toHaveLength(1));

    scene.addEntry();
    scene.database.dispatchEvent(new PeerLeftEvent(['other-tab']));

    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toMatchObject({ entryCount: 1 });
    subscription.unsubscribe();
  });

  it('别的标签页离开引起的重读失败：流不结束、保留原来那份，下一次写入照常跟上；平常的重读失败照旧结束', async () => {
    const { scene, failNext, failures } = sceneWithFailingReads();
    const seen: WorkingTreeLiveStatus[] = [];
    const failed = vi.fn();
    const subscription = scene.manager.status$.subscribe({ next: status => seen.push(status), error: failed });
    await vi.waitFor(() => expect(seen).toHaveLength(1));

    failNext(1);
    scene.database.dispatchEvent(new PeerLeftEvent(['other-tab']));
    await vi.waitFor(() => expect(failures()).toBe(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(failed).not.toHaveBeenCalled();

    scene.addEntry();
    scene.database.dispatchEvent(new EntityLocalCreatedEvent([]));
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toMatchObject({ entryCount: 2 });

    failNext(1);
    scene.database.dispatchEvent(new EntityLocalCreatedEvent([]));
    await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
    subscription.unsubscribe();
  });

  it('第一份还没读到，别的标签页就离开了：读失败照旧报错，不会一直等下去', async () => {
    const { scene, failNext } = sceneWithFailingReads();
    failNext(Number.POSITIVE_INFINITY);
    const failed = vi.fn();
    scene.manager.status$.subscribe({ error: failed });
    scene.database.dispatchEvent(new PeerLeftEvent(['other-tab']));

    await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
  });

  it('经本入口的命令之后重读（命令被拒也算）：不写变更日志的那几样也跟得上', async () => {
    const scene = sceneWithEntityCounts();
    const seen: WorkingTreeLiveStatus[] = [];
    const subscription = scene.manager.status$.subscribe(status => seen.push(status));
    await vi.waitFor(() => expect(seen).toHaveLength(1));

    scene.addEntry();
    await expect(scene.manager.importCommitsToBranch('ghost', [], { expectedHeadRevision: 0 })).rejects.toThrow(
      '分支 ghost 不存在'
    );

    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toMatchObject({ entryCount: 1 });
    subscription.unsubscribe();
  });

  it('按上限拆分提交（US-324）之后重读：每写入一段经 commits$ 发一次，全部落库后状态流推干净的那一份', async () => {
    const scene = sceneWithEntityCounts();
    scene.addEntry({ entityId: 'note-1', operation: 'insert', patch: { title: '一' }, inversePatch: null });
    scene.addEntry({ entityId: 'note-2', operation: 'insert', patch: { title: '二' }, inversePatch: null });
    scene.addEntry({ entityId: 'note-3', operation: 'insert', patch: { title: '三' }, inversePatch: null });
    const seen: WorkingTreeLiveStatus[] = [];
    const commits: string[] = [];
    scene.manager.commits$.subscribe(event => commits.push(event.commitId));
    const subscription = scene.manager.status$.subscribe(status => seen.push(status));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ entryCount: 3 });

    const result = await scene.manager.commit('分两段', {
      authorId: 'alice',
      operationId: 'op-batches',
      expectedBranch: { branchId: SCENE_BRANCH_ID, activationRevision: 0 },
      expectedHeadRevision: 0,
      expectedWorkingTreeRevision: 0,
      limit: { maxEntries: 2 }
    });

    expect(result).toMatchObject({ ok: true, changeSetCount: 3 });
    expect(result).toHaveProperty('batches', [
      { commitId: commits[0], changeSetCount: 2 },
      { commitId: commits[1], changeSetCount: 1 }
    ]);
    expect(commits).toHaveLength(2);
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toMatchObject({ entryCount: 0, clean: true, byEntity: [] });
    subscription.unsubscribe();
  });

  it('多个订阅者共用一次读；最后一个退订后摘掉事件监听，之后的写入不再触发读', async () => {
    const scene = sceneWithEntityCounts();
    // 先取引用再订阅：第一次受管调用之后门面会补装捕获，`adapter.transaction` 换成转发回这个引用的包装
    const reads = scene.adapter.transaction;
    const first: WorkingTreeLiveStatus[] = [];
    const second: WorkingTreeLiveStatus[] = [];
    const a = scene.manager.status$.subscribe(status => first.push(status));
    const b = scene.manager.status$.subscribe(status => second.push(status));
    await vi.waitFor(() => expect(second).toHaveLength(1));

    expect(first).toEqual(second);
    expect(reads).toHaveBeenCalledTimes(1);

    a.unsubscribe();
    b.unsubscribe();
    scene.database.dispatchEvent(new EntityLocalCreatedEvent([]));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(reads).toHaveBeenCalledTimes(1);
  });
});
