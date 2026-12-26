/**
 * @fileoverview 推送次序：服务器上有分区的表、按条件同步的表，和全量同步的一样不丢。
 *
 * @remarks
 * 分区只在服务器那一侧：表上有一列生成的 `rx_bucket`，推送走的还是同一条路。这里只看推上去的结果，不看拉取：有分区的表
 * 按区拉取时移动会丢行，是拉取那一半的事。
 *
 * 平常的改动，请求的先后、条数、内容与改次序之前一样；要先挪走再删旧上级时才不一样。两种都在这里钉住。
 *
 * 有分区的表上，删一行服务器上已经没有的，整个请求都会失败：这是服务端原有的问题，与次序无关。这里钉住它不比以前更糟。
 */
import {
  AiaoRx,
  AiaoRxChange,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  getEntityMetadata,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { ReferenceServer, ReferenceSqlRemote } from './reference-sql-remote-fixture.js';
import { SCRIPTED_REMOTE_ADAPTER } from './scripted-remote-fixture.js';

const properties = [
  { name: 'title', type: PropertyType.string },
  { name: 'area', type: PropertyType.string }
] as const;

/** 只同步甲区的行 */
const FILTERED = {
  type: SyncType.Filter,
  local: { adapter: 'pglite' },
  remote: {
    adapter: SCRIPTED_REMOTE_ADAPTER,
    filter: () => ({ combinator: 'and', rules: [{ field: 'area', operator: '=', value: '甲区' }] })
  }
} as const;

@Entity({
  name: 'ZoneFolder',
  properties: [...properties],
  relations: [
    {
      ...{ name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'ZoneFolder', mappedProperty: 'children' },
      ...{ nullable: true, onDelete: OnDeleteAction.CASCADE }
    }
  ]
})
class ZoneFolder extends EntityBase {}

@Entity({
  name: 'ZoneFile',
  properties: [...properties],
  relations: [
    {
      ...{ name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'ZoneFolder', mappedProperty: 'files' },
      ...{ nullable: true, onDelete: OnDeleteAction.CASCADE }
    }
  ]
})
class ZoneFile extends EntityBase {}

@Entity({
  name: 'PickFolder',
  properties: [...properties],
  sync: FILTERED as never,
  relations: [
    {
      ...{ name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'PickFolder', mappedProperty: 'children' },
      ...{ nullable: true, onDelete: OnDeleteAction.CASCADE }
    }
  ]
})
class PickFolder extends EntityBase {}

@Entity({
  name: 'PickFile',
  properties: [...properties],
  sync: FILTERED as never,
  relations: [
    {
      ...{ name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'PickFolder', mappedProperty: 'files' },
      ...{ nullable: true, onDelete: OnDeleteAction.CASCADE }
    }
  ]
})
class PickFile extends EntityBase {}

/** 只有下级有分区 */
@Entity({
  name: 'OpenFolder',
  properties: [...properties],
  relations: [
    {
      ...{ name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'OpenFolder', mappedProperty: 'children' },
      ...{ nullable: true, onDelete: OnDeleteAction.CASCADE }
    }
  ]
})
class OpenFolder extends EntityBase {}

@Entity({
  name: 'InnerZoneFile',
  properties: [...properties],
  relations: [
    {
      ...{ name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'OpenFolder', mappedProperty: 'files' },
      ...{ nullable: true, onDelete: OnDeleteAction.CASCADE }
    }
  ]
})
class InnerZoneFile extends EntityBase {}

/** 只有上级有分区 */
@Entity({
  name: 'OuterZoneFile',
  properties: [...properties],
  relations: [
    {
      ...{ name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'ZoneFolder', mappedProperty: 'openFiles' },
      ...{ nullable: true, onDelete: OnDeleteAction.CASCADE }
    }
  ]
})
class OuterZoneFile extends EntityBase {}

const ENTITIES = [ZoneFolder, ZoneFile, PickFolder, PickFile, OpenFolder, InnerZoneFile, OuterZoneFile];

const columnsOf = (folder: string, extra = ''): string =>
  `title text, area text NOT NULL, "parentId" uuid REFERENCES public."${folder}" ON DELETE CASCADE${extra}`;
const BUCKET = ', rx_bucket text GENERATED ALWAYS AS (area) STORED';

const TABLES = [
  { entity: 'ZoneFolder', columns: columnsOf('ZoneFolder', BUCKET) },
  { entity: 'ZoneFile', columns: columnsOf('ZoneFolder', BUCKET) },
  { entity: 'PickFolder', columns: columnsOf('PickFolder') },
  { entity: 'PickFile', columns: columnsOf('PickFolder') },
  { entity: 'OpenFolder', columns: columnsOf('OpenFolder') },
  { entity: 'InnerZoneFile', columns: columnsOf('OpenFolder', BUCKET) },
  { entity: 'OuterZoneFile', columns: columnsOf('ZoneFolder') }
];

interface Values {
  title?: string;
  area?: string;
  parentId?: string | null;
}

let server: ReferenceServer;
beforeAll(async () => void (server = await ReferenceServer.open(TABLES)), 60_000);
afterAll(() => server?.close());

const VERBS = { INSERT: '建', UPDATE: '改', DELETE: '删' } as const;

/** 一台设备：自己的库、自己的一份实体类 */
class Device {
  readonly #classes: ReadonlyMap<string, EntityType>;
  readonly rx: AiaoRx;

  private constructor(rx: AiaoRx, entities: readonly EntityType[]) {
    this.rx = rx;
    this.#classes = new Map(entities.map(EntityClass => [getEntityMetadata(EntityClass).name, EntityClass]));
  }

  static async open(clientId: string): Promise<Device> {
    const entities = cloneEntityClasses(ENTITIES);
    const rx = new AiaoRx({
      dbName: `push-order-scoped-${crypto.randomUUID()}`,
      context: { clientId },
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
    return new Device(rx, entities);
  }

  async create(entity: string, values: Values, id: string = crypto.randomUUID()): Promise<string> {
    const instance = new (this.#classes.get(entity) as new () => EntityBase)();
    await Object.assign(instance, { id, area: '甲区', ...values }).save();
    return id;
  }

  async edit(entity: string, id: string, values: Values): Promise<void> {
    await Object.assign(await this.#find(entity, id), values).save();
  }

  async remove(entity: string, id: string): Promise<void> {
    await (await this.#find(entity, id)).remove();
  }

  /** 撤销这一行最近一次改动 */
  async undo(entity: string, id: string): Promise<void> {
    const history = this.rx.versionManager.history({ type: 'entity', namespace: 'public', entity, entityId: id });
    await expect.poll(() => firstValueFrom(history.undoCount$)).toBe(1);
    await history.undo();
  }

  /** 推一次，交回没推成的原因 */
  async tryPush(batchSize = 1000): Promise<string[]> {
    const { failures } = await this.rx.syncManager.push({ batchSize });
    return failures.map(({ repository, error }) => `${repository?.entity}: ${String(error)}`);
  }

  /** 推一次，全部推得上去 */
  async push(batchSize?: number): Promise<void> {
    expect(await this.tryPush(batchSize)).toEqual([]);
    expect(server.rejections).toEqual([]);
  }

  /** 还没推上去的变更，按先后 */
  async pending(): Promise<string[]> {
    const adapter = (await this.rx.getAdapter('pglite')) as AiaoRxAdapterPGlite;
    const changes = await adapter.getRepository(AiaoRxChange).find({
      where: { combinator: 'and', rules: [{ field: 'remoteId', operator: '=', value: null }] },
      orderBy: [{ field: 'id', sort: 'asc' }]
    });
    return changes.map(({ type, entity, entityId }) => `${VERBS[type]} ${entity}#${String(entityId)}`);
  }

  async rows(entity: string): Promise<Placed[]> {
    const adapter = (await this.rx.getAdapter('pglite')) as AiaoRxAdapterPGlite;
    return outlineOf(
      await adapter.getRepository(this.#classes.get(entity)!).find({ where: { combinator: 'and', rules: [] } })
    );
  }

  #find(entity: string, id: string): Promise<EntityBase> {
    return firstValueFrom((this.#classes.get(entity) as unknown as { get(id: string): never }).get(id));
  }
}

const devices: Device[] = [];
afterEach(async () => {
  for (const { rx } of devices.splice(0)) await rx.disconnectAll();
  await server.reset();
});

const openDevice = async (clientId = '甲'): Promise<Device> => {
  const device = await Device.open(clientId);
  devices.push(device);
  return device;
};

interface Placed {
  readonly id: string;
  readonly parentId: string | null;
  readonly area: string;
}

const outlineOf = (found: readonly unknown[]): Placed[] =>
  (found as Placed[])
    .map(({ id, parentId, area }) => ({ id, parentId, area }))
    .sort((a, b) => a.id.localeCompare(b.id));

/** 服务器与本机都是这几行 */
const expectRows = async (device: Device, entity: string, rows: readonly Placed[]): Promise<void> => {
  expect(outlineOf(await server.rows(entity))).toEqual(outlineOf(rows));
  expect(await device.rows(entity)).toEqual(outlineOf(rows));
};

/** 服务器上这张表有没有分区 */
const isZoned = (entity: string): boolean =>
  TABLES.some(table => table.entity === entity && table.columns.includes('rx_bucket'));

/** 两台设备都有同一行、都推过。有分区的表日志不带正文，这个替身拉不了，所以各建一遍，用同一个 id */
const openWithSameRow = async (entity: string): Promise<{ mine: Device; theirs: Device; row: string }> => {
  const [mine, theirs] = [await openDevice('甲'), await openDevice('乙')];
  const row = await mine.create(entity, { title: '一' });
  await mine.push();
  await theirs.create(entity, { title: '一' }, row);
  await theirs.push();
  return { mine, theirs, row };
};

const KINDS = [
  { kind: '服务器上两张表都有分区', folder: 'ZoneFolder', file: 'ZoneFile', target: '乙区' },
  { kind: '服务器上只有下级有分区', folder: 'OpenFolder', file: 'InnerZoneFile', target: '乙区' },
  { kind: '服务器上只有上级有分区', folder: 'ZoneFolder', file: 'OuterZoneFile', target: '乙区' },
  { kind: '按条件同步的表', folder: 'PickFolder', file: 'PickFile', target: '甲区' }
];

describe.each(KINDS)('$kind', { timeout: 60_000 }, ({ folder, file, target: area }) => {
  it.each([1, 1000])('一批 %s 条：文件移到别的文件夹，删掉旧文件夹', async batchSize => {
    const mine = await openDevice();
    const [old, target] = [
      await mine.create(folder, { title: '旧' }),
      await mine.create(folder, { title: '新', area })
    ];
    const moved = await mine.create(file, { title: '文件', parentId: old });
    await mine.push(batchSize);
    await mine.edit(file, moved, { parentId: target, area });
    await mine.remove(folder, old);
    await mine.push(batchSize);
    await expectRows(mine, file, [{ id: moved, parentId: target, area }]);
    await expectRows(mine, folder, [{ id: target, parentId: null, area }]);
  });

  it.each([1, 1000])('一批 %s 条：把先建的文件夹移进后建的', async batchSize => {
    const mine = await openDevice();
    const inner = await mine.create(folder, { title: '里' });
    const kept = await mine.create(file, { title: '文件', parentId: inner });
    const outer = await mine.create(folder, { title: '外' });
    await mine.edit(folder, inner, { parentId: outer });
    await mine.push(batchSize);
    await expectRows(mine, file, [{ id: kept, parentId: inner, area: '甲区' }]);
    await expectRows(mine, folder, [
      { id: inner, parentId: outer, area: '甲区' },
      { id: outer, parentId: null, area: '甲区' }
    ]);
  });

  it('平常的新建、修改、删除，请求和以前一样：先删，再上级，再下级', async () => {
    const mine = await openDevice();
    const [kept, other] = [await mine.create(folder, { title: '甲' }), await mine.create(folder, { title: '乙' })];
    const [edited, removed] = [
      await mine.create(file, { title: '一', parentId: kept }),
      await mine.create(file, { title: '二', parentId: other })
    ];
    await mine.push();
    server.requests.length = 0;

    const added = await mine.create(file, { title: '新的', parentId: kept });
    await mine.edit(file, edited, { title: '改过' });
    await mine.edit(folder, kept, { title: '改过' });
    await mine.remove(file, removed);
    await mine.push();

    expect(server.requests).toEqual([
      [`删 ${file}#${removed}`],
      [`改 ${folder}#${kept}`],
      [`建 ${file}#${added}`, `改 ${file}#${edited}`]
    ]);
  });

  it('文件移走、旧文件夹删掉时才不一样：旧文件夹放到最后删', async () => {
    const mine = await openDevice();
    const [old, target] = [await mine.create(folder, { title: '旧' }), await mine.create(folder, { title: '新' })];
    const moved = await mine.create(file, { title: '一', parentId: old });
    await mine.push();
    server.requests.length = 0;

    await mine.edit(file, moved, { parentId: target });
    await mine.remove(folder, old);
    await mine.push();

    expect(server.requests).toEqual([[`改 ${file}#${moved}`], [`删 ${folder}#${old}`]]);
  });

  it('同一批里几条都改、都删：每条的结果与先后无关', async () => {
    const mine = await openDevice();
    const [a, b] = [await mine.create(folder, { title: '甲' }), await mine.create(folder, { title: '乙' })];
    const files = [];
    for (const title of ['一', '二', '三', '四']) files.push(await mine.create(file, { title, parentId: a }));
    await mine.push();

    await mine.edit(file, files[0], { title: '一（改）' });
    await mine.edit(file, files[1], { parentId: b, area });
    await mine.remove(file, files[2]);
    await mine.edit(file, files[3], { area });
    await mine.remove(file, files[3]);
    await mine.push();

    await expectRows(mine, file, [
      { id: files[0], parentId: a, area: '甲区' },
      { id: files[1], parentId: b, area }
    ]);
  });

  it('文件不让删、文件夹却删成了，服务器把文件一起带走：第一次推送就结清，后面的改动照样推得上去', async () => {
    const mine = await openDevice();
    const [old, kept] = [await mine.create(folder, { title: '旧' }), await mine.create(folder, { title: '留' })];
    const locked = await mine.create(file, { title: '文件', parentId: old });
    await mine.push();
    await server.lock(locked);
    await mine.remove(file, locked);
    await mine.remove(folder, old);
    expect(await mine.tryPush()).toEqual([]);
    expect(server.rejections.splice(0)).toEqual([expect.stringContaining(`${file}#${locked}`)]);

    const added = await mine.create(file, { title: '新的', parentId: kept });
    await mine.push();
    await expectRows(mine, file, [{ id: added, parentId: kept, area: '甲区' }]);
    await expectRows(mine, folder, [{ id: kept, parentId: null, area: '甲区' }]);
  });

  it('在子分支上新建又删掉，`main` 在中间推过：子分支每次都推得完', async () => {
    const mine = await openDevice();
    const home = await mine.create(folder, { title: '旧' });
    const kept = await mine.create(file, { title: '一', parentId: home });
    await mine.push();
    await mine.rx.versionManager.createBranch('work');
    await mine.rx.versionManager.switchBranch('work');
    const gone = await mine.create(file, { title: '二', parentId: home });
    await mine.rx.versionManager.switchBranch('main');
    await mine.edit(file, kept, { title: '改过' });
    await mine.push();
    await mine.rx.versionManager.switchBranch('work');
    await mine.remove(file, gone);
    for (let time = 0; time < 2; time += 1) await mine.push();
    expect((await server.log()).filter(({ branchId }) => branchId === 'work')).toEqual([]);
  });

  it.runIf(!isZoned(file))('两台设备都删了同一行：后推的那台也推得完', async () => {
    const { mine, theirs, row } = await openWithSameRow(file);
    await mine.remove(file, row);
    await mine.push();
    await theirs.remove(file, row);
    await theirs.push();
    await expectRows(theirs, file, []);
  });

  it.runIf(isZoned(file))(
    '两台设备都删了同一行：后推的那台停在这一条，本机的改动都留着；撤销这次删除就解开',
    async () => {
      const { mine, theirs, row } = await openWithSameRow(file);
      await mine.remove(file, row);
      await mine.push();
      await theirs.remove(file, row);
      const added = await theirs.create(file, { title: '新的' });
      for (let time = 0; time < 2; time += 1) expect((await theirs.tryPush()).join()).toContain('has no bucket');
      expect(await server.rows(file)).toEqual([]);
      expect(await theirs.pending()).toEqual([`删 ${file}#${row}`, `建 ${file}#${added}`]);
      await theirs.undo(file, row);
      await theirs.push();
      expect((await server.rows(file)).map(({ id }) => id)).toEqual([added]);
    }
  );

  it.runIf(isZoned(folder))(
    '两台设备都移走再删掉同一个旧文件夹：后推的那台只剩这一条推不掉，别的都推上去',
    async () => {
      const { mine, theirs, row: old } = await openWithSameRow(folder);
      const [target, moved] = [crypto.randomUUID(), crypto.randomUUID()];
      for (const device of [mine, theirs]) {
        await device.create(folder, { title: '新' }, target);
        await device.create(file, { title: '一', parentId: old }, moved);
        await device.push();
      }
      for (const device of [mine, theirs]) {
        await device.edit(file, moved, { parentId: target });
        await device.remove(folder, old);
      }
      await mine.push();
      await theirs.edit(folder, target, { title: '改过' });
      for (let time = 0; time < 2; time += 1) expect((await theirs.tryPush()).join()).toContain('has no bucket');
      expect(await theirs.pending()).toEqual([`删 ${folder}#${old}`]);
      await expectRows(theirs, file, [{ id: moved, parentId: target, area: '甲区' }]);
      expect(await server.rows(folder)).toMatchObject([{ id: target, title: '改过' }]);
    }
  );
});
