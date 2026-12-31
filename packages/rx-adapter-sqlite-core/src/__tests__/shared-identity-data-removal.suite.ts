import {
  AiaoRx,
  SyncType,
  cloneEntityClasses,
  getAiaoRxIdentityDatabaseName,
  removeAiaoRxIdentityData,
  type AiaoRxIdentity,
  type EntityType,
  type LocalAiaoRxAdapter
} from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdapterFactory, DeviceStorageHarness } from './adapter-factory.js';
import { Todo } from './fixtures/Todo.js';

const SCOPE = 'https://device-data.test';
const A: AiaoRxIdentity = { scope: SCOPE, subject: 'user-a' };
const B: AiaoRxIdentity = { scope: SCOPE, subject: 'user-b' };
/** 待推送资格只看同步配置（库级 `SyncType.Full` 带远端），计数全在本地，远端适配器不用真的接上 */
const REMOTE = 'device-data-remote';

/**
 * 按身份移除本机的全部库（US-042 AC#2～AC#4），在真实存储上跑。
 *
 * @remarks
 * 每个实例各克隆一份实体类：同一个页面里同名库的两个实例就是两个标签页，各有自己的释放通道与「开着」登记。
 * 删没删以存储为准：后端能直接看站点存储时看存储，库在宿主进程里时重新打开数业务行。
 */
export function identityDataRemovalSuite(factory: AdapterFactory): void {
  const harness = factory.deviceStorage;
  describe(`Identity data removal [${factory.name}]`, { concurrent: false }, () => {
    if (!harness) {
      it('工厂登记了 deviceStorage 持久档', () => {
        expect(harness, `${factory.name} 的工厂要给出 deviceStorage`).toBeDefined();
      });
      return;
    }
    removalCases(harness);
  });
}

interface Database {
  readonly rx: AiaoRx;
  readonly Note: EntityType;
}

function removalCases(harness: DeviceStorageHarness): void {
  const created: AiaoRx[] = [];

  const database = (
    dbName: string,
    identity: AiaoRxIdentity,
    options: { synced?: boolean; onStorageReleaseRequest?: () => boolean } = {}
  ): Database => {
    const [Note] = cloneEntityClasses([Todo]);
    const local = { adapter: harness.adapterName };
    const rx = new AiaoRx({
      dbName,
      identity,
      entities: [Note],
      sync:
        options.synced ? { local, remote: { adapter: REMOTE }, type: SyncType.Full } : { local, type: SyncType.None },
      ...(options.onStorageReleaseRequest ? { onStorageReleaseRequest: options.onStorageReleaseRequest } : {})
    });
    rx.adapter(harness.adapterName, db => harness.createAdapter(db));
    created.push(rx);
    return { rx, Note };
  };

  const nameOf = (base: string, identity: AiaoRxIdentity): string =>
    getAiaoRxIdentityDatabaseName(`${base}${crypto.randomUUID().slice(0, 6)}`, identity);

  const save = async ({ rx, Note }: Database, title: string): Promise<void> => {
    if (!(await firstValueFrom(rx.connected$))) await rx.connect(harness.adapterName);
    const note = new Note() as unknown as { title: string; save(): Promise<unknown> };
    note.title = title;
    await note.save();
  };

  /** 写一行就断开：留下一个有数据、没人连着的库 */
  const seeded = async (dbName: string, identity: AiaoRxIdentity, synced = false): Promise<Database> => {
    const writer = database(dbName, identity, { synced });
    await save(writer, 'seed');
    await writer.rx.disconnectAll();
    return database(dbName, identity, { synced });
  };

  const rowsOf = async ({ rx, Note }: Database): Promise<number> => {
    if (!(await firstValueFrom(rx.connected$))) await rx.connect(harness.adapterName);
    return firstValueFrom(rx.entityManager.getRepository(Note).count({ where: { combinator: 'and', rules: [] } }));
  };

  /** 存储还在不在：能直接看存储就看存储，否则按同一个身份重新打开数业务行 */
  const present = async (dbName: string, identity: AiaoRxIdentity): Promise<boolean> => {
    const probe = database(dbName, identity);
    if (typeof harness.storagePresent === 'function') return harness.storagePresent(probe.rx);
    const rows = await rowsOf(probe);
    await probe.rx.disconnectAll();
    return rows > 0;
  };

  afterEach(async () => {
    const instances = created.splice(0);
    for (const rx of instances) await rx.disconnectAll();
    for (const rx of instances)
      await rx.getAdapter(harness.adapterName).then(adapter => (adapter as LocalAiaoRxAdapter).dropStorage?.());
    await harness.release?.();
  });

  it('AC#2：A 的主库与两个按用途的库的存储都删掉，B 的库不动', async () => {
    const names = [nameOf('main', A), nameOf('sp1', A), nameOf('sp2', A)];
    const others = nameOf('main', B);
    const databases = await Promise.all(names.map(name => seeded(name, A)));
    await seeded(others, B);

    const result = await removeAiaoRxIdentityData({ identity: A, databases: databases.map(({ rx }) => rx) });

    expect(result).toEqual({ status: 'removed', databases: databases.map(({ rx }) => rx.config.dbName) });
    for (const name of names) expect(await present(name, A), name).toBe(false);
    expect(await present(others, B)).toBe(true);
  });

  it('AC#2：把 B 的库混进 A 的移除时整次拒绝，A 的库也不删', async () => {
    const mineName = nameOf('main', A);
    const mine = await seeded(mineName, A);
    const theirs = await seeded(nameOf('main', B), B);

    await expect(removeAiaoRxIdentityData({ identity: A, databases: [mine.rx, theirs.rx] })).rejects.toThrow(
      /not declared for this identity/
    );
    expect(await present(mineName, A)).toBe(true);
  });

  it('AC#3：另一个标签页正连着 A 的库，收到广播放开连接之后才删', async () => {
    const name = nameOf('main', A);
    const target = await seeded(name, A);
    const otherTab = database(name, A);
    await save(otherTab, 'open in another tab');

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [target.rx] });

    expect(result.status).toBe('removed');
    expect(await firstValueFrom(otherTab.rx.connected$)).toBe(false);
    expect(await present(name, A)).toBe(false);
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
    expect(await rowsOf(otherTab)).toBe(2);
    await otherTab.rx.disconnectAll();
    expect(await present(freeName, A)).toBe(true);
  });

  it('AC#4：有待推送内容时不带确认返回结果并列出那个库，不删；带确认再调用才删', async () => {
    const clean = await seeded(nameOf('sp1', A), A);
    const name = nameOf('main', A);
    const dirty = await seeded(name, A, true);

    const first = await removeAiaoRxIdentityData({ identity: A, databases: [clean.rx, dirty.rx] });

    expect(first).toEqual({ status: 'pending', databases: [{ dbName: dirty.rx.config.dbName, pending: 1 }] });
    expect(await present(name, A)).toBe(true);

    const second = await removeAiaoRxIdentityData({
      identity: A,
      databases: [clean.rx, dirty.rx],
      discardPending: true
    });

    expect(second.status).toBe('removed');
    expect(await present(name, A)).toBe(false);
  });
}
