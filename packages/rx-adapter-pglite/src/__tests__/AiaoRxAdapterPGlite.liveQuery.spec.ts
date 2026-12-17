import { AiaoRx, SyncType } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

describe('AiaoRxAdapterPGlite - liveQuery', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeAll(async () => {
    const db = new AiaoRx({
      context: { userId: 'userId' },
      dbName: `live-query-test-${Date.now()}`,
      entities: [Todo],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    db.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    rx = db;
    adapter = await rx.getAdapter('pglite');
    await rx.connect('pglite');
  });

  afterAll(async () => {
    await rx.disconnectAll();
  });

  it('应在数据变更时收到新的结果', async () => {
    const handle = await adapter.liveQuery<{ total: number }>(
      'SELECT count(*)::int AS total FROM "public"."todos" WHERE completed = $1',
      [false]
    );

    const initialTotal = handle.initialResults.rows[0]?.total ?? 0;

    const results: number[] = [];
    handle.subscribe(res => {
      const total = res.rows[0]?.total ?? 0;
      results.push(total);
    });

    const todoRepo = adapter.getRepository(Todo);
    const firstTodo = new Todo();
    firstTodo.title = 'live-a';
    firstTodo.completed = false;
    const secondTodo = new Todo();
    secondTodo.title = 'live-b';
    secondTodo.completed = false;
    await todoRepo.create(firstTodo);
    await todoRepo.create(secondTodo);

    // live 插件异步推送，等待一轮事件循环 + 触发器批次
    await new Promise(r => setTimeout(r, 100));

    expect(results.length).toBeGreaterThanOrEqual(1);
    const last = results[results.length - 1];
    expect(last).toBe(initialTotal + 2);

    await handle.unsubscribe();
  });
});
