/**
 * @fileoverview 唯一值换手推不上去、拉不下来时，照文档与报错说的做，就真的写得进去。
 *
 * 推送：互换唯一值的，折叠之后整批报 `23505`，一行不写，修改留在本地。
 * 拉取：互换的值所在的唯一索引被外键引用着，本地拆不开，报 `AiaoRxUniqueHandoverError`。
 * 两边的办法相同：把涉及的几条都改成临时值，停在这一步推送、拉取，成功后再改成最终的值。
 *
 * 服务端排不开的另外两种（子行改挂到接手旧名的新父行、外键成环）直接调 `rx_mutations` 验，
 * 见 `rx-test` 的 `supabase-mutations-unique.spec.ts`。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库，以登录用户的身份调 `rx_mutations`；
 * 本地库 SQLite 与 PGlite 各跑一遍。
 */
import {
  AiaoRx,
  AiaoRxAdapterRemoteBase,
  AiaoRxUniqueHandoverError,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  getEntityMetadata,
  type IAiaoRxAdapter,
  type IAiaoRxChange,
  type IRepository,
  type LocalAiaoRxAdapter,
  parseAiaoRxChangeKey,
  PropertyType,
  type QueryCacheEntityMetadata,
  type RemoteChange,
  type RemoteMergeResult,
  type SwitchVersionActions,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { from, type Observable, of } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ADAPTER_NAME as SQLITE } from '../electron-adapter.interface.js';
import { createElectronPgliteHost } from '../pglite-host/electron-pglite-host.js';
import { AiaoRxAdapterElectronPGlite } from '../pglite/AiaoRxAdapterElectronPGlite.js';
import { ADAPTER_NAME as PGLITE } from '../pglite/pglite-adapter.interface.js';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { createElectronWorktreeAdapter, stopElectronTestHost } from './electron-adapter-factory.js';

const REMOTE = 'reference-sql';

/** 名称唯一的文件夹 */
@Entity({ name: 'HandoverFolder', properties: [{ name: 'title', type: PropertyType.string, unique: true }] })
class HandoverFolder extends EntityBase {}

/** 唯一索引被预订的外键引用着，本地拆不开 */
@Entity({
  name: 'HandoverPlace',
  properties: [
    { name: 'site', type: PropertyType.string },
    { name: 'slot', type: PropertyType.string }
  ],
  indexes: [{ name: 'site_slot', properties: ['site', 'slot'], unique: true }]
})
class HandoverPlace extends EntityBase {}

@Entity({
  name: 'HandoverBooking',
  properties: [
    { name: 'site', type: PropertyType.string, nullable: true },
    { name: 'slot', type: PropertyType.string, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'booking_place',
      properties: ['site', 'slot'],
      mappedEntity: 'HandoverPlace',
      mappedProperties: ['site', 'slot']
    }
  ]
})
class HandoverBooking extends EntityBase {}

const ENTITIES = [HandoverFolder, HandoverPlace, HandoverBooking];
type Table = 'HandoverFolder' | 'HandoverPlace';
type Row = Record<string, unknown>;

/** Supabase 托管的对象用最小的桩代替 */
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
`;

const BASE_COLUMNS = `
  id uuid PRIMARY KEY,
  "createdAt" timestamptz(3) DEFAULT now(), "updatedAt" timestamptz(3) DEFAULT now(),
  "createdBy" varchar, "updatedBy" varchar
`;

const BUSINESS_TABLES = `
  CREATE TABLE public."HandoverFolder" (${BASE_COLUMNS}, title text UNIQUE);
  CREATE TABLE public."HandoverPlace" (${BASE_COLUMNS}, site text, slot text, UNIQUE (site, slot));
  CREATE TABLE public."HandoverBooking" (
    ${BASE_COLUMNS}, site text, slot text,
    FOREIGN KEY (site, slot) REFERENCES public."HandoverPlace" (site, slot)
  );
`;

const TABLES = ENTITIES.map(EntityClass => getEntityMetadata(EntityClass).name);

const registerTable = (table: string): string => `
  SELECT public.rx_enable_sync_for_table('${table}', 'public', '${table}');
  GRANT SELECT, INSERT, UPDATE, DELETE ON public."${table}" TO authenticated;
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

/** 几台设备共用的远端 */
class Server {
  readonly #db = new PGlite();

  async start(): Promise<void> {
    const files = ['01-rx-system-tables.sql', '02-rx-sync-functions.sql', '04-rx-utils-functions.sql'].map(name =>
      readFileSync(new URL(`../../../../docker/sql/${name}`, import.meta.url), 'utf8')
    );
    for (const script of [SERVER_STUBS, ...files, BUSINESS_TABLES, ...TABLES.map(registerTable)]) {
      await this.#db.exec(script);
    }
  }

  close(): Promise<void> {
    return this.#db.close();
  }

  /** 清空业务数据与日志，换下一个用例 */
  async reset(): Promise<void> {
    await this.#db.exec(`TRUNCATE ${TABLES.map(table => `public."${table}"`).join(', ')}, public.rx_change CASCADE`);
  }

  async rows(table: string, ids?: readonly string[]): Promise<Row[]> {
    const where = ids ? 'WHERE id = ANY($1::uuid[])' : '';
    return (await this.#db.query<Row>(`SELECT * FROM public."${table}" ${where} ORDER BY id`, ids ? [ids] : [])).rows;
  }

  async log(sinceId: number): Promise<RemoteChange[]> {
    const sql = 'SELECT * FROM public.rx_change WHERE id > $1 ORDER BY id';
    return (await this.#db.query<RemoteChange>(sql, [sinceId])).rows;
  }

  async merge(
    { inserts, updates, deletes }: SwitchVersionActions,
    changes: readonly IAiaoRxChange[],
    clientId: string
  ): Promise<RemoteMergeResult> {
    const payload = [
      groupByTable(inserts, 'data'),
      groupByTable(updates, 'data'),
      groupByTable(deletes, 'ids'),
      changes.map(change => logRow(change, clientId))
    ].map(value => JSON.stringify(value));
    const { rows } = await this.#db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE authenticated');
      return tx.query<{ result: { change_id_mapping: { localId: number; remoteId: number }[] } }>(
        `SELECT public.rx_mutations(
           p_upserts => $1::jsonb, p_updates => $2::jsonb, p_deletes => $3::jsonb, p_changes => $4::jsonb,
           p_skip_sync => true, p_receipts => true
         ) AS result`,
        payload
      );
    });
    // 这里没有权限可拒：每条源变更要么写入成功，要么整批抛错
    const remoteIds = new Map(rows[0].result.change_id_mapping.map(({ localId, remoteId }) => [localId, remoteId]));
    return {
      results: changes.map(({ id: localId }) => {
        const remoteId = remoteIds.get(localId);
        if (remoteId === undefined) throw new Error(`本地变更 ${localId} 没有写入`);
        return { localId, status: 'applied', remoteId };
      })
    };
  }
}

const neverWrites = (): Promise<never> => Promise.reject(new Error('远端只经 mergeChanges 写入'));

/** 一台设备看到的远端 */
class ServerRemote extends AiaoRxAdapterRemoteBase implements IAiaoRxAdapter {
  readonly #server: Server;
  readonly name = REMOTE;
  saveMany = neverWrites;
  removeMany = neverWrites;
  mutations = neverWrites;

  constructor(rx: AiaoRx, server: Server) {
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

  mergeChanges(
    actions: SwitchVersionActions,
    _branchId?: string,
    changes: IAiaoRxChange[] = []
  ): Promise<RemoteMergeResult> {
    return this.#server.merge(actions, changes, this.rx.context.clientId!);
  }

  async pullChanges(sinceId: number, limit?: number, repositoryFilter?: string[]): Promise<RemoteChange[]> {
    return (await this.#logAfter(sinceId, repositoryFilter)).slice(0, limit);
  }

  async getChangeCount(sinceId: number, repositoryFilter?: string[]) {
    const matched = await this.#logAfter(sinceId, repositoryFilter);
    return { count: matched.length, latestChangeId: matched.at(-1)?.id ?? sinceId };
  }

  fetchMetadata(): Observable<QueryCacheEntityMetadata[]> {
    return of([]);
  }

  findByIds<T>(entityName: string, ids: string[]): Observable<T[]> {
    return from(this.#server.rows(entityName.split(':')[1], ids) as Promise<T[]>);
  }

  override pushBranches(branches: Record<string, unknown>[]): Promise<{ synced: number; skipped: string[] }> {
    return Promise.resolve({ synced: branches.length, skipped: [] });
  }

  async #logAfter(sinceId: number, repositoryFilter: readonly string[] | undefined): Promise<RemoteChange[]> {
    return (await this.#server.log(sinceId)).filter(
      ({ namespace, entity }) => repositoryFilter?.includes(`${namespace}:${entity}`) ?? true
    );
  }
}

interface Local {
  readonly adapter: string;
  readonly create: (rx: AiaoRx) => IAiaoRxAdapter;
}

/** 这里只看推送与拉取，不看落盘：PGlite 的库开在内存里 */
const pgliteHost = createElectronPgliteHost({ createRuntime: async () => new PGlite(), postNotify: () => undefined });

/** 两种本地库 */
const LOCALS: Readonly<Record<string, Local>> = {
  SQLite: { adapter: SQLITE, create: createElectronWorktreeAdapter },
  PGlite: {
    adapter: PGLITE,
    create: rx =>
      new AiaoRxAdapterElectronPGlite(rx, {
        transport: { request: payload => pgliteHost.handle(payload, 1), subscribe: () => () => undefined }
      })
  }
};

/** 一台设备：自己的库，和别人共用一个远端 */
class Device {
  readonly #entities: Map<string, EntityType>;
  readonly #local: string;
  readonly rx: AiaoRx;

  private constructor(rx: AiaoRx, local: string, entities: readonly EntityType[]) {
    this.rx = rx;
    this.#local = local;
    this.#entities = new Map(entities.map(EntityClass => [getEntityMetadata(EntityClass).name, EntityClass]));
  }

  static async open(clientId: string, server: Server, { adapter, create }: Local): Promise<Device> {
    const entities = cloneEntityClasses(ENTITIES);
    const rx = new AiaoRx({
      dbName: `push-handover-${crypto.randomUUID()}`,
      context: { clientId },
      entities,
      sync: { type: SyncType.Full, local: { adapter }, remote: { adapter: REMOTE } }
    });
    rx.adapter(adapter, create);
    rx.adapter(REMOTE, db => new ServerRemote(db, server));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    await rx.connect(adapter);
    await rx.connect(REMOTE);
    await rx.versionManager.getCurrentBranch();
    return new Device(rx, adapter, entities);
  }

  async create(table: Table, values: Row): Promise<EntityBase> {
    const row = Object.assign(new (this.#entities.get(table)!)() as EntityBase, values);
    await row.save();
    return row;
  }

  /** 推送；整批失败时交回错误 */
  async push(): Promise<Error | undefined> {
    const { failures } = await this.rx.syncManager.push();
    expect(this.rx.syncState.snapshot.lastRejections).toEqual([]);
    return failures[0]?.error;
  }

  async pull(): Promise<void> {
    await this.rx.syncManager.pull({ fetchAll: true });
  }

  /** 一张表里几列现在的值，按 id 排 */
  async values(table: Table, columns: readonly string[]): Promise<unknown[][]> {
    const adapter = (await this.rx.getAdapter(this.#local)) as unknown as LocalAiaoRxAdapter;
    return adapter.transaction(async executor => {
      const list = ['id', ...columns].map(column => `"${column}"`).join(', ');
      const source = executor.tableRef(this.#entities.get(table)!);
      return (await executor.query(`SELECT ${list} FROM ${source} ORDER BY "id"`)).rows.map(row => [...row]);
    }, false);
  }
}

const update = async (row: EntityBase, values: Row): Promise<void> => {
  Object.assign(row, values);
  await row.save();
};

describe.each(Object.entries(LOCALS))(
  '唯一值换手推不上去、拉不下来：照说的做（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new Server();
    const devices: Device[] = [];

    const open = async (name: string): Promise<Device> => {
      const device = await Device.open(name, server, local);
      devices.push(device);
      return device;
    };

    /** 远端的几列，按 id 排 */
    const remoteValues = async (table: Table, columns: readonly string[]): Promise<unknown[][]> =>
      (await server.rows(table)).map(row => ['id', ...columns].map(column => row[column]));

    /** 本机、远端与从头拉取的另一台设备都是这几行 */
    const expectEverywhere = async (mine: Device, table: Table, columns: readonly string[], rows: unknown[][]) => {
      const wanted = rows.sort(([left], [right]) => (String(left) < String(right) ? -1 : 1));
      const other = await open('新设备');
      await other.pull();
      expect(await mine.values(table, columns)).toEqual(wanted);
      expect(await remoteValues(table, columns)).toEqual(wanted);
      expect(await other.values(table, columns)).toEqual(wanted);
    };

    /** 整批报 23505，远端一行没动 */
    const expectRefused = async (device: Device): Promise<void> => {
      const before = await remoteValues('HandoverFolder', ['title']);
      expect(await device.push()).toMatchObject({ code: '23505' });
      expect(await remoteValues('HandoverFolder', ['title'])).toEqual(before);
    };

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await pgliteHost.closeAll();
      stopElectronTestHost();
    });

    it('推送，三条轮换名称：都改成临时值推送一次，再改成最终的值', async () => {
      const mine = await open('甲');
      const rows: EntityBase[] = [];
      for (const name of ['A', 'B', 'C']) rows.push(await mine.create('HandoverFolder', { title: name }));
      expect(await mine.push()).toBeUndefined();
      const [a, b, c] = rows;
      await update(a, { title: '腾一下' });
      await update(c, { title: 'A' });
      await update(b, { title: 'C' });
      await update(a, { title: 'B' });
      await expectRefused(mine);

      for (const [index, row] of rows.entries()) await update(row, { title: `临时 ${index}` });
      expect(await mine.push()).toBeUndefined();
      await update(a, { title: 'B' });
      await update(b, { title: 'C' });
      await update(c, { title: 'A' });
      expect(await mine.push()).toBeUndefined();
      await expectEverywhere(
        mine,
        'HandoverFolder',
        ['title'],
        [
          [a.id, 'B'],
          [b.id, 'C'],
          [c.id, 'A']
        ]
      );
    });

    it('推送，别的设备已经用了这个名称：改掉重复的值就推得上去', async () => {
      const [mine, other] = [await open('甲'), await open('乙')];
      const theirs = await other.create('HandoverFolder', { title: '办公' });
      expect(await other.push()).toBeUndefined();
      const duplicate = await mine.create('HandoverFolder', { title: '办公' });
      await expectRefused(mine);

      await update(duplicate, { title: '办公（二）' });
      expect(await mine.push()).toBeUndefined();
      await mine.pull();
      await expectEverywhere(
        mine,
        'HandoverFolder',
        ['title'],
        [
          [theirs.id, '办公'],
          [duplicate.id, '办公（二）']
        ]
      );
    });

    it('拉取，互换的值所在的索引被外键引用着：改的那台停在临时值上推送，这台拉到之后再改成最终的值', async () => {
      const [mine, other] = [await open('甲'), await open('乙')];
      const a = await mine.create('HandoverPlace', { site: 'S', slot: '1' });
      const b = await mine.create('HandoverPlace', { site: 'S', slot: '2' });
      expect(await mine.push()).toBeUndefined();
      await other.pull();
      const finish = async () => {
        await update(a, { slot: '2' });
        await update(b, { slot: '1' });
        expect(await mine.push()).toBeUndefined();
      };
      const vacate = async () => {
        await update(a, { slot: '临时 1' });
        await update(b, { slot: '临时 2' });
        expect(await mine.push()).toBeUndefined();
      };
      await vacate();
      await finish();
      await expect(other.pull()).rejects.toThrow(AiaoRxUniqueHandoverError);

      await vacate();
      await other.pull();
      await finish();
      await other.pull();
      const swapped = [
        [a.id, 'S', '2'],
        [b.id, 'S', '1']
      ];
      expect(await other.values('HandoverPlace', ['site', 'slot'])).toEqual(swapped);
      await expectEverywhere(mine, 'HandoverPlace', ['site', 'slot'], swapped);
    });
  }
);
