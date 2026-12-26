/**
 * @fileoverview 按区同步的表：子行不让删、父行删成了，远端按外键把子行一起带走。第一次推送就结清，后面的改动照常推得上去。
 * 要删的行远端已经没有的，也一样：别人先删了、自己删成了却没收到答复、推送之前删掉又恢复。
 *
 * @remarks
 * 0.1.0 之前的服务端脚本要靠还在的那一行认出一条删除属于哪个区；行已经没有了还再推一次，这张表的请求就每次都失败。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库，按区拉取也走参考 SQL；本地库 SQLite 与 PGlite 各跑一遍。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  type RemoteChange,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom, map } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import {
  LOCAL_DATABASES,
  ReferenceServer,
  REMOTE,
  type Row,
  ServerRemote,
  stopLocalDatabases
} from './reference-server-fixture.js';

@Entity({
  name: 'AreaRoom',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'things', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'AreaThing', mappedProperty: 'room' }]
})
class AreaRoom extends EntityBase {}

@Entity({
  name: 'AreaThing',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'room',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'AreaRoom',
      mappedProperty: 'things',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class AreaThing extends EntityBase {}

type Table = 'AreaRoom' | 'AreaThing';

const BUCKET = "title text, rx_bucket text GENERATED ALWAYS AS ('public') STORED";
const TABLES = [
  { table: 'AreaRoom', columns: BUCKET },
  { table: 'AreaThing', columns: `${BUCKET}, "roomId" uuid REFERENCES public."AreaRoom" ON DELETE CASCADE` }
];

/** 按区拉取：日志不带正文，行从业务表现读 */
class BucketedRemote extends ServerRemote {
  readonly #server: ReferenceServer;

  constructor(rx: AiaoRx, server: ReferenceServer) {
    super(rx, server);
    this.#server = server;
  }

  async getCallerBuckets(): Promise<string[]> {
    const [{ buckets }] = await this.#server.call<{ buckets: string[] }>('rx_caller_buckets() AS buckets');
    return buckets;
  }

  async getEntitySyncInfo(namespace: string, entity: string): Promise<{ bucketed: boolean }> {
    const [{ info }] = await this.#server.call<{ info: { bucketed: boolean } }>('rx_entity_sync_info($1, $2) AS info', [
      namespace,
      entity
    ]);
    return info;
  }

  async getBucketSnapshotPoint(namespace: string, entity: string, bucket: string, branchIds?: readonly string[]) {
    const params = [namespace, entity, bucket, branchIds ?? null];
    const [{ point }] = await this.#server.call<{ point: number }>(
      'rx_bucket_snapshot_point($1, $2, $3, $4) AS point',
      params
    );
    return point;
  }

  async getBucketChangeCount(namespace: string, entity: string, bucket: string, afterId: number): Promise<number> {
    return (await this.pullBucketChanges(afterId, 1000, namespace, entity, bucket)).length;
  }

  async pullBucketSnapshot(
    namespace: string,
    entity: string,
    bucket: string,
    _filter: unknown,
    afterId: string | null,
    limit: number
  ): Promise<Row[]> {
    const params = [namespace, entity, bucket, afterId, limit];
    const [{ page }] = await this.#server.call<{ page: Row[] }>(
      'rx_pull_bucket_snapshot($1, $2, $3, NULL, $4, $5) AS page',
      params
    );
    return page;
  }

  pullBucketChanges(
    sinceId: number,
    limit: number,
    namespace: string,
    entity: string,
    bucket: string,
    _filter?: unknown,
    branchId?: string
  ): Promise<RemoteChange[]> {
    const params = [sinceId, limit, namespace, entity, bucket, branchId ?? null];
    return this.#server.call('rx_pull_bucket_changes($1, $2, $3, $4, $5, $6)', params);
  }
}

const describeRow = ({ id, title, roomId }: Row): string => [id, title, roomId ?? '-'].map(String).join(' ');

describe.each(Object.entries(LOCAL_DATABASES))(
  '按区同步的表，要删的行远端已经没有（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, { adapter, create }) => {
    const server = new ReferenceServer(TABLES);
    let rx: AiaoRx;
    let entities: ReadonlyMap<Table, EntityType>;

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      const classes = cloneEntityClasses([AreaRoom, AreaThing]);
      entities = new Map([
        ['AreaRoom', classes[0]],
        ['AreaThing', classes[1]]
      ]);
      rx = new AiaoRx({
        dbName: `bucketed-removal-${crypto.randomUUID()}`,
        context: { clientId: '甲' },
        entities: classes,
        sync: { type: SyncType.Full, local: { adapter }, remote: { adapter: REMOTE } }
      });
      rx.adapter(adapter, create);
      rx.adapter(REMOTE, db => new BucketedRemote(db, server));
      rx.use(aiaoRxPluginHistory);
      rx.use(aiaoRxPluginSync);
      await rx.connect(adapter);
      await rx.connect(REMOTE);
      await rx.versionManager.getCurrentBranch();
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      await rx.disconnectAll();
      await server.reset();
    }, PGLITE_TEST_TIMEOUT);
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    }, PGLITE_TEST_TIMEOUT);

    const add = async (table: Table, values: Row): Promise<string> => {
      const id = crypto.randomUUID();
      await Object.assign(new (entities.get(table)!)() as EntityBase, { id, ...values }).save();
      return id;
    };
    const find = (table: Table, id: string): Promise<EntityBase> =>
      firstValueFrom((entities.get(table) as unknown as { get(id: string): never }).get(id));

    /** 推送，每个仓库都推得完；交回这一次被拒的行 */
    const push = async (): Promise<string[]> => {
      const seen = rx.syncState.snapshot.lastRejections;
      const { failures } = await rx.syncManager.push();
      expect(failures.map(({ error }) => String(error))).toEqual([]);
      const { lastRejections } = rx.syncState.snapshot;
      if (lastRejections === seen) return [];
      return lastRejections.map(({ entityId, reason }) => `${entityId} ${reason}`);
    };

    const localRows = async (): Promise<string[]> => {
      const local = await rx.getAdapter(adapter);
      const rows: Row[] = [];
      for (const entity of entities.values()) {
        const found = await local.getRepository(entity).find({ where: { combinator: 'and', rules: [] } });
        rows.push(...(found as unknown as Row[]));
      }
      return rows.map(describeRow).sort();
    };
    const remoteRows = async (): Promise<string[]> =>
      [...(await server.rows('AreaRoom')), ...(await server.rows('AreaThing'))].map(describeRow).sort();
    const mainLog = async (): Promise<string[]> =>
      (await server.log()).map(({ type, entityId }) => `${type} ${entityId}`);

    it.each([false, true])('第一次推送就结清，同一张表后面的改动照常推得上去（中间拉取过 %s）', async pulled => {
      const room = await add('AreaRoom', { title: 'H' });
      const locked = await add('AreaThing', { title: 'x', roomId: room });
      const other = await add('AreaThing', { title: 'o' });
      expect(await push()).toEqual([]);
      await server.lock(locked);
      await (await find('AreaRoom', room)).remove();
      expect(await push()).toEqual([`${locked} denied`]);
      await expect
        .poll(() => firstValueFrom(rx.versionManager.pushableHistories$.pipe(map(({ length }) => length))))
        .toBe(0);

      if (pulled) await rx.syncManager.pull();
      await Object.assign(await find('AreaThing', other), { title: 'o2' }).save();
      expect(await push()).toEqual([]);
      expect(await remoteRows()).toEqual([`${other} o2 -`]);
      await rx.syncManager.pull();
      expect(await localRows()).toEqual([`${other} o2 -`]);

      await rx.versionManager.createBranch('work');
      await rx.versionManager.switchBranch('work');
      await rx.versionManager.switchBranch('main');
      expect(await localRows()).toEqual([`${other} o2 -`]);
    });

    it('请求还没回来时用原来的 id 重建了那一行：这条删除结清，下一次只推重建的', async () => {
      const room = await add('AreaRoom', { title: 'H' });
      const locked = await add('AreaThing', { title: 'x', roomId: room });
      expect(await push()).toEqual([]);
      await server.lock(locked);
      await (await find('AreaRoom', room)).remove();
      const remote = (await rx.getAdapter(REMOTE)) as unknown as ServerRemote;
      remote.afterMerge = async () => {
        remote.afterMerge = undefined;
        await add('AreaThing', { id: locked, title: 'x2' });
      };
      expect(await push()).toEqual([`${locked} denied`]);

      await server.unlock(locked);
      expect(await push()).toEqual([]);
      expect(await remoteRows()).toEqual([`${locked} x2 -`]);
      await rx.syncManager.pull();
      expect(await localRows()).toEqual([`${locked} x2 -`]);
    });

    it('`main` 上夹着一对没推的新建和删除：在子分支上连推几次，这张表照常推得上去', async () => {
      const room = await add('AreaRoom', { title: 'K' });
      expect(await push()).toEqual([]);
      await rx.versionManager.createBranch('work');
      await rx.versionManager.switchBranch('work');
      const gone = await add('AreaRoom', { title: 'Q' });
      await rx.versionManager.switchBranch('main');
      await (await find('AreaRoom', await add('AreaRoom', { title: 'P' }))).remove();
      await rx.versionManager.switchBranch('work');
      await (await find('AreaRoom', gone)).remove();
      for (let round = 0; round < 3; round += 1) expect(await push()).toEqual([]);

      await Object.assign(await find('AreaRoom', room), { title: 'K2' }).save();
      expect(await push()).toEqual([]);
      expect((await server.log()).map(({ branchId, type, entityId }) => `${branchId} ${type} ${entityId}`)).toEqual([
        `main INSERT ${room}`,
        `work UPDATE ${room}`
      ]);
    });

    it('要删的行别人先删了：算推成功，不写日志，同一张表后面的改动照常推得上去', async () => {
      const room = await add('AreaRoom', { title: 'H' });
      expect(await push()).toEqual([]);
      await server.exec(`DELETE FROM public."AreaRoom" WHERE id = '${room}'`);
      await (await find('AreaRoom', room)).remove();
      expect(await push()).toEqual([]);
      const next = await add('AreaRoom', { title: 'K' });
      expect(await push()).toEqual([]);
      expect(await remoteRows()).toEqual([`${next} K -`]);
      expect(await mainLog()).toEqual([`INSERT ${room}`, `DELETE ${room}`, `INSERT ${next}`]);
    });

    it('自己删成了、没收到答复：再推一次就结清，同一张表后面的改动照常推得上去', async () => {
      const room = await add('AreaRoom', { title: 'H' });
      expect(await push()).toEqual([]);
      await (await find('AreaRoom', room)).remove();
      const remote = (await rx.getAdapter(REMOTE)) as unknown as ServerRemote;
      remote.afterMerge = async () => {
        remote.afterMerge = undefined;
        throw new Error('答复丢了');
      };
      expect((await rx.syncManager.push()).failures).toHaveLength(1);
      const next = await add('AreaRoom', { title: 'K' });
      expect(await push()).toEqual([]);
      expect(await remoteRows()).toEqual([`${next} K -`]);
      expect(await mainLog()).toEqual([`INSERT ${room}`, `DELETE ${room}`, `INSERT ${next}`]);
    });

    it('推送之前用原来的 id 来回删除、恢复：推得上去，远端是最后的样子', async () => {
      const pushed = await add('AreaRoom', { title: 'H' });
      expect(await push()).toEqual([]);
      const fresh = await add('AreaRoom', { title: 'K' });
      await (await find('AreaRoom', fresh)).remove();
      await add('AreaRoom', { id: fresh, title: 'K2' });
      await (await find('AreaRoom', pushed)).remove();
      await add('AreaRoom', { id: pushed, title: 'H2' });
      await (await find('AreaRoom', pushed)).remove();
      expect(await push()).toEqual([]);
      expect(await remoteRows()).toEqual([`${fresh} K2 -`]);
      await rx.syncManager.pull();
      expect(await localRows()).toEqual([`${fresh} K2 -`]);
    });
  }
);
