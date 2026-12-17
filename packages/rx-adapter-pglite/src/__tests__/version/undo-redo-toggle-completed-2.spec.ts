import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

describe('undo/redo - 来回切换 completed 状态 - Test 2', () => {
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
    adapter = await db.getAdapter('pglite');
    db.use(aiaoRxPluginHistory);
    await db.connect('pglite');
  });

  afterEach(async () => {
    await cleanup_db(adapter);
  });

  afterAll(async () => {
    if (rx) await rx.disconnectAll();
  });

  it('completed 状态变化 → undo → redo', async () => {
    const todoRepository = adapter.getRepository(Todo);

    // 创建初始 todo
    const todo = new Todo();
    todo.title = 'Observable Test Todo';
    todo.completed = false;
    await todo.save();

    // 验证初始状态
    let todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos[0].completed).toBe(false);

    // 标记为完成
    todo.completed = true;
    await todo.save();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos[0].completed).toBe(true);

    // 标记为未完成
    todo.completed = false;
    await todo.save();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos[0].completed).toBe(false);

    // Undo: 恢复到 true
    await rx.versionManager.history().undo();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos[0].completed).toBe(true);

    // Undo: 恢复到 false
    await rx.versionManager.history().undo();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos[0].completed).toBe(false);

    // Redo: 重做到 true
    await rx.versionManager.history().redo();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos[0].completed).toBe(true);
  });
});
