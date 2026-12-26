/**
 * @fileoverview 唯一值换手推不上去、拉不下来时，照文档与报错说的做，就真的写得进去。
 *
 * 推送：在一个事务里互换唯一值的，折叠之后整批报 `23505`，一行不写，修改留在本地。
 * 拉取：互换的值所在的唯一索引被外键引用着，本地拆不开。平台先让其中一条占一个临时值，照样拉得下来；枚举这类给不出
 * 临时值的，报 `AiaoRxUniqueHandoverError`。
 * 在分支上互换、合并回来的，日志里只有换手前后的值：推送与直接互换的一样报 `23505`，临时值不会传给别的设备。
 * 报错的，两边的办法相同：把涉及的几条都改成临时值，停在这一步推送、拉取，成功后再改成最终的值。
 *
 * 服务端排不开的另外两种（子行改挂到接手旧名的新父行、外键成环）直接调 `rx_mutations` 验，
 * 见 `rx-test` 的 `supabase-mutations-unique.spec.ts`。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库，以登录用户的身份调 `rx_mutations`；
 * 本地库 SQLite 与 PGlite 各跑一遍。
 */
import {
  AiaoRx,
  AiaoRxUniqueHandoverError,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  getEntityMetadata,
  type LocalAiaoRxAdapter,
  MAIN_BRANCH_ID,
  OnUpdateAction,
  PropertyType,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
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

/** 跟着货位改号的标签 */
@Entity({
  name: 'HandoverTag',
  properties: [
    { name: 'site', type: PropertyType.string, nullable: true },
    { name: 'slot', type: PropertyType.string, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'tag_place',
      properties: ['site', 'slot'],
      mappedEntity: 'HandoverPlace',
      mappedProperties: ['site', 'slot'],
      onUpdate: OnUpdateAction.CASCADE
    }
  ]
})
class HandoverTag extends EntityBase {}

/** 唯一索引同样被外键引用着，枚举列又给不出临时值 */
@Entity({
  name: 'HandoverShift',
  properties: [{ name: 'shift', type: PropertyType.enum, enum: ['早', '晚', '备一', '备二'], unique: true }]
})
class HandoverShift extends EntityBase {}

@Entity({
  name: 'HandoverDuty',
  properties: [{ name: 'shift', type: PropertyType.enum, enum: ['早', '晚', '备一', '备二'], nullable: true }],
  foreignKeys: [
    { name: 'duty_shift', properties: ['shift'], mappedEntity: 'HandoverShift', mappedProperties: ['shift'] }
  ]
})
class HandoverDuty extends EntityBase {}

const ENTITIES = [HandoverFolder, HandoverPlace, HandoverBooking, HandoverTag, HandoverShift, HandoverDuty];
type Table = 'HandoverFolder' | 'HandoverPlace' | 'HandoverTag' | 'HandoverShift';

const TABLES = [
  { table: 'HandoverFolder', columns: 'title text UNIQUE' },
  { table: 'HandoverPlace', columns: 'site text, slot text, UNIQUE (site, slot)' },
  {
    table: 'HandoverBooking',
    columns: `site text, slot text, FOREIGN KEY (site, slot) REFERENCES public."HandoverPlace" (site, slot)`
  },
  {
    table: 'HandoverTag',
    columns: `site text, slot text,
      FOREIGN KEY (site, slot) REFERENCES public."HandoverPlace" (site, slot) ON UPDATE CASCADE`
  },
  { table: 'HandoverShift', columns: 'shift text UNIQUE' },
  { table: 'HandoverDuty', columns: 'shift text REFERENCES public."HandoverShift" (shift)' }
];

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

  static async open(clientId: string, server: ReferenceServer, { adapter, create }: LocalDatabase): Promise<Device> {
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

  /** 几步修改放在一个本地事务里：推送时不拆成两段 */
  async updateTogether(table: Table, steps: readonly (readonly [EntityBase, Row])[]): Promise<void> {
    const adapter = (await this.rx.getAdapter(this.#local)) as unknown as LocalAiaoRxAdapter;
    await adapter.transaction(async executor => {
      const repository = executor.getRepository(this.#entities.get(table)!);
      for (const [row, values] of steps) await repository.update(row, values as never);
    });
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

  /** 一行上现在的值；分支切换、级联改动之后手里的那一份可能旧了 */
  async change(table: Table, id: unknown, values: Row): Promise<void> {
    const adapter = (await this.rx.getAdapter(this.#local)) as unknown as LocalAiaoRxAdapter;
    const rows = (await adapter.getRepository(this.#entities.get(table)!).find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id as string }] }
    })) as EntityBase[];
    await update(rows[0], values);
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

describe.each(Object.entries(LOCAL_DATABASES))(
  '唯一值换手推不上去、拉不下来：照说的做（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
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
      await stopLocalDatabases();
    });

    it('推送，三条在一个事务里轮换名称：都改成临时值推送一次，再改成最终的值', async () => {
      const mine = await open('甲');
      const rows: EntityBase[] = [];
      for (const name of ['A', 'B', 'C']) rows.push(await mine.create('HandoverFolder', { title: name }));
      expect(await mine.push()).toBeUndefined();
      const [a, b, c] = rows;
      await mine.updateTogether('HandoverFolder', [
        [a, { title: '腾一下' }],
        [c, { title: 'A' }],
        [b, { title: 'C' }],
        [a, { title: 'B' }]
      ]);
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

    it('拉取，互换的值所在的索引被外键引用着：这台直接拉得下来', async () => {
      const [mine, other] = [await open('甲'), await open('乙')];
      const a = await mine.create('HandoverPlace', { site: 'S', slot: '1' });
      const b = await mine.create('HandoverPlace', { site: 'S', slot: '2' });
      expect(await mine.push()).toBeUndefined();
      await other.pull();
      await update(a, { slot: '临时' });
      await update(b, { slot: '1' });
      await update(a, { slot: '2' });
      expect(await mine.push()).toBeUndefined();

      await other.pull();
      const swapped = [
        [a.id, 'S', '2'],
        [b.id, 'S', '1']
      ];
      await expectEverywhere(mine, 'HandoverPlace', ['site', 'slot'], swapped);
      expect(await other.values('HandoverPlace', ['site', 'slot'])).toEqual(swapped);
    });

    it('推送，在分支上互换之后合并回来：临时值不进日志，照样都改成临时值推送一次', async () => {
      const columns = ['site', 'slot'];
      const [mine, other] = [await open('甲'), await open('乙')];
      const a = await mine.create('HandoverPlace', { site: 'S', slot: '1' });
      const b = await mine.create('HandoverPlace', { site: 'S', slot: '2' });
      const follows = await mine.create('HandoverTag', { site: 'S', slot: '1' });
      const stays = await mine.create('HandoverTag', { site: 'S', slot: '1' });
      expect(await mine.push()).toBeUndefined();
      await other.pull();

      await mine.rx.versionManager.createBranch('swapped');
      await mine.rx.versionManager.switchBranch('swapped');
      await mine.change('HandoverPlace', a.id, { slot: '过渡' });
      await mine.change('HandoverPlace', b.id, { slot: '1' });
      await mine.change('HandoverPlace', a.id, { slot: '2' });
      await mine.change('HandoverTag', stays.id, { slot: '1' });
      await mine.rx.versionManager.switchBranch(MAIN_BRANCH_ID);
      await mine.rx.versionManager.mergeBranch('swapped', { strategy: 'squash' });
      expect(await mine.push()).toMatchObject({ code: '23505' });

      await mine.change('HandoverPlace', a.id, { slot: '临时一' });
      await mine.change('HandoverPlace', b.id, { slot: '临时二' });
      expect(await mine.push()).toBeUndefined();
      // 留在原号的标签：和最终的值一起拉，说不清它跟着谁，停在临时值上先拉一次
      await other.pull();
      await mine.change('HandoverPlace', a.id, { slot: '2' });
      await mine.change('HandoverPlace', b.id, { slot: '1' });
      expect(await mine.push()).toBeUndefined();
      await expectEverywhere(mine, 'HandoverPlace', columns, [
        [a.id, 'S', '2'],
        [b.id, 'S', '1']
      ]);
      const tags = [
        [follows.id, 'S', '2'],
        [stays.id, 'S', '1']
      ];
      await expectEverywhere(mine, 'HandoverTag', columns, tags);
      await other.pull();
      expect(await other.values('HandoverTag', columns)).toEqual(tags);
      expect(JSON.stringify(await server.rows('rx_change'))).not.toMatch(/~[0-9a-f-]{36}/);
    });

    it('拉取，给不出临时值的枚举列：改的那台停在临时值上推送，这台拉到之后再改成最终的值', async () => {
      const [mine, other] = [await open('甲'), await open('乙')];
      const a = await mine.create('HandoverShift', { shift: '早' });
      const b = await mine.create('HandoverShift', { shift: '晚' });
      expect(await mine.push()).toBeUndefined();
      await other.pull();
      const finish = async () => {
        await update(a, { shift: '晚' });
        await update(b, { shift: '早' });
        expect(await mine.push()).toBeUndefined();
      };
      const vacate = async () => {
        await update(a, { shift: '备一' });
        await update(b, { shift: '备二' });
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
        [a.id, '晚'],
        [b.id, '早']
      ];
      await expectEverywhere(mine, 'HandoverShift', ['shift'], swapped);
      expect(await other.values('HandoverShift', ['shift'])).toEqual(swapped);
    });
  }
);
