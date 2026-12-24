// @vitest-environment node
/**
 * @fileoverview PGlite 用 IndexedDB 存储、空间写满之后：读照常，`watch()` 收到没落盘的新值且订阅不断。
 *
 * @remarks
 * `fixtures/write-failures.ts` 的 `exhaustQuota` 就是照这个行为造的。这里用真的 PGlite 适配器与客户端守住这个前提：
 * 数据目录在内存里，只把「写进 IndexedDB」那一步换成会失败的替身，没落盘之后怎么读、怎么拒写都由适配器自己决定。
 * 用真的 IndexedDB 跑的那一份在 `@aiao/rx-adapter-pglite` 的 `idb-durability.spec.ts`，要浏览器。
 *
 * @module rx-plugin-storage/__tests__/storage-durability-pglite
 */

import { AiaoRx, isDurabilityLostError, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { MemoryFS } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aiaoRxPluginStorage } from '../plugin.js';
import { MemoryDirectoryHandle } from './fixtures/memory-storage.js';
import { SETTLE_MS } from './fixtures/settle.js';

const WAL_DIRECTORY = '/pglite/data/pg_wal';

/**
 * 内存里的数据目录；`full` 为真时写不进持久存储，抛浏览器配额用满时的错误。
 *
 * @remarks
 * 与真的 IndexedDB 存储一样，只有改过的文件才写：上次落盘之后没有新的提交（预写日志没动过）时，写满了也不报错。
 */
class QuotaFs extends MemoryFS {
  #flushed = 0;
  full = false;

  override async syncToFs(): Promise<void> {
    const latest = this.#latestCommit();
    if (latest === this.#flushed) return;
    if (this.full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    this.#flushed = latest;
  }

  #latestCommit(): number {
    const { FS } = this.pg!.Module;
    const segments: string[] = FS.readdir(WAL_DIRECTORY);
    return Math.max(...segments.map(name => FS.stat(`${WAL_DIRECTORY}/${name}`).mtime.getTime()));
  }
}

/** 随后就成功的 IndexedDB 请求 */
const succeed = (result?: unknown) => {
  const request = { result, onsuccess: null as (() => void) | null };
  queueMicrotask(() => request.onsuccess?.());
  return request;
};

/** 什么都查不到、写什么都成功的 IndexedDB 事务 */
const emptyTransaction = () => {
  const transaction = {
    oncomplete: null as (() => void) | null,
    objectStore: () => ({ get: () => succeed(), put: () => succeed() })
  };
  setTimeout(() => transaction.oncomplete?.());
  return transaction;
};

/** 客户端打开 `idb://` 库时，自己只用 IndexedDB 记「这个库被打开过几次、有没有恢复到一半」：给它一个空的就够了 */
const emptyIndexedDb = {
  open: () =>
    succeed({ objectStoreNames: { contains: () => false }, transaction: emptyTransaction, close: () => undefined })
};

const textFile = (name: string, content: string): File => new File([content], name, { type: 'text/plain' });

let db: AiaoRx;
let dataDirectory: QuotaFs;

beforeEach(async () => {
  const rootHandle = new MemoryDirectoryHandle();
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => rootHandle }, onLine: true });
  vi.stubGlobal('indexedDB', emptyIndexedDb);
  dataDirectory = new QuotaFs();
  const dbName = `storage-durability-${crypto.randomUUID()}`;
  db = new AiaoRx({
    dbName,
    entities: [],
    multiInstance: false,
    sync: { type: SyncType.None, local: { adapter: 'pglite' } }
  });
  db.adapter('pglite', rx => new AiaoRxAdapterPGlite(rx, { dataDir: `idb://${dbName}`, fs: dataDirectory }));
  db.use(aiaoRxPluginStorage, { rootDir: 'files' });
  await db.connect('pglite');
});

afterEach(async () => {
  dataDirectory.full = false;
  await db.destroy();
  vi.unstubAllGlobals();
});

it('没落盘之后读照常，watch() 收到新版本、订阅不断；后面的写入被拒，腾出空间后重做即可', async () => {
  const { storage } = db;
  const meta = await storage.upload(textFile('a.txt', 'old'));
  const versions: Array<number | null> = [];
  const ended = vi.fn();
  const subscription = storage
    .watch(meta.id)
    .subscribe({ next: current => versions.push(current?.contentVersion ?? null), error: ended, complete: ended });
  await vi.waitFor(() => expect(versions).toEqual([1]), SETTLE_MS);
  dataDirectory.full = true;

  const thrown = await storage.upload(textFile('a.txt', 'new'), { overwrite: true }).catch((error: unknown) => error);

  expect(isDurabilityLostError(thrown)).toBe(true);
  await vi.waitFor(() => expect(versions).toEqual([1, 2]), SETTLE_MS);
  expect(await (await storage.read(meta.id)).text()).toBe('new');
  expect((await storage.list()).map(each => each.opfsPath)).toEqual(['a.txt']);

  await expect(storage.upload(textFile('b.txt', 'later'))).rejects.toMatchObject({ code: 'STORAGE_NOT_WRITABLE' });
  await expect(storage.delete(meta.id)).rejects.toMatchObject({ code: 'STORAGE_NOT_WRITABLE' });
  expect(await (await storage.read(meta.id)).text()).toBe('new');
  expect((await storage.listEntries()).map(entry => entry.name)).toEqual(['a.txt']);

  dataDirectory.full = false;
  await storage.delete(meta.id);
  await vi.waitFor(() => expect(versions).toEqual([1, 2, null]), SETTLE_MS);
  expect(ended).not.toHaveBeenCalled();

  subscription.unsubscribe();
});
