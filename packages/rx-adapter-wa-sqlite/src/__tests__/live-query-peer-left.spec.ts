/**
 * @fileoverview 别的标签页离开之后，留着的一头重读失败：活查询保留原来的结果，之后照常更新。
 *
 * @remarks
 * 离开的一头什么都没写，留着的一头也无从知道，所以每次都重读。重读那一刻读不出来——最常见的是加密库空闲上锁了——
 * 屏幕上那份结果还是好的，不能因为别人关了标签页就把订阅断掉。
 */

import { AiaoRx, Entity, EntityBase, getEntityMetadata, PEER_LEFT_EVENT, PropertyType, SyncType, uuid } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AiaoRxAdapterWaSqlite } from '../AiaoRxAdapterSqlite.js';
import type { SupportVFS } from '../sqlite.interface.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

@Entity({
  name: 'PeerLeftCard',
  tableName: 'peer_left_card',
  properties: [
    { name: 'label', type: PropertyType.string },
    { name: 'secret', type: PropertyType.string, encrypted: true, nullable: true }
  ]
})
class PeerLeftCard extends EntityBase {
  label!: string;
  secret!: string | null;
}

const PASSPHRASE = 'peer-left-passphrase';
const POLL = { timeout: 10_000 };
const opened: AiaoRx[] = [];
const cleanups: Array<() => void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const database of opened.splice(0)) await database.disconnectAll();
});

const open = async (
  dbName: string,
  vfs: SupportVFS = 'IDBBatchAtomicVFS'
): Promise<{ rx: AiaoRx; adapter: AiaoRxAdapterWaSqlite }> => {
  const rx = new AiaoRx({
    dbName,
    entities: [PeerLeftCard],
    sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
  });
  rx.adapter(
    'wa-sqlite',
    async db =>
      new AiaoRxAdapterWaSqlite(db, {
        vfs,
        async: true,
        worker: false,
        wasmPath: asyncWasmPath,
        batchTimeout: 1
      })
  );
  opened.push(rx);
  const adapter = (await rx.connect('wa-sqlite')) as AiaoRxAdapterWaSqlite;
  return { rx, adapter };
};

const saveCard = async (rx: AiaoRx, label: string): Promise<void> => {
  const card = rx.entityManager.createEntityRef(PeerLeftCard, { id: uuid(), label, secret: `${label} 的密文` });
  await rx.entityManager.getRepository(PeerLeftCard).create(card);
};

describe('别的标签页离开时，加密库锁着', () => {
  it('活查询保留上锁之前的结果、不报错；解锁之后照样更新', async () => {
    void getEntityMetadata(PeerLeftCard);
    const dbName = `lk-${uuid()}`;
    const staying = await open(dbName);
    await staying.adapter.encryption.unlock({ passphrase: PASSPHRASE });
    await saveCard(staying.rx, '第一张');

    const seen: string[][] = [];
    const failed = vi.fn();
    const subscription = staying.rx.entityManager
      .getRepository(PeerLeftCard)
      .findAll({ where: { combinator: 'and', rules: [] }, orderBy: [{ field: 'createdAt', sort: 'asc' }] })
      .subscribe({ next: cards => seen.push(cards.map(({ label }) => label)), error: failed });
    cleanups.push(() => subscription.unsubscribe());
    await expect.poll(() => seen.at(-1), POLL).toEqual(['第一张']);

    const peerLeft = vi.fn();
    staying.rx.addEventListener(PEER_LEFT_EVENT, peerLeft);
    const leaving = await open(dbName);
    staying.adapter.encryption.lock();
    await leaving.rx.disconnectAll();
    await expect.poll(() => peerLeft.mock.calls.length, POLL).toBe(1);
    // 给重读留出跑完的时间：没有事件说明它已经失败
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(failed).not.toHaveBeenCalled();
    expect(seen.at(-1)).toEqual(['第一张']);

    await staying.adapter.encryption.unlock({ passphrase: PASSPHRASE });
    await saveCard(staying.rx, '第二张');
    await expect.poll(() => seen.at(-1), POLL).toEqual(['第一张', '第二张']);
    expect(failed).not.toHaveBeenCalled();
  });
});

describe('seesPeerCommits 说的与真实读到的一致', () => {
  it.each([
    ['IDBBatchAtomicVFS', true],
    ['IDBMirrorVFS', true],
    ['MemoryAsyncVFS', false]
  ] as const)('%s：%s', async (vfs, sees) => {
    const dbName = `sp-${uuid()}`;
    const reading = await open(dbName, vfs);
    const writing = await open(dbName, vfs);
    await writing.adapter.encryption.unlock({ passphrase: PASSPHRASE });
    const local = reading.adapter.getRepository(PeerLeftCard);
    const everything = { where: { combinator: 'and' as const, rules: [] } };
    expect(await local.count(everything)).toBe(0);

    await saveCard(writing.rx, '另一个标签页存的');
    // 留出 VFS 自己广播的时间
    await new Promise(resolve => setTimeout(resolve, 200));

    expect(reading.adapter.seesPeerCommits).toBe(sees);
    expect(await local.count(everything)).toBe(sees ? 1 : 0);
  });
});
