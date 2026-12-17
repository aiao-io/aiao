import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { generateDbName } from '../test-utils.js';

/**
 * 混合 CRUD 操作的 undo/redo 测试
 */
describe('undoDatabase/redoDatabase - 混合 CRUD', () => {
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

  it('create → update → delete → undo all → redo all', async () => {
    const todoRepository = adapter.getRepository(Todo);
    const history = rx.versionManager.history();

    // 1. 创建。
    const todo = new Todo();
    todo.title = 'original';
    await todo.save();

    let todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(1);
    expect(todos[0].title).toBe('original');

    // 2. 更新。
    todo.title = 'updated';
    await todo.save();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos[0].title).toBe('updated');

    // 3. 删除。
    await todo.remove();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(0);

    // 撤销删除。
    await history.undo();
    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(1);
    expect(todos[0].title).toBe('updated');

    // 撤销更新。
    await history.undo();
    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(1);
    expect(todos[0].title).toBe('original');

    // 撤销创建。
    await history.undo();
    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(0);

    // 重做创建。
    await history.redo();
    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(1);
    expect(todos[0].title).toBe('original');

    // 重做更新。
    await history.redo();
    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos[0].title).toBe('updated');

    // 重做删除。
    await history.redo();
    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(0);
  });
});
