import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

/**
 * 多步 redo 操作测试
 */
describe('undoDatabase/redoDatabase - 多步 redo', () => {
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

  it('undo 全部后 redo 多步恢复', async () => {
    const todoRepository = adapter.getRepository(Todo);

    // 创建 3 个 todo
    await Object.assign(new Todo(), { title: 'todo-1' }).save();
    await Object.assign(new Todo(), { title: 'todo-2' }).save();
    await Object.assign(new Todo(), { title: 'todo-3' }).save();

    let todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(3);

    // Undo 全部 3 步
    // PGlite 需要逐步调用，undo(n) 行为与 SQLite 不一致
    await rx.versionManager.history().undo();
    await rx.versionManager.history().undo();
    await rx.versionManager.history().undo();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(0);

    // Redo 2 步
    // PGlite 需要逐步调用
    await rx.versionManager.history().redo();
    await rx.versionManager.history().redo();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(2);
    expect(todos.map(t => t.title).sort()).toEqual(['todo-1', 'todo-2']);
  });
});
