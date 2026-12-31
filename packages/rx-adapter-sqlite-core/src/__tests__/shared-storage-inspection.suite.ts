import { AiaoRx, SyncType, cloneEntityClasses, type EntityType, type LocalAiaoRxAdapter } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import type { AdapterFactory, DeviceStorageHarness } from './adapter-factory.js';
import { Todo } from './fixtures/Todo.js';

/**
 * 不建库判断本机库是否存在、有无内容（US-243 AC#1～AC#4）。
 *
 * @remarks
 * 每个实例各克隆一份实体类：同一个页面里同名库的两个实例就是两个标签页。「为空」只看业务表，
 * 新建的库里系统表、能力水位行与身份绑定行都有内容，仍然是空的。
 */
export function storageInspectionSuite(factory: AdapterFactory): void {
  const harness = factory.deviceStorage;
  describe(`Storage inspection [${factory.name}]`, { concurrent: false }, () => {
    if (!harness) {
      it('工厂登记了 deviceStorage 持久档', () => {
        expect(harness, `${factory.name} 的工厂要给出 deviceStorage`).toBeDefined();
      });
      return;
    }
    if (harness.inspectionUnsupported !== undefined) {
      unsupportedInspection(harness, harness.inspectionUnsupported);
      return;
    }
    supportedInspection(harness);
  });
}

interface Opened {
  readonly rx: AiaoRx;
  readonly adapter: AiaoRxAdapterSqliteBase;
  readonly Note: EntityType;
}

const created: AiaoRx[] = [];

const open = (harness: DeviceStorageHarness, dbName: string): Opened => {
  const [Note] = cloneEntityClasses([Todo]);
  const rx = new AiaoRx({
    dbName,
    entities: [Note],
    sync: { local: { adapter: harness.adapterName }, type: SyncType.None }
  });
  let adapter: AiaoRxAdapterSqliteBase | undefined;
  rx.adapter(harness.adapterName, db => {
    const created = harness.createAdapter(db);
    adapter = created as unknown as AiaoRxAdapterSqliteBase;
    return created;
  });
  created.push(rx);
  return {
    rx,
    Note,
    get adapter(): AiaoRxAdapterSqliteBase {
      if (!adapter) throw new Error('adapter not created yet');
      return adapter;
    }
  };
};

const resolved = async (opened: Opened): Promise<AiaoRxAdapterSqliteBase> => {
  await opened.rx.getAdapter(opened.rx.config.sync.local!.adapter);
  return opened.adapter;
};

const uniqueName = (): string => `inspect-${crypto.randomUUID().slice(0, 8)}`;

const titlesOf = async (opened: Opened): Promise<string[]> => {
  const rows = await firstValueFrom(
    opened.rx.entityManager.getRepository(opened.Note).find({ where: { combinator: 'and', rules: [] } })
  );
  return rows.map(row => (row as unknown as { title: string }).title).sort();
};

const save = async (opened: Opened, title: string): Promise<void> => {
  const note = new opened.Note() as unknown as { title: string; save(): Promise<unknown> };
  note.title = title;
  await note.save();
};

function supportedInspection(harness: DeviceStorageHarness): void {
  afterEach(async () => {
    const instances = created.splice(0);
    for (const rx of instances) await rx.disconnectAll();
    for (const rx of instances)
      await rx.getAdapter(harness.adapterName).then(adapter => (adapter as LocalAiaoRxAdapter).dropStorage?.());
    await harness.release?.();
  });

  it('AC#1：从未建过的库名返回不存在，判断之后站点存储里没有这个库的任何文件或记录', async () => {
    const probe = open(harness, uniqueName());
    const adapter = await resolved(probe);

    expect(await adapter.inspectStorage!()).toBe('missing');

    if (typeof harness.storagePresent === 'function') {
      expect(await harness.storagePresent(probe.rx)).toBe(false);
    }
    expect(await adapter.inspectStorage!()).toBe('missing');
  });

  it('AC#2：建过、没有业务数据的库返回存在但为空', async () => {
    const name = uniqueName();
    const first = open(harness, name);
    await first.rx.connect(harness.adapterName);
    await first.rx.disconnectAll();

    const probe = open(harness, name);
    if (typeof harness.storagePresent === 'function') expect(await harness.storagePresent(probe.rx)).toBe(true);
    expect(await (await resolved(probe)).inspectStorage!()).toBe('empty');
  });

  it('AC#3：有业务数据、另一个标签页正连着：返回存在且有数据，另一个标签页的读写不受影响', async () => {
    const name = uniqueName();
    const otherTab = open(harness, name);
    await otherTab.rx.connect(harness.adapterName);
    await save(otherTab, 'before');

    const probe = open(harness, name);
    expect(await (await resolved(probe)).inspectStorage!()).toBe('populated');

    await save(otherTab, 'after');
    expect(await titlesOf(otherTab)).toEqual(['after', 'before']);
  });

  it('还连着时拒绝：判断用未连接的实例', async () => {
    const connected = open(harness, uniqueName());
    await connected.rx.connect(harness.adapterName);

    await expect(connected.adapter.inspectStorage!()).rejects.toThrow(/还连着/);
  });
}

function unsupportedInspection(harness: DeviceStorageHarness, reason: string): void {
  it(`AC#4：不支持的后端明确报告不支持（${reason}）`, async () => {
    const probe = open(harness, uniqueName());
    const adapter = await resolved(probe);

    expect(adapter.inspectStorage).toBeUndefined();
    created.splice(0);
  });
}
