/**
 * @fileoverview 子分支把旧下级挪到改了号的上级下面，那次改号在 `main` 上被拒：合并回来，下级跟着上级落在原号上。
 *
 * @remarks
 * 切换那一头见 `rejected-cascades.spec.ts`。远端是装了真实参考 SQL 的 PGlite 库，本地库 SQLite 与 PGlite 各一种，
 * 见 `reference-server-fixture.ts`。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  type LocalAiaoRxAdapter,
  OnDeleteAction,
  OnUpdateAction,
  PropertyType,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom, type Observable } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import {
  LOCAL_DATABASES,
  type LocalDatabase,
  ReferenceServer,
  REMOTE,
  type Row,
  ServerRemote,
  stopLocalDatabases
} from './reference-server-fixture.js';

const TEXT = PropertyType.string;

/** 货位：一个库房里号不能重 */
@Entity({
  name: 'Place',
  tableName: 'Place',
  properties: [
    { name: 'site', type: TEXT },
    { name: 'slot', type: TEXT }
  ],
  indexes: [{ name: 'place_site_slot', properties: ['site', 'slot'], unique: true }]
})
class Place extends EntityBase {}

/** 包裹：按库房与货位号挂在货位下面，货位改号时跟着改 */
@Entity({
  name: 'Parcel',
  tableName: 'Parcel',
  properties: [
    { name: 'site', type: TEXT, nullable: true },
    { name: 'slot', type: TEXT, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'parcel_place',
      properties: ['site', 'slot'],
      mappedEntity: 'Place',
      mappedProperties: ['site', 'slot'],
      onUpdate: OnUpdateAction.CASCADE,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class Parcel extends EntityBase {}

const NAMES = ['Place', 'Parcel'] as const;
type Name = (typeof NAMES)[number];

const SERVER_TABLES = [
  { table: 'Place', columns: 'site text, slot text, UNIQUE (site, slot)' },
  {
    table: 'Parcel',
    columns:
      'site text, slot text, ' +
      'FOREIGN KEY (site, slot) REFERENCES public."Place"(site, slot) ON UPDATE CASCADE ON DELETE CASCADE'
  }
];

const describeRow = ({ id, site, slot }: Row): string => `${id} ${site} ${slot}`;

async function open(server: ReferenceServer, { adapter, create }: LocalDatabase) {
  const entities = cloneEntityClasses([Place, Parcel]);
  const rx = new AiaoRx({
    dbName: `rejected-cascades-merge-${crypto.randomUUID()}`,
    context: { clientId: '甲' },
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

  // `get` 与构造器都在实体类上，动态建出来的实体没有静态类型
  const classOf = (name: Name) =>
    entities[NAMES.indexOf(name)] as unknown as { new (): EntityBase; get(id: string): Observable<EntityBase> };
  return {
    rx,
    create: async (name: Name, site: string, slot: string): Promise<string> => {
      const id = crypto.randomUUID();
      await Object.assign(new (classOf(name))(), { id, site, slot }).save();
      return id;
    },
    update: async (name: Name, id: string, values: Row): Promise<void> => {
      await Object.assign(await firstValueFrom(classOf(name).get(id)), values).save();
    },
    switchTo: (branch: string) => rx.versionManager.switchBranch(branch),
    push: async (): Promise<void> => {
      const { failures } = await rx.syncManager.push();
      expect(failures.map(({ error }) => String(error))).toEqual([]);
    },
    parcels: async (): Promise<string[]> => {
      const local = (await rx.getAdapter(adapter)) as unknown as LocalAiaoRxAdapter;
      return local.transaction(async executor => {
        const table = executor.tableRef(entities[1] as EntityType);
        const { columns, rows } = await executor.query(`SELECT * FROM ${table}`);
        return rows
          .map(values => describeRow(Object.fromEntries(columns.map((column, index) => [column, values[index]]))))
          .sort();
      }, false);
    }
  };
}

type Device = Awaited<ReturnType<typeof open>>;

describe.each(Object.entries(LOCAL_DATABASES))(
  '改号被拒之后，合并子分支上挪过去的下级（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(SERVER_TABLES);
    let device: Device;
    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      device = await open(server, local);
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      await device.rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    it.each(['squash', 'normal'] as const)('挪动还没推过（%s）：下级跟着上级落在原号上，推得上去', async strategy => {
      const place = await device.create('Place', 's', 'a');
      await device.create('Place', 's', 'b');
      const parcel = await device.create('Parcel', 's', 'b');
      await device.push();
      await server.lock(place);
      await device.update('Place', place, { slot: 'z' });
      await device.rx.versionManager.createBranch('feature');
      await device.switchTo('feature');
      await device.update('Parcel', parcel, { slot: 'z' });
      await device.switchTo('main');
      await device.push();
      expect(await device.parcels()).toEqual([`${parcel} s b`]);

      const { merged } = await device.rx.versionManager.previewMerge('feature', { strategy });
      expect(merged).toBeGreaterThan(0);
      expect(await device.rx.versionManager.mergeBranch('feature', { strategy, deleteSource: true })).toMatchObject({
        merged,
        sourceDeleted: true
      });
      expect(await device.parcels()).toEqual([`${parcel} s a`]);
      await device.push();
      expect((await server.rows('Parcel')).map(describeRow)).toEqual([`${parcel} s a`]);
    });

    it('挪动时库房也换了：两列一起落在上级的原号上', async () => {
      const place = await device.create('Place', 's2', 'a');
      await device.create('Place', 's', 'b');
      const parcel = await device.create('Parcel', 's', 'b');
      await device.push();
      await server.lock(place);
      await device.update('Place', place, { slot: 'z' });
      await device.rx.versionManager.createBranch('feature');
      await device.switchTo('feature');
      await device.update('Parcel', parcel, { site: 's2', slot: 'z' });
      await device.switchTo('main');
      await device.push();

      await device.rx.versionManager.mergeBranch('feature');
      expect(await device.parcels()).toEqual([`${parcel} s2 a`]);
    });

    it.each(['squash', 'normal'] as const)(
      '停在子分支上推送，挪动推上去了、改号被拒（%s）：一样落在原号上，推得上去',
      async strategy => {
        const place = await device.create('Place', 's', 'a');
        await device.create('Place', 's', 'b');
        const parcel = await device.create('Parcel', 's', 'b');
        await device.push();
        await server.lock(place);
        await device.update('Place', place, { slot: 'z' });
        await device.rx.versionManager.createBranch('feature');
        await device.switchTo('feature');
        await device.update('Parcel', parcel, { slot: 'z' });
        await device.push();
        await device.switchTo('main');

        await device.rx.versionManager.mergeBranch('feature', { strategy, deleteSource: true });
        expect(await device.parcels()).toEqual([`${parcel} s a`]);
        await device.push();
        expect((await server.rows('Parcel')).map(describeRow)).toEqual([`${parcel} s a`]);
      }
    );

    it('上级的库房和号一起改，挪动只写了号：两列一起落在上级原来的位置', async () => {
      const place = await device.create('Place', 's2', 'a');
      await device.create('Place', 's', 'b');
      const parcel = await device.create('Parcel', 's', 'b');
      await device.push();
      await server.lock(place);
      await device.update('Place', place, { site: 's', slot: 'z' });
      await device.rx.versionManager.createBranch('feature');
      await device.switchTo('feature');
      await device.update('Parcel', parcel, { slot: 'z' });
      await device.switchTo('main');
      await device.push();

      await device.rx.versionManager.mergeBranch('feature');
      expect(await device.parcels()).toEqual([`${parcel} s2 a`]);
    });
  }
);
