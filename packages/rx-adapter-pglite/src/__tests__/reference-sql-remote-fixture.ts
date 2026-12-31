/**
 * @fileoverview 几台设备共用的远端：另一个 PGlite 库，装的是真实的 Supabase 参考 SQL（`docker/sql`）。
 *
 * @remarks
 * 推送交给真的 `rx_mutations`，在一次请求里先写什么后写什么、外键动作、行级权限拒绝谁、唯一冲突怎么重试，全由数据库说了算。
 * 手写的替身（`convergent-remote-fixture.ts`）会替客户端把次序排好，测不出推送次序的错。
 *
 * 载荷按 `rx-adapter-supabase` 的 `build_merge_changes_payload` 拼：写入按表分组，表与行都保持客户端给出的次序；
 * `main` 以外的分支只记日志。Supabase 托管的对象用最小的桩代替。
 */
import {
  type AiaoRx,
  type IAiaoRxChange,
  MAIN_BRANCH_ID,
  parseAiaoRxChangeKey,
  type RemoteChange,
  type RemoteChangeRejection,
  type RemoteChangeResult,
  type RemoteMergeOptions,
  type RemoteMergeResult,
  type RuleGroup,
  type SwitchVersionActions
} from '@aiao/rx';
import { PGlite } from '@electric-sql/pglite';
import { from, type Observable } from 'rxjs';
import { newScript, ScriptedRemote } from './scripted-remote-fixture.js';

type Row = Record<string, unknown>;

/** 参考 SQL 原文，按文件名（也就是安装的次序）排；仓库根下的文件经 glob 读，不当成模块导入 */
const REFERENCE_SQL = Object.entries(
  import.meta.glob<string>(
    [
      '../../../../docker/sql/01-rx-system-tables.sql',
      '../../../../docker/sql/02-rx-sync-functions.sql',
      '../../../../docker/sql/04-rx-utils-functions.sql'
    ],
    { query: '?raw', import: 'default', eager: true }
  )
)
  .sort(([left], [right]) => left.localeCompare(right))
  .map(([, sql]) => sql);

const USER = '00000000-0000-4000-8000-0000000000a1';

const stubs = `
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '${USER}'::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated' $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  CREATE SCHEMA realtime;
  CREATE TABLE realtime.messages (topic text, extension text, payload jsonb);
  ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
  CREATE TABLE public.locked_rows (id uuid PRIMARY KEY);
  CREATE TABLE public.hidden_rows (id uuid PRIMARY KEY);
  GRANT SELECT ON public.locked_rows, public.hidden_rows TO authenticated;
`;

/** 每张业务表都有的列 */
const BASE_COLUMNS = `
  id uuid PRIMARY KEY,
  "createdAt" timestamptz(3) DEFAULT now(), "updatedAt" timestamptz(3) DEFAULT now(),
  "createdBy" varchar, "updatedBy" varchar
`;

/** 登记同步，开行级权限：锁住的行看得到，改不了也删不掉；藏起的行连看也看不到 */
const registerTable = (table: string, entity: string): string => `
  SELECT public.rx_enable_sync_for_table('${table}', 'public', '${entity}');
  GRANT SELECT, INSERT, UPDATE, DELETE ON public."${table}" TO authenticated;
  ALTER TABLE public."${table}" ENABLE ROW LEVEL SECURITY;
  CREATE POLICY read ON public."${table}" FOR SELECT USING (id NOT IN (SELECT id FROM public.hidden_rows));
  CREATE POLICY add ON public."${table}" FOR INSERT WITH CHECK (true);
  CREATE POLICY edit ON public."${table}" FOR UPDATE USING (id NOT IN (SELECT id FROM public.locked_rows));
  CREATE POLICY remove ON public."${table}" FOR DELETE USING (id NOT IN (SELECT id FROM public.locked_rows));
`;

/** 一张业务表：表名即实体名 */
export interface ReferenceTable {
  readonly entity: string;
  /** 公共列之外的列与约束 */
  readonly columns: string;
}

interface EntityReceipt {
  readonly table: string;
  readonly entityId: string;
  readonly status: 'applied' | 'rejected';
  readonly code: string;
  readonly reason: RemoteChangeRejection['reason'];
  readonly message: string;
  readonly localIds: readonly number[];
  readonly dependsOn?: { readonly table?: string; readonly entityId?: string; readonly constraint?: string };
}

interface MutationsResult {
  readonly change_id_mapping: readonly { readonly localId: number; readonly remoteId: number }[];
  readonly entity_results: readonly EntityReceipt[];
}

const VERBS = { inserts: '建', updates: '改', deletes: '删' } as const;

/** 远端的数据库，几台设备共用 */
export class ReferenceServer {
  readonly #db: PGlite;
  readonly #tables: readonly ReferenceTable[];
  /** 每次推送请求里 `main` 上写了什么：`建 表#行 id`，按服务端执行的次序 */
  readonly requests: string[][] = [];
  /** 被拒的行：`表#行 id 原因` */
  readonly rejections: string[] = [];

  private constructor(db: PGlite, tables: readonly ReferenceTable[]) {
    this.#db = db;
    this.#tables = tables;
  }

  /**
   * @param tables - 业务表，被引用的在前
   * @param constraints - 建完全部表之后再执行的语句：互相引用的外键写在这里
   */
  static async open(tables: readonly ReferenceTable[], constraints = ''): Promise<ReferenceServer> {
    const db = new PGlite();
    for (const script of [stubs, ...REFERENCE_SQL]) await db.exec(script);
    for (const { entity, columns } of tables) {
      await db.exec(`CREATE TABLE public."${entity}" (${BASE_COLUMNS}, ${columns})`);
    }
    await db.exec(constraints);
    for (const { entity } of tables) await db.exec(registerTable(entity, entity));
    return new ReferenceServer(db, tables);
  }

  close(): Promise<void> {
    return this.#db.close();
  }

  /** 清空业务数据与日志，换下一个用例 */
  async reset(): Promise<void> {
    const names = this.#tables.map(({ entity }) => `public."${entity}"`).join(', ');
    await this.#db.exec(`TRUNCATE ${names}, public.locked_rows, public.hidden_rows, public.rx_change CASCADE`);
    this.requests.length = 0;
    this.rejections.length = 0;
  }

  /** 锁住这一行：推上来的修改与删除以 42501 被拒 */
  async lock(id: string): Promise<void> {
    await this.#db.query('INSERT INTO public.locked_rows VALUES ($1)', [id]);
  }

  /** 藏起这一行：行还在，用户看不到，改不了也删不掉 */
  async hide(id: string): Promise<void> {
    await this.#db.query('INSERT INTO public.hidden_rows VALUES ($1)', [id]);
  }

  async unlock(id: string): Promise<void> {
    await this.#db.query('DELETE FROM public.locked_rows WHERE id = $1', [id]);
  }

  async rows(entity: string): Promise<Row[]> {
    return (await this.#db.query<Row>(`SELECT * FROM public."${entity}" ORDER BY id`)).rows;
  }

  /** 用户看得到的那几行 */
  async rowsByIds(entity: string, ids: readonly string[]): Promise<Row[]> {
    return this.#db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE authenticated');
      return (await tx.query<Row>(`SELECT * FROM public."${entity}" WHERE id = ANY($1::uuid[])`, [ids])).rows;
    });
  }

  async log(sinceId = 0): Promise<RemoteChange[]> {
    const { rows } = await this.#db.query<RemoteChange>('SELECT * FROM public.rx_change WHERE id > $1 ORDER BY id', [
      sinceId
    ]);
    return rows;
  }

  /** 按条件同步的设备拉一页：哪几条符合，由参考 SQL 的 `rx_pull_changes` 来挑 */
  async matchingLog(
    sinceId: number,
    limit: number,
    repository: string,
    filter: RuleGroup,
    branchId: string | undefined
  ): Promise<RemoteChange[]> {
    const { rows } = await this.#db.query<RemoteChange>(
      'SELECT * FROM public.rx_pull_changes($1, $2, $3, $4, $5, $6)',
      [sinceId, limit, ...repository.split(':'), branchId ?? null, filter]
    );
    return rows;
  }

  async merge(
    actions: SwitchVersionActions,
    branchId: string,
    changes: readonly IAiaoRxChange[],
    clientId: string,
    options: RemoteMergeOptions | undefined
  ): Promise<RemoteChangeResult[]> {
    const written = branchId === MAIN_BRANCH_ID;
    const payload = [
      written ? groupByTable(actions.inserts, 'data') : [],
      written ? groupByTable(actions.updates, 'data') : [],
      written ? groupByTable(actions.deletes, 'ids') : [],
      changes.map(change => logRow(change, clientId)),
      (options?.deferredForeignKeys ?? []).map(({ entity, property }) => ({
        ...{ schema: 'public', table: entity, column: property }
      }))
    ].map(value => JSON.stringify(value));
    if (written) this.requests.push(describeRequest(actions));
    const { rows } = await this.#db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE authenticated');
      return tx.query<{ result: MutationsResult }>(
        `SELECT public.rx_mutations(
           p_upserts => $1::jsonb, p_updates => $2::jsonb, p_deletes => $3::jsonb, p_changes => $4::jsonb,
           p_deferred_columns => $5::jsonb, p_skip_sync => true, p_receipts => true
         ) AS result`,
        payload
      );
    });
    return this.#receiptsOf(rows[0].result, changes);
  }

  #receiptsOf(result: MutationsResult, changes: readonly IAiaoRxChange[]): RemoteChangeResult[] {
    const remoteIds = new Map(result.change_id_mapping.map(({ localId, remoteId }) => [localId, remoteId]));
    const refused = result.entity_results.filter(({ status }) => status === 'rejected');
    for (const { table, entityId, reason } of refused) this.rejections.push(`${table}#${entityId} ${reason}`);
    return changes.map((change): RemoteChangeResult => {
      const remoteId = remoteIds.get(change.id);
      if (remoteId !== undefined) return { localId: change.id, status: 'applied', remoteId };
      const receipt = refused.find(({ localIds }) => localIds.includes(change.id));
      if (!receipt) throw new Error(`回执里没有本地变更 ${change.id}`);
      return { localId: change.id, status: 'rejected', rejection: rejectionOf(receipt) };
    });
  }
}

const rejectionOf = ({ table, entityId, code, reason, message, dependsOn }: EntityReceipt): RemoteChangeRejection => ({
  ...{ code, reason, message, entity: { namespace: 'public', entity: table, entityId } },
  ...(dependsOn && {
    dependsOn:
      dependsOn.table ?
        { namespace: 'public', entity: dependsOn.table, entityId: dependsOn.entityId! }
      : { constraint: dependsOn.constraint! }
  })
});

/** 按表分组，表按首次出现的次序，行保持原来的次序 */
const groupByTable = (actions: SwitchVersionActions['inserts'], items: 'data' | 'ids') => {
  const rows = [...actions].map(([key, { patch }]) => {
    const [, entity, id] = parseAiaoRxChangeKey(key);
    return { entity, item: items === 'ids' ? id : { id, ...patch } };
  });
  return [...Map.groupBy(rows, ({ entity }) => entity)].map(([table, group]) => ({
    ...{ schema: 'public', table },
    [items]: group.map(({ item }) => item)
  }));
};

const logRow = (change: IAiaoRxChange, clientId: string): Row => {
  const { namespace, entity, entityId, type, branchId, patch, inversePatch, id, transactionId, createdAt } = change;
  return {
    ...{ namespace, entity, schema: 'public', table: entity, entityId, type, branchId, clientId, localId: id },
    ...{ patch: patch ?? null, inversePatch: inversePatch ?? null, transactionId: transactionId ?? null },
    ...{ createdAt: createdAt.toISOString(), updatedAt: new Date().toISOString() }
  };
};

/** 服务端在一次请求里按新增、修改、删除的次序执行 */
const describeRequest = (actions: SwitchVersionActions): string[] =>
  (['inserts', 'updates', 'deletes'] as const).flatMap(kind =>
    [...actions[kind].keys()].map(key => {
      const [, entity, id] = parseAiaoRxChangeKey(key);
      return `${VERBS[kind]} ${entity}#${String(id)}`;
    })
  );

/** 一台设备看到的远端 */
export class ReferenceSqlRemote extends ScriptedRemote {
  readonly #server: ReferenceServer;
  /** 推送请求发出之前的钩子：模拟同步途中本机还在改；抛错就是请求没送到 */
  beforeMerge?: () => Promise<void>;
  /** 远端写完、回执送到之前的钩子：抛错就是回执丢了 */
  afterMerge?: () => Promise<void>;
  /** 去远端读被拒的行之前的钩子：这时回执还没有落到本机 */
  beforeFind?: () => Promise<void>;

  constructor(rx: AiaoRx, server: ReferenceServer) {
    super(rx, { ...newScript(), supportsDeferredForeignKeys: true });
    this.#server = server;
  }

  override async mergeChanges(
    actions: unknown,
    branchId: string = MAIN_BRANCH_ID,
    changes: IAiaoRxChange[] = [],
    options?: RemoteMergeOptions
  ): Promise<RemoteMergeResult> {
    await this.beforeMerge?.();
    const { clientId } = this.rx.context;
    const results = await this.#server.merge(actions as SwitchVersionActions, branchId, changes, clientId!, options);
    await this.afterMerge?.();
    return { results };
  }

  override async pullChanges(
    sinceId: number,
    limit?: number,
    repositoryFilter?: string[],
    filter?: RuleGroup,
    branchId?: string
  ): Promise<RemoteChange[]> {
    if (filter) return this.#server.matchingLog(sinceId, limit ?? 1000, repositoryFilter![0], filter, branchId);
    const matched = await this.#logAfter(sinceId, repositoryFilter, branchId);
    return limit === undefined ? matched : matched.slice(0, limit);
  }

  override async getChangeCount(sinceId: number, repositoryFilter?: string[], branchId?: string) {
    const matched = await this.#logAfter(sinceId, repositoryFilter, branchId);
    return { count: matched.length, latestChangeId: matched.at(-1)?.id ?? sinceId };
  }

  override findByIds<T>(entityName: string, ids: string[]): Observable<T[]> {
    const read = async () => {
      await this.beforeFind?.();
      return (await this.#server.rowsByIds(entityName.split(':')[1], ids)) as T[];
    };
    return from(read());
  }

  async #logAfter(sinceId: number, repositoryFilter: readonly string[] | undefined, branchId: string | undefined) {
    return (await this.#server.log(sinceId)).filter(
      change =>
        (branchId === undefined || change.branchId === branchId) &&
        (repositoryFilter === undefined || repositoryFilter.includes(`${change.namespace}:${change.entity}`))
    );
  }
}
