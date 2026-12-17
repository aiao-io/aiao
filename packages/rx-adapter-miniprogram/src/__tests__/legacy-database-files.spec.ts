/**
 * 改名前（0.0.29 及更早）写下的库文件在打开前逐文件升级成现名。
 *
 * 旧布局：默认库目录 `${userDataPath}/rxdb-wa-sqlite`、文件名前缀 `rxdb-`、回滚余量后缀 `.rxdb-reserve`；
 * 现名：`rx-wa-sqlite`、`rx-`、`.rx-reserve`。小程序文件系统契约里没有 `rename`，
 * 所以每个文件走「复制 → 读回比对 → 删旧」，整份库的升级期间立一个升级标记：
 * 中断后以现名完整的文件为准，旧名只在现名还不完整时保留。
 *
 * 本文件里的 `rxdb-*` 字面量是**刻意保留**的旧库形态——它们是迁移的输入，不随改名替换。
 */
import { describe, expect, it } from 'vitest';
import type {
  MiniProgramFileLayout,
  MiniProgramFileSystemManager,
  MiniProgramHost,
  WaSqliteEmscriptenModule
} from '../mini-program.interface.js';
import { createMiniProgramFileVFS } from '../wechat-file-vfs.js';
import { QuotaFileSystem } from './quota-file-system.js';

const USER_DATA = '/data';
/** 0.0.29 及更早的默认库目录（旧库形态，刻意保留旧名）。 */
const LEGACY_ROOT = `${USER_DATA}/rxdb-wa-sqlite`;
const ROOT = `${USER_DATA}/rx-wa-sqlite`;
/** 0.0.29 及更早的库文件（旧库形态，刻意保留旧名）。 */
const LEGACY_DB = `${LEGACY_ROOT}/rxdb-todo.sqlite`;
const DB = `${ROOT}/rx-todo.sqlite`;
const MARKER = `${DB}.rx-upgrade`;
const SINGLE: MiniProgramFileLayout = { kind: 'single' };
const CHUNKED: MiniProgramFileLayout = { kind: 'chunked', chunkBytes: 4 };

function createModule(): WaSqliteEmscriptenModule {
  const buffer = new ArrayBuffer(4096);
  return {
    HEAP32: new Int32Array(buffer),
    HEAPU8: new Uint8Array(buffer),
    _sqlite3_next_stmt: () => 0,
    UTF8ToString: () => '',
    stringToUTF8: () => undefined,
    setValue: () => undefined
  };
}

function createHost(fileLayout: MiniProgramFileLayout): MiniProgramHost {
  return {
    platform: 'wechat',
    displayName: '测试小程序',
    shortName: '测试',
    wasmRuntimeName: 'FakeWebAssembly',
    capabilityNames: { fileSystem: 'fake.getFileSystemManager', userDataPath: 'fake.env.USER_DATA_PATH' },
    userDataPath: USER_DATA,
    fileLayout,
    getFileSystemManager: () => undefined,
    requestRandomValues: () => Promise.reject(new Error('unused'))
  };
}

/** 建 VFS 即触发升级；建好立刻关掉，单连接表里不留它。 */
function open(fileSystem: MiniProgramFileSystemManager, fileLayout: MiniProgramFileLayout = SINGLE, root?: string) {
  const handle = createMiniProgramFileVFS(createModule(), {
    databaseName: 'todo.sqlite',
    host: createHost(fileLayout),
    fileSystem,
    ...(root === undefined ? {} : { root })
  });
  handle.vfs.close();
}

function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

/** 摆一个 0.0.29 及更早的旧库：旧目录存在，文件按旧名落在里面。 */
function legacyFileSystem(files: Record<string, Uint8Array>, quotaBytes?: number): QuotaFileSystem {
  const fileSystem = new QuotaFileSystem(quotaBytes);
  fileSystem.directories.add(LEGACY_ROOT);
  for (const [path, data] of Object.entries(files)) fileSystem.files.set(path, data);
  return fileSystem;
}

function snapshot(fileSystem: QuotaFileSystem): Record<string, number[]> {
  return Object.fromEntries([...fileSystem.files].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, [...v]]));
}

describe('0.0.29 及更早库文件的逐文件升级', () => {
  it('单文件布局：主库与热 journal 一起从旧目录、旧前缀搬到现名，旧文件删掉', () => {
    const fileSystem = legacyFileSystem({
      [LEGACY_DB]: bytes(1, 2, 3, 4, 5),
      [`${LEGACY_DB}-journal`]: bytes(9, 8, 7)
    });

    open(fileSystem);

    expect(snapshot(fileSystem)).toEqual({ [DB]: [1, 2, 3, 4, 5], [`${DB}-journal`]: [9, 8, 7] });
  });

  it('分块布局：块从高到低搬、`.0` 最后搬；旧回滚余量不搬而是先删掉，把配额让给复制', () => {
    const fileSystem = legacyFileSystem({
      [`${LEGACY_DB}.0`]: bytes(1, 2, 3, 4),
      [`${LEGACY_DB}.1`]: bytes(5, 6, 7, 8),
      [`${LEGACY_DB}.2`]: bytes(9),
      [`${LEGACY_DB}.rxdb-reserve`]: new Uint8Array(8)
    });

    open(fileSystem, CHUNKED);

    expect(snapshot(fileSystem)).toEqual({
      [`${DB}.0`]: [1, 2, 3, 4],
      [`${DB}.1`]: [5, 6, 7, 8],
      [`${DB}.2`]: [9]
    });
    const order = fileSystem.operations.filter(operation => !operation.includes(MARKER));
    expect(order).toEqual([
      `unlink ${LEGACY_DB}.rxdb-reserve`,
      `write ${DB}.2 1`,
      `unlink ${LEGACY_DB}.2`,
      `write ${DB}.1 4`,
      `unlink ${LEGACY_DB}.1`,
      `write ${DB}.0 4`,
      `unlink ${LEGACY_DB}.0`
    ]);
  });

  it('显式传了 root 时目录不变，只换文件名前缀', () => {
    const fileSystem = new QuotaFileSystem();
    fileSystem.files.set('/data/db/rxdb-todo.sqlite', bytes(4, 2));

    open(fileSystem, SINGLE, '/data/db');

    expect(snapshot(fileSystem)).toEqual({ '/data/db/rx-todo.sqlite': [4, 2] });
  });

  it('只有现名、或旧目录根本不存在时不碰任何文件；连跑两次结果相同', () => {
    const fresh = new QuotaFileSystem();
    open(fresh);
    open(fresh);
    expect(fresh.operations).toEqual([]);

    const current = legacyFileSystem({ [DB]: bytes(1) });
    open(current);
    open(current);
    expect(current.operations).toEqual([]);
    expect(snapshot(current)).toEqual({ [DB]: [1] });
  });

  it('旧名与现名同时存在且没有升级标记：拒绝择一，两边原样保留', () => {
    const fileSystem = legacyFileSystem({ [LEGACY_DB]: bytes(1, 1), [DB]: bytes(2, 2) });

    expect(() => open(fileSystem)).toThrow(/同时存在/);
    expect(snapshot(fileSystem)).toEqual({ [DB]: [2, 2], [LEGACY_DB]: [1, 1] });
    expect(fileSystem.operations).toEqual([]);
  });

  it('分块库的旧名与现名同时存在同样拒绝', () => {
    const fileSystem = legacyFileSystem({ [`${LEGACY_DB}.0`]: bytes(1), [`${DB}-journal.0`]: bytes(2) });

    expect(() => open(fileSystem, CHUNKED)).toThrow(/同时存在/);
    expect(fileSystem.operations).toEqual([]);
  });

  it('复制中途撞配额：报错、旧文件原样保留；腾出空间后重开，以旧文件为准重新复制并完成', () => {
    const original = Uint8Array.from({ length: 600 }, (_, index) => index % 251);
    const fileSystem = legacyFileSystem({ [LEGACY_DB]: original }, 1000);

    expect(() => open(fileSystem)).toThrow(/size limit exceeded/);
    expect([...(fileSystem.files.get(LEGACY_DB) ?? [])]).toEqual([...original]);
    expect(fileSystem.files.has(MARKER)).toBe(true);

    fileSystem.quotaBytes = 10_000;
    open(fileSystem);

    expect(snapshot(fileSystem)).toEqual({ [DB]: [...original] });
  });

  it('删旧文件时被打断：重开后现名已完整的块不再重写，剩下的旧块继续搬', () => {
    const fileSystem = legacyFileSystem({
      [`${LEGACY_DB}.0`]: bytes(1, 2, 3, 4),
      [`${LEGACY_DB}.1`]: bytes(5, 6, 7, 8),
      [`${LEGACY_DB}.2`]: bytes(9)
    });
    const unlink = fileSystem.unlinkSync.bind(fileSystem);
    fileSystem.unlinkSync = path => {
      if (path === `${LEGACY_DB}.1`) throw new Error('EIO: interrupted');
      unlink(path);
    };

    expect(() => open(fileSystem, CHUNKED)).toThrow(/interrupted/);
    expect(fileSystem.files.has(`${LEGACY_DB}.2`)).toBe(false);
    expect(fileSystem.files.has(`${LEGACY_DB}.1`)).toBe(true);
    expect(fileSystem.files.has(MARKER)).toBe(true);

    fileSystem.unlinkSync = unlink;
    fileSystem.operations.length = 0;
    open(fileSystem, CHUNKED);

    expect(snapshot(fileSystem)).toEqual({
      [`${DB}.0`]: [1, 2, 3, 4],
      [`${DB}.1`]: [5, 6, 7, 8],
      [`${DB}.2`]: [9]
    });
    expect(fileSystem.operations.some(operation => operation.startsWith(`write ${DB}.2 `))).toBe(false);
  });

  it('有升级标记时现名是上一轮写了一半的副本：以旧文件为准覆盖', () => {
    const fileSystem = legacyFileSystem({
      [LEGACY_DB]: bytes(1, 2, 3, 4, 5, 6),
      [DB]: bytes(1, 2),
      [MARKER]: new Uint8Array(0)
    });

    open(fileSystem);

    expect(snapshot(fileSystem)).toEqual({ [DB]: [1, 2, 3, 4, 5, 6] });
  });

  it('有升级标记但旧文件已全部搬完：只删标记，现名不重写', () => {
    const fileSystem = legacyFileSystem({ [DB]: bytes(7, 7), [MARKER]: new Uint8Array(0) });

    open(fileSystem);

    expect(snapshot(fileSystem)).toEqual({ [DB]: [7, 7] });
    expect(fileSystem.operations).toEqual([`unlink ${MARKER}`]);
  });

  it('只剩旧回滚余量（没有库文件）时直接删掉它，不立升级标记', () => {
    const fileSystem = legacyFileSystem({ [`${LEGACY_DB}.rxdb-reserve`]: new Uint8Array(8) });

    open(fileSystem, CHUNKED);

    expect(snapshot(fileSystem)).toEqual({});
    expect(fileSystem.operations).toEqual([`unlink ${LEGACY_DB}.rxdb-reserve`]);
  });

  it('读回与写入的字节不一致时报错，旧文件不删', () => {
    const fileSystem = legacyFileSystem({ [LEGACY_DB]: bytes(1, 2, 3) });
    const write = fileSystem.writeFileSync.bind(fileSystem);
    fileSystem.writeFileSync = (path, data) => write(path, path === DB ? data.slice(0, 1) : data);

    expect(() => open(fileSystem)).toThrow(/读回不一致/);
    expect([...(fileSystem.files.get(LEGACY_DB) ?? [])]).toEqual([1, 2, 3]);
  });
});
