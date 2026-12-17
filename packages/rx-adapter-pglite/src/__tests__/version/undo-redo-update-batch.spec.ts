import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { generateDbName } from '../test-utils.js';

/**
 * 批量 UPDATE 操作的 undo/redo 测试
 */
describe('undoDatabase/redoDatabase - 批量 UPDATE', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeAll(async () => {
    const db = new AiaoRx({
      dbName: generateDbName(),
      entities: [Todo],
      sync: {
        local: { adapter: 'pglite' },
        type: SyncType.None
      }
    });
    db.adapter(
      'pglite',
      db =>
        new AiaoRxAdapterPGlite(db, {
          store: 'memory'
        })
    );
    rx = db;
    adapter = await rx.getAdapter('pglite');
    rx.use(aiaoRxPluginHistory);
    await rx.connect('pglite');
  });

  afterAll(async () => {
    if (rx) {
      await rx.disconnectAll();
    }
  });

  it('批量 update → undo → redo', async () => {
    const todoRepository = adapter.getRepository(Todo);
    const history = rx.versionManager.history();

    // 创建 3 个数据
    const todos = await Promise.all([
      Object.assign(new Todo(), { title: 'todo-1' }).save(),
      Object.assign(new Todo(), { title: 'todo-2' }).save(),
      Object.assign(new Todo(), { title: 'todo-3' }).save()
    ]);

    // 批量更新
    await Promise.all(
      todos.map((todo, i) => {
        todo.title = `updated-${i + 1}`;
        return todo.save();
      })
    );

    let savedTodos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(savedTodos.length).toBe(3);
    expect(savedTodos.map(t => t.title).sort()).toEqual(['updated-1', 'updated-2', 'updated-3']);

    // Undo 3 个 update（逐个撤销）
    await history.undo();
    await history.undo();
    await history.undo();

    savedTodos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(savedTodos.length).toBe(3);
    expect(savedTodos.map(t => t.title).sort()).toEqual(['todo-1', 'todo-2', 'todo-3']);

    // Redo 3 个 update（逐个重做）
    await history.redo();
    await history.redo();
    await history.redo();

    savedTodos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(savedTodos.length).toBe(3);
    expect(savedTodos.map(t => t.title).sort()).toEqual(['updated-1', 'updated-2', 'updated-3']);
  });
});
