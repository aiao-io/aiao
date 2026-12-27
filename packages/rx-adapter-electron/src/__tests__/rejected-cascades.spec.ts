/**
 * @fileoverview 远端拒绝改号、退回时数据库顺手改到的下级：退回清单与变更日志要和业务表一致。
 *
 * @remarks
 * 远端是装了真实参考 SQL 的 PGlite 库，本地库 SQLite 与 PGlite 各一种，见 `reference-server-fixture.ts`。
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
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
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
const SLOT = [
  { name: 'label', type: TEXT },
  { name: 'site', type: TEXT, nullable: true },
  { name: 'slot', type: TEXT, nullable: true }
] as const;

@Entity({
  name: 'Place',
  tableName: 'Place',
  properties: [
    { name: 'label', type: TEXT },
    { name: 'site', type: TEXT },
    { name: 'slot', type: TEXT }
  ],
  indexes: [{ name: 'place_site_slot', properties: ['site', 'slot'], unique: true }]
})
class Place extends EntityBase {}

/** 跟着货位改号；下面还挂着标签 */
@Entity({
  name: 'Parcel',
  tableName: 'Parcel',
  properties: [...SLOT],
  indexes: [{ name: 'parcel_site_slot_label', properties: ['site', 'slot', 'label'], unique: true }],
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

/** 跟着包裹改号：货位改号时是第二级 */
@Entity({
  name: 'Tag',
  tableName: 'Tag',
  properties: [...SLOT],
  foreignKeys: [
    {
      name: 'tag_parcel',
      properties: ['site', 'slot', 'label'],
      mappedEntity: 'Parcel',
      mappedProperties: ['site', 'slot', 'label'],
      onUpdate: OnUpdateAction.CASCADE,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class Tag extends EntityBase {}

/** 货位改号时清空 */
@Entity({
  name: 'Slip',
  tableName: 'Slip',
  properties: [...SLOT],
  foreignKeys: [
    {
      name: 'slip_place',
      properties: ['site', 'slot'],
      mappedEntity: 'Place',
      mappedProperties: ['site', 'slot'],
      onUpdate: OnUpdateAction.SET_NULL
    }
  ]
})
class Slip extends EntityBase {}

const ENTITIES = [Place, Parcel, Tag, Slip];
type Name = 'Place' | 'Parcel' | 'Tag' | 'Slip';
const NAMES: readonly Name[] = ['Place', 'Parcel', 'Tag', 'Slip'];

const referencing = (parent: string, columns: string, action: string): string =>
  `label text, site text, slot text, FOREIGN KEY (${columns}) REFERENCES public."${parent}"(${columns}) ${action}`;

const SERVER_TABLES = [
  { table: 'Place', columns: 'label text, site text, slot text, UNIQUE (site, slot)' },
  {
    table: 'Parcel',
    columns: `${referencing('Place', 'site, slot', 'ON UPDATE CASCADE ON DELETE CASCADE')}, UNIQUE (site, slot, label)`
  },
  { table: 'Tag', columns: referencing('Parcel', 'site, slot, label', 'ON UPDATE CASCADE ON DELETE CASCADE') },
  { table: 'Slip', columns: referencing('Place', 'site, slot', 'ON UPDATE SET NULL') }
];

const describeRow = (table: Name, { id, label, slot }: Row): string => `${table} ${id} ${label} ${slot ?? '-'}`;

async function open(server: ReferenceServer, { adapter, create }: LocalDatabase) {
  const entities = cloneEntityClasses(ENTITIES);
  const rx = new AiaoRx({
    dbName: `rejected-cascades-${crypto.randomUUID()}`,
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

  const classOf = (name: Name) => entities[NAMES.indexOf(name)] as EntityType;
  const find = (name: Name, id: string) =>
    firstValueFrom((classOf(name) as unknown as { get(id: string): Observable<EntityBase> }).get(id));

  return {
    rx,
    create: async (name: Name, values: Row) => {
      const id = crypto.randomUUID();
      await Object.assign(new (classOf(name) as unknown as new () => EntityBase)(), {
        id,
        site: 's',
        ...values
      }).save();
      return id;
    },
    update: async (name: Name, id: string, values: Row) => {
      await Object.assign(await find(name, id), values).save();
    },
    switchTo: (branch: string) => rx.versionManager.switchBranch(branch),
    rows: async (): Promise<string[]> => {
      const local = (await rx.getAdapter(adapter)) as unknown as LocalAiaoRxAdapter;
      return local.transaction(async executor => {
        const out: string[] = [];
        for (const name of NAMES) {
          const { columns, rows } = await executor.query(`SELECT * FROM ${executor.tableRef(classOf(name))}`);
          for (const values of rows) {
            out.push(describeRow(name, Object.fromEntries(columns.map((column, index) => [column, values[index]]))));
          }
        }
        return out.sort();
      }, false);
    },
    push: async () => {
      const { failures } = await rx.syncManager.push();
      expect(failures.map(({ error }) => String(error))).toEqual([]);
    },
    remote: async () => (await rx.getAdapter(REMOTE)) as unknown as ServerRemote
  };
}

type Device = Awaited<ReturnType<typeof open>>;

const serverRows = async (server: ReferenceServer): Promise<string[]> => {
  const out: string[] = [];
  for (const name of NAMES) out.push(...(await server.rows(name)).map(row => describeRow(name, row)));
  return out.sort();
};

/** 切走再切回，业务表照日志重放得回来 */
const expectReplayable = async (device: Device, away: string): Promise<void> => {
  const before = await device.rows();
  await device.switchTo(away);
  await device.switchTo('main');
  expect(await device.rows()).toEqual(before);
};

describe.each(Object.entries(LOCAL_DATABASES))(
  '改号被拒，退回时数据库顺手改到的下级（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(SERVER_TABLES);
    const devices: Device[] = [];
    const device = async () => {
      const opened = await open(server, local);
      devices.push(opened);
      return opened;
    };
    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    /** 一个推上去过、改号会被拒的货位 */
    const lockedPlace = async () => {
      const d = await device();
      const place = await d.create('Place', { label: '货位', slot: 'a' });
      await d.push();
      await d.rx.versionManager.createBranch('before');
      await server.lock(place);
      return { d, place };
    };

    it('推送途中挂上来的下级，连同它下面的：切走再切得回来', async () => {
      const { d, place } = await lockedPlace();
      await d.update('Place', place, { slot: 'z' });
      const remote = await d.remote();
      remote.beforeMerge = async () => {
        remote.beforeMerge = undefined;
        const parcel = { label: '途中', slot: 'z' };
        await d.create('Parcel', parcel);
        await d.create('Tag', parcel);
        await d.create('Slip', { label: '清空', slot: 'z' });
      };
      await d.push();

      await expectReplayable(d, 'before');
      await d.push();
      await expectReplayable(d, 'before');
    });

    it('别的分支上挂在被拒号下面的下级：切过去不撞外键', async () => {
      const { d, place } = await lockedPlace();
      await d.update('Place', place, { slot: 'z' });
      await d.rx.versionManager.createBranch('feature');
      await d.switchTo('feature');
      const parcel = await d.create('Parcel', { label: '分支上', slot: 'z' });
      const tag = await d.create('Tag', { label: '分支上', slot: 'z' });
      await d.switchTo('main');
      await d.push();

      await d.switchTo('feature');
      expect((await d.rows()).filter(row => row.includes('分支上'))).toEqual([
        `Parcel ${parcel} 分支上 a`,
        `Tag ${tag} 分支上 a`
      ]);
    });

    /** 改号会被拒的货位，下面有一个跟着它一起被拒的新包裹；子分支改过这个包裹 */
    const rejectedParcel = async () => {
      const { d, place } = await lockedPlace();
      await d.update('Place', place, { slot: 'z' });
      const parcel = await d.create('Parcel', { label: '新包裹', slot: 'z' });
      await d.rx.versionManager.createBranch('feature');
      await d.switchTo('feature');
      await d.update('Parcel', parcel, { label: '改过' });
      await d.switchTo('main');
      await d.push();
      expect(await d.rows()).toEqual(await serverRows(server));
      return { d, parcel };
    };

    it('一起被拒、已经退掉的新下级：去一次留着它的子分支再回来，主分支上没有它', async () => {
      const { d } = await rejectedParcel();

      await expectReplayable(d, 'feature');
    });

    it('一起被拒的新下级，子分支改过它：合并回来时跟着退回原号的上级', async () => {
      const { d, parcel } = await rejectedParcel();

      expect(await d.rx.versionManager.mergeBranch('feature')).toMatchObject({ merged: 1 });
      expect((await d.rows()).filter(row => row.startsWith('Parcel'))).toEqual([`Parcel ${parcel} 改过 a`]);
    });

    it('接力改号被拒：远端收下了的下级留在原号上，不跟着旧上级走', async () => {
      const d = await device();
      const first = await d.create('Place', { label: '一', slot: 'a' });
      const second = await d.create('Place', { label: '二', slot: 'b' });
      await d.create('Parcel', { label: 'p', slot: 'a' });
      const q = await d.create('Parcel', { label: 'q', slot: 'b' });
      await d.create('Tag', { label: 'q', slot: 'b' });
      await d.push();
      await d.rx.versionManager.createBranch('before');
      await server.lock(first);
      await server.lock(second);
      await d.update('Place', first, { slot: 'c' });
      await d.update('Place', second, { slot: 'a' });
      await d.push();

      expect((await d.rows()).filter(row => row.includes(q))).toEqual([`Parcel ${q} q a`]);
      expect(await d.rows()).toEqual(await serverRows(server));
      await expectReplayable(d, 'before');
    });

    it('接力改号被拒、别的分支上又挂了下级：跟着它原来的上级走', async () => {
      const d = await device();
      const first = await d.create('Place', { label: '一', slot: 'a' });
      const second = await d.create('Place', { label: '二', slot: 'b' });
      await d.push();
      await server.lock(first);
      await server.lock(second);
      await d.update('Place', first, { slot: 'c' });
      await d.update('Place', second, { slot: 'a' });
      await d.rx.versionManager.createBranch('feature');
      await d.switchTo('feature');
      const parcel = await d.create('Parcel', { label: '分支上', slot: 'a' });
      await d.switchTo('main');
      await d.push();

      await d.switchTo('feature');
      expect((await d.rows()).filter(row => row.includes(parcel))).toEqual([`Parcel ${parcel} 分支上 b`]);
    });
  }
);
