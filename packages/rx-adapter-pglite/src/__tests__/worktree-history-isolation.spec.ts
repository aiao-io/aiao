import { AiaoRx, AiaoRxBranch, SyncType, WorktreeTableSet } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

describe('换挂检出位时的历史隔离', () => {
  const tableSet = WorktreeTableSet.of('wt_history', [Todo]);
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;
  let todo: Todo;

  const titleOf = async (schema: string) =>
    (await adapter.internalQuery<{ title: string }>(`SELECT "title" FROM "${schema}"."todos"`)).rows[0].title;

  const todoOfCurrentCheckout = async () =>
    (await firstValueFrom(
      rx.entityManager.getRepository(Todo).findOne({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: todo.id }] }
      })
    ))!;

  beforeEach(async () => {
    rx = new AiaoRx({
      dbName: `worktree-history-${Date.now()}`,
      entities: [Todo],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    rx.use(aiaoRxPluginHistory);
    await rx.connect('pglite');
    adapter = await rx.getAdapter('pglite');
    todo = new Todo({ title: 'a' });
    await todo.save();
    await rx.versionManager.createBranch('held');
    await adapter.transaction(async executor => {
      const repo = executor.getRepository(AiaoRxBranch);
      const [held] = await repo.find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: 'held' }] }
      });
      await repo.update(held, { activeKey: tableSet.holderKey });
      await adapter.createWorktreeTableSet(executor, tableSet, {
        branchId: 'held',
        actions: { inserts: new Map(), updates: new Map(), deletes: new Map() }
      });
    }, false);
  });

  afterEach(async () => {
    await rx.disconnectAll();
  });

  it('换挂后不把主检出位的 redo 重放到影子表，也不改主分支的撤销标记', async () => {
    todo.title = 'b';
    await todo.save();
    const history = rx.versionManager.history();
    await history.undo();
    expect(await firstValueFrom(history.redoCount$)).toBe(1);
    await rx.mountWorktreeTableSet(tableSet);
    await history.redo();
    expect(await titleOf('public')).toBe('a');
    expect(await titleOf('public$wt_history')).toBe('a');
    const reverted = await adapter.internalQuery<{ revertChangeId: number | null }>(
      `SELECT "revertChangeId" FROM "rx"."rx_change" WHERE "branchId" = 'main' AND "type" = 'UPDATE'`
    );
    expect(reverted.rows[0].revertChangeId).not.toBeNull();
    expect(await firstValueFrom(history.redoCount$)).toBe(0);
  });

  it('换挂后 undo 视图重查新分支的继承屏障，挂回后恢复主分支屏障', async () => {
    await rx.mountWorktreeTableSet(tableSet);
    const shadowTodo = await todoOfCurrentCheckout();
    shadowTodo.title = 'shadow-edit';
    await shadowTodo.save();
    await rx.mountWorktreeTableSet(WorktreeTableSet.MAIN);
    const mainTodo = await todoOfCurrentCheckout();
    mainTodo.title = 'main-edit';
    await mainTodo.save();
    await rx.versionManager.createBranch('sibling');
    const history = rx.versionManager.history();
    await expect.poll(async () => (await firstValueFrom(history.undoBarrier$))?.branchIds).toContain('sibling');
    await rx.mountWorktreeTableSet(tableSet);
    await expect.poll(async () => (await firstValueFrom(history.histories$))[0]?.changes[0]?.branchId).toBe('held');
    await expect.poll(() => firstValueFrom(history.undoCount$)).toBe(1);
    expect(await firstValueFrom(history.undoBarrier$)).toBeNull();
    await rx.mountWorktreeTableSet(WorktreeTableSet.MAIN);
    await expect.poll(async () => (await firstValueFrom(history.undoBarrier$))?.branchIds).toContain('sibling');
  });

  it('撤销事务提交后、内存入栈前换挂，不把旧分支的重做项补进新分支', async () => {
    todo.title = 'b';
    await todo.save();
    const history = rx.versionManager.history();
    const switchBranch = adapter.switchBranch.bind(adapter);
    vi.spyOn(adapter, 'switchBranch').mockImplementationOnce(async options => {
      await switchBranch(options);
      await rx.mountWorktreeTableSet(tableSet);
      await expect.poll(async () => (await firstValueFrom(history.histories$)).length).toBe(0);
    });
    await history.undo();
    expect(await titleOf('public')).toBe('a');
    expect(await titleOf('public$wt_history')).toBe('a');
    expect(await firstValueFrom(history.redoCount$)).toBe(0);
  });
});
