/**
 * @fileoverview US-330：`branchSummary(baseBranchId)`——一次读出全部分支的头、未提交条数与相对基准分支的领先落后。
 *
 * @remarks
 * 实现目标是 `src/working-tree/branch-summary.ts`；领先落后的涂色本身由 `commit-ahead-behind.spec.ts` 钉，这里只守汇总那一层：
 * 每条分支一项、字段取自哪一行，以及缺行时抛错而不是按 0 继续。
 *
 * 提交图（`main` 是基准）：
 *
 * ```
 * ROOT ── H ── F1 ── F2      main = H、feature = F2、stale = ROOT、fresh = 还没有根
 * ```
 */

import { AiaoRxBranch } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { CommitBranchRef } from '../../commit/commit-branch-ref.entity.js';
import { readWorkingTreeBranchSummary } from '../../working-tree/branch-summary.js';
import { seedBranch, seedLocalCommit } from './fixtures/exchange-records.js';
import { createWorkingTreeScene, SCENE_BRANCH_ID, type WorkingTreeScene } from './fixtures/working-tree-scene.js';

const ROOT = '01937000-0000-7000-8000-000000000000';
const H = '01937000-0000-7000-8000-000000000001';
const F1 = '01937000-0000-7000-8000-0000000000b1';
const F2 = '01937000-0000-7000-8000-0000000000b2';

/** 激活分支 `main` 停在 H；另有三条分支：领先两个、落后一个、还没有根。 */
const sceneWithBranches = (): WorkingTreeScene => {
  const scene = createWorkingTreeScene({ headCommitId: H, headRevision: 3 });
  seedLocalCommit(scene, { commitId: ROOT, parentIds: [], kind: 'baseline' });
  seedLocalCommit(scene, { commitId: H, parentIds: [ROOT] });
  seedLocalCommit(scene, { commitId: F1, parentIds: [H] });
  seedLocalCommit(scene, { commitId: F2, parentIds: [F1] });
  seedBranch(scene, 'feature', { headCommitId: F2, headRevision: 7, entryCount: 2 });
  seedBranch(scene, 'stale', { headCommitId: ROOT, headRevision: 1 });
  seedBranch(scene, 'fresh', { headCommitId: null });
  return scene;
};

/** 汇总按分支 id 摊开，断言不依赖替身的排序。 */
const byBranch = async (scene: WorkingTreeScene, baseBranchId: string) => {
  const summary = await readWorkingTreeBranchSummary(scene.probe.executor, baseBranchId);
  return {
    baseBranchId: summary.baseBranchId,
    branches: Object.fromEntries(summary.branches.map(({ branchId, ...entry }) => [branchId, entry]))
  };
};

describe('branchSummary()：全部分支一项一行（US-330）', () => {
  it('每条分支的头、HEAD revision、未提交条数，与相对基准分支的领先落后', async () => {
    const scene = sceneWithBranches();

    expect(await byBranch(scene, SCENE_BRANCH_ID)).toEqual({
      baseBranchId: SCENE_BRANCH_ID,
      branches: {
        [SCENE_BRANCH_ID]: {
          activated: true,
          headCommitId: H,
          headRevision: 3,
          entryCount: 0,
          ahead: 0,
          behind: 0
        },
        feature: { activated: false, headCommitId: F2, headRevision: 7, entryCount: 2, ahead: 2, behind: 0 },
        stale: { activated: false, headCommitId: ROOT, headRevision: 1, entryCount: 0, ahead: 0, behind: 1 },
        fresh: { activated: false, headCommitId: null, headRevision: 0, entryCount: 0, ahead: 0, behind: 2 }
      }
    });
  });

  it('基准分支还没有根：每条分支可达的提交都算领先', async () => {
    const scene = sceneWithBranches();

    const { branches } = await byBranch(scene, 'fresh');

    expect(
      Object.fromEntries(Object.entries(branches).map(([id, entry]) => [id, [entry.ahead, entry.behind]]))
    ).toEqual({
      [SCENE_BRANCH_ID]: [2, 0],
      feature: [4, 0],
      stale: [1, 0],
      fresh: [0, 0]
    });
  });

  it('门面在一笔受管事务里读，结果与命令体相同', async () => {
    const scene = sceneWithBranches();
    const openTransaction = scene.adapter.transaction;

    const summary = await scene.manager.branchSummary('feature');

    expect(openTransaction).toHaveBeenCalledTimes(1);
    expect(summary.baseBranchId).toBe('feature');
    expect(summary.branches.map(({ branchId, ahead, behind }) => ({ branchId, ahead, behind }))).toEqual(
      expect.arrayContaining([
        { branchId: SCENE_BRANCH_ID, ahead: 0, behind: 2 },
        { branchId: 'stale', ahead: 0, behind: 3 },
        { branchId: 'feature', ahead: 0, behind: 0 }
      ])
    );
  });
});

describe('branchSummary()：缺行抛错，不当成 0', () => {
  it('基准分支不存在', async () => {
    const scene = sceneWithBranches();

    await expect(readWorkingTreeBranchSummary(scene.probe.executor, 'ghost')).rejects.toThrow('基准分支 ghost 不存在');
  });

  it('某条分支缺头行：迁移为每条分支建一行，缺行不是空历史', async () => {
    const scene = sceneWithBranches();
    const orphan = scene.database.entityManager.instantiate(AiaoRxBranch);
    orphan.id = 'orphan';
    orphan.activated = false;
    scene.probe.seed(AiaoRxBranch, [orphan]);

    await expect(readWorkingTreeBranchSummary(scene.probe.executor, SCENE_BRANCH_ID)).rejects.toThrow(
      '分支 orphan 缺 rx_commit_branch_ref 行'
    );
  });

  it('某条分支缺工作树状态行', async () => {
    const scene = sceneWithBranches();
    const orphan = scene.database.entityManager.instantiate(AiaoRxBranch);
    orphan.id = 'orphan';
    orphan.activated = false;
    scene.probe.seed(AiaoRxBranch, [orphan]);
    const ref = scene.database.entityManager.instantiate(CommitBranchRef);
    ref.id = 'orphan';
    ref.branchId = 'orphan';
    ref.headCommitId = null;
    ref.headRevision = 0;
    scene.probe.seed(CommitBranchRef, [ref]);

    await expect(readWorkingTreeBranchSummary(scene.probe.executor, SCENE_BRANCH_ID)).rejects.toThrow(
      '分支 orphan 缺 rx_working_tree_state 行'
    );
  });
});
