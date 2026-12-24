// @vitest-environment node
/**
 * @fileoverview 一次操作的元数据在真实适配器上是一笔事务：要么全写上，要么库与内存里的实体都没动。
 *
 * @remarks
 * `storage-durability.spec.ts` 用的是假仓储，看不到实体状态：事务回滚只还原库里的行，
 * 仍指着新路径的内存实体要由服务自己还原。
 *
 * @module rx-plugin-storage/__tests__/storage-durability-native
 */

import {
  AiaoRx,
  isDurabilityLostError,
  SyncType,
  tryGetEntityStatus,
  type LocalAiaoRxAdapter,
  type TransactionExecutor
} from '@aiao/rx';
import { AiaoRxAdapterElectron, ELECTRON_ADAPTER_NAME, type DesktopHostTransport } from '@aiao/rx-adapter-electron';
import { createElectronFileHost, createElectronSqliteHost } from '@aiao/rx-adapter-electron/host';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDesktopStorageFilesystem } from '../desktop.js';
import type { StorageFileMeta } from '../file-meta.entity.js';
import type { StorageFilesystem } from '../filesystem/storage-filesystem.js';
import { aiaoRxPluginStorage } from '../plugin.js';
import { durabilityLost } from './fixtures/write-failures.js';

/** {@link createNativeStorage} 造出来的一套装置。 */
interface NativeStorageHarness {
  readonly db: AiaoRx;
  close(): Promise<void>;
}

/** 建一个已连接的实例；用完调 `close()` 删掉工作区。 */
async function createNativeStorage(): Promise<NativeStorageHarness> {
  const workspace = await mkdtemp(join(tmpdir(), 'rx-storage-durability-'));
  const files = createElectronFileHost({ resolveStorageRoot: () => join(workspace, 'rx-files') });
  const sqlite = createElectronSqliteHost({
    resolveDatabasePath: name => join(workspace, name),
    postChange: () => undefined
  });
  const transport: DesktopHostTransport = {
    request: payload => (payload.kind.startsWith('file.') ? files.handle(payload) : sqlite.handle(payload)),
    subscribe: () => () => undefined
  };
  const db = new AiaoRx({
    dbName: `storage-durability-${crypto.randomUUID()}`,
    entities: [],
    multiInstance: false,
    sync: { type: SyncType.None, local: { adapter: ELECTRON_ADAPTER_NAME } }
  });
  db.adapter(
    ELECTRON_ADAPTER_NAME,
    rx => new AiaoRxAdapterElectron(rx, { transport, databaseName: 'storage.sqlite3' })
  );
  db.use(aiaoRxPluginStorage, { rootDir: 'files', filesystem: createDesktopStorageFilesystem({ transport }) });
  try {
    await db.connect(ELECTRON_ADAPTER_NAME);
  } catch (error) {
    await db.destroy();
    files.closeAll();
    sqlite.closeAll();
    await rm(workspace, { recursive: true, force: true });
    throw error;
  }
  return {
    db,
    async close(): Promise<void> {
      await db.destroy();
      files.closeAll();
      sqlite.closeAll();
      await rm(workspace, { recursive: true, force: true });
    }
  };
}

type Transaction = LocalAiaoRxAdapter['transaction'];
type TransactionBody = (executor: TransactionExecutor) => Promise<unknown>;

let native: NativeStorageHarness;
let metas: StorageFileMeta[];

const textFile = (name: string, content: string): File => new File([content], name, { type: 'text/plain' });

/** 接管服务直接发起的下一笔事务 */
const interceptCommit = async (commit: (transaction: Transaction, body: TransactionBody) => Promise<unknown>) => {
  const adapter = (await native.db.connect(ELECTRON_ADAPTER_NAME)) as unknown as LocalAiaoRxAdapter;
  const transaction = adapter.transaction.bind(adapter) as Transaction;
  // 公开仓库的每次读写也各是一笔事务，经这个入口发起：让它们绕开下面的拦截
  vi.spyOn(adapter, 'runInTransaction').mockImplementation(transaction);
  return vi
    .spyOn(adapter, 'transaction')
    .mockImplementationOnce((body: TransactionBody) => commit(transaction, body) as never);
};

/** 头一次删以 `prefix` 开头的路径时失败，之后照常 */
const refuseOnce = (filesystem: StorageFilesystem, method: 'removeFile' | 'removeDirectory', prefix: string): void => {
  const remove = filesystem[method].bind(filesystem);
  let armed = true;
  vi.spyOn(filesystem, method).mockImplementation(async path => {
    if (!armed || !path.startsWith(prefix)) return remove(path);
    armed = false;
    throw new Error('file is locked');
  });
};

const storageFilesystem = (): StorageFilesystem =>
  (native.db.storage as unknown as { filesystem: StorageFilesystem }).filesystem;

const contents = async (): Promise<Record<string, string>> => {
  const listed = await native.db.storage.list();
  const entries = await Promise.all(
    listed.map(async meta => [meta.opfsPath, await (await native.db.storage.read(meta.id)).text()] as const)
  );
  return Object.fromEntries(entries);
};

/** 内存里的实体：路径、内容版本，以及有没有标成已删除 */
const entityStates = (): string[] =>
  metas.map(meta => {
    const removed = tryGetEntityStatus(meta)?.removed === true;
    return `${meta.opfsPath}@${meta.contentVersion}${removed ? '（已删除）' : ''}`;
  });

/** 操作没生效：抛的错误不带「已经生效」的错误码，原来的错误放在 `cause` 里 */
const expectNotCommitted = (thrown: unknown, lost: Error): void => {
  expect(thrown).toBeInstanceOf(Error);
  expect(isDurabilityLostError(thrown)).toBe(false);
  expect((thrown as Error).cause).toBe(lost);
};

beforeEach(async () => {
  native = await createNativeStorage();
  metas = [
    await native.db.storage.upload(textFile('a.txt', 'alpha'), { path: '/docs' }),
    await native.db.storage.upload(textFile('b.txt', 'bravo'), { path: '/docs/nested' }),
    await native.db.storage.upload(textFile('a.txt', 'old alpha'), { path: '/guides' })
  ];
});

afterEach(() => native.close());

const ORIGINAL_STATES = ['docs/a.txt@1', 'docs/nested/b.txt@1', 'guides/a.txt@1'];

/** 一次写元数据的操作 */
interface Operation {
  readonly name: string;
  readonly seed?: () => Promise<unknown>;
  readonly run: () => Promise<unknown>;
  /** 做成之后内存里的实体，见 {@link entityStates} */
  readonly states: readonly string[];
  /** 做成之后的文件 */
  readonly done: Record<string, string>;
}

/** 一次覆盖目标的改名 */
interface RenameOperation extends Operation {
  /** 旧目标的备份叫什么开头 */
  readonly backup: string;
}

const RENAMES: readonly RenameOperation[] = [
  {
    name: '目录改名并覆盖目标',
    run: () => native.db.storage.renameDirectory('/docs', 'guides', { overwrite: true }),
    states: ['guides/a.txt@1', 'guides/nested/b.txt@1', 'guides/a.txt@1（已删除）'],
    backup: '.rx-storage-directory-',
    done: { 'guides/a.txt': 'alpha', 'guides/nested/b.txt': 'bravo' }
  },
  {
    name: '文件改名并覆盖目标',
    seed: () => native.db.storage.upload(textFile('c.txt', 'charlie'), { path: '/docs' }),
    run: () => native.db.storage.rename(metas[0].id, 'c.txt', { overwrite: true }),
    states: ['docs/c.txt@1', 'docs/nested/b.txt@1', 'guides/a.txt@1'],
    backup: '.rx-storage-rollback-',
    done: { 'docs/c.txt': 'alpha', 'docs/nested/b.txt': 'bravo', 'guides/a.txt': 'old alpha' }
  }
];

const OPERATIONS: readonly Operation[] = [
  ...RENAMES,
  {
    name: '覆盖上传',
    run: () => native.db.storage.upload(textFile('a.txt', 'new alpha'), { path: '/docs', overwrite: true }),
    states: ['docs/a.txt@2', 'docs/nested/b.txt@1', 'guides/a.txt@1'],
    done: { 'docs/a.txt': 'new alpha', 'docs/nested/b.txt': 'bravo', 'guides/a.txt': 'old alpha' }
  },
  {
    name: '删除',
    run: () => native.db.storage.delete(metas[0].id),
    states: ['docs/a.txt@1（已删除）', 'docs/nested/b.txt@1', 'guides/a.txt@1'],
    done: { 'docs/nested/b.txt': 'bravo', 'guides/a.txt': 'old alpha' }
  }
];

describe.each(OPERATIONS)('$name（真实 SQLite 与磁盘文件）', ({ seed, run, states, done }) => {
  beforeEach(async () => void (await seed?.()));

  it('提交被拒：文件、库与内存里的实体都在原处，之后照样做得成', async () => {
    const before = await contents();
    const commit = await interceptCommit((transaction, body) =>
      transaction(async executor => {
        await body(executor);
        throw new Error('commit refused');
      })
    );

    await expect(run()).rejects.toThrow('commit refused');

    expect(commit).toHaveBeenCalledTimes(1);
    expect(entityStates()).toEqual(ORIGINAL_STATES);
    expect(await contents()).toEqual(before);
    await run();
    expect(await contents()).toEqual(done);
  });

  it('事务体里头报没落盘：一样算没提交', async () => {
    const before = await contents();
    const lost = durabilityLost();
    const failing = {
      getRepository: () => {
        throw lost;
      }
    } as unknown as TransactionExecutor;
    await interceptCommit((transaction, body) => transaction(() => body(failing)));

    const thrown = await run().catch((error: unknown) => error);

    expect(entityStates()).toEqual(ORIGINAL_STATES);
    expect(await contents()).toEqual(before);
    expectNotCommitted(thrown, lost);
  });

  it('已提交、没写进持久存储：文件与元数据都照成功走完，错误照抛', async () => {
    const lost = durabilityLost();
    const commit = await interceptCommit(async (transaction, body) => {
      await transaction(body);
      throw lost;
    });

    await expect(run()).rejects.toBe(lost);

    expect(commit).toHaveBeenCalledTimes(1);
    // 排在 contents() 之前：它会查库，查到的行会写回内存里的实体，盖住没结算的那一份
    expect(entityStates()).toEqual(states);
    expect(await contents()).toEqual(done);
  });
});

describe.each(OPERATIONS.slice(1, 3))('$name，提交之前后装的插件没落盘（真实 connect()）', ({ seed, run }) => {
  beforeEach(async () => void (await seed?.()));

  it('文件与内存里的实体都在原处，不报「已经生效」', async () => {
    const before = await contents();
    const lost = durabilityLost();
    const filesystem = storageFilesystem();
    const openRead = filesystem.openRead.bind(filesystem);
    // 备份旧内容排在全部查询之后、提交之前：这时装上一个装不好的插件，提交要等的 connect() 就会抛它的错误
    vi.spyOn(filesystem, 'openRead').mockImplementationOnce(async path => {
      native.db.use(() => ({ name: 'lateIndex', install: () => Promise.reject(lost) }));
      return openRead(path);
    });

    const thrown = await run().catch((error: unknown) => error);

    const kept = await Promise.all(
      Object.keys(before).map(async path => [path, await (await filesystem.readBlob(path)).text()] as const)
    );
    expect(Object.fromEntries(kept)).toEqual(before);
    expect(entityStates()).toEqual(ORIGINAL_STATES);
    expectNotCommitted(thrown, lost);
  });
});

describe.each(RENAMES)('$name（真实 SQLite 与磁盘文件）', ({ seed, run, backup, done }) => {
  beforeEach(async () => void (await seed?.()));

  it('复制式改名提交之后删不掉源：被覆盖的那条也写回库里，之后照样改得成', async () => {
    const before = await contents();
    const filesystem = storageFilesystem();
    vi.spyOn(filesystem, 'supportsFileMove').mockResolvedValue(false);
    vi.spyOn(filesystem, 'supportsDirectoryMove').mockResolvedValue(false);
    refuseOnce(filesystem, 'removeFile', 'docs/a.txt');
    refuseOnce(filesystem, 'removeDirectory', '/docs');

    await expect(run()).rejects.toThrow('file is locked');

    expect(entityStates()).toEqual(ORIGINAL_STATES);
    expect(await contents()).toEqual(before);
    await run();
    expect(await contents()).toEqual(done);
  });

  it('改名已生效、只剩旧目标的备份删不掉：不撤回，错误照抛，备份留在存储根里', async () => {
    const filesystem = storageFilesystem();
    refuseOnce(filesystem, 'removeFile', backup);
    refuseOnce(filesystem, 'removeDirectory', `/${backup}`);

    await expect(run()).rejects.toThrow('file is locked');

    expect(await contents()).toEqual(done);
    const leftovers: string[] = [];
    for await (const { name } of filesystem.list('/')) {
      if (name.startsWith('.rx-storage-')) leftovers.push(name);
    }
    expect(leftovers).toEqual([expect.stringContaining(backup)]);
  });
});

it('删除提交之后删不掉文件（真实 SQLite 与磁盘文件）：元数据写回库里，之后照样删得掉', async () => {
  const before = await contents();
  refuseOnce(storageFilesystem(), 'removeFile', 'docs/a.txt');

  await expect(native.db.storage.delete(metas[0].id)).rejects.toThrow('file is locked');

  expect(entityStates()).toEqual(ORIGINAL_STATES);
  expect(await contents()).toEqual(before);
  await native.db.storage.delete(metas[0].id);
  expect(await contents()).toEqual({ 'docs/nested/b.txt': 'bravo', 'guides/a.txt': 'old alpha' });
});
