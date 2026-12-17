import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

/**
 * 撤销单步操作的测试
 */
describe('undoDatabase/redoDatabase - 撤销一步', () => {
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

  it('多次操作中只撤销最后一次', async () => {
    const todoRepository = adapter.getRepository(Todo);

    await Object.assign(new Todo(), { title: 'todo-1' }).save();
    await Object.assign(new Todo(), { title: 'todo-2' }).save();
    await Object.assign(new Todo(), { title: 'todo-3' }).save();

    let todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(3);

    // PGlite 使用 undo() 而非 undo(1)
    await rx.versionManager.history().undo();

    todos = await todoRepository.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(2);
    expect(todos.map(t => t.title).sort()).toEqual(['todo-1', 'todo-2']);
  });
});
