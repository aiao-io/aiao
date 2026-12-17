/**
 * 简化的 undo 测试
 */
import { AiaoRx, AiaoRxChange, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { generateDbName } from '../test-utils.js';

describe('simple undo test', () => {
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
    db.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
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

  it('should undo a single todo creation', async () => {
    const todo = new Todo();
    todo.title = 'test-undo';
    await todo.save();

    const todoRepo = adapter.getRepository(Todo);
    let todos = await todoRepo.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(1);

    const changeRepo = adapter.getRepository(AiaoRxChange);
    const changes = await changeRepo.find({ where: { combinator: 'and', rules: [] } });
    expect(changes.length).toBe(1);

    await rx.versionManager.history().undo();

    todos = await todoRepo.find({ where: { combinator: 'and', rules: [] } });
    expect(todos.length).toBe(0);
  });
});
