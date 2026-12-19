/**
 * @fileoverview 远端提交导入到非激活分支的一致性套件（US-332 AC#1、AC#2）。
 *
 * @remarks
 * 场景照 Admin 的拉取：`main` 是主干镜像，用户停在工作分支 `work` 上、有未提交改动；另一台设备在主干上提交了两个版本，
 * 本机把它们导入 `main`，全程不切换。由各适配器包的 `working-tree-commit-conformance.spec.ts` 调用。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { AiaoRx } from '@aiao/rx';
import { uuid } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CommitOptions } from '../commit-command.js';
import { ConformanceNote } from './conformance-entities.js';
import type { WorkingTreeConformanceSuiteContext } from './suite-context.js';

const WORK = 'conformance-work';
const LANDED = 'conformance-landed';
const POLL = { timeout: 5_000 };
const ALL = { where: { combinator: 'and' as const, rules: [] } };

const commitOptionsOf = async (rx: AiaoRx): Promise<CommitOptions> => {
  const status = await rx.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'import-to-branch-conformance',
    operationId: uuid()
  };
};

const commitAll = async (rx: AiaoRx, message: string): Promise<string> => {
  const result = await rx.workingTree.commit(message, await commitOptionsOf(rx));
  if (!result.ok) throw new Error(`提交 ${message} 没有落库`);
  return result.commitId;
};

const saveNote = async (rx: AiaoRx, title: string): Promise<ConformanceNote> => {
  const note = rx.entityManager.instantiate(ConformanceNote, { title, body: null });
  await note.save();
  return note;
};

const titlesOf = async (rx: AiaoRx): Promise<string[]> =>
  (await firstValueFrom(rx.entityManager.getRepository(ConformanceNote).find(ALL))).map(note => note.title).sort();

/**
 * 注册导入到非激活分支的一致性用例。
 *
 * @param context - 调用点给的库工厂；库要装好历史与工作树插件并已 `enable()`
 *
 * @public
 */
export const workingTreeImportToBranchConformanceSuite = (context: WorkingTreeConformanceSuiteContext): void => {
  describe(`[${context.name}] 远端提交导入到非激活分支（US-332）`, () => {
    let local: AiaoRx;
    let remote: AiaoRx;
    let trunk: string;

    /** 两台设备从同一个主干基线出发；本机切到工作分支、留一条未提交改动；远端在主干上再提交两个版本 */
    beforeEach(async () => {
      local = await context.createDatabase();
      remote = await context.createDatabase();
      trunk = (await local.workingTree.status()).branchId;
      await saveNote(local, '基线');
      await commitAll(local, '基线');
      const { commits: baseline } = await local.workingTree.exportCommits();
      expect((await remote.workingTree.importCommits(baseline, await commitOptionsOf(remote))).ok).toBe(true);
      await local.versionManager.createBranch(WORK);
      await local.versionManager.switchBranch(WORK);
      await saveNote(local, '工作分支上没提交的');
    });

    const remoteVersions = async () => {
      const before = (await remote.workingTree.status()).headRevision;
      const [base] = (await remote.workingTree.listCommits({ limit: 1 })).entries;
      await saveNote(remote, '远端第一版');
      await commitAll(remote, '远端第一版');
      await saveNote(remote, '远端第二版');
      await commitAll(remote, '远端第二版');
      expect((await remote.workingTree.status()).headRevision).toBe(before + 2);
      return (await remote.workingTree.exportCommits({ afterCommitId: base.commitId })).commits;
    };

    const trunkEntry = async () =>
      (await local.workingTree.branchSummary(trunk)).branches.find(branch => branch.branchId === trunk)!;

    it('AC#1 导入进行中经普通写入口保存：保存留在工作分支，激活分支全程不变，活查询看不到导入的行', async () => {
      const commits = await remoteVersions();
      const expectedHeadRevision = (await trunkEntry()).headRevision;
      const seen: string[][] = [];
      const subscription = local.entityManager
        .getRepository(ConformanceNote)
        .findAll(ALL)
        .subscribe(notes => seen.push(notes.map(note => note.title)));

      const [imported] = await Promise.all([
        local.workingTree.importCommitsToBranch(trunk, commits, { expectedHeadRevision }),
        saveNote(local, '拉取期间保存的')
      ]);
      await expect.poll(() => seen.at(-1)?.includes('拉取期间保存的'), POLL).toBe(true);
      subscription.unsubscribe();

      expect(imported).toMatchObject({ ok: true, importedCount: 2, appliedCount: 2 });
      expect((await local.versionManager.getCurrentBranch())?.id).toBe(WORK);
      const status = await local.workingTree.status();
      expect(status.branchId).toBe(WORK);
      expect(status.entryCount).toBe(2);
      expect(await titlesOf(local)).toEqual(['基线', '工作分支上没提交的', '拉取期间保存的'].sort());
      expect(seen.flat()).not.toContain('远端第一版');
      expect(seen.flat()).not.toContain('远端第二版');
      expect(await trunkEntry()).toMatchObject({
        headCommitId: commits.at(-1)!.commitId,
        headRevision: expectedHeadRevision + 1,
        entryCount: 0
      });
    });

    it('AC#2 切到主干镜像：头快进到导入的提交、工作树为空、业务表由切换带上；撤销与切回的语义同 US-319', async () => {
      const commits = await remoteVersions();
      const { headRevision } = await trunkEntry();
      expect(
        await local.workingTree.importCommitsToBranch(trunk, commits, { expectedHeadRevision: headRevision })
      ).toMatchObject({ ok: true });

      await local.versionManager.switchBranch(trunk);
      expect((await local.workingTree.listCommits({ limit: 1 })).headCommitId).toBe(commits.at(-1)!.commitId);
      expect((await local.workingTree.status()).entryCount).toBe(0);
      expect(await titlesOf(local)).toEqual(['基线', '远端第一版', '远端第二版'].sort());

      // 导入在主干镜像的撤销栈上是一步：撤销把业务表退回导入之前，退回的改动落成工作树条目（相对新 HEAD）
      await local.versionManager.history().undo();
      expect(await titlesOf(local)).toEqual(['基线']);
      expect((await local.workingTree.status()).entryCount).toBe(2);
      expect((await local.workingTree.listCommits({ limit: 1 })).headCommitId).toBe(commits.at(-1)!.commitId);

      await local.versionManager.switchBranch(WORK);
      expect(await titlesOf(local)).toEqual(['基线', '工作分支上没提交的'].sort());
      expect((await local.workingTree.status()).entryCount).toBe(1);
    });

    it('落地之后从导入的头建工作分支、不切换（sourceBranchId）：激活分支不动；切过去读到导入的数据、工作树为空', async () => {
      const commits = await remoteVersions();
      const { headRevision } = await trunkEntry();
      await local.workingTree.importCommitsToBranch(trunk, commits, { expectedHeadRevision: headRevision });
      const head = commits[commits.length - 1].commitId;

      // 不给源分支：判定落在激活的工作分支上，导入的头不在它的历史里
      expect(await local.workingTree.createBranchFromCommit(LANDED, head)).toEqual({
        ok: false,
        reason: 'unreachable_target'
      });
      expect(await local.workingTree.checkBranchFromCommit(head, { sourceBranchId: trunk })).toEqual({ ok: true });
      expect(await local.workingTree.createBranchFromCommit(LANDED, head, { sourceBranchId: trunk })).toMatchObject({
        ok: true
      });
      expect((await local.workingTree.status()).branchId).toBe(WORK);
      expect(await titlesOf(local)).toEqual(['基线', '工作分支上没提交的'].sort());

      await local.versionManager.switchBranch(LANDED);
      expect((await local.workingTree.listCommits({ limit: 1 })).headCommitId).toBe(head);
      expect((await local.workingTree.status()).entryCount).toBe(0);
      expect(await titlesOf(local)).toEqual(['基线', '远端第一版', '远端第二版'].sort());
    });

    it('被拒零写入：目标是激活分支、凭据过期、批次不是快进', async () => {
      const commits = await remoteVersions();
      const { headRevision } = await trunkEntry();

      expect(await local.workingTree.importCommitsToBranch(WORK, commits, { expectedHeadRevision: 0 })).toEqual({
        ok: false,
        reason: 'branch_checked_out'
      });
      expect(
        await local.workingTree.importCommitsToBranch(trunk, commits, { expectedHeadRevision: headRevision + 5 })
      ).toMatchObject({ ok: false, reason: 'conflict' });
      expect(
        await local.workingTree.importCommitsToBranch(trunk, commits.slice(1), { expectedHeadRevision: headRevision })
      ).toMatchObject({ ok: false, reason: 'missing_parent' });

      expect(await trunkEntry()).toMatchObject({ headRevision, entryCount: 0 });
      await local.versionManager.switchBranch(trunk);
      expect(await titlesOf(local)).toEqual(['基线']);
    });
  });
};
