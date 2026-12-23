/**
 * @fileoverview 不建库判断本机库是否存在、有无内容（US-243 AC#1～AC#4）：与 SQLite 系共享套件 `storageInspectionSuite`
 * 同一组用例，跑在 PGlite 的 IndexedDB 存储上。
 *
 * @remarks
 * 每个实例各克隆一份实体类：同一个页面里同名库的两个实例就是两个标签页。站点存储里有没有这个库，直接看 `indexedDB.databases()`。
 */

import { AiaoRx, cloneEntityClasses, SyncType, type EntityType } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import type { PGliteClientOptions } from '../pglite.interface.js';

const created: AiaoRx[] = [];

interface Opened {
  readonly rx: AiaoRx;
  readonly Note: EntityType;
  adapter(): Promise<AiaoRxAdapterPGlite>;
}

const open = (dbName: string, options: PGliteClientOptions = { store: 'idb' }): Opened => {
  const [Note] = cloneEntityClasses([Todo]);
  const rx = new AiaoRx({ dbName, entities: [Note], sync: { local: { adapter: 'pglite' }, type: SyncType.None } });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, options));
  created.push(rx);
  return { rx, Note, adapter: async () => (await rx.getAdapter('pglite')) as AiaoRxAdapterPGlite };
};

const uniqueName = (): string => `inspect-${crypto.randomUUID().slice(0, 8)}`;

const idbPresent = async (rx: AiaoRx): Promise<boolean> =>
  (await indexedDB.databases()).some(info => info.name === `/pglite/${rx.config.dbName}`);

const save = async ({ Note }: Opened, title: string): Promise<void> => {
  const note = new Note() as unknown as { title: string; save(): Promise<unknown> };
  note.title = title;
  await note.save();
};

const titlesOf = async ({ rx, Note }: Opened): Promise<string[]> => {
  const rows = await firstValueFrom(
    rx.entityManager.getRepository(Note).find({ where: { combinator: 'and', rules: [] } })
  );
  return rows.map(row => (row as unknown as { title: string }).title).sort();
};

afterEach(async () => {
  const instances = created.splice(0);
  for (const rx of instances) await rx.disconnectAll();
  for (const rx of instances) await ((await rx.getAdapter('pglite')) as AiaoRxAdapterPGlite).dropStorage();
});

describe('AiaoRxAdapterPGlite.inspectStorage（US-243）', () => {
  it('AC#1：从未建过的库名返回不存在，判断之后站点存储里没有这个库', async () => {
    const probe = open(uniqueName());

    expect(await (await probe.adapter()).inspectStorage()).toBe('missing');
    expect(await idbPresent(probe.rx)).toBe(false);
  });

  it('AC#2：建过、没有业务数据的库返回存在但为空', async () => {
    const name = uniqueName();
    const first = open(name);
    await first.rx.connect('pglite');
    await first.rx.disconnectAll();

    const probe = open(name);
    expect(await idbPresent(probe.rx)).toBe(true);
    expect(await (await probe.adapter()).inspectStorage()).toBe('empty');
  });

  it('AC#3：有业务数据、另一个标签页正连着：返回存在且有数据，另一个标签页的读写不受影响', async () => {
    const name = uniqueName();
    const otherTab = open(name);
    await otherTab.rx.connect('pglite');
    await save(otherTab, 'before');

    // 判断读的是 IndexedDB；PGlite 提交事务时不落盘，`save()` 返回之后数据才写进去，所以等它写完
    const probe = await open(name).adapter();
    await vi.waitFor(async () => expect(await probe.inspectStorage()).toBe('populated'), {
      timeout: 15_000,
      interval: 100
    });

    await save(otherTab, 'after');
    expect(await titlesOf(otherTab)).toEqual(['after', 'before']);
    await otherTab.rx.disconnectAll();

    const reopened = open(name);
    await reopened.rx.connect('pglite');
    expect(await titlesOf(reopened)).toEqual(['after', 'before']);
  });

  it('还连着时拒绝；内存库断开即无', async () => {
    const connected = open(uniqueName());
    await connected.rx.connect('pglite');
    await expect((await connected.adapter()).inspectStorage()).rejects.toThrow(/还连着/);

    const memory = open(uniqueName(), { store: 'memory' });
    await memory.rx.connect('pglite');
    await memory.rx.disconnectAll();
    expect(await (await memory.adapter()).inspectStorage()).toBe('missing');
  });

  it('AC#4：位置不由库名推导的存储明确报告不支持，不退回「连接一次」', async () => {
    const elsewhere = open(uniqueName(), { dataDir: 'opfs-ahp://inspect-elsewhere' });
    created.splice(created.indexOf(elsewhere.rx), 1);

    await expect((await elsewhere.adapter()).inspectStorage()).rejects.toThrow(/不支持判断存储/);
  });
});
