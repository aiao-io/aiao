/**
 * @fileoverview `workingTreeWritePreconditionsConformanceSuite` —— 写入前置条件一致性套件（US-333）。
 *
 * @remarks
 * 问两件事，六个后端给同一个答案：
 *
 * 1. **预期分支**：写入带上读出数据时的分支与激活次数，落库事务里对不上就整笔拒绝，业务表、变更日志与工作树条目一条都不动；
 *    甲 → 乙 → 甲之后分支标识相同、激活次数不同，同样认得出。
 * 2. **记录基线**：更新与删除带上读出时的基线，同字段被改成别的值、记录已被删、删除时记录被改过都整笔拒绝，
 *    错误列出冲突字段的基线值、当前值与我要写的值；不重合的字段只写我改的字段，成功。批量写任一条不符整批不写。
 *
 * 「另一个调用方」用事务执行器上的写模拟（与切分支窗口套件同一个做法）：它与被测写共用一个库，先于被测写落库，
 * 而被测写带的是对方写之前拍下的基线——与两个标签页基于同一旧值各自保存是同一个时序，且完全确定。
 *
 * 调用点与提交侧套件同一个库（注册 {@link ConformanceNote}、装历史与工作树插件、已启用）。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type {
  AiaoRx,
  LocalAiaoRxAdapter,
  SwitchBranchOptions,
  TransactionExecutor,
  WorkingTreeCaptureHook
} from '@aiao/rx';
import { AiaoRxChange, AiaoRxCheckViolationError, getEntityMutations, getEntityStatus, uuid } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';

import { StaleActiveBranchError } from '../write-entry.js';
import { captureWorkingTreeWriteBaseline, WorkingTreeRecordBaselineChangedError } from '../write-preconditions.js';
import { ConformanceNote } from './conformance-entities.js';
import type { WorkingTreeConformanceSuiteContext } from './suite-context.js';

/** 本套件开出的两条分支 */
const BRANCH_A = 'conformance-precondition-a';
const BRANCH_B = 'conformance-precondition-b';

const byId = (id: string) => ({
  combinator: 'and' as const,
  rules: [{ field: 'id', operator: '=' as const, value: id }]
});

const ALL = { combinator: 'and' as const, rules: [] };

const credentialsOf = async (rx: AiaoRx) => {
  const { branchId, activationRevision, headRevision, workingTreeRevision } = await rx.workingTree.status();
  return {
    expectedBranch: { branchId, activationRevision },
    expectedHeadRevision: headRevision,
    expectedWorkingTreeRevision: workingTreeRevision
  };
};

const commitSource = async (source: AiaoRx, message: string): Promise<string> => {
  const result = await source.workingTree.commit(message, {
    ...(await credentialsOf(source)),
    authorId: 'write-preconditions-conformance',
    operationId: uuid()
  });
  if (!result.ok) throw new Error(`远端提交失败：${JSON.stringify(result.conflict)}`);
  return result.commitId;
};

/** 一次写被拒时抛出的错误；没被拒时为 `undefined` */
const rejectionOf = (write: Promise<unknown>): Promise<unknown> =>
  write.then(
    () => undefined,
    (error: unknown) => error
  );

/**
 * 写入前置条件一致性套件
 *
 * @param context - 调用点：后端名与建库工厂（与提交侧套件同一个）
 */
export const workingTreeWritePreconditionsConformanceSuite = (context: WorkingTreeConformanceSuiteContext): void => {
  describe(`[${context.name}] 写入前置条件：预期分支与记录基线`, () => {
    let database: AiaoRx;

    beforeEach(async () => {
      database = await context.createDatabase();
    });

    const localAdapter = (): Promise<LocalAiaoRxAdapter> => firstValueFrom(database.localAdapter$);

    const withTransaction = async <T>(run: (executor: TransactionExecutor) => Promise<T>): Promise<T> =>
      (await localAdapter()).transaction(async executor => run(executor));

    /**
     * 库里这一行的落库值
     *
     * @remarks
     * 读 `origin` 而不是实例上的可见值：执行器读回的是身份缓存里那个实例，它上面还挂着被拒写入留下的未保存修改，
     * 可见值读到的是那份修改，不是库。
     */
    const rowOf = (id: string) =>
      withTransaction(async executor => {
        const [row] = await executor.getRepository(ConformanceNote).find({ where: byId(id), limit: 1 });
        if (!row) return undefined;
        const persisted = getEntityStatus(row).origin as ConformanceNote;
        return { title: persisted.title, body: persisted.body };
      });

    const titleOf = async (id: string): Promise<string | undefined> => (await rowOf(id))?.title;

    /** 另一个调用方：经事务执行器改一行，不碰被测实例上的未保存修改 */
    const otherWrites = (id: string, patch: Partial<Pick<ConformanceNote, 'title' | 'body'>>): Promise<void> =>
      withTransaction(async executor => {
        const repository = executor.getRepository(ConformanceNote);
        const [row] = await repository.find({ where: byId(id), limit: 1 });
        await repository.update(row, patch);
      });

    const otherRemoves = (id: string): Promise<void> =>
      withTransaction(async executor => {
        const repository = executor.getRepository(ConformanceNote);
        const [row] = await repository.find({ where: byId(id), limit: 1 });
        await repository.remove(row);
      });

    const changeCount = (): Promise<number> =>
      withTransaction(executor => executor.getRepository(AiaoRxChange).count({ where: ALL }));

    const lastChangeId = (): Promise<number> =>
      withTransaction(async executor => {
        const [last] = await executor.getRepository(AiaoRxChange).find({
          where: ALL,
          orderBy: [{ field: 'id', sort: 'desc' }],
          limit: 1
        });
        return last?.id ?? 0;
      });

    const expectedBranch = async () => {
      const status = await database.workingTree.status();
      return { branchId: status.branchId, activationRevision: status.activationRevision };
    };

    /** 拒绝前后要逐项比对的现场：变更日志行数与当前分支的工作树 */
    const snapshot = async () => {
      const status = await database.workingTree.status();
      return {
        changes: await changeCount(),
        lastChangeId: await lastChangeId(),
        entryCount: status.entryCount,
        workingTreeRevision: status.workingTreeRevision
      };
    };

    const createNote = async (title: string): Promise<ConformanceNote> => {
      const note = database.entityManager.instantiate(ConformanceNote, { title, body: null });
      await database.entityManager.save(note);
      return note;
    };

    /** 在主干上建一条笔记，开出分支甲并切过去：两条分支都有这一行 */
    const onBranchAWithNote = async (title: string) => {
      const mainBranchId = (await database.workingTree.status()).branchId;
      const note = await createNote(title);
      await database.versionManager.createBranch(BRANCH_A);
      await database.versionManager.switchBranch(BRANCH_A);
      return { note, mainBranchId };
    };

    describe('预期分支', () => {
      it('AC#1 库切到主干之后，带甲上读出的预期分支做更新、删除、创建都整笔拒绝，什么都没写', async () => {
        const { note, mainBranchId } = await onBranchAWithNote('原值');
        const expected = await expectedBranch();
        const onA = await snapshot();
        await database.versionManager.switchBranch(mainBranchId);
        const onMain = await snapshot();

        note.title = '甲上没保存的';
        const update = await rejectionOf(database.entityManager.save(note, { expectedBranch: expected }));
        expect(update, '更新没有因预期分支不符被拒').toBeInstanceOf(StaleActiveBranchError);
        const stale = update as StaleActiveBranchError;
        expect(stale.expected).toEqual(expected);
        expect(stale.actual.branchId, '错误没写明当前分支').toBe(mainBranchId);
        expect(stale.actual.activationRevision).toBe(expected.activationRevision + 1);
        expect(note.title, '被拒之后实体上未保存的修改没了').toBe('甲上没保存的');

        const remove = await rejectionOf(database.entityManager.remove(note, { expectedBranch: expected }));
        expect(remove, '删除没有因预期分支不符被拒').toBeInstanceOf(StaleActiveBranchError);

        const fresh = database.entityManager.instantiate(ConformanceNote, { title: '甲上新建的', body: null });
        const create = await rejectionOf(database.entityManager.save(fresh, { expectedBranch: expected }));
        expect(create, '创建没有因预期分支不符被拒').toBeInstanceOf(StaleActiveBranchError);

        expect(await titleOf(note.id), '主干上的业务行被改了').toBe('原值');
        expect(await titleOf(fresh.id), '被拒的创建落在了主干上').toBeUndefined();
        expect(await snapshot(), '主干的变更日志或工作树被动过').toEqual(onMain);

        await database.versionManager.switchBranch(BRANCH_A);
        expect(await titleOf(note.id), '甲上的业务行被改了').toBe('原值');
        expect(await titleOf(fresh.id), '被拒的创建落在了甲上').toBeUndefined();
        const backOnA = await snapshot();
        expect(backOnA.entryCount, '甲的工作树条目被动过').toBe(onA.entryCount);
        expect(backOnA.workingTreeRevision, '甲的 workingTreeRevision 被动过').toBe(onA.workingTreeRevision);
      });

      it('AC#2 甲 → 乙 → 甲之后分支标识相同、激活次数不同，带原预期分支保存被拒', async () => {
        const { note } = await onBranchAWithNote('原值');
        const expected = await expectedBranch();
        await database.versionManager.createBranch(BRANCH_B);
        await database.versionManager.switchBranch(BRANCH_B);
        await database.versionManager.switchBranch(BRANCH_A);
        const before = await snapshot();

        note.title = '切回来之后保存的';
        const error = await rejectionOf(database.entityManager.save(note, { expectedBranch: expected }));
        expect(error, '只比分支标识：甲 → 乙 → 甲之后的保存没被认出').toBeInstanceOf(StaleActiveBranchError);
        const stale = error as StaleActiveBranchError;
        expect(stale.actual.branchId).toBe(BRANCH_A);
        expect(stale.expected.activationRevision).toBe(expected.activationRevision);
        expect(stale.actual.activationRevision).toBe(expected.activationRevision + 2);
        expect(await titleOf(note.id)).toBe('原值');
        expect(await snapshot()).toEqual(before);
      });

      it('AC#3 落库事务排在切换事务之前：成功、只在甲上；排在之后：拒绝、零写入；主干上都没有', async () => {
        const { mainBranchId } = await onBranchAWithNote('原值');
        const expected = await expectedBranch();
        const adapter = await localAdapter();
        const original = adapter.switchBranch;
        const before = database.entityManager.instantiate(ConformanceNote, { title: '排在切换之前', body: null });
        let saved: Promise<unknown> = Promise.resolve();
        adapter.switchBranch = async function (this: LocalAiaoRxAdapter, options: SwitchBranchOptions) {
          adapter.switchBranch = original;
          saved = database.entityManager.save(before, { expectedBranch: expected });
          await saved;
          return original.call(this, options);
        };
        await database.versionManager.switchBranch(mainBranchId);
        await expect(saved).resolves.toBe(before);

        const after = database.entityManager.instantiate(ConformanceNote, { title: '排在切换之后', body: null });
        const mainBefore = await snapshot();
        const error = await rejectionOf(database.entityManager.save(after, { expectedBranch: expected }));
        expect(error, '排在切换之后的保存没被拒').toBeInstanceOf(StaleActiveBranchError);
        expect(await snapshot(), '被拒的保存在主干上留了痕').toEqual(mainBefore);
        expect(await titleOf(before.id), '排在切换之前的保存落到了主干').toBeUndefined();
        expect(await titleOf(after.id)).toBeUndefined();

        await database.versionManager.switchBranch(BRANCH_A);
        expect(await titleOf(before.id), '排在切换之前的保存不在甲上').toBe('排在切换之前');
        expect(await titleOf(after.id), '被拒的保存落在了甲上').toBeUndefined();
        expect((await database.workingTree.status()).entryCount, '甲的工作树没有条目').toBeGreaterThan(0);
      });

      it('AC#4 主干镜像的实际导入窗口拒绝旧令牌，切回后新令牌只写到甲', async () => {
        const source = await context.createDatabase();
        const remoteNote = source.entityManager.instantiate(ConformanceNote, { title: '原值', body: null });
        await remoteNote.save();
        const base = await commitSource(source, '用于建分支的主干版本');
        const { commits } = await source.workingTree.exportCommits();
        expect(await database.workingTree.importCommits(commits, await credentialsOf(database))).toMatchObject({
          ok: true,
          headCommitId: base
        });
        const { branchId: mainBranchId } = await database.workingTree.status();
        expect(await database.workingTree.createBranchFromCommit(BRANCH_A, base)).toMatchObject({ ok: true });
        await database.versionManager.switchBranch(BRANCH_A);
        const expected = await expectedBranch();
        const note = await withTransaction(async executor => {
          const [row] = await executor.getRepository(ConformanceNote).find({ where: byId(remoteNote.id), limit: 1 });
          return row;
        });
        note.title = '我的草稿';

        remoteNote.body = '远端版本';
        await remoteNote.save();
        const importedHead = await commitSource(source, '这一次拉取的主干版本');
        const next = await source.workingTree.exportCommits({ afterCommitId: base });
        await database.versionManager.switchBranch(mainBranchId);
        const before = await snapshot();
        await expect(database.entityManager.save(note, { expectedBranch: expected })).rejects.toBeInstanceOf(
          StaleActiveBranchError
        );
        expect(await snapshot()).toEqual(before);
        expect(await database.workingTree.importCommits(next.commits, await credentialsOf(database))).toMatchObject({
          ok: true,
          headCommitId: importedHead,
          appliedCount: 1
        });
        expect(await database.workingTree.status()).toMatchObject({ clean: true, entryCount: 0 });
        expect(await rowOf(note.id)).toEqual({ title: '原值', body: '远端版本' });

        await database.versionManager.switchBranch(BRANCH_A);
        note.title = '我的草稿';
        await database.entityManager.save(note, { expectedBranch: await expectedBranch() });
        expect(await rowOf(note.id)).toEqual({ title: '我的草稿', body: null });
        await database.versionManager.switchBranch(mainBranchId);
        expect(await database.workingTree.listCommits({ limit: 1 })).toMatchObject({ headCommitId: importedHead });
        expect(await database.workingTree.status()).toMatchObject({ clean: true, entryCount: 0 });
        expect(await rowOf(note.id)).toEqual({ title: '原值', body: '远端版本' });
      });
    });

    describe('记录基线', () => {
      it('AC#5 同字段被另一个调用方先改成别的值：拒绝，列出基线值、当前值与我要写的值；库里仍是对方的值', async () => {
        const note = await createNote('X');
        const baseline = captureWorkingTreeWriteBaseline(note);
        await otherWrites(note.id, { title: 'Y1' });
        const before = await snapshot();

        note.title = 'Y2';
        const error = await rejectionOf(database.entityManager.save(note, { baselines: new Map([[note, baseline]]) }));
        expect(error, '同字段的后保存静默覆盖了先保存的').toBeInstanceOf(WorkingTreeRecordBaselineChangedError);
        const [conflict] = (error as WorkingTreeRecordBaselineChangedError).conflicts;
        expect(conflict).toMatchObject({ entity: 'ConformanceNote', entityId: note.id, reason: 'changed' });
        expect(conflict.fields).toEqual([{ field: 'title', baseline: 'X', current: 'Y1', mine: 'Y2' }]);
        expect(conflict.current).toMatchObject({ title: 'Y1' });
        expect(await titleOf(note.id)).toBe('Y1');
        expect(await snapshot(), '被拒的保存留了痕').toEqual(before);
        expect(note.title, '被拒之后实体上的输入没了').toBe('Y2');
      });

      it('AC#6 对方改的是另一个字段：成功，只写我改的字段', async () => {
        const note = await createNote('X');
        const baseline = captureWorkingTreeWriteBaseline(note);
        await otherWrites(note.id, { body: '对方写的' });

        note.title = '我写的';
        await database.entityManager.save(note, { baselines: new Map([[note, baseline]]) });
        expect(await rowOf(note.id)).toEqual({ title: '我写的', body: '对方写的' });
      });

      it('AC#6 两边把同一字段改成同一个值：不算冲突', async () => {
        const note = await createNote('X');
        const baseline = captureWorkingTreeWriteBaseline(note);
        await otherWrites(note.id, { title: '同一个值', body: '对方写的' });

        note.title = '同一个值';
        note.body = '我也改了';
        const error = await rejectionOf(database.entityManager.save(note, { baselines: new Map([[note, baseline]]) }));
        expect(error, 'body 被对方改过，应当冲突').toBeInstanceOf(WorkingTreeRecordBaselineChangedError);
        const [conflict] = (error as WorkingTreeRecordBaselineChangedError).conflicts;
        expect(
          conflict.fields.map(field => field.field),
          '改成同一个值的字段被当成了冲突'
        ).toEqual(['body']);
      });

      it('AC#7、AC#11 合并不同字段违反 CHECK：整笔拒绝，撤销仍只撤最后一次成功写入', async () => {
        const note = await createNote('标题');
        const baseline = captureWorkingTreeWriteBaseline(note);
        const history = database.versionManager.history();
        const undoCount = () => firstValueFrom(history.undoCount$);
        await expect.poll(undoCount).toBeGreaterThan(0);
        const start = await undoCount();
        await otherWrites(note.id, { body: '重复内容' });
        await expect.poll(undoCount).toBe(start + 1);
        const before = await snapshot();

        note.title = '重复内容';
        const error = await rejectionOf(database.entityManager.save(note, { baselines: new Map([[note, baseline]]) }));

        expect(error).toBeInstanceOf(AiaoRxCheckViolationError);
        expect(await rowOf(note.id)).toEqual({ title: '标题', body: '重复内容' });
        expect(note.title).toBe('重复内容');
        expect(await snapshot()).toEqual(before);
        expect(await undoCount()).toBe(start + 1);
        await history.undo();
        expect(await rowOf(note.id)).toEqual({ title: '标题', body: null });
      });

      it('AC#8 更新基线之后已被删的记录：拒绝并写明已不存在；删除基线之后被改过的记录：拒绝并列出被改的字段', async () => {
        const gone = await createNote('会被删的');
        const goneBaseline = captureWorkingTreeWriteBaseline(gone);
        const changed = await createNote('会被改的');
        const changedBaseline = captureWorkingTreeWriteBaseline(changed);
        await otherRemoves(gone.id);
        await otherWrites(changed.id, { title: '对方刚改的' });
        const before = await snapshot();

        gone.title = '我要改';
        const missing = await rejectionOf(
          database.entityManager.save(gone, { baselines: new Map([[gone, goneBaseline]]) })
        );
        expect(missing).toBeInstanceOf(WorkingTreeRecordBaselineChangedError);
        expect((missing as WorkingTreeRecordBaselineChangedError).conflicts[0]).toMatchObject({
          entityId: gone.id,
          reason: 'missing',
          current: null
        });

        const removed = await rejectionOf(
          database.entityManager.remove(changed, { baselines: new Map([[changed, changedBaseline]]) })
        );
        expect(removed, '删除静默带走了别人刚改的内容').toBeInstanceOf(WorkingTreeRecordBaselineChangedError);
        const [conflict] = (removed as WorkingTreeRecordBaselineChangedError).conflicts;
        expect(conflict).toMatchObject({ operation: 'delete', reason: 'changed' });
        expect(conflict.fields).toEqual([
          { field: 'title', baseline: '会被改的', current: '对方刚改的', mine: undefined }
        ]);
        expect(await titleOf(changed.id)).toBe('对方刚改的');
        expect(await titleOf(gone.id)).toBeUndefined();
        expect(await snapshot()).toEqual(before);
      });

      it('AC#8 基线之后没人动过：带基线的删除成功', async () => {
        const note = await createNote('没人动');
        const baseline = captureWorkingTreeWriteBaseline(note);
        await database.entityManager.remove(note, { baselines: new Map([[note, baseline]]) });
        expect(await titleOf(note.id)).toBeUndefined();
      });
    });

    describe('批量写整笔原子', () => {
      const batchOf = async () => {
        const kept = await createNote('要改的');
        const doomed = await createNote('要删的');
        const baselines = new Map([
          [kept, captureWorkingTreeWriteBaseline(kept)],
          [doomed, captureWorkingTreeWriteBaseline(doomed)]
        ]);
        const fresh = database.entityManager.instantiate(ConformanceNote, { title: '要建的', body: null });
        // 修改在「另一个调用方」写完之后才落到实例上：对方经执行器写同一个缓存实例，排在前面的本地修改会被它的写回覆盖
        const editAndBatch = () => {
          kept.title = '批里改的';
          return getEntityMutations({ needSaveEntities: [fresh, kept], needRemoveEntities: [doomed] });
        };
        return { kept, doomed, fresh, baselines, editAndBatch };
      };

      it('AC#9 批内有记录基线已变：整批拒绝，三条都没写，错误列出全部不符的条目', async () => {
        const { kept, doomed, fresh, baselines, editAndBatch } = await batchOf();
        const expected = await expectedBranch();
        await otherWrites(kept.id, { title: '对方改的' });
        await otherWrites(doomed.id, { body: '对方也改了这条' });
        const before = await snapshot();

        const error = await rejectionOf(
          database.entityManager.mutations(editAndBatch(), { expectedBranch: expected, baselines })
        );
        expect(error).toBeInstanceOf(WorkingTreeRecordBaselineChangedError);
        const conflicts = (error as WorkingTreeRecordBaselineChangedError).conflicts;
        expect(conflicts.map(conflict => [conflict.entityId, conflict.operation])).toEqual([
          [kept.id, 'update'],
          [doomed.id, 'delete']
        ]);
        expect(await titleOf(fresh.id), '整批被拒时第 1 条还是建出来了').toBeUndefined();
        expect(await titleOf(kept.id)).toBe('对方改的');
        expect(await titleOf(doomed.id), '整批被拒时第 3 条还是删掉了').toBe('要删的');
        expect(await snapshot()).toEqual(before);
      });

      it('AC#9 基线都对得上但整批预期分支不符：整批拒绝；全部符合：整批在一个事务里成功', async () => {
        const { kept, doomed, fresh, baselines, editAndBatch } = await batchOf();
        const stale = await expectedBranch();
        await database.versionManager.createBranch(BRANCH_B);
        await database.versionManager.switchBranch(BRANCH_B);
        const before = await snapshot();

        const error = await rejectionOf(
          database.entityManager.mutations(editAndBatch(), { expectedBranch: stale, baselines })
        );
        expect(error).toBeInstanceOf(StaleActiveBranchError);
        expect(await titleOf(fresh.id)).toBeUndefined();
        expect(await titleOf(doomed.id)).toBe('要删的');
        expect(await snapshot()).toEqual(before);

        await database.entityManager.mutations(editAndBatch(), { expectedBranch: await expectedBranch(), baselines });
        expect(await titleOf(fresh.id)).toBe('要建的');
        expect(await titleOf(kept.id)).toBe('批里改的');
        expect(await titleOf(doomed.id)).toBeUndefined();
        const written = await withTransaction(executor =>
          executor.getRepository(AiaoRxChange).find({
            where: { combinator: 'and', rules: [{ field: 'id', operator: '>', value: before.lastChangeId }] },
            limit: 100
          })
        );
        const transactions = new Set(written.map(change => change.transactionId));
        expect(written.length, '三条写没有都记进变更日志').toBeGreaterThanOrEqual(3);
        expect(transactions.size, '整批没有落在同一个事务里').toBe(1);
      });

      it('AC#12 批量写带前置条件：核对发出的查询数与批内行数无关', async () => {
        const countChecksFor = async (size: number): Promise<number> => {
          const notes = Array.from({ length: size }, (_, index) =>
            database.entityManager.instantiate(ConformanceNote, { title: `第 ${index} 条`, body: null })
          );
          await database.entityManager.saveMany(notes);
          const baselines = new Map(notes.map(note => [note, captureWorkingTreeWriteBaseline(note)] as const));
          for (const note of notes) note.title = `${note.title} 改`;
          const hook = database.workingTreeCaptureHook as WorkingTreeCaptureHook;
          const original = hook.assertWritePreconditions;
          let reads = 0;
          hook.assertWritePreconditions = (executor, check) =>
            original.call(
              hook,
              countingReads(executor, () => reads++),
              check
            );
          try {
            await database.entityManager.saveMany(notes, { expectedBranch: await expectedBranch(), baselines });
          } finally {
            hook.assertWritePreconditions = original;
          }
          return reads;
        };
        const small = await countChecksFor(5);
        const large = await countChecksFor(500);
        expect(small).toBeGreaterThan(0);
        expect(large, '核对的查询数随批内行数增长').toBe(small);
      });
    });

    describe('不带前置条件', () => {
      it('AC#10 不带前置条件的写不经核对：单条与批量都不调前置条件门', async () => {
        const hook = database.workingTreeCaptureHook as WorkingTreeCaptureHook;
        const original = hook.assertWritePreconditions;
        let calls = 0;
        hook.assertWritePreconditions = (executor, check) => {
          calls++;
          return original.call(hook, executor, check);
        };
        try {
          const note = await createNote('不表态');
          note.title = '不表态改的';
          await database.entityManager.save(note, {});
          await database.entityManager.saveMany([note]);
          await database.entityManager.remove(note);
        } finally {
          hook.assertWritePreconditions = original;
        }
        expect(calls, '不带前置条件的写多出了核对').toBe(0);
      });
    });
  });
};

/**
 * 包一层事务执行器：数核对期间发出的读
 *
 * @remarks
 * 只数 `getRepository(...).find/count` 与 `query`：核对的读全走这三条路。
 */
function countingReads(executor: TransactionExecutor, count: () => void): TransactionExecutor {
  return new Proxy(executor, {
    get(target, property) {
      const value = Reflect.get(target, property);
      if (property === 'query') {
        return (...args: unknown[]) => {
          count();
          return (value as (...input: unknown[]) => unknown).apply(target, args);
        };
      }
      if (property !== 'getRepository') return typeof value === 'function' ? value.bind(target) : value;
      return (EntityType: never) => {
        const repository = target.getRepository(EntityType) as unknown as Record<string, unknown>;
        return new Proxy(repository, {
          get(repo, key) {
            const member = Reflect.get(repo, key);
            if (key !== 'find' && key !== 'count') return typeof member === 'function' ? member.bind(repo) : member;
            return (...args: unknown[]) => {
              count();
              return (member as (...input: unknown[]) => unknown).apply(repo, args);
            };
          }
        });
      };
    }
  });
}
