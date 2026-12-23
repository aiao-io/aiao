import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { Board, BoardLabel, Column, Task, TaskLabel } from '@aiao/rx-plugin-board';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LAST_BOARD_KEY, useBoard, type UseBoardReturn } from '../use-board.js';
import { SETTLE_MS } from './settle.js';

/**
 * useBoard 桥接（US-539 阶段 A 的领域数据半边）：真实 PGlite + 历史插件。
 * 三端视图与交互在各自 demo 的 e2e 验收；本套用例钉住 signal 桥接、
 * 切板过滤、动作透传与恢复中门禁。
 */
describe('useBoard（Angular 桥接）', () => {
  let rx: AiaoRx;
  let board: UseBoardReturn;

  const waitFor = async (probe: () => boolean, label: string, timeoutMs = SETTLE_MS): Promise<void> => {
    const start = Date.now();
    while (!probe()) {
      if (Date.now() - start > timeoutMs) throw new Error(`等待超时：${label}`);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };

  beforeEach(async () => {
    rx = new AiaoRx({
      dbName: `board-ng-${Math.random().toString(36).slice(2)}`,
      entities: [Board, Column, Task, BoardLabel, TaskLabel],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None },
      // happy-dom 无 BroadcastChannel；多页面网关语义归 demo e2e 验收
      multiInstance: false
    });
    rx.use(aiaoRxPluginHistory);
    rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    await rx.connect('pglite');
    board = TestBed.runInInjectionContext(() =>
      useBoard(rx, {
        storage: { get: () => null, set: () => undefined }
      })
    );
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rx.disconnectAll();
  });

  it('删除当前板重新选中有效板，清空后重建仍自动打开', async () => {
    const first = await board.actions.createBoard({ title: '旧板' });
    await waitFor(() => board.currentBoardId() === first.id, '选中旧板');
    const second = await board.actions.createBoard({ title: '保留板' });
    await waitFor(() => board.boards().length === 2, '两块板');
    expect(board.currentBoardId()).toBe(first.id);
    const firstPlan = await board.actions.planBoardDelete(first.id);
    await board.actions.executeDelete(firstPlan);
    await waitFor(() => board.currentBoardId() === second.id, '选中剩余板');
    const secondPlan = await board.actions.planBoardDelete(second.id);
    await board.actions.executeDelete(secondPlan);
    await waitFor(() => board.boards().length === 0, '清空看板');
    expect(board.currentBoardId()).toBeNull();
    const next = await board.actions.createBoard({ title: '新板' });
    await waitFor(() => board.currentBoardId() === next.id, '选中新板');
  });

  it('空库建板 → 进入第一块板；建列建任务后数据 signal 就位', async () => {
    const created = await board.actions.createBoard({ title: '发布计划' });
    await waitFor(() => board.currentBoard()?.id === created.id, '进入第一块板');
    expect(board.boards().map(b => b.title)).toEqual(['发布计划']);

    const c1 = await board.actions.createColumn({ title: 'To do' });
    const c2 = await board.actions.createColumn({ title: 'Done' });
    await board.actions.createTask({ columnId: c1.id, title: '任务 1' });
    await board.actions.createTask({ columnId: c1.id, title: '任务 2' });
    await board.actions.createTask({ columnId: c2.id, title: '任务 3' });

    await waitFor(() => board.columns().length === 2, '列数据');
    await waitFor(() => board.tasks().length === 3, '任务数据');
    expect(board.columns().map(column => column.title)).toEqual(['To do', 'Done']);
    expect(board.tasks().every(task => task.title.startsWith('任务'))).toBe(true);
    expect(board.tasks().filter(task => task.columnId === c1.id)).toHaveLength(2);
    expect(board.tasks().filter(task => task.columnId === c2.id)).toHaveLength(1);
  });

  it('切板只显示所选板的数据，且本地记录被写入', async () => {
    const b1 = await board.actions.createBoard({ title: '板 1' });
    await waitFor(() => board.currentBoard()?.id === b1.id, '进入板 1');
    const c1 = await board.actions.createColumn({ title: 'C1' });
    await board.actions.createTask({ columnId: c1.id, title: '板 1 任务' });

    const b2 = await board.actions.createBoard({ title: '板 2' });
    board.selectBoard(b2.id);
    await waitFor(() => board.currentBoard()?.id === b2.id, '切到板 2');
    await waitFor(() => board.columns().length === 0 && board.tasks().length === 0, '板 2 空数据');

    board.selectBoard(b1.id);
    await waitFor(() => board.tasks().length === 1, '切回板 1');
    expect(board.tasks()[0].title).toBe('板 1 任务');
  });

  it('标签与任务标签求交；改名改色反映到卡片数据', async () => {
    const b1 = await board.actions.createBoard({ title: '板' });
    await waitFor(() => board.currentBoard()?.id === b1.id, '进入板');
    const c1 = await board.actions.createColumn({ title: 'C1' });
    const task = await board.actions.createTask({ columnId: c1.id, title: '任务' });
    const label = await board.actions.createLabel({ name: '核心', color: '#e11d48' });
    const secondary = await board.actions.createLabel({ name: '次要', color: '#2563eb' });
    const snapshot = await board.actions.openSnapshot(task.id);
    await board.actions.saveTaskDraft(task.id, snapshot, {
      title: snapshot.title,
      description: snapshot.description ?? '',
      dueDate: snapshot.dueDate,
      labelIds: [secondary.id, label.id]
    });

    await waitFor(() => (board.taskLabels().get(task.id) ?? []).length === 2, '任务标签');
    expect(
      board
        .taskLabels()
        .get(task.id)
        ?.map(item => item.name)
    ).toEqual(['核心', '次要']);

    await board.actions.renameLabel(label.id, '核心功能');
    await waitFor(() => board.taskLabels().get(task.id)?.[0].name === '核心功能', '改名反映');
  });

  it('恢复中门禁：动作拒绝且数据流不变', async () => {
    const b1 = await board.actions.createBoard({ title: '板' });
    await waitFor(() => board.currentBoard()?.id === b1.id, '进入板');
    const c1 = await board.actions.createColumn({ title: 'C1' });

    board.setRestoring(true);
    expect(board.restoring()).toBe(true);
    await expect(board.actions.createTask({ columnId: c1.id, title: 'x' })).rejects.toMatchObject({
      code: 'restore_in_progress'
    });
    await expect(board.actions.createColumn({ title: 'C2' })).rejects.toMatchObject({ code: 'restore_in_progress' });

    board.setRestoring(false);
    const created = await board.actions.createTask({ columnId: c1.id, title: '恢复后可写' });
    expect(created.title).toBe('恢复后可写');
  });

  it('一次保存一个事务：undo 计数递增，undo 后整体回退', async () => {
    const b1 = await board.actions.createBoard({ title: '板' });
    await waitFor(() => board.currentBoard()?.id === b1.id, '进入板');
    const c1 = await board.actions.createColumn({ title: 'C1' });
    const task = await board.actions.createTask({ columnId: c1.id, title: '任务' });
    const snapshot = await board.actions.openSnapshot(task.id);
    await board.actions.saveTaskDraft(task.id, snapshot, {
      title: '改',
      description: snapshot.description ?? '',
      dueDate: '2026-12-31',
      labelIds: snapshot.labelIds
    });
    await waitFor(() => board.undoCount() >= 1, 'undo 计数');

    await board.actions.undo();
    await waitFor(() => board.tasks().find(t => t.id === task.id)?.title === '任务', 'undo 回退');
  });

  it('默认存储使用浏览器 Storage 方法，重建绑定保留选板', async () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value)
    });
    const first = await board.actions.createBoard({ title: '第一块' });
    const second = await board.actions.createBoard({ title: '第二块' });
    const mounted = TestBed.runInInjectionContext(() => useBoard(rx));
    // 两次各起一套新的活查询，coverage 并发下冷启动慢：等待预算用统一的收敛上限
    await waitFor(() => mounted.currentBoardId() === first.id, '首次选板');
    mounted.selectBoard(second.id);
    expect(values.get(LAST_BOARD_KEY)).toBe(second.id);
    const reopened = TestBed.runInInjectionContext(() => useBoard(rx));
    await waitFor(() => reopened.currentBoardId() === second.id, '重建绑定保留选板');
    expect(reopened.currentBoardId()).toBe(second.id);
  });

  it('记下的板在首个快照里还没有时先落到第一块，它出现后换过去；用户自己选过就不再换', async () => {
    let last: string | null = 'not-yet-created';
    const storage = { get: () => last, set: (_key: string, value: string) => void (last = value) };
    const first = await board.actions.createBoard({ title: '第一块' });
    const bound = TestBed.runInInjectionContext(() => useBoard(rx, { storage }));
    await waitFor(() => bound.currentBoardId() === first.id, '先落到第一块');
    const remembered = await board.actions.createBoard({ title: '记下的板' });
    last = remembered.id;
    await board.actions.createBoard({ title: '再一块' });
    await waitFor(() => bound.currentBoardId() === remembered.id, '记下的板出现后换过去');

    bound.selectBoard(first.id);
    const other = await board.actions.createBoard({ title: '别处记下的' });
    last = other.id;
    await board.actions.createBoard({ title: '又一块' });
    await waitFor(() => bound.boards().length === 5, '五块板');
    expect(bound.currentBoardId()).toBe(first.id);
  });

  it('恢复中撤销重做均拒绝，退出恢复后历史仍完整', async () => {
    const created = await board.actions.createBoard({ title: '板' });
    await waitFor(() => board.currentBoardId() === created.id, '选板');
    board.setRestoring(true);
    await expect(board.actions.undo()).rejects.toMatchObject({ code: 'restore_in_progress' });
    await expect(board.actions.redo()).rejects.toMatchObject({ code: 'restore_in_progress' });
    board.setRestoring(false);
    expect(board.boards().map(item => item.id)).toContain(created.id);
    await board.actions.undo();
    await board.actions.redo();
    await waitFor(() => board.boards().some(item => item.id === created.id), '历史恢复');
  });

  it('本列排序经绑定动作执行并发布写入事件', async () => {
    const b1 = await board.actions.createBoard({ title: '板' });
    await waitFor(() => board.currentBoard()?.id === b1.id, '进入板');
    const c1 = await board.actions.createColumn({ title: 'C1' });
    await board.actions.createTask({ columnId: c1.id, title: 'c' });
    await board.actions.createTask({ columnId: c1.id, title: 'a' });
    await board.actions.createTask({ columnId: c1.id, title: 'b' });

    const result = await board.actions.sortColumn(c1.id, 'title');
    expect(result.written).toBe(true);
    await waitFor(
      () =>
        board
          .tasks()
          .map(t => t.title)
          .join(',') === 'a,b,c',
      '排序生效'
    );
    await waitFor(() => board.writeEvent()?.kind === 'sort-committed', '写入事件');
  });

  it('读取失败（AC#13）：刷新失败可判别且保留已显示的数据；重试重建订阅后回到原板', async () => {
    const created = await board.actions.createBoard({ title: '读失败板' });
    await waitFor(() => board.currentBoard()?.id === created.id, '进入板');
    const column = await board.actions.createColumn({ title: '待办' });
    await waitFor(() => board.columns().length === 1 && !board.loading(), '列就绪');

    // 已显示中的刷新失败：活查询先给出数据再报错
    const live = new Subject<Column[]>();
    const failing = vi.spyOn(rx.entityManager.getRepository(Column), 'findAll').mockReturnValueOnce(live);
    board.retryReads();
    live.next([column]);
    await waitFor(() => board.columns().length === 1 && !board.loading(), '刷新出数据');
    live.error(new Error('磁盘读取失败'));
    await waitFor(() => board.readError() === '磁盘读取失败', '读失败');
    expect(board.loading()).toBe(false);
    expect(board.columns().map(item => item.title)).toEqual(['待办']);
    failing.mockRestore();

    board.retryReads();
    expect(board.readError()).toBeNull();
    await waitFor(() => !board.loading() && board.columns().length === 1, '重试读回');
    expect(board.currentBoard()?.id).toBe(created.id);
  });
});
