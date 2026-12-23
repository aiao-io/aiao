/**
 * @fileoverview `inspectStorage()` / `storageUsage()` 的共用部分（US-243 / US-242）：基类的判断步骤与两个不建库的存在判断。
 *
 * @remarks
 * 真实存储上的同一组用例见共享套件 `storageInspectionSuite` / `storageUsageSuite`，这里钉死共享层的分支：
 * 存储不在时不开连接；只数业务表；判断完关掉连接；没连着时读占用报错。`navigator` 与 `indexedDB` 换成桩，本文件也在 node 里跑。
 */

import { AiaoRx, AiaoRxBranch, SyncType, WorktreeTableSet, getEntityMetadata, type AiaoRxStorageState } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSqliteBase, type SqliteClientLike } from '../../AiaoRxAdapterSqliteBase.js';
import type { SqliteResult } from '../../sqlite-core.interface.js';
import { get_table_name_by_metadata } from '../../table-name-resolver.js';
import { indexedDatabaseExists, opfsFileExists } from '../../worktree/drop-storage.js';
import { Todo } from '../fixtures/Todo.js';

/** `Todo` 在主表集上的物理表名（`public$todos`） */
const TODOS = get_table_name_by_metadata(getEntityMetadata(Todo), WorktreeTableSet.MAIN);

const result = (rows: unknown[][]): SqliteResult =>
  ({ results: [{ columns: [], rows }], rowsAffected: 0 }) as unknown as SqliteResult;

/** 只答两类语句的假连接：列表名，与 `SELECT 1 FROM <表> LIMIT 1` */
const fakeClient = (tables: Record<string, number>) => {
  const executed: string[] = [];
  const client = {
    execute: vi.fn(async (sql: string) => {
      executed.push(sql);
      if (sql.includes('sqlite_master')) return result(Object.keys(tables).map(name => [name]));
      const table = Object.keys(tables).find(name => sql.includes(`"${name}"`));
      return result(table && tables[table] > 0 ? [[1]] : []);
    }),
    disconnect: vi.fn(async () => undefined),
    version: async () => '3.50.0',
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  } as unknown as SqliteClientLike & { disconnect: ReturnType<typeof vi.fn> };
  return { client, executed };
};

class InspectingAdapter extends AiaoRxAdapterSqliteBase {
  readonly name = 'inspect-sqlite';
  createClientCalls = 0;

  constructor(
    rx: AiaoRx,
    private readonly client: SqliteClientLike,
    private readonly present: boolean
  ) {
    super(rx);
  }

  override inspectStorage(): Promise<AiaoRxStorageState> {
    return this.inspectSqliteStorage();
  }

  protected override async createClient(): Promise<SqliteClientLike> {
    this.createClientCalls++;
    return this.client;
  }

  protected override async storageExists(): Promise<boolean> {
    return this.present;
  }
}

/** 没覆写 `storageExists()` 的后端（库在宿主进程里那一类） */
class HostedAdapter extends AiaoRxAdapterSqliteBase {
  readonly name = 'hosted-sqlite';

  protected override async createClient(): Promise<SqliteClientLike> {
    throw new Error('not reached');
  }
}

const instance = () =>
  new AiaoRx({
    dbName: `inspect-${crypto.randomUUID().slice(0, 8)}`,
    entities: [Todo],
    sync: { local: { adapter: 'inspect-sqlite' }, type: SyncType.None }
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AiaoRxAdapterSqliteBase.inspectSqliteStorage', () => {
  it('存储不在：返回不存在，一条连接都不开', async () => {
    const { client } = fakeClient({});
    const adapter = new InspectingAdapter(instance(), client, false);

    expect(await adapter.inspectStorage()).toBe('missing');
    expect(adapter.createClientCalls).toBe(0);
  });

  it('只数业务表：系统表有行、业务表空时是空库；判断完关掉连接', async () => {
    const { client, executed } = fakeClient({ rx_migration: 3, [TODOS]: 0 });
    const adapter = new InspectingAdapter(instance(), client, true);

    expect(await adapter.inspectStorage()).toBe('empty');
    expect(executed.some(sql => sql.includes('rx_migration') && sql.startsWith('SELECT 1'))).toBe(false);
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it('业务表有行：有数据；业务表还没建出来：空库', async () => {
    const populated = new InspectingAdapter(instance(), fakeClient({ [TODOS]: 2 }).client, true);
    expect(await populated.inspectStorage()).toBe('populated');

    const untouched = new InspectingAdapter(instance(), fakeClient({ rx_migration: 1 }).client, true);
    expect(await untouched.inspectStorage()).toBe('empty');
  });

  it('连过一次的实例：init() 补进 config.entities 的系统表有行，仍是空库', async () => {
    const rx = instance();
    rx.init();
    const branches = get_table_name_by_metadata(getEntityMetadata(AiaoRxBranch), WorktreeTableSet.MAIN);
    expect(rx.config.entities).toContain(AiaoRxBranch);
    const adapter = new InspectingAdapter(rx, fakeClient({ [branches]: 1, [TODOS]: 0 }).client, true);

    expect(await adapter.inspectStorage()).toBe('empty');
  });

  it('没连着读占用：存储不在答 0、不开连接；存储在就临时开一条连接按页面算，读完关掉', async () => {
    const absent = new InspectingAdapter(instance(), fakeClient({}).client, false);
    expect(await absent.storageUsage()).toBe(0);
    expect(absent.createClientCalls).toBe(0);

    const pages: Record<string, number> = { page_count: 10, freelist_count: 2, page_size: 4096 };
    const client = {
      ...fakeClient({}).client,
      execute: vi.fn(async (sql: string) => result([[pages[sql.replace('PRAGMA ', '')] ?? 0]])),
      disconnect: vi.fn(async () => undefined)
    } as unknown as SqliteClientLike & { disconnect: ReturnType<typeof vi.fn> };
    const present = new InspectingAdapter(instance(), client, true);
    expect(await present.storageUsage()).toBe(8 * 4096);
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it('认不出本库存储的后端：没连着时读占用与判断都明确拒绝，不退回「连接一次」', async () => {
    const adapter = new HostedAdapter(instance());

    await expect(adapter.storageUsage()).rejects.toThrow(/判断不了本库的存储在不在/);
  });
});

describe('indexedDatabaseExists', () => {
  /** 假的 `indexedDB.open`：库不在时先触发 upgradeneeded，被中止后报错 */
  const stubOpen = (exists: boolean) => {
    const abort = vi.fn();
    const close = vi.fn();
    vi.stubGlobal('indexedDB', {
      open: () => {
        const request = {
          result: { close },
          error: new DOMException('aborted', 'AbortError'),
          transaction: { abort },
          onupgradeneeded: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null
        };
        queueMicrotask(() => {
          if (exists) return request.onsuccess?.();
          request.onupgradeneeded?.();
          request.onerror?.();
        });
        return request;
      }
    });
    return { abort, close };
  };

  it('库不在：中止升级事务，不建库，答不在', async () => {
    const { abort } = stubOpen(false);
    expect(await indexedDatabaseExists('absent.sqlite.db')).toBe(false);
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it('库在：马上关掉连接，答在', async () => {
    const { close } = stubOpen(true);
    expect(await indexedDatabaseExists('present.sqlite.db')).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('opfsFileExists', () => {
  const stubRoot = (getFileHandle: (name: string) => Promise<unknown>) =>
    vi.stubGlobal('navigator', { storage: { getDirectory: () => Promise.resolve({ getFileHandle }) } });

  it('文件在答在，NotFoundError 答不在，不带 create 不建文件', async () => {
    const calls: unknown[][] = [];
    stubRoot(async (...args: unknown[]) => {
      calls.push(args);
      if (args[0] === 'absent.sqlite') throw new DOMException('gone', 'NotFoundError');
      return {};
    });

    expect(await opfsFileExists('present.sqlite')).toBe(true);
    expect(await opfsFileExists('absent.sqlite')).toBe(false);
    expect(calls).toEqual([['present.sqlite'], ['absent.sqlite']]);
  });

  it('别的错误原样抛出', async () => {
    const failure = new DOMException('denied', 'SecurityError');
    stubRoot(async () => {
      throw failure;
    });

    await expect(opfsFileExists('any.sqlite')).rejects.toBe(failure);
  });
});
