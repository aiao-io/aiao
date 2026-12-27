/**
 * @fileoverview 远端拒绝改号、退回时数据库顺手改到的下级：业务表、变更日志、远端三者对得上。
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
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { ReferenceServer, ReferenceSqlRemote } from './reference-sql-remote-fixture.js';
import { SCRIPTED_REMOTE_ADAPTER } from './scripted-remote-fixture.js';

const TEXT = PropertyType.string;
const SLOT = [
  { name: 'label', type: TEXT },
  { name: 'site', type: TEXT, nullable: true },
  { name: 'slot', type: TEXT, nullable: true }
] as const;
const CASCADE = { onUpdate: OnUpdateAction.CASCADE, onDelete: OnDeleteAction.CASCADE } as const;

@Entity({
  name: 'Place',
  tableName: 'Place',
  properties: [...SLOT],
  indexes: [{ name: 'place_site_slot', properties: ['site', 'slot'], unique: true }]
})
class Place extends EntityBase {}

@Entity({
  name: 'Parcel',
  tableName: 'Parcel',
  properties: [...SLOT],
  indexes: [{ name: 'parcel_site_slot_label', properties: ['site', 'slot', 'label'], unique: true }],
  foreignKeys: [
    {
      ...CASCADE,
      name: 'parcel_place',
      properties: ['site', 'slot'],
      mappedEntity: 'Place',
      mappedProperties: ['site', 'slot']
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
      ...CASCADE,
      name: 'tag_parcel',
      properties: ['site', 'slot', 'label'],
      mappedEntity: 'Parcel',
      mappedProperties: ['site', 'slot', 'label']
    }
  ]
})
class Tag extends EntityBase {}

const ENTITIES = [Place, Parcel, Tag];
const NAMES = ['Place', 'Parcel', 'Tag'] as const;
type Name = (typeof NAMES)[number];
type Row = Record<string, unknown>;

const referencing = (parent: string, columns: string): string =>
  `label text, site text, slot text, FOREIGN KEY (${columns}) REFERENCES public."${parent}"(${columns}) ON UPDATE CASCADE ON DELETE CASCADE`;

const TABLES = [
  { entity: 'Place', columns: 'label text, site text, slot text, UNIQUE (site, slot)' },
  { entity: 'Parcel', columns: `${referencing('Place', 'site, slot')}, UNIQUE (site, slot, label)` },
  { entity: 'Tag', columns: referencing('Parcel', 'site, slot, label') }
];

const describeRow = (table: Name, { id, label, slot }: Row): string => `${table} ${id} ${label} ${slot}`;

let server: ReferenceServer;
const opened: AiaoRx[] = [];

beforeAll(async () => {
  server = await ReferenceServer.open(TABLES);
}, 120_000);
afterAll(() => server.close());
beforeEach(() => server.reset());
afterEach(async () => {
  for (const rx of opened.splice(0)) await rx.disconnectAll();
});

async function open() {
  const entities = cloneEntityClasses(ENTITIES);
  const rx = new AiaoRx({
    dbName: `rejected-cascades-${crypto.randomUUID()}`,
    context: { clientId: '甲' },
    entities,
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => new ReferenceSqlRemote(db, server));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  await rx.connect('pglite');
  await rx.connect(SCRIPTED_REMOTE_ADAPTER);
  await rx.versionManager.getCurrentBranch();
  opened.push(rx);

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
      const found = await find(name, id);
      await Object.assign(found, values).save();
    },
    switchTo: (branch: string) => rx.versionManager.switchBranch(branch),
    rows: async (): Promise<string[]> => {
      const local = (await rx.getAdapter('pglite')) as unknown as LocalAiaoRxAdapter;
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
    remote: async () => (await rx.getAdapter(SCRIPTED_REMOTE_ADAPTER)) as unknown as ReferenceSqlRemote
  };
}

type Device = Awaited<ReturnType<typeof open>>;

/** 切走再切回，业务表照日志重放得回来 */
const expectReplayable = async (device: Device, away: string): Promise<void> => {
  const before = await device.rows();
  await device.switchTo(away);
  await device.switchTo('main');
  expect(await device.rows()).toEqual(before);
};

describe('改号被拒，退回时数据库顺手改到的下级', { timeout: 60_000 }, () => {
  /** 一个推上去过、改号会被拒的货位 */
  const lockedPlace = async () => {
    const d = await open();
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
      await d.create('Parcel', { label: '途中', slot: 'z' });
      await d.create('Tag', { label: '途中', slot: 'z' });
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

  it('接力改号被拒：远端收下了的下级留在原号上，不跟着旧上级走', async () => {
    const d = await open();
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

    const remoteRows: string[] = [];
    for (const name of NAMES) remoteRows.push(...(await server.rows(name)).map(row => describeRow(name, row)));
    expect((await d.rows()).filter(row => row.includes(q))).toEqual([`Parcel ${q} q a`]);
    expect(await d.rows()).toEqual(remoteRows.sort());
    await expectReplayable(d, 'before');
  });

  it('接力改号被拒、别的分支上又挂了下级：跟着它原来的上级走', async () => {
    const d = await open();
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

  it('互换货位号被拒、下级被收下了：本机与远端一致', async () => {
    const d = await open();
    const first = await d.create('Place', { label: '一', slot: 'a' });
    const second = await d.create('Place', { label: '二', slot: 'b' });
    await d.create('Parcel', { label: 'p', slot: 'a' });
    await d.create('Parcel', { label: 'q', slot: 'b' });
    await d.create('Tag', { label: 'q', slot: 'b' });
    await d.push();
    await d.rx.versionManager.createBranch('before');
    await server.lock(first);
    await server.lock(second);
    await d.update('Place', first, { slot: 'tmp' });
    await d.update('Place', second, { slot: 'a' });
    await d.update('Place', first, { slot: 'b' });
    await d.push();

    const remoteRows: string[] = [];
    for (const name of NAMES) remoteRows.push(...(await server.rows(name)).map(row => describeRow(name, row)));
    expect(await d.rows()).toEqual(remoteRows.sort());
    await expectReplayable(d, 'before');
  });
});
