/**
 * @fileoverview PGlite 上，QueryCache 离线补发途中重做：复活的改动在同一轮里接着补发。
 *
 * 复活的编号大于本轮认领到的最大编号时，同一个实例里的重做是放行的。远端是内存桩，写入时按服务端的口径改
 * `updatedAt`：拿这个时间去和排在队里的旧改动比，会判成远端更新、把重做回来的值丢掉。
 */
import { AiaoRx, Entity, EntityBase, NetworkOfflineError, PropertyType, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginQueryCache } from '@aiao/rx-plugin-querycache';
import { aiaoRxPluginSync, countQueryCacheOutbox, flushQueryCacheOutbox } from '@aiao/rx-plugin-sync';
import { defer, firstValueFrom, from, of, type Observable } from 'rxjs';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';

const REMOTE_ADAPTER = 'qc-redo-remote';
const ENTITY = 'QcRedoNote';

@Entity({
  name: ENTITY,
  properties: [{ name: 'label', type: PropertyType.string }],
  sync: { type: SyncType.QueryCache, local: { adapter: 'pglite' }, remote: { adapter: REMOTE_ADAPTER } }
})
class QcRedoNote extends EntityBase {
  label!: string;
}

interface RemoteRow {
  id: string;
  label: string;
  createdAt: string;
  updatedAt: string;
}

class MemoryRemote {
  readonly name = REMOTE_ADAPTER;
  readonly rows = new Map<string, RemoteRow>();
  /** 下一次修改写进远端之后、回执交回之前做一次 */
  beforeReceipt: (() => Promise<unknown>) | undefined;

  connect(): Promise<this> {
    return Promise.resolve(this);
  }

  disconnect(): Promise<void> {
    return Promise.resolve();
  }

  version(): Promise<string> {
    return Promise.resolve('memory');
  }

  fetchMetadata(): Observable<{ id: string; updatedAt: string }[]> {
    return of([...this.rows.values()].map(({ id, updatedAt }) => ({ id, updatedAt })));
  }

  findByIds(_entity: string, ids: string[]): Observable<RemoteRow[]> {
    return of(ids.flatMap(id => this.rows.get(id) ?? []));
  }

  create(_entity: string, data: RemoteRow): Observable<RemoteRow> {
    return of(this.#write(data.id, data.label));
  }

  update(_entity: string, id: string, patch: Partial<RemoteRow>): Observable<RemoteRow> {
    return defer(() => {
      const row = this.#write(id, patch.label!);
      const hook = this.beforeReceipt;
      this.beforeReceipt = undefined;
      return hook ? from(hook().then(() => row)) : of(row);
    });
  }

  #write(id: string, label: string): RemoteRow {
    const createdAt = this.rows.get(id)?.createdAt ?? new Date().toISOString();
    const row = { id, label, createdAt, updatedAt: new Date(Date.now() + 60_000).toISOString() };
    this.rows.set(id, row);
    return row;
  }
}

describe('PGlite：QueryCache 离线补发途中重做', () => {
  it('复活的改动在同一轮里发完，两端都是重做回来的值', async () => {
    const remote = new MemoryRemote();
    const rx = new AiaoRx({
      dbName: `qc-redo-${crypto.randomUUID()}`,
      context: { userId: 'tester' },
      entities: [QcRedoNote],
      sync: { type: SyncType.None, local: { adapter: 'pglite' }, remote: { adapter: REMOTE_ADAPTER } }
    });
    rx.adapter('pglite', database => new AiaoRxAdapterPGlite(database, { store: 'memory' }));
    rx.adapter(REMOTE_ADAPTER, () => remote as never);
    rx.use(aiaoRxPluginSync);
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginQueryCache);
    await rx.connect('pglite');
    onTestFinished(() => rx.disconnect('pglite'));
    await rx.connect(REMOTE_ADAPTER);
    await rx.versionManager.getCurrentBranch();

    // 两行都已经在两端：远端时间在过去，离线改动比它新
    const before = new Date(Date.now() - 60_000).toISOString();
    const seeded = ['other', 'note'].map(label => ({
      id: crypto.randomUUID(),
      label,
      createdAt: before,
      updatedAt: before
    }));
    const adapter = (await rx.getAdapter('pglite')) as unknown as AiaoRxAdapterPGlite;
    await firstValueFrom(adapter.upsertMany(ENTITY, seeded));
    for (const row of seeded) remote.rows.set(row.id, row);
    const repository = rx.entityManager.getRepository(QcRedoNote);
    const everything = { where: { combinator: 'and' as const, rules: [] } };
    const cached = await adapter.getRepository(QcRedoNote).find(everything);
    const [other, note] = seeded.map(({ id }) => cached.find(row => row.id === id)!);
    rx.reachability.report(new NetworkOfflineError(new Error('受控离线状态')));
    await repository.update(other, { label: 'offline-other' });
    await repository.update(note, { label: 'offline-1' });
    await repository.update(note, { label: 'offline-2' });
    const history = rx.versionManager.history({
      type: 'entity',
      namespace: 'public',
      entity: ENTITY,
      entityId: note.id
    });
    await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(2));
    await history.undo();

    remote.beforeReceipt = () => history.redo();
    const result = await flushQueryCacheOutbox(rx, 'public', ENTITY);

    expect(result).toMatchObject({ replayed: 3, discarded: 0, conflicts: [], failures: [] });
    expect(remote.rows.get(note.id)?.label).toBe('offline-2');
    expect((await adapter.getRepository(QcRedoNote).find(everything)).map(row => row.label)).toContain('offline-2');
    expect(await countQueryCacheOutbox(rx)).toBe(0);
  });
});
