/**
 * @fileoverview 几台设备共用一个远端的用例共用的部分：装了真实参考 SQL（`docker/sql`）的 PGlite 库，以及两种本地库。
 *
 * 推送以登录用户的身份调 `rx_mutations`：先写什么后写什么、外键动作、行级权限拒绝谁，全由数据库说了算。
 * Supabase 托管的对象用最小的桩代替。`main` 以外的分支只记日志，与 `rx-adapter-supabase` 相同。
 */
import {
  type AiaoRx,
  AiaoRxAdapterRemoteBase,
  type EntityType,
  type IAiaoRxAdapter,
  type IAiaoRxChange,
  type IRepository,
  MAIN_BRANCH_ID,
  parseAiaoRxChangeKey,
  type QueryCacheEntityMetadata,
  type RemoteBranchInfo,
  type RemoteChange,
  type RemoteChangeRejection,
  type RemoteChangeResult,
  type RemoteEntityRef,
  type RemoteMergeResult,
  type SwitchVersionActions
} from '@aiao/rx';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { from, type Observable, of } from 'rxjs';
import { ADAPTER_NAME as SQLITE } from '../electron-adapter.interface.js';
import { createElectronPgliteHost } from '../pglite-host/electron-pglite-host.js';
import { AiaoRxAdapterElectronPGlite } from '../pglite/AiaoRxAdapterElectronPGlite.js';
import { ADAPTER_NAME as PGLITE } from '../pglite/pglite-adapter.interface.js';
import { createElectronWorktreeAdapter, stopElectronTestHost } from './electron-adapter-factory.js';

export const REMOTE = 'reference-sql';

export type Row = Record<string, unknown>;

/** 一张业务表：表名即实体名 */
export interface ReferenceTable {
  readonly table: string;
  /** 公共列之外的列与约束 */
  readonly columns: string;
}

/** 仓库现在的参考 SQL 里的一份，路径从 `docker/sql` 起 */
export const referenceSql = (path: string): string =>
  readFileSync(new URL(`../../../../docker/sql/${path}`, import.meta.url), 'utf8');

/** 平台自己的脚本，按安装的次序 */
export const PLATFORM_SCRIPTS = ['01-rx-system-tables.sql', '02-rx-sync-functions.sql', '04-rx-utils-functions.sql'];

const SERVER_STUBS = `
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT '00000000-0000-4000-8000-0000000000a1'::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated' $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  CREATE SCHEMA realtime;
  CREATE TABLE realtime.messages (topic text, extension text, payload jsonb);
  ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
  CREATE TABLE public.locked_rows (id uuid PRIMARY KEY);
  CREATE TABLE public.hidden_rows (id uuid PRIMARY KEY);
  GRANT SELECT ON public.locked_rows, public.hidden_rows TO authenticated;
`;

const BASE_COLUMNS = `
  id uuid PRIMARY KEY,
  "createdAt" timestamptz(3) DEFAULT now(), "updatedAt" timestamptz(3) DEFAULT now(),
  "createdBy" varchar, "updatedBy" varchar
`;

/** 登记同步，开行级权限：锁住的行看得到，改不了也删不掉，还没有的建不了；藏起来的看不到 */
const registerTable = (table: string): string => `
  SELECT public.rx_enable_sync_for_table('${table}', 'public', '${table}');
  GRANT SELECT, INSERT, UPDATE, DELETE ON public."${table}" TO authenticated;
  ALTER TABLE public."${table}" ENABLE ROW LEVEL SECURITY;
  CREATE POLICY read ON public."${table}" FOR SELECT USING (id NOT IN (SELECT id FROM public.hidden_rows));
  CREATE POLICY add ON public."${table}" FOR INSERT WITH CHECK (id NOT IN (SELECT id FROM public.locked_rows));
  CREATE POLICY edit ON public."${table}" FOR UPDATE USING (id NOT IN (SELECT id FROM public.locked_rows));
  CREATE POLICY remove ON public."${table}" FOR DELETE USING (id NOT IN (SELECT id FROM public.locked_rows));
`;

/** 载荷按表分组，与 `rx-adapter-supabase` 的 `build_merge_changes_payload` 同形 */
const groupByTable = (actions: SwitchVersionActions['inserts'], items: 'data' | 'ids') => {
  const rows = [...actions].map(([key, { patch }]) => {
    const [, table, id] = parseAiaoRxChangeKey(key);
    return { table, item: items === 'ids' ? id : { id, ...patch } };
  });
  return [...Map.groupBy(rows, ({ table }) => table)].map(([table, group]) => ({
    schema: 'public',
    table,
    [items]: group.map(({ item }) => item)
  }));
};

const logRow = (change: IAiaoRxChange, clientId: string): Row => ({
  namespace: change.namespace,
  entity: change.entity,
  schema: 'public',
  table: change.entity,
  entityId: change.entityId,
  type: change.type,
  branchId: change.branchId,
  clientId,
  localId: change.id,
  patch: change.patch ?? null,
  inversePatch: change.inversePatch ?? null,
  transactionId: change.transactionId ?? null,
  createdAt: change.createdAt.toISOString(),
  updatedAt: change.createdAt.toISOString()
});

interface EntityReceipt {
  readonly table: string;
  readonly entityId: string;
  readonly status: 'applied' | 'rejected';
  readonly code: string;
  readonly reason: RemoteChangeRejection['reason'];
  readonly message: string;
  readonly localIds: readonly number[];
  /** 因为引用的行不在而被拒：是哪一行；认不出来时只有约束名 */
  readonly dependsOn?: { readonly table: string; readonly entityId: string } | { readonly constraint: string };
}

interface MutationsResult {
  readonly change_id_mapping: readonly { readonly localId: number; readonly remoteId: number }[];
  readonly entity_results: readonly EntityReceipt[];
}

/** 几台设备共用的远端 */
export class ReferenceServer {
  readonly #db = new PGlite();
  readonly #tables: readonly ReferenceTable[];
  readonly #platform: readonly string[];
  /** 各台设备推上来的分支行，后推的盖掉先推的 */
  readonly branches = new Map<string, RemoteBranchInfo>();

  /**
   * @param tables - 业务表，被引用的在前
   * @param platform - 平台自己的脚本，默认是仓库现在的参考 SQL；造旧库时给已发布版本的
   */
  constructor(tables: readonly ReferenceTable[], platform: readonly string[] = PLATFORM_SCRIPTS.map(referenceSql)) {
    this.#tables = tables;
    this.#platform = platform;
  }

  async start(): Promise<void> {
    const tables = this.#tables.map(
      ({ table, columns }) => `CREATE TABLE public."${table}" (${BASE_COLUMNS}, ${columns})`
    );
    const registrations = this.#tables.map(({ table }) => registerTable(table));
    for (const script of [SERVER_STUBS, ...this.#platform, ...tables, ...registrations]) await this.#db.exec(script);
  }

  close(): Promise<void> {
    return this.#db.close();
  }

  /** 以库的所有者依次执行几份脚本，要么全部生效，要么都不生效 */
  async exec(...scripts: readonly string[]): Promise<void> {
    await this.#db.transaction(async tx => {
      for (const script of scripts) await tx.exec(script);
    });
  }

  /** 清空业务数据与日志，换下一个用例 */
  async reset(): Promise<void> {
    this.branches.clear();
    const tables = this.#tables.map(({ table }) => `public."${table}"`).join(', ');
    await this.#db.exec(`TRUNCATE ${tables}, public.locked_rows, public.hidden_rows, public.rx_change CASCADE`);
  }

  /** 锁住这一行：推上来的新建、修改与删除以 42501 被拒 */
  async lock(id: string): Promise<void> {
    await this.#db.query('INSERT INTO public.locked_rows VALUES ($1)', [id]);
  }

  async unlock(id: string): Promise<void> {
    await this.#db.query('DELETE FROM public.locked_rows WHERE id = $1', [id]);
  }

  /** 收回查看这一行的权限：改它、删它都报没有这一行 */
  async hide(id: string): Promise<void> {
    await this.#db.query('INSERT INTO public.hidden_rows VALUES ($1)', [id]);
  }

  /** 不经同步、直接改一个值：服务端任务写的，或者别的客户端写了明文 */
  async overwrite(table: string, id: string, column: string, value: string): Promise<void> {
    await this.#db.query(`UPDATE public."${table}" SET "${column}" = $2 WHERE id = $1`, [id, value]);
  }

  /** 全部的行，藏起来的也在 */
  async rows(table: string): Promise<Row[]> {
    return (await this.#db.query<Row>(`SELECT * FROM public."${table}" ORDER BY id`)).rows;
  }

  /** 登录用户按 id 查到的行 */
  async visibleRows(table: string, ids: readonly string[]): Promise<Row[]> {
    const sql = `SELECT * FROM public."${table}" WHERE id = ANY($1::uuid[]) AND id NOT IN (SELECT id FROM public.hidden_rows)`;
    return (await this.#db.query<Row>(sql, [ids])).rows;
  }

  /** 以登录用户的身份调一个函数：`rx_xxx($1, $2)` */
  async call<T>(expression: string, params: readonly unknown[] = []): Promise<T[]> {
    return this.#db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE authenticated');
      return (await tx.query<T>(`SELECT * FROM public.${expression}`, [...params])).rows;
    });
  }

  async log(sinceId = 0): Promise<RemoteChange[]> {
    const sql = 'SELECT * FROM public.rx_change WHERE id > $1 ORDER BY id';
    return (await this.#db.query<RemoteChange>(sql, [sinceId])).rows;
  }

  async merge(
    actions: SwitchVersionActions,
    branchId: string,
    changes: readonly IAiaoRxChange[],
    clientId: string
  ): Promise<RemoteMergeResult> {
    const isWritten = branchId === MAIN_BRANCH_ID;
    const payload = [
      isWritten ? groupByTable(actions.inserts, 'data') : [],
      isWritten ? groupByTable(actions.updates, 'data') : [],
      isWritten ? groupByTable(actions.deletes, 'ids') : [],
      changes.map(change => logRow(change, clientId))
    ].map(value => JSON.stringify(value));
    const { rows } = await this.#db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE authenticated');
      return tx.query<{ result: MutationsResult }>(
        `SELECT public.rx_mutations(
           p_upserts => $1::jsonb, p_updates => $2::jsonb, p_deletes => $3::jsonb, p_changes => $4::jsonb,
           p_skip_sync => true, p_receipts => true
         ) AS result`,
        payload
      );
    });
    return { results: receiptsOf(rows[0].result, changes) };
  }
}

const refOf = (entity: string, entityId: string): RemoteEntityRef => ({ namespace: 'public', entity, entityId });

/** 每条源变更要么写入成功，要么在被拒的行里 */
const receiptsOf = (result: MutationsResult, changes: readonly IAiaoRxChange[]): RemoteChangeResult[] => {
  const remoteIds = new Map(result.change_id_mapping.map(({ localId, remoteId }) => [localId, remoteId]));
  const refused = result.entity_results.filter(({ status }) => status === 'rejected');
  return changes.map(({ id: localId }): RemoteChangeResult => {
    const remoteId = remoteIds.get(localId);
    if (remoteId !== undefined) return { localId, status: 'applied', remoteId };
    const receipt = refused.find(({ localIds }) => localIds.includes(localId));
    if (!receipt) throw new Error(`本地变更 ${localId} 没有写入`);
    const { code, reason, message, table, entityId, dependsOn: raw } = receipt;
    const entity = refOf(table, entityId);
    const dependsOn = raw && 'table' in raw ? refOf(raw.table, raw.entityId) : raw;
    return {
      localId,
      status: 'rejected',
      rejection: { code, reason, message, entity, ...(dependsOn && { dependsOn }) }
    };
  });
};

const neverWrites = (): Promise<never> => Promise.reject(new Error('远端只经 mergeChanges 写入'));

/** 一台设备看到的远端 */
export class ServerRemote extends AiaoRxAdapterRemoteBase implements IAiaoRxAdapter {
  readonly #server: ReferenceServer;
  readonly name = REMOTE;
  saveMany = neverWrites;
  removeMany = neverWrites;
  mutations = neverWrites;
  /** 每次请求送到之前 */
  beforeMerge?: () => Promise<void>;
  /** 每次请求写完、回执还没到本机时 */
  afterMerge?: () => Promise<void>;
  /** 读被拒的行之前 */
  beforeFind?: () => Promise<void>;
  /** 推送分支行之前 */
  beforePushBranches?: () => Promise<void>;

  constructor(rx: AiaoRx, server: ReferenceServer) {
    super(rx);
    this.#server = server;
  }

  connect(): Promise<IAiaoRxAdapter> {
    return Promise.resolve(this);
  }

  disconnect(): Promise<void> {
    return Promise.resolve();
  }

  version(): Promise<string> {
    return Promise.resolve(REMOTE);
  }

  backendId(): Promise<string> {
    return Promise.resolve(REMOTE);
  }

  isTableExisted(): Promise<boolean> {
    return Promise.resolve(true);
  }

  /** 同步插件会顺手取远端系统表仓库，给一个永远为空的只读句柄 */
  getRepository<T extends EntityType, RT extends IRepository<T> = IRepository<T>>(): RT {
    return { find: () => Promise.resolve([]), count: () => Promise.resolve(0) } as unknown as RT;
  }

  async mergeChanges(
    actions: SwitchVersionActions,
    branchId: string = MAIN_BRANCH_ID,
    changes: IAiaoRxChange[] = []
  ): Promise<RemoteMergeResult> {
    await this.beforeMerge?.();
    const result = await this.#server.merge(actions, branchId, changes, this.rx.context.clientId!);
    await this.afterMerge?.();
    return result;
  }

  async pullChanges(
    sinceId: number,
    limit?: number,
    repositoryFilter?: string[],
    _filter?: unknown,
    branchId?: string
  ): Promise<RemoteChange[]> {
    return (await this.#logAfter(sinceId, repositoryFilter, branchId)).slice(0, limit);
  }

  async getChangeCount(sinceId: number, repositoryFilter?: string[], branchId?: string) {
    const matched = await this.#logAfter(sinceId, repositoryFilter, branchId);
    return { count: matched.length, latestChangeId: matched.at(-1)?.id ?? sinceId };
  }

  fetchMetadata(): Observable<QueryCacheEntityMetadata[]> {
    return of([]);
  }

  findByIds<T>(entityName: string, ids: string[]): Observable<T[]> {
    const read = async (): Promise<T[]> => {
      await this.beforeFind?.();
      return (await this.#server.visibleRows(entityName.split(':')[1], ids)) as T[];
    };
    return from(read());
  }

  override async pushBranches(branches: Record<string, unknown>[]): Promise<{ synced: number; skipped: string[] }> {
    await this.beforePushBranches?.();
    for (const branch of branches as unknown as RemoteBranchInfo[]) this.#server.branches.set(branch.id, branch);
    return { synced: branches.length, skipped: [] };
  }

  override pullBranches(): Promise<RemoteBranchInfo[]> {
    return Promise.resolve([...this.#server.branches.values()]);
  }

  async #logAfter(
    sinceId: number,
    repositoryFilter: readonly string[] | undefined,
    branchId: string | undefined
  ): Promise<RemoteChange[]> {
    return (await this.#server.log(sinceId)).filter(
      change =>
        (branchId === undefined || change.branchId === branchId) &&
        (repositoryFilter?.includes(`${change.namespace}:${change.entity}`) ?? true)
    );
  }
}

/** 一种本地库 */
export interface LocalDatabase {
  readonly adapter: string;
  readonly create: (rx: AiaoRx) => IAiaoRxAdapter;
}

/** 收变更通知的 PGlite 适配器 */
const pgliteListeners = new Set<(message: unknown) => void>();

/** 这里只看推送、拉取与切分支，不看落盘：PGlite 的库开在内存里 */
const pgliteHost = createElectronPgliteHost({
  createRuntime: async () => new PGlite(),
  postNotify: message => {
    for (const listener of pgliteListeners) listener(message);
  }
});

const createPglite =
  (subscribe: (listener: (message: unknown) => void) => () => void): LocalDatabase['create'] =>
  rx =>
    new AiaoRxAdapterElectronPGlite(rx, {
      transport: { request: payload => pgliteHost.handle(payload, 1), subscribe }
    });

/** 两种本地库 */
export const LOCAL_DATABASES: Readonly<Record<string, LocalDatabase>> = {
  SQLite: { adapter: SQLITE, create: createElectronWorktreeAdapter },
  PGlite: { adapter: PGLITE, create: createPglite(() => () => undefined) }
};

/** 两种本地库，写入之后都收得到变更通知：操作历史与活查询靠它更新 */
export const NOTIFYING_DATABASES: typeof LOCAL_DATABASES = {
  ...LOCAL_DATABASES,
  PGlite: {
    adapter: PGLITE,
    create: createPglite(listener => {
      pgliteListeners.add(listener);
      return () => pgliteListeners.delete(listener);
    })
  }
};

/** 关掉两种本地库的宿主；在 `afterAll` 里调 */
export const stopLocalDatabases = async (): Promise<void> => {
  await pgliteHost.closeAll();
  stopElectronTestHost();
};
