/**
 * @fileoverview 只接身份与授权的实例（US-238 AC#1～#3、AC#6）—— 真实 Supabase 栈
 *
 * @remarks
 * 实例的实体全部只存本地、按 `user:` 作用域判定写权限，远端只为身份核对与授权快照而配。客户端外面套一层，
 * 记下每一次 RPC、表访问与频道：连接与刷新只调 `rxdb_caller_grants()`。
 *
 * 两处都跑：随普通真栈用例跑在装着全套 SQL 的共享栈上（客户端的行为不看服务端装了什么）；AC#6 由
 * `nx run rxdb-adapter-supabase:test-identity-grants-only-stack` 跑在只装最小安装集
 * （`docker/sql/production/rxdb-identity-grants-only.sql`）的一次性栈上。两处的 `rxdb_caller_grants()` 对没有成员关系的
 * 用户都只给 `user:<自己>` 的 `read + edit`。每轮用随机用户，不写远端、不清任何表。
 *
 * 文末是 US-039 AC#6：整库一个作用域的库（Admin 团队库的形状）同样只接身份与授权，本库的作用域键取
 * `user:<自己>`——两种栈上授权函数都给它 `edit`，别人的 user 区则一项权限都没有。
 */
import {
  Entity,
  EntityBase,
  PermissionDeniedError,
  PropertyType,
  RxDB,
  RxDBIdentityMismatchError,
  SyncType
} from '@aiao/rxdb';
import { RxDBAdapterWaSqlite } from '@aiao/rxdb-adapter-wa-sqlite';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { RxDBAdapterSupabase } from '../index.js';
import { signTestAccessToken } from './test-utils.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const SUPABASE_URL = import.meta.env['VITE_SUPABASE_URL'] || '';
const SUPABASE_KEY = import.meta.env['VITE_SUPABASE_KEY'] || '';
const LOCAL = { adapter: 'wa-sqlite' };
/** 记录的客户端入口：每一次远端请求都从这几个方法之一发出 */
const RECORDED = new Set(['rpc', 'from', 'schema', 'channel']);
@Entity({
  name: 'GrantsOnlyNote',
  tableName: 'grants_only_notes',
  sync: { type: SyncType.None, local: LOCAL },
  access: { scope: { property: 'ownerId', prefix: 'user:' } },
  permissions: {
    create: { requires: 'edit' },
    update: { requires: 'edit' },
    delete: { requires: 'edit' }
  },
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'ownerId', type: PropertyType.string }
  ]
})
class GrantsOnlyNote extends EntityBase {
  declare title: string;
  declare ownerId: string;
}

/** 整库一个作用域（US-039）：库里每一行都属于实例的 `access.scope`，实体上没有作用域列 */
@Entity({
  name: 'GrantsOnlyTeamNote',
  tableName: 'grants_only_team_notes',
  sync: { type: SyncType.None, local: LOCAL },
  access: { scope: 'database' },
  permissions: {
    create: { requires: 'edit' },
    update: { requires: 'edit' },
    delete: { requires: 'edit' }
  },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class GrantsOnlyTeamNote extends EntityBase {
  declare title: string;
}

interface RecordingClient {
  readonly client: SupabaseClient;
  /** 每一次远端请求：`rpc:<函数>`、`from:<表>`、`schema:<名>`、`channel:<主题>` */
  readonly requests: string[];
}

/**
 * 一个登录用户的客户端，外面套一层记下每一次远端请求
 *
 * @param subject - 返回会话此刻属于谁；换了值就是会话换了主人
 * @param fetchImpl - 离线重开时换成连不上的 fetch，地址不变（身份的 scope 随地址走）
 */
function recordingClient(subject: () => string, fetchImpl?: typeof fetch): RecordingClient {
  const requests: string[] = [];
  const remote = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    accessToken: () => signTestAccessToken(subject()),
    ...(fetchImpl ? { global: { fetch: fetchImpl } } : {})
  });
  const client = new Proxy(remote, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (typeof property === 'string' && RECORDED.has(property)) {
        return (name: string, ...rest: unknown[]) => {
          requests.push(`${property}:${name}`);
          return (value as (...args: unknown[]) => unknown).call(target, name, ...rest);
        };
      }
      return value.bind(target);
    }
  });
  return { client, requests };
}

/** 连不上远端：请求根本发不出去，postgrest-js 回 `status: 0`，适配器判为离线 */
const offlineFetch: typeof fetch = () => Promise.reject(new TypeError('Failed to fetch'));

/** 适配器自己打到控制台的每一条（info / warn / error） */
function captureSupabaseLogs(): () => string[] {
  const spies = (['info', 'warn', 'error'] as const).map(level => vi.spyOn(console, level));
  return () =>
    spies
      .flatMap(spy => spy.mock.calls)
      .map(args => args.map(String).join(' '))
      .filter(line => line.startsWith('[RxDB Supabase]') || line.includes('Supabase Realtime'));
}

describe.skipIf(!SUPABASE_URL || !SUPABASE_KEY)('只接身份与授权的实例（US-238）', () => {
  const runId = crypto.randomUUID().replaceAll('-', '').slice(0, 10);
  const databases: RxDB[] = [];

  afterEach(async () => {
    await Promise.all(databases.splice(0).map(rxdb => rxdb.destroy()));
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    // 持久化的本地库都在 IDBBatchAtomicVFS 这一个 IndexedDB 库里，用完整个删掉（与 identity-guard.spec.ts 同一做法）
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('IDBBatchAtomicVFS');
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  });

  /**
   * 建实例、登记本地库与 Supabase 适配器，不连接
   *
   * @param name - 本地库名（加上本轮的前缀）
   * @param declared - 库声明的身份
   * @param remote - 适配器用的客户端
   * @param persistent - 本地库存进 IndexedDB，销毁之后能以同一个库名重开
   * @param databaseScope - 给了就建整库一个作用域的库（US-039），实体换成取库级作用域的那一个
   */
  function openDatabase(
    name: string,
    declared: string,
    remote: SupabaseClient,
    persistent = false,
    databaseScope?: string
  ): RxDB {
    const rxdb = new RxDB({
      dbName: `go-${runId}-${name}`,
      context: { userId: declared },
      identity: { scope: SUPABASE_URL, subject: declared },
      ...(databaseScope === undefined ? {} : { access: { scope: databaseScope } }),
      entities: databaseScope === undefined ? [GrantsOnlyNote] : [GrantsOnlyTeamNote],
      sync: { type: SyncType.None, local: LOCAL, remote: { adapter: 'supabase' } }
    });
    databases.push(rxdb);
    rxdb.adapter(
      'wa-sqlite',
      db =>
        new RxDBAdapterWaSqlite(db, {
          vfs: persistent ? 'IDBBatchAtomicVFS' : 'MemoryAsyncVFS',
          async: true,
          worker: false,
          wasmPath: asyncWasmPath
        })
    );
    rxdb.adapter('supabase', db => new RxDBAdapterSupabase(db, { client: remote }));
    return rxdb;
  }

  async function saveNote(ownerId: string): Promise<GrantsOnlyNote> {
    const note = new GrantsOnlyNote();
    note.title = `${runId}-${ownerId}`;
    note.ownerId = ownerId;
    return note.save();
  }

  it('AC#1 连接时只调 rxdb_caller_grants()：不自检、不订阅、不问分区；本机写按这份授权判定', async () => {
    const user = crypto.randomUUID();
    const recording = recordingClient(() => user);
    const logs = captureSupabaseLogs();
    const rxdb = openDatabase('connect', user, recording.client);

    await rxdb.connect('wa-sqlite');
    await rxdb.connect('supabase');

    expect(recording.requests).toEqual(['rpc:rxdb_caller_grants']);
    expect(rxdb.grants.snapshot).toMatchObject({
      status: 'known',
      source: 'remote',
      grants: [{ scope: `user:${user}`, permissions: ['edit', 'read'] }]
    });
    await expect(saveNote(user)).resolves.toBeInstanceOf(GrantsOnlyNote);
    await expect(saveNote(crypto.randomUUID())).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(recording.requests).toEqual(['rpc:rxdb_caller_grants']);
    expect(logs()).toEqual([]);
  });

  it('AC#2 刷新只再调授权函数；离线重开沿用上次的快照，照样按它判定本机写', async () => {
    const user = crypto.randomUUID();
    const logs = captureSupabaseLogs();
    const online = recordingClient(() => user);
    const first = openDatabase('reopen', user, online.client, true);
    await first.connect('wa-sqlite');
    await first.connect('supabase');
    await first.grants.refresh();
    const refreshed = first.grants.snapshot;
    expect(online.requests).toEqual(['rpc:rxdb_caller_grants', 'rpc:rxdb_caller_grants']);
    await first.destroy();

    const offline = recordingClient(() => user, offlineFetch);
    const reopened = openDatabase('reopen', user, offline.client, true);
    await reopened.connect('wa-sqlite');
    const loaded = reopened.grants.snapshot;
    expect(loaded).toMatchObject({ status: 'known', source: 'remote', grants: refreshed.grants });
    // 连不上远端不算连接失败：沿用读回的快照，下一次刷新再问
    await reopened.connect('supabase');
    expect(offline.requests).toEqual(['rpc:rxdb_caller_grants']);
    expect(reopened.grants.snapshot).toBe(loaded);
    await expect(saveNote(user)).resolves.toBeInstanceOf(GrantsOnlyNote);
    await expect(saveNote(crypto.randomUUID())).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(logs()).toEqual([]);
  });

  it('AC#3 会话换成另一个用户：下一次碰远端报 RxDBIdentityMismatchError，一个请求都不发', async () => {
    const user = crypto.randomUUID();
    let subject = user;
    const recording = recordingClient(() => subject);
    const rxdb = openDatabase('switch', user, recording.client);
    await rxdb.connect('wa-sqlite');
    await rxdb.connect('supabase');
    const before = rxdb.grants.snapshot;

    subject = crypto.randomUUID();

    await expect(rxdb.grants.refresh()).rejects.toBeInstanceOf(RxDBIdentityMismatchError);
    expect(recording.requests).toEqual(['rpc:rxdb_caller_grants']);
    expect(rxdb.grants.snapshot).toBe(before);
  });

  async function saveTeamNote(title: string): Promise<GrantsOnlyTeamNote> {
    const note = new GrantsOnlyTeamNote();
    note.title = `${runId}-${title}`;
    return note.save();
  }

  it('US-039 AC#6 整库一个作用域：快照来自远端，本库有 edit 就放行；离线重开沿用快照，照样按本库的作用域判', async () => {
    const user = crypto.randomUUID();
    const logs = captureSupabaseLogs();
    const online = recordingClient(() => user);
    const first = openDatabase('team', user, online.client, true, `user:${user}`);
    await first.connect('wa-sqlite');
    await first.connect('supabase');

    expect(online.requests).toEqual(['rpc:rxdb_caller_grants']);
    expect(first.grants.snapshot).toMatchObject({ status: 'known', source: 'remote' });
    expect(first.grants.databaseScope).toBe(`user:${user}`);
    await expect(saveTeamNote('online')).resolves.toBeInstanceOf(GrantsOnlyTeamNote);
    await first.destroy();

    const offline = recordingClient(() => user, offlineFetch);
    const reopened = openDatabase('team', user, offline.client, true, `user:${user}`);
    await reopened.connect('wa-sqlite');
    await reopened.connect('supabase');

    expect(reopened.grants.snapshot).toMatchObject({ status: 'known', source: 'remote' });
    await expect(saveTeamNote('offline')).resolves.toBeInstanceOf(GrantsOnlyTeamNote);
    expect(logs()).toEqual([]);
  });

  it('US-039 AC#6 本库的作用域不在授权里：库级作用域实体的写被拒，违规点名本库的作用域', async () => {
    const user = crypto.randomUUID();
    const stranger = `user:${crypto.randomUUID()}`;
    const recording = recordingClient(() => user);
    const rxdb = openDatabase('stranger', user, recording.client, false, stranger);
    await rxdb.connect('wa-sqlite');
    await rxdb.connect('supabase');

    const error = await saveTeamNote('denied').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PermissionDeniedError);
    expect((error as PermissionDeniedError).violations).toEqual([
      expect.objectContaining({ scope: stranger, requires: 'edit', reason: 'missing-permission' })
    ]);
    expect(recording.requests).toEqual(['rpc:rxdb_caller_grants']);
  });
});
