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
    self.postMessage('frozen');
    freeze(event.data.ms);
    return;
  }
  if (event.data.type === 'write') {
    if (!opened) throw new Error('open first');
    await saveNote(opened.Note, 'written after the probe');
    const all = { where: { combinator: 'and' as const, rules: [] } };
    const count = await firstValueFrom(opened.rx.entityManager.getRepository(opened.Note).count(all));
    self.postMessage(`written:${count}`);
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
