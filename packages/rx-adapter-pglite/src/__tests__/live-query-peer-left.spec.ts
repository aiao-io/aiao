/**
 * @fileoverview IndexedDB 与内存存储：别的标签页离开时，留着的一头不重读。
 *
 * @remarks
 * PGlite 把整个库放在内存里，IndexedDB 只是落盘的地方：几个标签页打开同一个库，各用各的那一份，互相看不到提交。
 * 别人写的行只在转发来的事件里，重读只会读到自己那一份，把它从列表里抹掉。
 */

import { AiaoRx, cloneEntityClasses, PEER_LEFT_EVENT, SyncType, type EntityType } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import type { PGliteClientOptions } from '../pglite.interface.js';

const POLL = { timeout: 10_000 };
const opened: AiaoRx[] = [];
const cleanups: Array<() => void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  // 后开的先断：opfs-ahp 的几个连接共用先开的那一头持有的实例
  for (const rx of opened.splice(0).reverse()) await rx.disconnectAll();
});

interface Opened {
  readonly rx: AiaoRx;
  readonly adapter: AiaoRxAdapterPGlite;
  readonly Note: EntityType;
}

const open = async (dbName: string, options: PGliteClientOptions): Promise<Opened> => {
  const [Note] = cloneEntityClasses([Todo]);
  const rx = new AiaoRx({ dbName, entities: [Note], sync: { local: { adapter: 'pglite' }, type: SyncType.None } });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, options));
  opened.push(rx);
  const adapter = (await rx.connect('pglite')) as AiaoRxAdapterPGlite;
  return { rx, adapter, Note };
};

const saveNote = async ({ Note }: Opened, title: string): Promise<void> => {
  const note = new Note() as { title: string; save(): Promise<unknown> };
  note.title = title;
  await note.save();
};

describe('别的标签页离开', () => {
  it.each(['idb', 'memory'] as const)('%s 存储：靠转发看到的行还在列表里', async store => {
    const dbName = `peer-left-${crypto.randomUUID().slice(0, 8)}`;
    const staying = await open(dbName, { store });
    const writing = await open(dbName, { store });
    const idle = await open(dbName, { store });
    const seen: string[][] = [];
    const subscription = staying.rx.entityManager
      .getRepository(staying.Note)
      .findAll({ where: { combinator: 'and', rules: [] } })
      .subscribe(rows => seen.push(rows.map(row => (row as { title: string }).title)));
    cleanups.push(() => subscription.unsubscribe());
    await expect.poll(() => seen.at(-1), POLL).toEqual([]);

    await saveNote(writing, '另一个标签页存的');
    await expect.poll(() => seen.at(-1), POLL).toEqual(['另一个标签页存的']);

    const peerLeft = vi.fn();
    staying.rx.addEventListener(PEER_LEFT_EVENT, peerLeft);
    await idle.rx.disconnectAll();
    // 比合并离开的间隔（100ms）长得多：到这时还没重读，就是不会了
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(seen.at(-1)).toEqual(['另一个标签页存的']);
    expect(peerLeft).not.toHaveBeenCalled();
  });
});

describe('seesPeerCommits 说的与真实读到的一致', () => {
  it.each([
    ['idb', false, (): PGliteClientOptions => ({ store: 'idb' })],
    ['memory', false, (): PGliteClientOptions => ({ store: 'memory' })],
    ['opfs-ahp', true, (dbName: string): PGliteClientOptions => ({ dataDir: `opfs-ahp://${dbName}` })]
  ] as const)('%s：%s', async (_store, sees, options) => {
    const dbName = `sees-peer-${crypto.randomUUID().slice(0, 8)}`;
    const reading = await open(dbName, options(dbName));
    const writing = await open(dbName, options(dbName));
    const local = reading.adapter.getRepository(reading.Note);
    const everything = { where: { combinator: 'and' as const, rules: [] } };
    expect(await local.count(everything)).toBe(0);

    await saveNote(writing, '另一个标签页存的');

    expect(reading.adapter.seesPeerCommits).toBe(sees);
    expect(await local.count(everything)).toBe(sees ? 1 : 0);
  });
});
