/**
 * @fileoverview PGlite 用 IndexedDB 存储时，QueryCache 离线重放的两笔本地写（推水位线、修本地缓存）写不进去。
 *
 * 远端是内存桩，写入时按服务端的口径改 `updatedAt`：重放过的行再判一次，会被判成远端更新。
 */
import { AiaoRx, Entity, EntityBase, NetworkOfflineError, PropertyType, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginQueryCache } from '@aiao/rx-plugin-querycache';
import { aiaoRxPluginSync, countQueryCacheOutbox, flushQueryCacheOutbox } from '@aiao/rx-plugin-sync';
import { concat, defer, firstValueFrom, ignoreElements, of, throwError, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { pgliteIdbDatabaseName } from '../../backup/pglite-restore-fs.js';
import { exhaustQuota } from '../quota-fixture.js';

const REMOTE_ADAPTER = 'qc-durability-remote';
const ENTITY = 'QcDurableNote';

@Entity({
  name: ENTITY,
  properties: [{ name: 'label', type: PropertyType.string }],
  sync: { type: SyncType.QueryCache, local: { adapter: 'pglite' }, remote: { adapter: REMOTE_ADAPTER } }
})
class QcDurableNote extends EntityBase {
  label!: string;
}

interface RemoteRow {
  id: string;
  label: string;
  createdAt: string;
  updatedAt: string;
}

const isoAt = (offset: number): string => new Date(Date.now() + offset).toISOString();

class MemoryRemote {
  readonly name = REMOTE_ADAPTER;
  readonly rows = new Map<string, RemoteRow>();
  readonly created: string[] = [];
  /** 远端行已经交回、本地还没写时调用 */
  onRowsRead: (() => void) | undefined;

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
    this.onRowsRead?.();
    return of(ids.flatMap(id => this.rows.get(id) ?? []));
  }

  create(_entity: string, data: RemoteRow): Observable<RemoteRow> {
    const row = { ...data, createdAt: isoAt(0), updatedAt: isoAt(60_000) };
    this.created.push(row.id);
    this.rows.set(row.id, row);
    return of(row);
  }

  /** 离线写要求远端具备这个动词；这里的修改都判远端胜，不会真的发出 */
  update(): Observable<RemoteRow> {
    throw new Error('判远端胜的行不该推上去');
  }
}

const everything = { where: { combinator: 'and' as const, rules: [] } };

/** 离线改了一行（远端也改了，判远端胜）、新建了一行，然后恢复联网 */
const offlineEdits = async () => {
  const remote = new MemoryRemote();
  const rx = new AiaoRx({
    dbName: `qc-durability-${crypto.randomUUID()}`,
    context: { userId: 'tester' },
    entities: [QcDurableNote],
    sync: { type: SyncType.None, local: { adapter: 'pglite' }, remote: { adapter: REMOTE_ADAPTER } }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'idb' }));
  rx.adapter(REMOTE_ADAPTER, () => remote as never);
  rx.use(aiaoRxPluginQueryCache);
  rx.use(aiaoRxPluginSync);
  rx.use(aiaoRxPluginHistory);
  onTestFinished(() => rx.disconnectAll());
  await rx.connect('pglite');
  await rx.connect(REMOTE_ADAPTER);
  await rx.versionManager.getCurrentBranch();
  const adapter = (await rx.getAdapter('pglite')) as unknown as AiaoRxAdapterPGlite;

  const seeded = { id: crypto.randomUUID(), label: 'seeded', createdAt: isoAt(-60_000), updatedAt: isoAt(-60_000) };
  await firstValueFrom(adapter.upsertMany(ENTITY, [seeded]));
  const [cached] = await adapter.getRepository(QcDurableNote).find(everything);
  remote.rows.set(seeded.id, { ...seeded, label: 'remote-winner', updatedAt: isoAt(60_000) });
  rx.reachability.report(new NetworkOfflineError(new Error('受控离线')));
  const repository = rx.entityManager.getRepository(QcDurableNote);
  await repository.update(cached, { label: 'offline' });
  const draft = new QcDurableNote();
  draft.label = 'created offline';
  await repository.create(draft);
  rx.reachability.report(null);

  return {
    adapter,
    remote,
    repository,
    seededId: seeded.id,
    draftId: String(draft.id),
    flush: () => flushQueryCacheOutbox(rx, 'public', ENTITY),
    pending: () => countQueryCacheOutbox(rx),
    exhaust: () => exhaustQuota({ storage: pgliteIdbDatabaseName(rx.config.dbName) }),
    labels: async (): Promise<Map<string, string>> => {
      const rows = await adapter.getRepository(QcDurableNote).find(everything);
      return new Map(rows.map(row => [String(row.id), row.label]));
    },
    watermark: async (): Promise<unknown> => {
      const { rows } = await adapter.internalQuery('SELECT "lastPushedChangeId", "lastPushedAt" FROM "rx"."rx_sync"');
      return rows[0];
    }
  };
};

const lostOnly = [{ entityId: null, error: expect.objectContaining({ code: 'DURABILITY_LOST' }) }];

afterEach(() => void vi.restoreAllMocks());

describe('QueryCache 离线重放的本地记账写不进 IndexedDB', () => {
  it('推水位线那一笔没落盘：推上去的不再重放，判负的照样报，下一次读补回本地缓存', async () => {
    const db = await offlineEdits();
    let quota: ReturnType<typeof exhaustQuota> | undefined;
    db.remote.onRowsRead = () => (quota ??= db.exhaust());

    const lost = await db.flush();

    expect(lost).toMatchObject({ replayed: 1, discarded: 1, conflicts: [db.seededId], failures: lostOnly });
    quota?.restore();
    await expect(db.flush()).resolves.toMatchObject({ originalCount: 0, conflicts: [], failures: [] });
    expect(db.remote.created).toEqual([db.draftId]);
    await expect(db.pending()).resolves.toBe(0);
    // 修缓存那一笔被拒绝了：远端的 `updatedAt` 较新，读一次就补回来
    await firstValueFrom(db.repository.find(everything));
    await vi.waitFor(async () => expect((await db.labels()).get(db.seededId)).toBe('remote-winner'));
  });

  it('修缓存那一笔没落盘：水位线已经推进，再跑一轮不重发、不报冲突', async () => {
    const db = await offlineEdits();
    const upsertMany = db.adapter.upsertMany.bind(db.adapter);
    let quota: ReturnType<typeof exhaustQuota> | undefined;
    vi.spyOn(db.adapter, 'upsertMany').mockImplementation((entity, rows) => {
      quota ??= db.exhaust();
      return upsertMany(entity, rows);
    });

    const lost = await db.flush();

    expect(lost).toMatchObject({ replayed: 1, discarded: 1, conflicts: [db.seededId], failures: lostOnly });
    await expect(db.watermark()).resolves.toMatchObject({ lastPushedChangeId: lost.watermark });
    expect((await db.labels()).get(db.seededId)).toBe('remote-winner');
    quota?.restore();
    await expect(db.flush()).resolves.toMatchObject({ originalCount: 0, conflicts: [], failures: [] });
    expect(db.remote.created).toEqual([db.draftId]);
    await expect(db.pending()).resolves.toBe(0);
  });

  it('水位线落盘后另一笔写入先把存储写满：修缓存与退回都被拒绝，冲突照样交回', async () => {
    const db = await offlineEdits();
    const upsertMany = db.adapter.upsertMany.bind(db.adapter);
    let quota: ReturnType<typeof exhaustQuota> | undefined;
    const otherWrite = async () => {
      quota = db.exhaust();
      const writing = db.adapter.internalQuery('UPDATE "rx"."rx_branch" SET "updatedAt" = now()');
      await expect(writing).rejects.toMatchObject({ code: 'DURABILITY_LOST' });
    };
    vi.spyOn(db.adapter, 'upsertMany').mockImplementationOnce((entity, rows) =>
      concat(defer(otherWrite).pipe(ignoreElements()), upsertMany(entity, rows))
    );

    const stuck = await db.flush();

    expect(stuck).toMatchObject({ replayed: 1, discarded: 1, conflicts: [db.seededId] });
    expect(stuck.failures).toEqual([{ entityId: null, error: expect.any(AggregateError) }]);
    expect(stuck.failures[0].error).toMatchObject({
      errors: [{ code: 'STORAGE_NOT_WRITABLE' }, { code: 'STORAGE_NOT_WRITABLE' }]
    });
    await expect(db.watermark()).resolves.toMatchObject({ lastPushedChangeId: stuck.watermark });
    quota?.restore();
    // 水位线过去了：不重发，也不会再判一次，冲突只有上一轮那一次机会
    await expect(db.flush()).resolves.toMatchObject({ originalCount: 0, conflicts: [], failures: [] });
    expect(db.remote.created).toEqual([db.draftId]);
    expect((await db.labels()).get(db.seededId)).toBe('offline');
    await firstValueFrom(db.repository.find(everything));
    await vi.waitFor(async () => expect((await db.labels()).get(db.seededId)).toBe('remote-winner'));
  });

  it('修缓存那一笔没有提交：水位线退回原值，再跑一轮重新判负并修好', async () => {
    const db = await offlineEdits();
    vi.spyOn(db.adapter, 'upsertMany').mockReturnValueOnce(throwError(() => new Error('disk I/O error')));

    await expect(db.flush()).rejects.toThrow('disk I/O error');
    await expect(db.watermark()).resolves.toEqual({ lastPushedChangeId: null, lastPushedAt: null });

    const retried = await db.flush();
    expect(retried.failures).toEqual([]);
    expect(retried.conflicts).toContain(db.seededId);
    expect((await db.labels()).get(db.seededId)).toBe('remote-winner');
  });
});
