/**
 * @fileoverview `workingTreeSwitchWindowConformanceSuite` —— 切分支窗口一致性套件。
 *
 * @remarks
 * 问的只有一件事：**`versionManager.switchBranch()` 算完增量之后、切换事务开始之前落进来的一次普通写入，
 * 既不丢、也不串到目标分支上**。`switchBranch()` 在事务外按变更日志算好「从来源分支到目标分支要落的增删改」，
 * 再交给 `adapter.switchBranch()` 在一笔事务里套用；两步之间库并不独占。写入此时仍记在来源分支上（变更日志与
 * 工作树条目都对），但算好的增量没有它：
 *
 * - 来源分支上没改过的行，增量里没有它的撤销，写入的值留在目标分支的投影上——目标分支「看见」一条不属于它、
 *   工作树里也没有的修改；
 * - 来源分支上改过的行，增量按旧的前像把它撤回，切回来源分支时这次写入不见了。
 *
 * 浏览器里这段窗口由在途保存踩中：Admin 的阶段 0 技术验证（V4）里，整段落在 `switchBranch()` 进行中的保存平台报成功，
 * 106 次里 36 次既不在主干也不在分支上。这里把窗口钉成确定的时序：替换一次 `adapter.switchBranch()`，先跑完写入再转交。
 *
 * **与提交侧套件共用调用点的库**（注册 {@link ConformanceNote}、装历史与工作树插件、已启用），但要写这个实体，所以单列一个套件，
 * 不改提交侧套件「一次都不写它」的前提。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { AiaoRx, LocalAiaoRxAdapter, SwitchBranchOptions, TransactionExecutor } from '@aiao/rx';
import { AiaoRxBranch } from '@aiao/rx';
import { BranchSwitchInterruptedError, MAX_SWITCH_ACTION_ATTEMPTS } from '@aiao/rx-plugin-history';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';

import { ConformanceNote } from './conformance-entities.js';
import type { WorkingTreeConformanceSuiteContext } from './suite-context.js';

/** 本套件开出的分支 */
const WINDOW_BRANCH_ID = 'conformance-switch-window';

const byId = (id: string) => ({
  combinator: 'and' as const,
  rules: [{ field: 'id', operator: '=' as const, value: id }]
});

/**
 * 切分支窗口一致性套件
 *
 * @param context - 调用点：后端名与建库工厂（与提交侧套件同一个）
 */
export const workingTreeSwitchWindowConformanceSuite = (context: WorkingTreeConformanceSuiteContext): void => {
  describe(`[${context.name}] 切换事务开始之前落进来的写入`, () => {
    let database: AiaoRx;

    beforeEach(async () => {
      database = await context.createDatabase();
    });

    const localAdapter = (): Promise<LocalAiaoRxAdapter> => firstValueFrom(database.localAdapter$);

    const withTransaction = async <T>(run: (executor: TransactionExecutor) => Promise<T>): Promise<T> =>
      (await localAdapter()).transaction(async executor => run(executor));

    const activeBranchId = (): Promise<string> =>
      withTransaction(async executor => {
        const branches = await executor.getRepository(AiaoRxBranch).find({ where: { combinator: 'and', rules: [] } });
        const active = branches.find(branch => branch.activated);
        if (!active) throw new Error('这个库没有激活分支');
        return active.id;
      });

    const titleOf = (id: string): Promise<string | undefined> =>
      withTransaction(async executor => {
        const [row] = await executor.getRepository(ConformanceNote).find({ where: byId(id), limit: 1 });
        return row?.title;
      });

    const rename = (id: string, title: string): Promise<void> =>
      withTransaction(async executor => {
        const repository = executor.getRepository(ConformanceNote);
        const [row] = await repository.find({ where: byId(id), limit: 1 });
        await repository.update(row, { title });
      });

    /**
     * 让下一次 `adapter.switchBranch()` 先跑完 `write` 再转交：写入落在 `VersionManager` 算完增量之后、切换事务开始之前。
     * 替换 `times` 次（缺省一次），最后一次转交前复原。
     */
    const writeBeforeNextSwitchTransaction = async (write: () => Promise<void>, times = 1): Promise<void> => {
      const adapter = await localAdapter();
      const original = adapter.switchBranch;
      let left = times;
      adapter.switchBranch = async function (this: LocalAiaoRxAdapter, options: SwitchBranchOptions) {
        left--;
        if (left === 0) adapter.switchBranch = original;
        await write();
        return original.call(this, options);
      };
    };

    /** 在当前分支上建一条笔记，从这里开出 {@link WINDOW_BRANCH_ID} 并切过去；返回笔记 id 与原分支 id。 */
    const branchOffWithNote = async (title: string) => {
      const sourceBranchId = await activeBranchId();
      // 经本库的实体管理器造实例：调用点可能同时开着几个注册了同一实体的库，裸 `new` 分不清归哪一个
      const note = database.entityManager.instantiate(ConformanceNote, { title, body: null });
      await withTransaction(executor => executor.getRepository(ConformanceNote).create(note));
      await database.versionManager.createBranch(WINDOW_BRANCH_ID);
      await database.versionManager.switchBranch(WINDOW_BRANCH_ID);
      return { noteId: note.id, sourceBranchId };
    };

    it('这条分支上没改过的行：窗口里的写入留在这条分支上，切过去的目标分支读不到它', async () => {
      const { noteId, sourceBranchId } = await branchOffWithNote('原值');
      const targetEntries = await entryCountOn(database, sourceBranchId);

      await writeBeforeNextSwitchTransaction(() => rename(noteId, '窗口里写的'));
      await database.versionManager.switchBranch(sourceBranchId);
      expect(await titleOf(noteId), '窗口里的写入串到了目标分支的投影上').toBe('原值');
      expect((await database.workingTree.status()).entryCount, '目标分支的工作树多出了条目').toBe(targetEntries);

      await database.versionManager.switchBranch(WINDOW_BRANCH_ID);
      expect(await titleOf(noteId), '窗口里的写入没有留在发起时所在的分支上').toBe('窗口里写的');
    });

    it('这条分支上改过的行：窗口里的写入不丢，切回来读到的是它', async () => {
      const { noteId, sourceBranchId } = await branchOffWithNote('原值');
      await rename(noteId, '分支上改的');

      await writeBeforeNextSwitchTransaction(() => rename(noteId, '窗口里写的'));
      await database.versionManager.switchBranch(sourceBranchId);
      expect(await titleOf(noteId), '目标分支的投影不是它自己的值').toBe('原值');

      await database.versionManager.switchBranch(WINDOW_BRANCH_ID);
      expect(await titleOf(noteId), '窗口里的写入丢了').toBe('窗口里写的');
    });

    it('窗口里删掉一行：这条分支上没有它了，切过去的目标分支上它还在', async () => {
      const { noteId, sourceBranchId } = await branchOffWithNote('原值');

      await writeBeforeNextSwitchTransaction(() =>
        withTransaction(async executor => {
          const repository = executor.getRepository(ConformanceNote);
          const [row] = await repository.find({ where: byId(noteId), limit: 1 });
          await repository.remove(row);
        })
      );
      await database.versionManager.switchBranch(sourceBranchId);
      expect(await titleOf(noteId), '窗口里的删除串到了目标分支上').toBe('原值');

      await database.versionManager.switchBranch(WINDOW_BRANCH_ID);
      expect(await titleOf(noteId), '窗口里的删除没有留在发起时所在的分支上').toBeUndefined();
    });

    it('切换时实体上还有未保存的修改：切换后修改还在，保存落在切换后的分支上', async () => {
      const { noteId, sourceBranchId } = await branchOffWithNote('原值');
      // 让切换真的改写这一行：切换后派发的事件才会落到手里这个实体上
      await rename(noteId, '分支上改的');
      const note = await firstValueFrom(database.entityManager.getRepository(ConformanceNote).get(noteId));
      note.title = '还没保存的';

      await database.versionManager.switchBranch(sourceBranchId);
      expect(note.title, '切换把实体上未保存的修改盖掉了').toBe('还没保存的');
      await database.entityManager.saveMany([note]);
      expect(await titleOf(noteId), '保存没有落在切换后的分支上').toBe('还没保存的');

      await database.versionManager.switchBranch(WINDOW_BRANCH_ID);
      expect(await titleOf(noteId), '保存改到了切换前的分支').toBe('分支上改的');
    });

    it('每一笔切换事务之前都有写入落进来：重来到上限后拒绝切换，分支不动，写入一条不少', async () => {
      const { sourceBranchId } = await branchOffWithNote('原值');
      // 每次都新建一条：目标分支要删掉的行随之多一条，事务外算好的增量每次都对不上
      const created: string[] = [];
      await writeBeforeNextSwitchTransaction(async () => {
        const note = database.entityManager.instantiate(ConformanceNote, {
          title: `窗口里建的 ${created.length + 1}`,
          body: null
        });
        await withTransaction(executor => executor.getRepository(ConformanceNote).create(note));
        created.push(note.id);
      }, MAX_SWITCH_ACTION_ATTEMPTS);

      const refused = await database.versionManager.switchBranch(sourceBranchId).then(
        () => undefined,
        (error: unknown) => error
      );
      expect(refused, '一直有写入落进来时切换照样完成了').toBeInstanceOf(BranchSwitchInterruptedError);
      expect(created, '没有按上限重来').toHaveLength(MAX_SWITCH_ACTION_ATTEMPTS);
      expect(await activeBranchId(), '被拒的切换动了激活分支').toBe(WINDOW_BRANCH_ID);
      const onWindow = await Promise.all(created.map(id => titleOf(id)));
      expect(
        onWindow.every(title => title !== undefined),
        '窗口里建的记录不在发起时所在的分支上'
      ).toBe(true);

      await database.versionManager.switchBranch(sourceBranchId);
      const onSource = await Promise.all(created.map(id => titleOf(id)));
      expect(
        onSource.filter(title => title !== undefined),
        '窗口里建的记录串到了目标分支上'
      ).toEqual([]);
    });
  });
};

/** 某条分支的工作树条目数：切过去读 `status()` 再切回来。 */
async function entryCountOn(database: AiaoRx, branchId: string): Promise<number> {
  const back = (await database.workingTree.status()).branchId;
  await database.versionManager.switchBranch(branchId);
  const { entryCount } = await database.workingTree.status();
  await database.versionManager.switchBranch(back);
  return entryCount;
}
