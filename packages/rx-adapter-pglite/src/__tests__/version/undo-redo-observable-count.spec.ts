import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeAll, describe, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

describe('Undo/Redo Observable Count', () => {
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

  it('观察总数变化：创建 → undo → redo', async () => {
    const waitForCount = (target: number): Promise<void> =>
      new Promise<void>(resolve => {
        const sub = Todo.find({
          where: { combinator: 'and', rules: [] }
        }).subscribe({
          next: data => {
            if (data.length === target) {
              sub.unsubscribe();
              resolve();
            }
          }
        });
        setTimeout(() => {
          sub.unsubscribe();
          resolve();
        }, 5000);
      });

    // 初始状态
    await waitForCount(0);

    // 创建 todo
    const todo = new Todo();
    todo.title = 'Todo 1';
    todo.completed = false;
    await todo.save();
    await waitForCount(1);

    // Undo：撤销创建
    await rx.versionManager.history().undo();
    await waitForCount(0);

    // Redo：恢复创建
    await rx.versionManager.history().redo();
    await waitForCount(1);
  });
});
