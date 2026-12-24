/**
 * @fileoverview 元数据写入失败时，文件体与元数据的一致性：没提交就撤回，已提交、没写进持久存储就照成功走完。
 *
 * @remarks
 * 断言的是整个存储根与全部元数据的合并快照（见 {@link snapshot}），不是单个文件：
 * 「元数据指向不存在的文件」「内容换回旧的」「留下孤儿文件或临时备份」都会让快照对不上。
 *
 * 没提交时抛的错误不能带 `DURABILITY_LOST`（见 {@link expectNotCommitted}）：调用方看到这个错误码就不再重做。
 *
 * @module rx-plugin-storage/__tests__/storage-durability
 */

import { isDurabilityLostError } from '@aiao/rx';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createOpfsStorageFilesystem } from '../filesystem/opfs-filesystem.js';
import type { StorageFilesystem, StorageFilesystemFactory } from '../filesystem/storage-filesystem.js';
import type { AiaoRxFileStorage } from '../storage.service.js';
import {
  createService,
  FakeStorageFileMeta,
  MemoryDirectoryHandle,
  type MemoryStorageHarness
} from './fixtures/memory-storage.js';
import { SETTLE_MS } from './fixtures/settle.js';
import {
  exhaustQuota,
  loseCommits,
  loseConnection,
  loseQuery,
  loseReadiness,
  refuseWrites
} from './fixtures/write-failures.js';

/** 一条路径上的文件内容与元数据（`id@contentVersion`）；缺哪一半，哪一半就是 `null` */
interface StoredEntry {
  content: string | null;
  meta: string | null;
}

const REMOTE_URL = 'https://example.test/remote.txt';

let rootHandle: MemoryDirectoryHandle;

/** 换成空的存储根与空的元数据表 */
const resetStorage = (): void => {
  rootHandle = new MemoryDirectoryHandle();
  FakeStorageFileMeta.reset();
};

beforeEach(() => {
  resetStorage();
  Object.defineProperty(globalThis, 'navigator', {
    value: { storage: { getDirectory: async () => rootHandle }, onLine: true },
    configurable: true
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('remote', { headers: { 'content-type': 'text/plain' } }))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const textFile = (name: string, content: string): File => new File([content], name, { type: 'text/plain' });

const stored = (content: string, meta: string): StoredEntry => ({ content, meta });

const collectFiles = async (
  directory: MemoryDirectoryHandle,
  prefix: string,
  files: Map<string, string>
): Promise<Map<string, string>> => {
  for (const [name, handle] of directory.files) files.set(prefix + name, await handle.currentBlob.text());
  for (const [name, child] of directory.directories) await collectFiles(child, `${prefix}${name}/`, files);
  return files;
};

/** 存储根里的每个文件（含临时文件）与每条元数据，按路径合并。绕过服务直接读：服务不列没有元数据的文件。 */
const snapshot = async (): Promise<Record<string, StoredEntry>> => {
  const files = await collectFiles(await rootHandle.getDirectoryHandle('files', { create: true }), '', new Map());
  const metas = new Map(
    [...FakeStorageFileMeta.store.values()].map(meta => [meta.opfsPath, `${meta.id}@${meta.contentVersion}`])
  );
  const paths = [...new Set([...files.keys(), ...metas.keys()])].sort();
  return Object.fromEntries(
    paths.map(path => [path, { content: files.get(path) ?? null, meta: metas.get(path) ?? null }])
  );
};

/** 存储根里每个文件的内容，临时备份单独放一份：`[正常路径上的, 备份]` */
const splitBackups = async (): Promise<[Record<string, string>, Record<string, string>]> => {
  const files = [...(await collectFiles(rootHandle.directories.get('files')!, '', new Map()))];
  const isBackup = ([path]: [string, string]): boolean => path.startsWith('.rx-storage-');
  return [Object.fromEntries(files.filter(file => !isBackup(file))), Object.fromEntries(files.filter(isBackup))];
};

/** 在 `factory` 造的后端（默认是 OPFS）上换掉几个方法 */
const overrideFilesystem =
  (
    override: (base: StorageFilesystem) => Partial<StorageFilesystem>,
    factory: StorageFilesystemFactory = createOpfsStorageFilesystem
  ): StorageFilesystemFactory =>
  (rootDir, context) => {
    const base = factory(rootDir, context);
    const overrides = override(base);
    return new Proxy(base, {
      get(target, property) {
        if (Object.hasOwn(overrides, property)) return overrides[property as keyof StorageFilesystem];
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
    });
  };

const parentAndName = (path: string): [MemoryDirectoryHandle, string] => {
  const segments = path.split('/').filter(Boolean);
  const name = segments.pop()!;
  let parent = rootHandle.directories.get('files')!;
  for (const segment of segments) parent = parent.directories.get(segment)!;
  return [parent, name];
};

const relocate =
  (kind: 'files' | 'directories') =>
  async (fromPath: string, toPath: string): Promise<void> => {
    const [fromParent, fromName] = parentAndName(fromPath);
    const [toParent, toName] = parentAndName(toPath);
    const entries = fromParent[kind] as Map<string, unknown>;
    const handle = entries.get(fromName);
    entries.delete(fromName);
    (toParent[kind] as Map<string, unknown>).set(toName, handle);
  };

const moveError = new Error('cannot be moved back');

/** 支持原生 move 的后端：改名走移动，不走复制；`blocked` 判定为真的那些移动会失败 */
const movable = (blocked: (fromPath: string, toPath: string) => boolean = () => false): StorageFilesystemFactory => {
  const moving = (kind: 'files' | 'directories') => async (fromPath: string, toPath: string) => {
    if (blocked(fromPath, toPath)) throw moveError;
    await relocate(kind)(fromPath, toPath);
  };
  return overrideFilesystem(() => ({
    supportsFileMove: async () => true,
    moveFile: moving('files'),
    supportsDirectoryMove: async () => true,
    moveDirectory: moving('directories')
  }));
};

/** 不区分大小写的卷：`A.txt` 与 `a.txt` 是同一个物理文件 */
const caseInsensitiveFilesystem = overrideFilesystem(base => ({
  fileExists: path => base.fileExists(path.toLowerCase()),
  readBlob: path => base.readBlob(path.toLowerCase()),
  openRead: path => base.openRead(path.toLowerCase()),
  openWrite: path => base.openWrite(path.toLowerCase()),
  removeFile: path => base.removeFile(path.toLowerCase())
}));

const removalError = new Error('file is locked');

/** 删不掉路径以 `prefix` 开头的文件与目录的后端 */
const undeletable = (prefix: string, factory?: StorageFilesystemFactory): StorageFilesystemFactory =>
  overrideFilesystem(base => {
    const removing = (remove: (target: string) => Promise<void>) => (target: string) =>
      target.startsWith(prefix) ? Promise.reject(removalError) : remove(target);
    return {
      removeFile: removing(target => base.removeFile(target)),
      removeDirectory: removing(target => base.removeDirectory(target))
    };
  }, factory);

const restoreError = new Error('disk full');

/** 旧内容从什么时候起还原不了 */
interface Breakage {
  current: boolean;
}

/** 置位之后，`method` 一碰以 `prefix` 开头的路径就失败的后端 */
const breaking = (
  broken: Breakage,
  method: 'openRead' | 'openWrite' | 'directoryExists',
  prefix: string,
  factory?: StorageFilesystemFactory
): StorageFilesystemFactory =>
  overrideFilesystem(
    base => ({
      [method]: (path: string) =>
        broken.current && path.startsWith(prefix) ? Promise.reject(restoreError) : base[method](path)
    }),
    factory
  );

/** 下一笔元数据写入一发起就置位：在它之前写新内容照常，之后还原旧内容失败 */
const breakOnMetaWrite = ({ adapter }: MemoryStorageHarness, broken: Breakage): void => {
  const transaction = adapter.transaction.getMockImplementation()!;
  adapter.transaction.mockImplementation(fun => {
    broken.current = true;
    return transaction(fun);
  });
};

/** 操作抛出的 `AggregateError` */
const aggregateOf = async (operation: Promise<unknown>): Promise<AggregateError> => {
  const thrown = await operation.catch((error: unknown) => error);
  expect(thrown).toBeInstanceOf(AggregateError);
  return thrown as AggregateError;
};

/** 点名位置的错误，原来的错误放在 `cause` 里 */
const locating = (cause: Error): unknown => expect.objectContaining({ cause });

const expectMessage = ({ message }: Error, parts: readonly string[]): void =>
  parts.forEach(part => expect(message).toContain(part));

const seedFiles = async (service: AiaoRxFileStorage): Promise<void> => {
  await service.upload(textFile('source.txt', 'source'), { path: '/docs' });
  await service.upload(textFile('target.txt', 'target'), { path: '/docs' });
};

const seedDirectories = async (service: AiaoRxFileStorage): Promise<void> => {
  await service.upload(textFile('a.txt', 'alpha'), { path: '/docs' });
  await service.upload(textFile('b.txt', 'bravo'), { path: '/docs/nested' });
  await service.upload(textFile('a.txt', 'old alpha'), { path: '/guides' });
  await service.upload(textFile('old.txt', 'old only'), { path: '/guides/archive' });
};

const DIRECTORY_REPLACED = {
  'guides/a.txt': stored('alpha', 'meta-1@1'),
  'guides/nested/b.txt': stored('bravo', 'meta-2@1')
};

/** 一次会写元数据的操作：怎么准备、怎么跑 */
interface Runnable {
  readonly name: string;
  readonly filesystem?: StorageFilesystemFactory;
  readonly seed?: (service: AiaoRxFileStorage) => Promise<void>;
  readonly run: (service: AiaoRxFileStorage) => Promise<unknown>;
}

/** 再加上做成之后该留下什么 */
interface Operation extends Runnable {
  /** 操作做成之后的快照 */
  readonly done: Record<string, StoredEntry>;
}

const OPERATIONS: readonly Operation[] = [
  {
    name: '上传新文件',
    run: service => service.upload(textFile('a.txt', 'new')),
    done: { 'a.txt': stored('new', 'meta-1@1') }
  },
  {
    name: '覆盖上传',
    seed: async service => void (await service.upload(textFile('a.txt', 'old'))),
    run: service => service.upload(textFile('a.txt', 'new'), { overwrite: true }),
    done: { 'a.txt': stored('new', 'meta-1@2') }
  },
  {
    name: '覆盖没有元数据的文件',
    seed: async service => {
      await service.upload(textFile('a.txt', 'orphan'));
      FakeStorageFileMeta.reset();
    },
    run: service => service.upload(textFile('a.txt', 'new'), { overwrite: true }),
    done: { 'a.txt': stored('new', 'meta-1@1') }
  },
  {
    name: '远程拉取',
    run: service => service.fetch('images/remote.txt', { url: REMOTE_URL }),
    done: { 'images/remote.txt': stored('remote', 'meta-1@1') }
  },
  {
    name: '远程拉取，元数据在、文件没了',
    seed: async service => {
      await service.upload(textFile('remote.txt', 'old'), { path: '/images' });
      parentAndName('images/remote.txt')[0].files.clear();
    },
    run: service => service.fetch('images/remote.txt', { url: REMOTE_URL }),
    done: { 'images/remote.txt': stored('remote', 'meta-1@2') }
  },
  ...[
    { by: '复制', filesystem: createOpfsStorageFilesystem },
    { by: '移动', filesystem: movable() }
  ].flatMap(({ by, filesystem }): Operation[] => [
    {
      name: `文件改名（${by}）`,
      filesystem,
      seed: async service => void (await service.upload(textFile('source.txt', 'source'), { path: '/docs' })),
      run: service => service.rename('meta-1', 'target.txt'),
      done: { 'docs/target.txt': stored('source', 'meta-1@1') }
    },
    {
      name: `文件改名并覆盖目标（${by}）`,
      filesystem,
      seed: seedFiles,
      run: service => service.rename('meta-1', 'target.txt', { overwrite: true }),
      done: { 'docs/target.txt': stored('source', 'meta-1@1') }
    },
    {
      name: `目录改名并覆盖目标（${by}）`,
      filesystem,
      seed: seedDirectories,
      run: service => service.renameDirectory('/docs', 'guides', { overwrite: true }),
      done: DIRECTORY_REPLACED
    }
  ]),
  {
    name: '删除',
    seed: async service => void (await service.upload(textFile('a.txt', 'old'))),
    run: service => service.delete('meta-1'),
    done: {}
  }
];

const prepare = async (operation: Runnable): Promise<MemoryStorageHarness> => {
  const harness = createService({ filesystem: operation.filesystem });
  await operation.seed?.(harness.service);
  return harness;
};

describe.each(OPERATIONS)('$name：元数据写入失败', operation => {
  it('已提交、没写进持久存储：文件体照成功走完，错误照抛', async () => {
    const harness = await prepare(operation);
    const lost = exhaustQuota(harness);

    await expect(operation.run(harness.service)).rejects.toBe(lost);

    expect(await snapshot()).toEqual(operation.done);
  });

  it('没提交：文件体与元数据都回到操作之前', async () => {
    const harness = await prepare(operation);
    const before = await snapshot();
    const refused = refuseWrites(harness);

    await expect(operation.run(harness.service)).rejects.toBe(refused);

    expect(await snapshot()).toEqual(before);
  });
});

/** 操作没生效：抛的错误不带「已经生效」的错误码，原来的错误放在 `cause` 里 */
const expectNotCommitted = (thrown: unknown, lost: Error): void => {
  expect(thrown).toBeInstanceOf(Error);
  expect(isDurabilityLostError(thrown)).toBe(false);
  expect((thrown as Error).cause).toBe(lost);
};

describe('提交之前报没落盘：操作没有生效', () => {
  const QUERYING: readonly Runnable[] = [
    ...OPERATIONS,
    { name: '清空全部', seed: seedDirectories, run: service => service.clear() },
    { name: '清空一个目录', seed: seedDirectories, run: service => service.clear('/docs') }
  ];

  /** 操作会调几次 `callee`，就让它从第几次起失败各跑一遍：每一遍文件体与元数据都不动 */
  const expectUntouched = async (
    operation: Runnable,
    callee: (harness: MemoryStorageHarness) => Pick<Mock, 'mock' | 'mockClear'>,
    lose: (harness: MemoryStorageHarness, skip: number) => Error
  ): Promise<void> => {
    const counting = await prepare(operation);
    const counted = callee(counting);
    counted.mockClear();
    await operation.run(counting.service);
    const calls = counted.mock.calls.length;
    expect(calls).toBeGreaterThan(0);

    for (let skip = 0; skip < calls; skip += 1) {
      resetStorage();
      const harness = await prepare(operation);
      const before = await snapshot();
      const lost = lose(harness, skip);

      const thrown = await operation.run(harness.service).catch((error: unknown) => error);

      expect(await snapshot(), `第 ${skip + 1} 次`).toEqual(before);
      expectNotCommitted(thrown, lost);
    }
  };

  it.each(QUERYING)('$name：哪一次查询报错，文件体与元数据都不动', operation =>
    expectUntouched(operation, ({ repository }) => vi.spyOn(repository, 'find'), loseQuery)
  );

  it.each(OPERATIONS)('$name：从哪一次 connect() 起报错（含提交段里那次），文件体与元数据都不动', operation =>
    expectUntouched(operation, ({ rx }) => rx.connect, loseConnection)
  );

  it.each(OPERATIONS)('$name：事务体还没跑就报错，文件体与元数据都不动', async operation => {
    const harness = await prepare(operation);
    const before = await snapshot();
    const lost = loseReadiness(harness);

    const thrown = await operation.run(harness.service).catch((error: unknown) => error);

    expect(await snapshot()).toEqual(before);
    expectNotCommitted(thrown, lost);
  });

  it('只读的调用也不报「已经生效」', async () => {
    const harness = createService();
    const meta = await harness.service.upload(textFile('a.txt', 'old'));

    const query = loseQuery(harness);
    expectNotCommitted(await harness.service.read(meta.id).catch((error: unknown) => error), query);
    const connection = loseConnection(harness);
    expectNotCommitted(await harness.service.list().catch((error: unknown) => error), connection);
  });
});

describe('远程拉取：下载用的临时文件删不掉', () => {
  const temporaryFile = '.rx-storage-fetch-';
  const fetchRemote = (service: AiaoRxFileStorage): Promise<Blob> =>
    service.fetch('images/remote.txt', { url: REMOTE_URL });

  it('元数据没落盘：文件与元数据都在，抛的仍是没落盘的错误', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = createService({ filesystem: undeletable(temporaryFile) });
    const lost = exhaustQuota(harness);

    await expect(fetchRemote(harness.service)).rejects.toBe(lost);

    expect(await snapshot()).toMatchObject({ 'images/remote.txt': stored('remote', 'meta-1@1') });
    expect(report).toHaveBeenCalledWith(expect.any(String), removalError);
  });

  it('元数据没提交：抛的仍是原来的错误', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = createService({ filesystem: undeletable(temporaryFile) });
    const refused = refuseWrites(harness);

    await expect(fetchRemote(harness.service)).rejects.toBe(refused);

    expect(Object.keys(await snapshot())).toEqual([expect.stringContaining(temporaryFile)]);
    expect(report).toHaveBeenCalledWith(expect.any(String), removalError);
  });

  it('拉取成功：文件与元数据都在，删不掉的错误照抛', async () => {
    const { service } = createService({ filesystem: undeletable(temporaryFile) });

    await expect(fetchRemote(service)).rejects.toBe(removalError);

    expect(await snapshot()).toMatchObject({ 'images/remote.txt': stored('remote', 'meta-1@1') });
  });
});

describe('别名上传：元数据写入失败', () => {
  const seedAlias = async (): Promise<MemoryStorageHarness> => {
    const harness = createService({ filesystem: caseInsensitiveFilesystem });
    await harness.service.upload(textFile('a.txt', 'first'));
    return harness;
  };

  it('已提交、没写进持久存储：两条元数据各有自己的文件，错误照抛', async () => {
    const harness = await seedAlias();
    const lost = exhaustQuota(harness);

    await expect(harness.service.upload(textFile('A.txt', 'second'), { overwrite: true })).rejects.toBe(lost);

    const alias = FakeStorageFileMeta.store.get('meta-2')!.opfsPath;
    expect(alias).toMatch(/^A\.txt\.alias-/);
    const entries = await snapshot();
    expect(entries['a.txt']).toEqual(stored('first', 'meta-1@1'));
    expect(entries[alias.toLowerCase()]?.content).toBe('second');
  });

  it('没提交：只剩原来那个文件', async () => {
    const harness = await seedAlias();
    const refused = refuseWrites(harness);

    await expect(harness.service.upload(textFile('A.txt', 'second'), { overwrite: true })).rejects.toBe(refused);

    expect(await snapshot()).toEqual({ 'a.txt': stored('first', 'meta-1@1') });
  });
});

describe('clear()：一个文件的删除已提交、没写进持久存储', () => {
  // 删掉的文件腾出了空间，后面的写入又写得进去：正是存储写满时靠 clear() 自救的情形
  const loseFirstRemoval = (harness: MemoryStorageHarness): Error => loseCommits(harness, 1);

  it('清空全部：接着删完，最后把错误抛出', async () => {
    const harness = createService();
    await seedDirectories(harness.service);
    const lost = loseFirstRemoval(harness);

    await expect(harness.service.clear()).rejects.toBe(lost);

    expect(await snapshot()).toEqual({});
    expect(await harness.service.listEntries()).toEqual([]);
  });

  it('清空一个目录：接着删完，目录之外的不动', async () => {
    const harness = createService();
    await seedDirectories(harness.service);
    const lost = loseFirstRemoval(harness);

    await expect(harness.service.clear('/docs')).rejects.toBe(lost);

    expect(await snapshot()).toEqual({
      'guides/a.txt': stored('old alpha', 'meta-3@1'),
      'guides/archive/old.txt': stored('old only', 'meta-4@1')
    });
    expect((await harness.service.listEntries()).map(entry => entry.name)).toEqual(['guides']);
  });

  it('没腾出空间，后面的删不了：停在那里，剩下的文件与元数据都还在', async () => {
    const harness = createService();
    await seedFiles(harness.service);
    exhaustQuota(harness);

    await expect(harness.service.clear()).rejects.toMatchObject({ code: 'STORAGE_NOT_WRITABLE' });

    expect(await snapshot()).toEqual({ 'docs/target.txt': stored('target', 'meta-2@1') });
  });
});

describe('提交之后，文件体那一步自己又失败', () => {
  const CASES: ReadonlyArray<Operation & { undeletable: string }> = [
    {
      name: '文件改名（复制）删不掉源文件',
      undeletable: 'docs/source.txt',
      seed: seedFiles,
      run: service => service.rename('meta-1', 'target.txt', { overwrite: true }),
      done: {
        'docs/source.txt': { content: 'source', meta: null },
        'docs/target.txt': stored('source', 'meta-1@1')
      }
    },
    {
      name: '目录改名（复制）删不掉源目录',
      undeletable: '/docs',
      seed: seedDirectories,
      run: service => service.renameDirectory('/docs', 'guides', { overwrite: true }),
      done: {
        'docs/a.txt': { content: 'alpha', meta: null },
        'docs/nested/b.txt': { content: 'bravo', meta: null },
        ...DIRECTORY_REPLACED
      }
    },
    {
      name: '删除时删不掉文件',
      undeletable: 'a.txt',
      seed: async service => void (await service.upload(textFile('a.txt', 'old'))),
      run: service => service.delete('meta-1'),
      done: { 'a.txt': { content: 'old', meta: null } }
    }
  ];

  it.each(CASES)('$name，元数据没落盘：不撤回，抛的仍是没落盘的错误', async operation => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = await prepare({ ...operation, filesystem: undeletable(operation.undeletable) });
    const lost = exhaustQuota(harness);

    await expect(operation.run(harness.service)).rejects.toBe(lost);

    expect(await snapshot()).toMatchObject(operation.done);
    expect(report).toHaveBeenCalledWith(expect.any(String), removalError);
  });

  it.each(CASES)('$name，元数据已落盘、却撤不回来：元数据指向的文件原样留着', async operation => {
    const harness = await prepare({ ...operation, filesystem: undeletable(operation.undeletable) });
    const refused = refuseWrites(harness, 1);

    const thrown = await aggregateOf(operation.run(harness.service));

    const [first, second] = thrown.errors as [Error, Error];
    expect(first).toBe(removalError);
    expect([second, second.cause]).toContain(refused);
    expectMessage(thrown, [removalError.message, refused.message]);
    expect(await snapshot()).toMatchObject(operation.done);
  });

  it.each([
    { ...CASES[0], source: 'docs/source.txt', target: 'docs/target.txt', overwritten: ['target'] },
    { ...CASES[1], source: '/docs', target: '/guides', overwritten: ['old alpha', 'old only'] }
  ])(
    '$name，元数据又改不回去：错误说的是元数据，写明内容与旧目标的备份在哪',
    async ({ source, target, ...operation }) => {
      const harness = await prepare({ ...operation, filesystem: undeletable(operation.undeletable) });
      refuseWrites(harness, 1);

      const thrown = await aggregateOf(operation.run(harness.service));

      const [, backups] = await splitBackups();
      expect(Object.values(backups)).toEqual(operation.overwritten);
      expectMessage(thrown, [
        `metadata from ${target} back to ${source}`,
        `the source content is at ${target}`,
        Object.keys(backups)[0].split('/')[0]
      ]);
      expect(thrown.message).not.toContain('Could not restore');
    }
  );

  it.each([
    { name: '撤回的那一笔没落盘', lose: true },
    { name: '撤回的那一笔正常提交', lose: false }
  ])('文件改名（复制）删不掉源文件，$name，旧目标又写不回去：每个错误都抛出，写明备份在哪', async ({ lose }) => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = { current: false };
    const filesystem = undeletable('docs/source.txt', breaking(broken, 'openWrite', 'docs/target.txt'));
    const harness = await prepare({ ...CASES[0], filesystem });
    const lost = lose ? [exhaustQuota(harness, 1)] : [];
    breakOnMetaWrite(harness, broken);

    const thrown = await aggregateOf(CASES[0].run(harness.service));

    expect(thrown.errors).toEqual([removalError, ...lost, locating(restoreError)]);
    const [kept, backups] = await splitBackups();
    expect(kept).toEqual({ 'docs/source.txt': 'source', 'docs/target.txt': 'source' });
    expect(Object.values(backups)).toEqual(['target']);
    expectMessage(thrown, ['docs/target.txt', ...Object.keys(backups), restoreError.message]);
    expect([...FakeStorageFileMeta.store.values()].map(meta => meta.opfsPath).sort()).toEqual(Object.keys(kept));
    expect(report).not.toHaveBeenCalled();
  });

  it.each(CASES)('$name，元数据已落盘、撤回的那一笔没落盘：照样整个撤回，两个错误都带上', async operation => {
    const harness = await prepare({ ...operation, filesystem: undeletable(operation.undeletable) });
    const before = await snapshot();
    const lost = exhaustQuota(harness, 1);

    const thrown = await operation.run(harness.service).catch((error: unknown) => error);

    expect((thrown as AggregateError).errors).toEqual([removalError, lost]);
    expect(await snapshot()).toEqual(before);
  });

  it.each(CASES)('$name，元数据已落盘：整个撤回', async operation => {
    const harness = await prepare({ ...operation, filesystem: undeletable(operation.undeletable) });
    const before = await snapshot();

    await expect(operation.run(harness.service)).rejects.toBe(removalError);

    expect(await snapshot()).toEqual(before);
  });
});

describe('移动式改名没提交，源又移不回来：不还原目标，错误里写明源的内容与旧目标的备份在哪', () => {
  const renameFile = (service: AiaoRxFileStorage) => service.rename('meta-1', 'target.txt', { overwrite: true });
  const renameDirectory = (service: AiaoRxFileStorage) =>
    service.renameDirectory('/docs', 'guides', { overwrite: true });
  const CASES = [
    {
      name: '文件改名并覆盖目标',
      source: 'docs/source.txt',
      target: 'docs/target.txt',
      seed: seedFiles,
      run: renameFile,
      moved: { 'docs/target.txt': 'source' },
      backup: ['target']
    },
    {
      name: '文件改名，没有旧目标',
      source: 'docs/source.txt',
      target: 'docs/target.txt',
      seed: async (service: AiaoRxFileStorage) =>
        void (await service.upload(textFile('source.txt', 'source'), { path: '/docs' })),
      run: renameFile,
      moved: { 'docs/target.txt': 'source' },
      backup: []
    },
    {
      name: '目录改名并覆盖目标',
      source: '/docs',
      target: '/guides',
      seed: seedDirectories,
      run: renameDirectory,
      moved: { 'guides/a.txt': 'alpha', 'guides/nested/b.txt': 'bravo' },
      backup: ['old alpha', 'old only']
    },
    {
      name: '目录改名，没有旧目标',
      source: '/docs',
      target: '/guides',
      seed: async (service: AiaoRxFileStorage) =>
        void (await service.upload(textFile('a.txt', 'alpha'), { path: '/docs' })),
      run: renameDirectory,
      moved: { 'guides/a.txt': 'alpha' },
      backup: []
    }
  ];

  it.each(CASES)('$name', async ({ source, target, moved, backup, ...operation }) => {
    const harness = await prepare({ ...operation, filesystem: movable((_, toPath) => toPath === source) });
    const refused = refuseWrites(harness);

    const thrown = await aggregateOf(operation.run(harness.service));

    expect(thrown.errors).toEqual([refused, locating(moveError)]);
    const [kept, backups] = await splitBackups();
    expect(kept).toEqual(moved);
    expect(Object.values(backups)).toEqual(backup);
    expectMessage(thrown, [source, `the source content is at ${target}`, moveError.message]);
    const backupRoots = Object.keys(backups).map(path => path.split('/')[0]);
    expectMessage(thrown, backupRoots);
    expect(thrown.message.includes('.rx-storage-')).toBe(backup.length > 0);
  });
});

describe('移动式目录改名撤回时，旧目标的备份移不回去：错误里写明它在哪', () => {
  const fromBackup = (fromPath: string): boolean => fromPath.startsWith('/.rx-storage-directory-');

  it.each([
    { name: '源移不到目标', blocked: (_: string, toPath: string) => toPath === '/guides', refuse: false },
    { name: '元数据没提交', blocked: fromBackup, refuse: true }
  ])('$name', async ({ blocked, refuse }) => {
    const harness = createService({ filesystem: movable(blocked) });
    await seedDirectories(harness.service);
    const cause = refuse ? refuseWrites(harness) : moveError;

    const thrown = await aggregateOf(harness.service.renameDirectory('/docs', 'guides', { overwrite: true }));

    expect(thrown.errors).toEqual([cause, locating(moveError)]);
    const [kept, backups] = await splitBackups();
    expect(kept).toEqual({ 'docs/a.txt': 'alpha', 'docs/nested/b.txt': 'bravo' });
    expect(Object.values(backups)).toEqual(['old alpha', 'old only']);
    expectMessage(thrown, ['/guides', `/${Object.keys(backups)[0].split('/')[0]}`]);
    expect(thrown.message).not.toContain('the source content is at');
  });
});

describe('旧内容写不回文件：备份还在，错误里写明目标与备份在哪', () => {
  /** 一次覆盖已有文件的操作 */
  interface Overwrite extends Runnable {
    readonly target: string;
    /** 目标里原来的内容 */
    readonly old: string;
  }

  const WRITES: readonly Overwrite[] = [
    {
      name: '覆盖上传',
      target: 'a.txt',
      old: 'old',
      seed: async service => void (await service.upload(textFile('a.txt', 'old'))),
      run: service => service.upload(textFile('a.txt', 'new'), { overwrite: true })
    },
    {
      name: '远程拉取，覆盖没有元数据的文件',
      target: 'images/remote.txt',
      old: 'old',
      seed: async service => {
        await service.upload(textFile('remote.txt', 'old'), { path: '/images' });
        FakeStorageFileMeta.reset();
      },
      run: service => service.fetch('images/remote.txt', { url: REMOTE_URL })
    },
    {
      name: '文件改名（复制）',
      target: 'docs/target.txt',
      old: 'target',
      seed: seedFiles,
      run: service => service.rename('meta-1', 'target.txt', { overwrite: true })
    }
  ];
  const MOVE: Overwrite = { ...WRITES[2], name: '文件改名（移动）', filesystem: movable() };

  /** 备份只有一份，错误里写着它的路径与目标，原来的错误在 `cause` 里 */
  const expectBackupNamed = async (thrown: AggregateError, first: Error, { target, old }: Overwrite): Promise<void> => {
    expect(thrown.errors).toEqual([first, locating(restoreError)]);
    const [, backups] = await splitBackups();
    expect(Object.values(backups)).toEqual([old]);
    expectMessage(thrown, [first.message, target, ...Object.keys(backups), restoreError.message]);
  };

  it.each(
    [...WRITES, MOVE].flatMap(operation => [
      { ...operation, step: '读不出备份', method: 'openRead' as const, prefix: '.rx-storage-rollback-' },
      { ...operation, step: '写不回目标', method: 'openWrite' as const, prefix: operation.target }
    ])
  )('$name，元数据没提交，$step', async ({ method, prefix, ...operation }) => {
    const broken = { current: false };
    const harness = await prepare({
      ...operation,
      filesystem: breaking(broken, method, prefix, operation.filesystem)
    });
    const refused = refuseWrites(harness);
    breakOnMetaWrite(harness, broken);

    await expectBackupNamed(await aggregateOf(operation.run(harness.service)), refused, operation);
  });

  it.each(WRITES)('$name，新内容写不进去，旧内容也写不回去', async operation => {
    const broken = { current: false };
    const harness = await prepare({ ...operation, filesystem: breaking(broken, 'openWrite', operation.target) });
    broken.current = true;

    await expectBackupNamed(await aggregateOf(operation.run(harness.service)), restoreError, operation);
  });
});

describe('复制式目录改名撤回时，旧目标写不回去：备份目录留着，错误里写明它在哪', () => {
  const CASES = [
    { name: '元数据没提交', locked: 'none', fail: refuseWrites, errors: (refused: Error) => [refused] },
    { name: '提交之后删不掉源目录', locked: '/docs', fail: () => removalError, errors: () => [removalError] },
    {
      name: '提交之后删不掉源目录，撤回的那一笔没落盘',
      locked: '/docs',
      fail: (harness: MemoryStorageHarness) => exhaustQuota(harness, 1),
      errors: (lost: Error) => [removalError, lost]
    }
  ].flatMap(failure => [
    { ...failure, step: '写不回目标', method: 'openWrite' as const, prefix: 'guides/archive/old.txt' },
    { ...failure, step: '查不到备份目录在不在', method: 'directoryExists' as const, prefix: '/.rx-storage-journal-' }
  ]);

  it.each(CASES)('$name，$step', async ({ locked, fail, errors, method, prefix }) => {
    const broken = { current: false };
    const harness = createService({ filesystem: undeletable(locked, breaking(broken, method, prefix)) });
    await seedDirectories(harness.service);
    const failure = fail(harness);
    breakOnMetaWrite(harness, broken);

    const thrown = await aggregateOf(harness.service.renameDirectory('/docs', 'guides', { overwrite: true }));

    const [kept, backups] = await splitBackups();
    expect(kept).toMatchObject({ 'docs/a.txt': 'alpha', 'docs/nested/b.txt': 'bravo' });
    expect(Object.values(backups)).toEqual(['old alpha', 'old only']);
    expect(thrown.errors).toEqual([...errors(failure), locating(restoreError)]);
    expectMessage(thrown, ['/guides', `/${Object.keys(backups)[0].split('/')[0]}`, restoreError.message]);
    expect([...FakeStorageFileMeta.store.values()].map(meta => meta.opfsPath)).toEqual([
      'docs/a.txt',
      'docs/nested/b.txt',
      'guides/a.txt',
      'guides/archive/old.txt'
    ]);
  });
});

it('没写进持久存储的改动照样通知 watch()', async () => {
  const harness = createService();
  const { service } = harness;
  const meta = await service.upload(textFile('a.txt', 'old'));
  const versions: Array<number | null> = [];
  const subscription = service.watch(meta.id).subscribe(current => versions.push(current?.contentVersion ?? null));
  await vi.waitFor(() => expect(versions).toEqual([1]), SETTLE_MS);
  const lost = loseCommits(harness, 2);

  await expect(service.upload(textFile('a.txt', 'new'), { overwrite: true })).rejects.toBe(lost);
  await vi.waitFor(() => expect(versions).toEqual([1, 2]), SETTLE_MS);
  await expect(service.delete(meta.id)).rejects.toBe(lost);
  await vi.waitFor(() => expect(versions).toEqual([1, 2, null]), SETTLE_MS);

  subscription.unsubscribe();
});

describe.each([
  { name: '文件改名', run: (service: AiaoRxFileStorage) => service.rename('meta-1', 'b.txt'), path: 'docs/b.txt' },
  {
    name: '目录改名',
    run: (service: AiaoRxFileStorage) => service.renameDirectory('/docs', 'guides'),
    path: 'guides/a.txt'
  }
])('$name 之后 watch() 收到新路径', ({ run, path }) => {
  it.each([
    { name: '正常提交', lostCommits: 0 },
    { name: '已提交、没写进持久存储', lostCommits: 1 }
  ])('$name', async ({ lostCommits }) => {
    const harness = createService();
    const meta = await harness.service.upload(textFile('a.txt', 'alpha'), { path: '/docs' });
    const paths: Array<string | undefined> = [];
    const subscription = harness.service.watch(meta.id).subscribe(current => paths.push(current?.opfsPath));
    await vi.waitFor(() => expect(paths).toEqual(['docs/a.txt']), SETTLE_MS);
    loseCommits(harness, lostCommits);

    const [outcome] = await Promise.allSettled([run(harness.service)]);

    expect(outcome.status).toBe(lostCommits === 0 ? 'fulfilled' : 'rejected');
    await vi.waitFor(() => expect(paths).toEqual(['docs/a.txt', path]), SETTLE_MS);

    subscription.unsubscribe();
  });
});

it('配额用满时覆盖上传：watch() 收到新值，订阅不报错也不结束，内容照常读', async () => {
  const harness = createService();
  const { service } = harness;
  const meta = await service.upload(textFile('a.txt', 'old'));
  const versions: Array<number | undefined> = [];
  const ended = vi.fn();
  const subscription = service
    .watch(meta.id)
    .subscribe({ next: current => versions.push(current?.contentVersion), error: ended, complete: ended });
  await vi.waitFor(() => expect(versions).toEqual([1]), SETTLE_MS);
  const lost = exhaustQuota(harness);

  await expect(service.upload(textFile('a.txt', 'new'), { overwrite: true })).rejects.toBe(lost);

  await vi.waitFor(() => expect(versions).toEqual([1, 2]), SETTLE_MS);
  expect(ended).not.toHaveBeenCalled();
  expect(await (await service.read(meta.id)).text()).toBe('new');
  await expect(service.upload(textFile('b.txt', 'later'))).rejects.toMatchObject({ code: 'STORAGE_NOT_WRITABLE' });

  subscription.unsubscribe();
});
