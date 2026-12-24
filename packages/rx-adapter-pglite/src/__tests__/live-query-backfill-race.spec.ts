import { AiaoRx, SyncType } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom, type Subscription } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

/**
 * 查询回填与外部更新事件的先后（RXD-052 的真实适配器回归）。
 *
 * PGlite 的查询按 id 命中缓存时把库里的行原地写回共享实例。绕过 ORM 改库不推进 `updatedAt`，
 * 只要改库之后、事件合并之前有别的查询读到这一行，事件到时实例已经是新值、比不出差异，
 * 活查询的指纹也没变，订阅者就停在旧值上。
 */
describe('AiaoRxAdapterPGlite - 查询回填先于外部更新事件', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;
  let subscription: Subscription | undefined;

  beforeAll(async () => {
    rx = new AiaoRx({
      context: { userId: 'userId' },
      dbName: `live-query-backfill-race-${Date.now()}`,
      entities: [Todo],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    adapter = await rx.getAdapter('pglite');
    await rx.connect('pglite');
  });

  afterAll(async () => {
    subscription?.unsubscribe();
    await rx.disconnectAll();
  });

  it('改库后先被另一个查询读到，notifyExternalUpdate 仍让活查询收到新值', async () => {
    const todo = new Todo({ title: 'old', completed: false });
    await todo.save();
    const repository = rx.entityManager.getRepository(Todo);
    const seen: string[][] = [];
    subscription = repository
      .findAll({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: todo.id }] } })
      .subscribe(rows => seen.push(rows.map(row => row.title)));
    await vi.waitFor(() => expect(seen.at(-1)).toEqual(['old']));

    await adapter.rawQuery('UPDATE "public"."todos" SET "title" = $1 WHERE "id" = $2', ['new', todo.id]);
    const [read] = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] } }));
    expect(read.title).toBe('new');
    expect(seen.at(-1)).toEqual(['old']);
    rx.entityManager.notifyExternalUpdate(Todo, todo.id, { title: 'new' });

    await vi.waitFor(() => expect(seen.at(-1)).toEqual(['new']));
  });
});
