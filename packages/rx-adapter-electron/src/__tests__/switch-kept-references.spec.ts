import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  OnDeleteAction,
  OnUpdateAction,
  PropertyType,
  RelationKind,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { firstValueFrom, type Observable } from 'rxjs';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, type LocalDatabase, stopLocalDatabases } from './reference-server-fixture.js';

@Entity({
  name: 'Place',
  tableName: 'Place',
  properties: [{ name: 'slot', type: PropertyType.string }],
  indexes: [{ name: 'place_slot', properties: ['slot'], unique: true }]
})
class Place extends EntityBase {}

/** 按货位号挂在 `Place` 下面 */
@Entity({
  name: 'Parcel',
  tableName: 'Parcel',
  properties: [
    { name: 'label', type: PropertyType.string },
    { name: 'slot', type: PropertyType.string, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'parcel_place',
      properties: ['slot'],
      mappedEntity: 'Place',
      mappedProperties: ['slot'],
      onUpdate: OnUpdateAction.CASCADE,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class Parcel extends EntityBase {}

@Entity({
  name: 'Folder',
  tableName: 'Folder',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'notes', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Note', mappedProperty: 'folder' }]
})
class Folder extends EntityBase {}

@Entity({
  name: 'Note',
  tableName: 'Note',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Folder',
      mappedProperty: 'notes',
      nullable: true,
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
class Note extends EntityBase {}

const ENTITIES = [Place, Parcel, Folder, Note];
type Name = 'Place' | 'Parcel' | 'Folder' | 'Note';

interface Saved {
  save(): Promise<unknown>;
  remove(): Promise<unknown>;
}

interface DynamicEntity {
  new (): Saved;
  get(id: string): Observable<Saved>;
}

interface Executor {
  tableRef(entity: EntityType): string;
  query(sql: string): Promise<{ columns: string[]; rows: unknown[][] }>;
}

interface Queryable {
  transaction<T>(work: (executor: Executor) => Promise<T>, log: boolean): Promise<T>;
}

async function open({ adapter, create }: LocalDatabase) {
  const entities = cloneEntityClasses(ENTITIES);
  const rx = new AiaoRx({
    dbName: `switch-kept-${crypto.randomUUID()}`,
    entities,
    sync: { type: SyncType.None, local: { adapter } }
  });
  rx.adapter(adapter, create);
  rx.use(aiaoRxPluginHistory);
  await rx.connect(adapter);
  await rx.versionManager.getCurrentBranch();

  // `get` 与构造器都在实体类上，动态建出来的实体没有静态类型
  const classOf = (name: Name) =>
    entities[['Place', 'Parcel', 'Folder', 'Note'].indexOf(name)] as unknown as DynamicEntity;
  const find = async (name: Name, id: string) => await firstValueFrom(classOf(name).get(id));
  return {
    rx,
    create: async (name: Name, values: object) => {
      const id = (values as { id?: string }).id ?? crypto.randomUUID();
      await Object.assign(new (classOf(name))(), { ...values, id }).save();
      return id;
    },
    update: async (name: Name, id: string, values: object) => {
      await Object.assign(await find(name, id), values).save();
    },
    remove: async (name: Name, id: string) => {
      await (await find(name, id)).remove();
    },
    switchTo: (branch: string) => rx.versionManager.switchBranch(branch),
    /** 每行一条：主键与外键列 */
    rows: async (): Promise<string[]> =>
      ((await rx.getAdapter(adapter)) as unknown as Queryable).transaction(async executor => {
        const out: string[] = [];
        for (const EntityClass of entities as EntityType[]) {
          const result = await executor.query(`SELECT * FROM ${executor.tableRef(EntityClass)}`);
          for (const values of result.rows) {
            const row = Object.fromEntries(result.columns.map((column, index) => [column, values[index]]));
            out.push([row['id'], row['slot'] ?? '', row['folderId'] ?? ''].join(' '));
          }
        }
        return out.sort();
      }, false)
  };
}

type Device = Awaited<ReturnType<typeof open>>;

/** 切走再切回，两头都要和离开时一样 */
const expectRoundTrip = async (device: Device, scenario: () => Promise<void>) => {
  const onMain = await device.rows();
  await device.rx.versionManager.createBranch('feature');
  await device.switchTo('feature');
  await scenario();
  const onFeature = await device.rows();
  await device.switchTo('main');
  expect(await device.rows()).toEqual(onMain);
  await device.switchTo('feature');
  expect(await device.rows()).toEqual(onFeature);
};

describe.each(Object.entries(LOCAL_DATABASES))(
  '净变化里没变的外键列（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const devices: Device[] = [];
    const device = async () => {
      const opened = await open(local);
      devices.push(opened);
      return opened;
    };
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
    });
    afterAll(() => stopLocalDatabases());

    // 下级写在上级之后：数据库先把它带走，这一次写入再挂回来。下级先写的那些次序要靠写完核对，不在这里
    it('接力改号：上级改走了它挂着的号，下级没变的外键照写', async () => {
      const d = await device();
      const t1 = await d.create('Place', { slot: 'a' });
      const t2 = await d.create('Place', { slot: 'b' });
      const parcel = await d.create('Parcel', { label: 'p', slot: 'a' });
      await expectRoundTrip(d, async () => {
        await d.update('Place', t2, { slot: 'tmp' });
        await d.update('Place', t1, { slot: 'c' });
        await d.update('Place', t2, { slot: 'a' });
        await d.update('Parcel', parcel, { slot: 'a' });
        await d.update('Place', t2, { slot: 'd' });
        await d.update('Place', t2, { slot: 'a' });
        await d.update('Place', t1, { slot: 'e' });
      });
    });

    it('上级删掉又用同一个 id 另建：置空过的外键照写回来', async () => {
      const d = await device();
      const folder = await d.create('Folder', { title: 'f' });
      const note = await d.create('Note', { title: 'n', folderId: folder });
      await expectRoundTrip(d, async () => {
        await d.remove('Folder', folder);
        await new Promise(resolve => setTimeout(resolve, 5));
        await d.create('Folder', { id: folder, title: 'again' });
        await d.update('Note', note, { folderId: folder });
      });
    });
  }
);
