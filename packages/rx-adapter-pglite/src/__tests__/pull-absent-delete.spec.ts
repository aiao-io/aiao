/**
 * @fileoverview 远端说删、本机已经没有这一行：拉取照常往前走，也不再发删除事件。
 *
 * 服务器不许删一个文件、却许删它的文件夹：文件的删除被拒，文件夹删掉时服务端把文件级联带走，再补一条删除日志。
 * 推的那台设备早就没有这个文件了。读不到行就报错的话，整批回滚、水位不动，之后每次拉取都停在同一条日志上。
 * 这条日志带着删之前的整行（`inversePatch`）；有分区的表日志不带内容，0.0.33 及更早的参考 SQL 补的删除也不带。两种都要拉得过去。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的另一个 PGlite 库：谁被拒、级联之后补什么日志，全由数据库说了算。
 */
import {
  AiaoRx,
  AiaoRxChange,
  AiaoRxSync,
  cloneEntityClasses,
  Entity,
  ENTITY_LOCAL_REMOVE_EVENT,
  EntityBase,
  type EntityType,
  type IAiaoRxChange,
  OnDeleteAction,
  parseAiaoRxChangeKey,
  PropertyType,
  RelationKind,
  type RemoteChange,
  type RemoteChangeRejection,
  type RemoteChangeResult,
  type RemoteMergeResult,
  type SwitchVersionActions,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { PGlite } from '@electric-sql/pglite';
import { firstValueFrom, from, type Observable } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
/* eslint-disable @nx/enforce-module-boundaries -- docker/sql 不是 Nx 项目，远端要装的就是这几份参考 SQL */
import systemTables from '../../../../docker/sql/01-rx-system-tables.sql?raw';
import syncFunctions from '../../../../docker/sql/02-rx-sync-functions.sql?raw';
import utilsFunctions from '../../../../docker/sql/04-rx-utils-functions.sql?raw';
/* eslint-enable @nx/enforce-module-boundaries */
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { newScript, SCRIPTED_REMOTE_ADAPTER, ScriptedRemote } from './scripted-remote-fixture.js';

const title = { name: 'title', type: PropertyType.string } as const;

@Entity({
  name: 'AbsentFolder',
  properties: [title],
  relations: [{ name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'AbsentFile', mappedProperty: 'folder' }]
})
class AbsentFolder extends EntityBase {}

@Entity({
  name: 'AbsentFile',
  properties: [title],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'AbsentFolder',
      mappedProperty: 'files',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class AbsentFile extends EntityBase {}

const TABLES = ['AbsentFolder', 'AbsentFile'] as const;
type Table = (typeof TABLES)[number];
type Row = Record<string, unknown>;

/** Supabase 托管的对象用最小的桩代替；`locked_rows` 里的行看得到，改不了也删不掉 */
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
  GRANT SELECT ON public.locked_rows TO authenticated;
`;

const BASE_COLUMNS = `
  id uuid PRIMARY KEY, title text,
  "createdAt" timestamptz(3) DEFAULT now(), "updatedAt" timestamptz(3) DEFAULT now(),
  "createdBy" varchar, "updatedBy" varchar
`;

const BUSINESS_TABLES = `
  CREATE TABLE public."AbsentFolder" (${BASE_COLUMNS});
  CREATE TABLE public."AbsentFile" (
    ${BASE_COLUMNS}, "folderId" uuid REFERENCES public."AbsentFolder" ON DELETE CASCADE
  );
`;

const registerTable = (table: Table): string => `
  SELECT public.rx_enable_sync_for_table('${table}', 'public', '${table}');
  GRANT SELECT, INSERT, UPDATE, DELETE ON public."${table}" TO authenticated;
  ALTER TABLE public."${table}" ENABLE ROW LEVEL SECURITY;
  CREATE POLICY read ON public."${table}" FOR SELECT USING (true);
  CREATE POLICY add ON public."${table}" FOR INSERT WITH CHECK (true);
  CREATE POLICY edit ON public."${table}" FOR UPDATE USING (id NOT IN (SELECT id FROM public.locked_rows));
  CREATE POLICY remove ON public."${table}" FOR DELETE USING (id NOT IN (SELECT id FROM public.locked_rows));
`;

interface MutationsResult {
  readonly change_id_mapping: readonly { readonly localId: number; readonly remoteId: number }[];
  readonly entity_results: readonly {
    readonly table: string;
    readonly entityId: string;
    readonly code: string;
    readonly reason: RemoteChangeRejection['reason'];
    readonly message: string;
    readonly localIds: readonly number[];
  }[];
}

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

/** 几台设备共用的远端 */
class Server {
  readonly #db = new PGlite();

  async start(): Promise<void> {
    for (const script of [SERVER_STUBS, systemTables, syncFunctions, utilsFunctions, BUSINESS_TABLES]) {
      await this.#db.exec(script);
    }
    for (const table of TABLES) await this.#db.exec(registerTable(table));
  }

  close(): Promise<void> {
    return this.#db.close();
  }

  /** 清空业务数据与日志，换下一个用例 */
  async reset(): Promise<void> {
    const tables = TABLES.map(table => `public."${table}"`).join(', ');
    await this.#db.exec(`TRUNCATE ${tables}, public.locked_rows, public.rx_change CASCADE`);
  }

  async lock(id: string): Promise<void> {
    await this.#db.query('INSERT INTO public.locked_rows VALUES ($1)', [id]);
  }

  /** 去掉服务端补的删除日志里的内容，跟有分区的表、更早的参考 SQL 写的一样 */
  async stripImplicitDeletes(): Promise<void> {
    await this.#db.exec(
      `UPDATE public.rx_change SET patch = NULL, "inversePatch" = NULL WHERE type = 'DELETE' AND "clientId" IS NULL`
    );
  }

  async rowsByIds(table: string, ids: readonly string[]): Promise<Row[]> {
    return (await this.#db.query<Row>(`SELECT * FROM public."${table}" WHERE id = ANY($1::uuid[])`, [ids])).rows;
  }

  async log(sinceId = 0): Promise<RemoteChange[]> {
    const sql = 'SELECT * FROM public.rx_change WHERE id > $1 ORDER BY id';
    return (await this.#db.query<RemoteChange>(sql, [sinceId])).rows;
  }

  async merge(
    { inserts, updates, deletes }: SwitchVersionActions,
    changes: readonly IAiaoRxChange[],
    clientId: string
  ): Promise<RemoteChangeResult[]> {
    const payload = [
      groupByTable(inserts, 'data'),
      groupByTable(updates, 'data'),
      groupByTable(deletes, 'ids'),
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
    return changes.map(change => receiptOf(rows[0].result, change));
  }
}

const receiptOf = (result: MutationsResult, { id: localId }: IAiaoRxChange): RemoteChangeResult => {
  const mapped = result.change_id_mapping.find(mapping => mapping.localId === localId);
  if (mapped) return { localId, status: 'applied', remoteId: mapped.remoteId };
  const refused = result.entity_results.find(({ localIds }) => localIds.includes(localId));
  if (!refused) throw new Error(`回执里没有本地变更 ${localId}`);
  const { table, entityId, code, reason, message } = refused;
  const entity = { namespace: 'public', entity: table, entityId };
  return { localId, status: 'rejected', rejection: { code, reason, message, entity } };
};

/** 一台设备看到的远端 */
class ServerRemote extends ScriptedRemote {
  readonly #server: Server;

  constructor(rx: AiaoRx, server: Server) {
    super(rx, newScript());
    this.#server = server;
  }

  override async mergeChanges(
    actions: unknown,
    _branchId?: string,
    changes: IAiaoRxChange[] = []
  ): Promise<RemoteMergeResult> {
    return {
      results: await this.#server.merge(actions as SwitchVersionActions, changes, this.rx.context.clientId!)
    };
  }

  override async pullChanges(sinceId: number, limit?: number, repositoryFilter?: string[]): Promise<RemoteChange[]> {
    return (await this.#logAfter(sinceId, repositoryFilter)).slice(0, limit);
  }

  override async getChangeCount(sinceId: number, repositoryFilter?: string[]) {
    const matched = await this.#logAfter(sinceId, repositoryFilter);
    return { count: matched.length, latestChangeId: matched.at(-1)?.id ?? sinceId };
  }

  override findByIds<T>(entityName: string, ids: string[]): Observable<T[]> {
    return from(this.#server.rowsByIds(entityName.split(':')[1], ids) as Promise<T[]>);
  }

  async #logAfter(sinceId: number, repositoryFilter: readonly string[] | undefined): Promise<RemoteChange[]> {
    return (await this.#server.log(sinceId)).filter(
      ({ namespace, entity }) => repositoryFilter?.includes(`${namespace}:${entity}`) ?? true
    );
  }
}

/** 服务端补的删除日志：带着删之前的整行，或者不带内容 */
const LOG_FORMS = ['日志带着整行', '日志不带内容'] as const;
type LogForm = (typeof LOG_FORMS)[number];

/** 删除事件里要看的三样 */
type Removal = readonly [entity: string, id: unknown, title: unknown];

/** 一台设备：自己的库，和别人共用一个远端 */
class Device {
  readonly #entities: Record<Table, EntityType>;
  readonly rx: AiaoRx;
  /** 开库以来发出的删除事件 */
  readonly removals: Removal[] = [];

  private constructor(rx: AiaoRx, [AbsentFolder, AbsentFile]: readonly EntityType[]) {
    this.rx = rx;
    this.#entities = { AbsentFolder, AbsentFile };
    rx.addEventListener(ENTITY_LOCAL_REMOVE_EVENT, ({ entities }) => {
      const removed = entities.filter(({ entity }) => entity in this.#entities);
      this.removals.push(
        ...removed.map(({ entity, id, inversePatch }): Removal => [entity, id, (inversePatch as Row)['title']])
      );
    });
  }

  static async open(clientId: string, server: Server): Promise<Device> {
    const entities = cloneEntityClasses([AbsentFolder, AbsentFile]);
    const rx = new AiaoRx({
      dbName: `pull-absent-delete-${crypto.randomUUID()}`,
      context: { clientId },
      entities,
      sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } }
    });
    rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => new ServerRemote(db, server));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    await rx.connect('pglite');
    await rx.connect(SCRIPTED_REMOTE_ADAPTER);
    await rx.versionManager.getCurrentBranch();
    return new Device(rx, entities);
  }

  async create(table: Table, values: Row): Promise<string> {
    const EntityClass = this.#entities[table];
    const row = Object.assign(new EntityClass() as EntityBase, { id: crypto.randomUUID(), ...values });
    await row.save();
    return row.id as string;
  }

  async remove(table: Table, id: string): Promise<void> {
    const EntityClass = this.#entities[table] as unknown as { get(id: string): never };
    await ((await firstValueFrom(EntityClass.get(id))) as EntityBase).remove();
  }

  /** @returns 被拒的行 */
  async push(): Promise<string[]> {
    const { failures } = await this.rx.syncManager.push();
    expect(failures).toEqual([]);
    return this.rx.syncState.snapshot.lastRejections.map(({ entity, reason }) => `${entity} ${reason}`);
  }

  async pull(): Promise<void> {
    await this.rx.syncManager.pull({ fetchAll: true });
  }

  /** 每张业务表里的标题 */
  async titles(): Promise<Record<Table, unknown[]>> {
    const read = async (table: Table) => (await this.#rows(this.#entities[table])).map(row => row['title']).sort();
    return { AbsentFolder: await read('AbsentFolder'), AbsentFile: await read('AbsentFile') };
  }

  /** 变更历史，每条一行 */
  async history(): Promise<string[]> {
    const rows = await this.#rows(AiaoRxChange);
    return rows.map(({ id, type, entity, entityId }) => [id, type, entity, entityId].join(' ')).sort();
  }

  /** 两个仓库各拉到了哪里 */
  async watermarks(): Promise<unknown[]> {
    const rows = await this.#rows(AiaoRxSync);
    return TABLES.map(table => rows.find(({ entity }) => entity === table)?.['lastPullRemoteChangeId'] ?? null);
  }

  async adapter(): Promise<AiaoRxAdapterPGlite> {
    return (await this.rx.getAdapter('pglite')) as AiaoRxAdapterPGlite;
  }

  async #rows(EntityClass: EntityType): Promise<Row[]> {
    return (await this.adapter()).transaction(async executor => {
      const { columns, rows } = await executor.query(`SELECT * FROM ${executor.tableRef(EntityClass)}`);
      return (rows as unknown[][]).map(values => Object.fromEntries(columns.map((name, i) => [name, values[i]])));
    });
  }
}

describe('拉到的删除，本机已经没有这一行', () => {
  const server = new Server();
  const devices: Device[] = [];

  const open = async (name: string): Promise<Device> => {
    const device = await Device.open(name, server);
    devices.push(device);
    return device;
  };

  /** 文件不许删、文件夹许删：文件的删除被拒，随后被服务端级联带走 */
  const refuseTheFile = async (form: LogForm): Promise<Device> => {
    const mine = await open('甲');
    const folderId = await mine.create('AbsentFolder', { title: '旧' });
    const fileId = await mine.create('AbsentFile', { title: '锁住的', folderId });
    await mine.push();
    await server.lock(fileId);
    await mine.remove('AbsentFolder', folderId);
    expect(await mine.push()).toEqual(['AbsentFile denied']);
    if (form === '日志不带内容') await server.stripImplicitDeletes();
    const implicit = (await server.log()).filter(({ type, clientId }) => type === 'DELETE' && clientId === null);
    const row = expect.objectContaining({ id: fileId, title: '锁住的', folderId });
    expect(implicit.map(({ entity, entityId, inversePatch }) => [entity, entityId, inversePatch])).toEqual([
      ['AbsentFile', fileId, form === '日志带着整行' ? row : null]
    ]);
    return mine;
  };

  /** 别的设备再推一个文件夹 */
  const pushFromElsewhere = async (folderTitle: string): Promise<void> => {
    const other = await open(`别的设备 ${folderTitle}`);
    await other.create('AbsentFolder', { title: folderTitle });
    await other.push();
  };

  beforeAll(() => server.start());
  afterEach(async () => {
    for (const { rx } of devices.splice(0)) await rx.disconnectAll();
    await server.reset();
  });
  afterAll(() => server.close());

  it.each(LOG_FORMS)('子行的删除被拒、又被服务端级联删掉：接着拉得到别人的改动（%s）', async form => {
    const mine = await refuseTheFile(form);
    await pushFromElsewhere('新');

    await mine.pull();
    expect(await mine.titles()).toEqual({ AbsentFolder: ['新'], AbsentFile: [] });

    await pushFromElsewhere('更新');
    await mine.pull();
    expect(await mine.titles()).toEqual({ AbsentFolder: ['新', '更新'], AbsentFile: [] });
  });

  it.each(LOG_FORMS)('没有真的删行：不发删除事件，变更历史也不多出记录（%s）', async form => {
    const mine = await refuseTheFile(form);
    // 本机删除时的两条事件是异步送到的，等它们到齐再拉
    await vi.waitFor(() => expect(mine.removals).toHaveLength(2));
    const [history, watermarks] = [await mine.history(), await mine.watermarks()];

    await mine.pull();
    expect(await mine.watermarks()).not.toEqual(watermarks);
    expect(mine.removals).toHaveLength(2);
    expect(await mine.history()).toEqual(history);
  });

  it.each(LOG_FORMS)('已经卡住的设备：水位还停在原处，下一次拉取自己恢复（%s）', async form => {
    const mine = await refuseTheFile(form);
    await pushFromElsewhere('新');
    const stuckAt = await mine.watermarks();
    // 旧版本写完这一批、派发事件时报错，整批回滚
    const failing = vi.spyOn(AiaoRxAdapterPGlite.prototype, 'mergeChanges');
    failing.mockRejectedValue(new TypeError('Missing DELETE inverse patch'));
    await expect(mine.pull()).rejects.toThrow('Missing DELETE inverse patch');
    await mine.create('AbsentFolder', { title: '卡住期间建的' });
    await mine.push();
    await expect(mine.pull()).rejects.toThrow('Missing DELETE inverse patch');
    expect(await mine.watermarks()).toEqual(stuckAt);
    failing.mockRestore();

    await mine.pull();
    expect(await mine.titles()).toEqual({ AbsentFolder: ['卡住期间建的', '新'], AbsentFile: [] });
    expect(await mine.watermarks()).not.toEqual(stuckAt);
  });

  it('同一批里先被父行级联带走的子行：确实删掉了，照样发事件，带着删之前的样子', async () => {
    const mine = await open('甲');
    const folderId = await mine.create('AbsentFolder', { title: '旧' });
    await mine.push();
    const other = await open('乙');
    await other.pull();
    const fileId = await other.create('AbsentFile', { title: '甲不知道的', folderId });
    await other.push();
    await mine.remove('AbsentFolder', folderId);
    await mine.push();

    await other.pull();
    expect(other.removals.sort()).toEqual([
      ['AbsentFile', fileId, '甲不知道的'],
      ['AbsentFolder', folderId, '旧']
    ]);
    expect(await other.titles()).toEqual({ AbsentFolder: [], AbsentFile: [] });
  });
});
