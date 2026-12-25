/**
 * @fileoverview 按身份移除本机的全部库（US-042 AC#2～AC#4）：与 SQLite 系共享套件 `identityDataRemovalSuite`
 * 同一组用例，跑在 PGlite 的 IndexedDB 存储上。
 *
 * @remarks
 * 每个实例各克隆一份实体类：同一个页面里同名库的两个实例就是两个标签页，各有自己的释放通道与「开着」登记。
 * 删没删直接看 `indexedDB.databases()` 里有没有 `/pglite/<库名>`。
 */

import {
  AiaoRx,
  AiaoRxChange,
  cloneEntityClasses,
  getAiaoRxIdentityDatabaseName,
  removeAiaoRxIdentityData,
  SyncType,
  type AiaoRxIdentity,
  type EntityType
} from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

const SCOPE = 'https://device-data.test';
const A: AiaoRxIdentity = { scope: SCOPE, subject: 'user-a' };
const B: AiaoRxIdentity = { scope: SCOPE, subject: 'user-b' };
const REMOTE = 'device-data-remote';

interface Database {
  readonly rx: AiaoRx;
  readonly Note: EntityType;
}

const created: AiaoRx[] = [];

const database = (
  dbName: string,
  identity: AiaoRxIdentity,
  options: { synced?: boolean; onStorageReleaseRequest?: () => boolean } = {}
): Database => {
  const [Note] = cloneEntityClasses([Todo]);
  const local = { adapter: 'pglite' };
  const rx = new AiaoRx({
    dbName,
    identity,
    entities: [Note],
    sync: options.synced ? { local, remote: { adapter: REMOTE }, type: SyncType.Full } : { local, type: SyncType.None },
    ...(options.onStorageReleaseRequest ? { onStorageReleaseRequest: options.onStorageReleaseRequest } : {})
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'idb' }));
  created.push(rx);
  return { rx, Note };
};

const nameOf = (base: string, identity: AiaoRxIdentity): string =>
  getAiaoRxIdentityDatabaseName(`${base}${crypto.randomUUID().slice(0, 6)}`, identity);

const save = async ({ rx, Note }: Database, title: string): Promise<void> => {
  if (!(await firstValueFrom(rx.connected$))) await rx.connect('pglite');
  const note = new Note() as unknown as { title: string; save(): Promise<unknown> };
  note.title = title;
  await note.save();
};

const seeded = async (dbName: string, identity: AiaoRxIdentity, synced = false): Promise<Database> => {
  const writer = database(dbName, identity, { synced });
  await save(writer, 'seed');
  await writer.rx.disconnectAll();
  return database(dbName, identity, { synced });
};

const present = async (dbName: string): Promise<boolean> =>
  (await indexedDB.databases()).some(info => info.name?.startsWith(`/pglite/${dbName}@`));

afterEach(async () => {
  const instances = created.splice(0);
  for (const rx of instances) await rx.disconnectAll();
  for (const rx of instances) await ((await rx.getAdapter('pglite')) as AiaoRxAdapterPGlite).dropStorage();
});

describe('removeAiaoRxIdentityData（PGlite，US-042）', () => {
  it('AC#2：A 的主库与两个按用途的库的存储都删掉，B 的库不动', async () => {
    const names = [nameOf('main', A), nameOf('sp1', A), nameOf('sp2', A)];
    const others = nameOf('main', B);
    const databases = await Promise.all(names.map(name => seeded(name, A)));
    await seeded(others, B);

    const result = await removeAiaoRxIdentityData({ identity: A, databases: databases.map(({ rx }) => rx) });

    expect(result).toEqual({ status: 'removed', databases: databases.map(({ rx }) => rx.config.dbName) });
    for (const name of names) expect(await present(name), name).toBe(false);
    expect(await present(others)).toBe(true);
  });

  it('AC#2：把 B 的库混进 A 的移除时整次拒绝，A 的库也不删', async () => {
    const mineName = nameOf('main', A);
    const mine = await seeded(mineName, A);
    const theirs = await seeded(nameOf('main', B), B);

    await expect(removeAiaoRxIdentityData({ identity: A, databases: [mine.rx, theirs.rx] })).rejects.toThrow(
      /not declared for this identity/
    );
    expect(await present(mineName)).toBe(true);
  });

  it('AC#3：另一个标签页正连着 A 的库，收到广播放开连接之后才删', async () => {
    const name = nameOf('main', A);
    const target = await seeded(name, A);
    const otherTab = database(name, A);
    await save(otherTab, 'open in another tab');

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [target.rx] });

    expect(result.status).toBe('removed');
    expect(await firstValueFrom(otherTab.rx.connected$)).toBe(false);
    expect(await present(name)).toBe(false);
  });

  it('AC#3：另一个标签页不肯放开时整次拒绝并说明是哪个库，一个也不删', async () => {
    const freeName = nameOf('sp1', A);
    const free = await seeded(freeName, A);
    const name = nameOf('main', A);
    const target = await seeded(name, A);
    const otherTab = database(name, A, { onStorageReleaseRequest: () => false });
    await save(otherTab, 'unsaved input');

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [free.rx, target.rx] });

    expect(result).toEqual({ status: 'blocked', database: target.rx.config.dbName, reason: 'refused' });
    expect(await firstValueFrom(otherTab.rx.connected$)).toBe(true);
    expect(await present(freeName)).toBe(true);
    expect(await present(name)).toBe(true);
  });

  it('AC#4：远端拒绝过的变更不算待推送，推送水位线还没越过它也一样', async () => {
    const refused = database(nameOf('refused', A), A, { synced: true });
    await save(refused, '被拒的');
    const adapter = (await refused.rx.getAdapter('pglite')) as AiaoRxAdapterPGlite;
    await adapter.transaction(executor =>
      executor.query(`UPDATE ${executor.tableRef(AiaoRxChange)} SET "rejectedAt" = now()`)
    );
    await refused.rx.disconnectAll();

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [refused.rx] });

    expect(result.status).toBe('removed');
  });

  it('AC#4：有待推送内容时不带确认返回结果并列出那个库，不删；带确认再调用才删', async () => {
    const clean = await seeded(nameOf('sp1', A), A);
    const name = nameOf('main', A);
    const dirty = await seeded(name, A, true);

    const first = await removeAiaoRxIdentityData({ identity: A, databases: [clean.rx, dirty.rx] });

    expect(first).toEqual({ status: 'pending', databases: [{ dbName: dirty.rx.config.dbName, pending: 1 }] });
    expect(await present(name)).toBe(true);

    const second = await removeAiaoRxIdentityData({
      identity: A,
      databases: [clean.rx, dirty.rx],
      discardPending: true
    });

    expect(second.status).toBe('removed');
    expect(await present(name)).toBe(false);
  });
});
