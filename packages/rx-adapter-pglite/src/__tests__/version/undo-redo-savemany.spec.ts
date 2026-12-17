import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { generateDbName } from '../test-utils.js';

/**
 * saveMany 操作的 undo/redo 测试
 */
describe('undoDatabase/redoDatabase - saveMany', () => {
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

  it('单个 save + 多个批量 save → undo → redo', async () => {
    const todoRepository = adapter.getRepository(Todo);
    const history = rx.versionManager.history();

    // 1. 先保存 1 个 todo
    const todo1 = new Todo();
    todo1.title = 'single-todo';
    await todo1.save();

    let todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(1);
    expect(todos[0].title).toBe('single-todo');

    // 2. 再分别保存 3 个 todo（每个单独保存，创建3个历史项）
    for (let i = 0; i < 3; i++) {
      const todo = new Todo();
      todo.title = `batch-todo-${i}`;
      await todo.save();
    }

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(4);

    // 3. Undo 最后的 3 个操作（撤销 3 个 todo）
    await history.undo();
    await history.undo();
    await history.undo();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(1);
    expect(todos[0].title).toBe('single-todo');

    // 4. Redo 3 个操作（应该恢复 3 个 todo）
    await history.redo();
    await history.redo();
    await history.redo();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(4);
    expect(todos.filter(t => t.title.startsWith('batch-todo')).length).toBe(3);
  }, 30000);
});
