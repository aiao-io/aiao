/**
 * @fileoverview Tauri 的 `dropStorage()`（US-042 AC#5）：经 Rust 宿主的 `drop` 请求删库文件。
 *
 * @remarks
 * 适配器连真实的 stdio 宿主进程；判据是断开之后宿主工作区里再也找不到这个库的文件，日志旁文件一并消失。
 * 用例与 `packages/rx-adapter-electron/src/__tests__/drop-storage.spec.ts` 一一对应。
 */

import { AiaoRx, SyncType } from '@aiao/rx';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { TAURI_ADAPTER_NAME, type AiaoRxAdapterTauri } from '../src/index.js';
import {
  createRustStorageAdapter,
  rustDatabaseFilesOf,
  rustHostStderr,
  stopRustTestHost
} from './rust-adapter-factory.js';

const opened: AiaoRx[] = [];

afterEach(async () => {
  for (const database of opened.splice(0)) await database.disconnectAll();
});

afterAll(() => {
  try {
    expect(rustHostStderr()).toBe('');
  } finally {
    stopRustTestHost();
  }
});

const instanceOf = (dbName: string): AiaoRx =>
  new AiaoRx({ dbName, entities: [], sync: { local: { adapter: TAURI_ADAPTER_NAME }, type: SyncType.None } });

const createDatabase = async () => {
  const dbName = `drop-storage-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const database = instanceOf(dbName);
  let adapter: AiaoRxAdapterTauri | undefined;
  database.adapter(TAURI_ADAPTER_NAME, async db => (adapter = createRustStorageAdapter(db)));
  opened.push(database);
  await database.connect(TAURI_ADAPTER_NAME);
  return { database, adapter: adapter!, dbName };
};

describe('AiaoRxAdapterTauri.dropStorage', () => {
  it('断开之后删掉库文件与日志旁文件', async () => {
    const { database, adapter } = await createDatabase();
    expect(rustDatabaseFilesOf(adapter)).toContain(adapter.databaseName);

    await database.disconnectAll();
    await adapter.dropStorage();

    expect(rustDatabaseFilesOf(adapter)).toEqual([]);
  });

  it('还连着：拒绝，一个文件都不动', async () => {
    const { adapter } = await createDatabase();

    await expect(adapter.dropStorage()).rejects.toThrow(/还连着/);
    expect(rustDatabaseFilesOf(adapter)).toContain(adapter.databaseName);
  });

  // 同一个库文件被另一个实例开着：本实例的守卫看不见它，要靠宿主按库名拦
  it('别的实例还开着同一个库：宿主报 database_busy，文件原样留着', async () => {
    const { adapter, dbName } = await createDatabase();
    // 传原始库名：`config.dbName` 已带核心补上的后缀，再拿去建实例会叠成另一个文件名
    const sibling = createRustStorageAdapter(instanceOf(dbName));
    expect(sibling.databaseName).toBe(adapter.databaseName);

    await expect(sibling.dropStorage()).rejects.toMatchObject({ code: 'database_busy' });
    expect(rustDatabaseFilesOf(adapter)).toContain(adapter.databaseName);
  });

  it('库文件本就不存在：什么都不做', async () => {
    const never = createRustStorageAdapter(instanceOf(`never-opened-${Date.now()}`));

    await expect(never.dropStorage()).resolves.toBeUndefined();
    expect(rustDatabaseFilesOf(never)).toEqual([]);
  });

  it('canDropStorage：库文件由宿主删，答 true', () => {
    expect(createRustStorageAdapter(instanceOf(`can-drop-storage-${Date.now()}`)).canDropStorage()).toBe(true);
  });
});
