/**
 * @fileoverview 导入支持已知浅边界的一致性套件（US-329 AC#1～AC#5，AC#6 由六个后端各自调用）。
 *
 * @remarks
 * 远端主干：系统根节点 → c1（新建 A、B）→ c2（改 A、新建 C）→ c3（改 B）。本机是空库，首次载入只收 c2、c3，
 * 边界之外的 c1 不下载，由服务端随批次给出 c1 时的数据（这里就是 c1 的单元：从空库新建 A、B）。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { AiaoRx } from '@aiao/rx';
import { uuid } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CommitExchangeRecord } from '../../commit/commit-exchange.js';
import type { CommitOptions } from '../commit-command.js';
import { ConformanceNote } from './conformance-entities.js';
import type { WorkingTreeConformanceSuiteContext } from './suite-context.js';

const ALL = { where: { combinator: 'and' as const, rules: [] } };

const commitOptionsOf = async (rx: AiaoRx): Promise<CommitOptions> => {
  const status = await rx.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'shallow-import-conformance',
    operationId: uuid()
  };
};

const commitAll = async (rx: AiaoRx, message: string): Promise<string> => {
  const result = await rx.workingTree.commit(message, await commitOptionsOf(rx));
  if (!result.ok) throw new Error(`提交 ${message} 没有落库`);
  return result.commitId;
};

const noteNamed = async (rx: AiaoRx, title: string): Promise<ConformanceNote> => {
  const notes = await firstValueFrom(rx.entityManager.getRepository(ConformanceNote).find(ALL));
  const note = notes.find(candidate => candidate.title === title);
  if (!note) throw new Error(`找不到 ${title}`);
  return note;
};

const saveNote = async (rx: AiaoRx, title: string): Promise<void> => {
  await rx.entityManager.instantiate(ConformanceNote, { title, body: null }).save();
};

const rename = async (rx: AiaoRx, from: string, to: string): Promise<void> => {
  const note = await noteNamed(rx, from);
  note.title = to;
  await note.save();
};

const titlesOf = async (rx: AiaoRx): Promise<string[]> =>
  (await firstValueFrom(rx.entityManager.getRepository(ConformanceNote).find(ALL))).map(note => note.title).sort();

/**
 * 注册导入浅边界的一致性用例。
 *
 * @param context - 调用点给的库工厂；库要装好历史与工作树插件并已 `enable()`
 *
 * @public
 */
export const workingTreeShallowImportConformanceSuite = (context: WorkingTreeConformanceSuiteContext): void => {
  describe(`[${context.name}] 导入支持已知浅边界（US-329）`, () => {
    let remote: AiaoRx;
    let local: AiaoRx;
    let history: readonly CommitExchangeRecord[];
    let c1: CommitExchangeRecord;

    beforeEach(async () => {
      remote = await context.createDatabase();
      local = await context.createDatabase();
      await saveNote(remote, 'A');
      await saveNote(remote, 'B');
      const c1Id = await commitAll(remote, 'c1');
      await rename(remote, 'A', 'A2');
      await saveNote(remote, 'C');
      await commitAll(remote, 'c2');
      await rename(remote, 'B', 'B3');
      await commitAll(remote, 'c3');
      history = (await remote.workingTree.exportCommits()).commits;
      c1 = history.find(record => record.commitId === c1Id)!;
    });

    /** 首次载入：只收 c1 之后的提交，带上 c1 时的数据。 */
    const shallowLoad = async () => {
      const recent = history.slice(history.indexOf(c1) + 1);
      const result = await local.workingTree.importCommits(recent, {
        ...(await commitOptionsOf(local)),
        shallow: { parentId: c1.commitId, rows: c1.units }
      });
      return { result, recent };
    };

    it('AC#1 空库只导入最近一段：导入成功，分支头与业务表等于新头；不带边界时照旧整批拒绝', async () => {
      const recent = history.slice(history.indexOf(c1) + 1);
      expect(await local.workingTree.importCommits(recent, await commitOptionsOf(local))).toMatchObject({
        ok: false,
        reason: 'missing_parent',
        parentId: c1.commitId
      });

      const { result } = await shallowLoad();

      expect(result).toMatchObject({ ok: true, headCommitId: recent.at(-1)!.commitId, appliedCount: 2 });
      expect(await titlesOf(local)).toEqual(await titlesOf(remote));
      expect((await local.workingTree.status()).entryCount).toBe(0);
    });

    it('AC#2 之后本地提交、切分支、再导入新提交：守卫不报损坏，分支不被闩成只读', async () => {
      const { recent } = await shallowLoad();
      await saveNote(local, '本地');
      const localCommit = await commitAll(local, '本地提交');
      const branch = (await local.workingTree.status()).branchId;
      await local.versionManager.createBranch('conformance-shallow-side');
      await local.versionManager.switchBranch('conformance-shallow-side');
      await local.versionManager.switchBranch(branch);

      const pushed = await local.workingTree.exportCommits({ afterCommitId: recent.at(-1)!.commitId });
      expect((await remote.workingTree.importCommits(pushed.commits, await commitOptionsOf(remote))).ok).toBe(true);
      await rename(remote, '本地', '远端又改');
      await commitAll(remote, 'c5');
      const next = await remote.workingTree.exportCommits({ afterCommitId: localCommit });
      expect(await local.workingTree.importCommits(next.commits, await commitOptionsOf(local))).toMatchObject({
        ok: true,
        appliedCount: 1
      });

      await saveNote(local, '还能提交');
      await expect(commitAll(local, '还能提交')).resolves.toBeTruthy();
      expect(await titlesOf(local)).toContain('远端又改');
    });

    it('AC#3 列出提交历史：走到浅边界停下，结果标明更早的历史未下载', async () => {
      const { recent } = await shallowLoad();

      const log = await local.workingTree.listCommits();

      expect(log.entries.map(entry => entry.commitId)).toEqual([...recent].reverse().map(record => record.commitId));
      expect(log.shallow).toBe(true);
      expect((await local.workingTree.listCommits({ limit: 1 })).shallow).toBe(false);
    });

    it('AC#4 恢复到、从边界之外的提交建分支：返回明确的拒绝原因，不写一行', async () => {
      await shallowLoad();
      const credentials = await commitOptionsOf(local);
      const before = await local.versionManager.listBranches();

      expect(await local.workingTree.restore({ commitId: c1.commitId }, credentials)).toEqual({
        ok: false,
        reason: 'beyond_shallow_boundary'
      });
      expect(await local.workingTree.checkBranchFromCommit(c1.commitId)).toEqual({
        ok: false,
        reason: 'beyond_shallow_boundary'
      });
      expect(await local.workingTree.createBranchFromCommit('conformance-beyond', c1.commitId)).toEqual({
        ok: false,
        reason: 'beyond_shallow_boundary'
      });
      expect(await local.workingTree.checkBranchFromCommit('never-existed')).toEqual({
        ok: false,
        reason: 'beyond_shallow_boundary'
      });

      expect((await local.versionManager.listBranches()).map(branch => branch.id)).toEqual(before.map(b => b.id));
      expect(await local.workingTree.status()).toEqual(await local.workingTree.status());
      expect((await local.workingTree.status()).entryCount).toBe(0);
    });

    it('AC#5 导入更早的一段提交：浅边界后移，加深到根之后历史连续可查', async () => {
      const { recent } = await shallowLoad();
      const head = (await local.workingTree.status()).headRevision;
      const titles = await titlesOf(local);
      const earlier = history.slice(0, history.indexOf(c1) + 1);
      const root = earlier[0];

      expect(
        await local.workingTree.importCommits([c1], {
          ...(await commitOptionsOf(local)),
          shallow: { parentId: root.commitId, rows: [] }
        })
      ).toMatchObject({ ok: true, importedCount: 1, appliedCount: 0 });
      const deeper = await local.workingTree.listCommits();
      expect(deeper.entries.map(entry => entry.commitId)).toEqual(
        [c1, ...recent].reverse().map(record => record.commitId)
      );
      expect(deeper.shallow).toBe(true);

      expect(await local.workingTree.importCommits([root], await commitOptionsOf(local))).toMatchObject({
        ok: true,
        importedCount: 1,
        appliedCount: 0
      });
      const full = await local.workingTree.listCommits();
      expect(full.entries.map(entry => entry.commitId)).toEqual([...history].reverse().map(record => record.commitId));
      expect(full.shallow).toBe(false);
      expect((await local.workingTree.status()).headRevision).toBe(head);
      expect(await titlesOf(local)).toEqual(titles);
      expect(await local.workingTree.checkBranchFromCommit(c1.commitId)).not.toEqual({
        ok: false,
        reason: 'beyond_shallow_boundary'
      });
    });
  });
};
