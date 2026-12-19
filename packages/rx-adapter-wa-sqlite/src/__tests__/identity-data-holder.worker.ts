/// <reference lib="webworker" />

/**
 * US-042 AC#3 的夹具：另一个 JavaScript 上下文（独立的 realm 与事件循环，与另一个标签页同源、共用同一套 BroadcastChannel
 * 与 Web Locks）里连着同一个库。收到 `open` 打开库并写一行，回 `opened`；移除方发来释放请求时按 `refuse` 决定放不放，
 * 放开时回 `released`。收到 `freeze` 卡住事件循环一段时间，像被浏览器挂起的后台标签页；收到 `write` 再写一行，回 `written:<行数>`
 * （US-243 AC#3：别处判断库的状态时，本上下文的读写不受影响）。
 *
 * @remarks
 * 与 `opfs-handle-holder.worker.ts` 同一个理由放在这里：Vite 只认同目录下字面写出的 Worker 入口。
 */

import { AiaoRx, cloneEntityClasses, SyncType, type AiaoRxIdentity, type EntityType } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { AiaoRxAdapterWaSqlite } from '../AiaoRxAdapterSqlite.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

type HolderCommand =
  | { readonly type: 'open'; readonly dbName: string; readonly identity: AiaoRxIdentity; readonly refuse: boolean }
  | { readonly type: 'freeze'; readonly ms: number }
  | { readonly type: 'write' };

/** 本上下文开着的库与它的实体类；`write` 往里再写一行 */
let opened: { readonly rx: AiaoRx; readonly Note: EntityType } | undefined;

const saveNote = async (Note: EntityType, title: string): Promise<void> => {
  const note = new Note() as unknown as { title: string; save(): Promise<unknown> };
  note.title = title;
  await note.save();
};

/** 本库里的行数 */
const countNotes = (rx: AiaoRx, Note: EntityType): Promise<number> =>
  firstValueFrom(rx.entityManager.getRepository(Note).count({ where: { combinator: 'and', rules: [] } }));

/**
 * 等本库安静下来：VFS 的存储锁（wa-sqlite WebLocksMixin 的 `lock##<文件>##<种类>`）连续一段时间既没拿着也没在排队。
 *
 * @remarks
 * 连上之后本上下文还会在后台跑几次短事务（跨上下文的变更回读等），每个事务都按 `BEGIN IMMEDIATE` 拿 hint 写锁。
 * 忙等正好落在其中一次里，挂起的上下文就拿着写锁不放（还在排队的申请在忙等期间照样会批下来），移除方开库被它挡住，
 * 测到的就不是「收不到广播」。此刻只有本上下文开着这个库，查到的锁与申请都是自己的。
 */
const storageQuiet = async (dbName: string): Promise<void> => {
  const file = `${dbName}.sqlite`;
  const ofFile = (lock: LockInfo): boolean => lock.name?.startsWith('lock##') === true && lock.name.includes(file);
  let quietSince = performance.now();
  while (performance.now() - quietSince < QUIET_MS) {
    const { held, pending } = await navigator.locks.query();
    if (held?.some(ofFile) || pending?.some(ofFile)) quietSince = performance.now();
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};

/** 判定「安静」要连续多久没有存储锁 */
const QUIET_MS = 500;

/** 像被浏览器挂起的后台标签页：事件循环卡住这么久，期间收不到也回不了任何消息 */
const freeze = (ms: number): void => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // 忙等：不让出事件循环
  }
};

self.onmessage = async (event: MessageEvent<HolderCommand>) => {
  if (event.origin !== '' && event.origin !== self.location.origin) return;
  if (event.data.type === 'freeze') {
    // 挂起的是一个闲着的上下文：先等本库手上的读写都走完（同一连接的语句按序执行，读一次即等前面的写落地），
    // 再等存储锁安静下来（见 storageQuiet）；否则挂起时还拿着锁，移除方开库数待推送就会被它挡住，测到的不是「收不到广播」
    if (!opened) throw new Error('open first');
    await countNotes(opened.rx, opened.Note);
    await storageQuiet(opened.rx.config.dbName);
    self.postMessage('frozen');
    freeze(event.data.ms);
    return;
  }
  if (event.data.type === 'write') {
    if (!opened) throw new Error('open first');
    await saveNote(opened.Note, 'written after the probe');
    self.postMessage(`written:${await countNotes(opened.rx, opened.Note)}`);
    return;
  }
  const { dbName, identity, refuse } = event.data;
  const [Note] = cloneEntityClasses([Todo]);
  const rx = new AiaoRx({
    dbName,
    identity,
    entities: [Note],
    sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None },
    onStorageReleaseRequest: () => {
      self.postMessage(refuse ? 'refused' : 'released');
      return !refuse;
    }
  });
  rx.adapter(
    'wa-sqlite',
    db => new AiaoRxAdapterWaSqlite(db, { vfs: 'IDBBatchAtomicVFS', async: true, wasmPath: asyncWasmPath })
  );
  await rx.connect('wa-sqlite');
  await saveNote(Note, 'held by another context');
  opened = { rx, Note };
  self.postMessage('opened');
};
