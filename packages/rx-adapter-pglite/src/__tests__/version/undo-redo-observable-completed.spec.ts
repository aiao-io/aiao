import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

describe('undo/redo - Observable 观察 completed 状态', () => {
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

  it('观察 completed 状态变化：创建 → 标记完成 → undo', async () => {
    // 先创建一个已完成的todo(在订阅前) - 确保查询有匹配数据
    const initialTodo = new Todo();
    initialTodo.title = 'Todo 1';
    initialTodo.completed = true;
    await initialTodo.save();

    let index = 0;
    const actions = [
      {
        completedCount: 1, // 初始状态:1个完成
        run: async () => {
          // Undo:撤销标记完成
          await rx.versionManager.history().undo();
        }
      },
      {
        completedCount: 0 // Undo后:0个完成
      }
    ];

    return new Promise<void>((resolve, reject) => {
      const sub = Todo.findAll({
        where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: true }] }
      }).subscribe({
        next: data => {
          try {
            const action = actions[index];
            expect(data.length).toBe(action.completedCount);

            if (action.run) {
              action.run().catch(reject);
            }

            index++;
            if (index >= actions.length) {
              sub.unsubscribe();
              setTimeout(resolve, 50);
            }
          } catch (error) {
            sub.unsubscribe();
            reject(error);
          }
        },
        error: err => {
          sub.unsubscribe();
          reject(err);
        }
      });
    });
  });
});
