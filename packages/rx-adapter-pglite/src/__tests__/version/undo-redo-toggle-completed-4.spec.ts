import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

describe('undo/redo - 来回切换 completed 状态 - Test 4', () => {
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

  it('应该在批量更新 completed 后正确 undo/redo', async () => {
    // PGlite 写入 → NOTIFY → 响应式缓存存在传播延迟，CI 高负载下更明显。
    // 轮询 count 直到收敛到目标值或超时（对齐测试 3 的稳定写法，避免固定等待时长导致的偶发失败）。
    const waitForCompletedCount = async (target: number): Promise<number> => {
      let count = -1;
      for (let i = 0; i < 40; i++) {
        count = await firstValueFrom(
          Todo.count({
            where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: true }] }
          })
        );
        if (count === target) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return count;
    };

    // 创建 5 个 todos
    const todos: Todo[] = [];
    for (let i = 0; i < 5; i++) {
      const todo = new Todo({ title: `Todo ${i}`, completed: false });
      todos.push(todo);
    }
    await rx.entityManager.saveMany(todos);

    // TODO: PGlite 的批量 UPDATE 触发器有 bug（WHERE id = ANY($1) 不触发 FOR EACH ROW）
    // 临时用循环方式代替
    for (const todo of todos) {
      todo.completed = true;
      await todo.save();
    }

    // 验证所有都完成了
    expect(await waitForCompletedCount(5)).toBe(5);

    // Undo 5 步
    for (let i = 0; i < 5; i++) {
      await rx.versionManager.history().undo();
    }
    expect(await waitForCompletedCount(0)).toBe(0);

    // Redo 5 步
    for (let i = 0; i < 5; i++) {
      await rx.versionManager.history().redo();
    }
    expect(await waitForCompletedCount(5)).toBe(5);

    // 再次 Undo 5 步
    for (let i = 0; i < 5; i++) {
      await rx.versionManager.history().undo();
    }
    expect(await waitForCompletedCount(0)).toBe(0);
  });
});
