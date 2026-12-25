/**
 * @fileoverview 推送次序：服务器上有分区的表、按条件同步的表，和全量同步的一样不丢。
 *
 * @remarks
 * 分区只在服务器那一侧：表上有一列生成的 `rx_bucket`，推送走的还是同一条路。这里只看推上去的结果，不看拉取：有分区的表
 * 按区拉取时移动会丢行，是拉取那一半的事。
 *
 * 平常的改动，请求的先后、条数、内容与改次序之前一样；要先挪走再删旧上级时才不一样。两种都在这里钉住。
 */
import {
  AiaoRx,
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

const columnsOf = (folder: string, extra = ''): string =>
  `title text, area text NOT NULL, "parentId" uuid REFERENCES public."${folder}" ON DELETE CASCADE${extra}`;
const BUCKET = ', rx_bucket text GENERATED ALWAYS AS (area) STORED';

const TABLES = [
  { entity: 'ZoneFolder', columns: columnsOf('ZoneFolder', BUCKET) },
  { entity: 'ZoneFile', columns: columnsOf('ZoneFolder', BUCKET) },
  { entity: 'PickFolder', columns: columnsOf('PickFolder') },
  { entity: 'PickFile', columns: columnsOf('PickFolder') }
];

interface Values {
  title?: string;
  area?: string;
  parentId?: string | null;
}

let server: ReferenceServer;
beforeAll(async () => void (server = await ReferenceServer.open(TABLES)), 60_000);
afterAll(() => server?.close());

let rx: AiaoRx | undefined;
afterEach(async () => {
  await rx?.disconnectAll();
  rx = undefined;
  await server.reset();
});

/** 这台设备自己的一份实体类，按名字取 */
let classes = new Map<string, EntityType>();

const openDevice = async (): Promise<AiaoRx> => {
  const entities = cloneEntityClasses([ZoneFolder, ZoneFile, PickFolder, PickFile]);
  classes = new Map(entities.map(EntityClass => [getEntityMetadata(EntityClass).name, EntityClass]));
  rx = new AiaoRx({
    dbName: `push-order-scoped-${crypto.randomUUID()}`,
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
  return rx;
};

const create = async (entity: string, values: Values): Promise<string> => {
  const id = crypto.randomUUID();
  await Object.assign(new (classes.get(entity) as new () => EntityBase)(), { id, area: '甲区', ...values }).save();
  return id;
};

const find = (entity: string, id: string): Promise<EntityBase> =>
  firstValueFrom((classes.get(entity) as unknown as { get(id: string): never }).get(id));

const edit = async (entity: string, id: string, values: Values): Promise<void> => {
  await Object.assign(await find(entity, id), values).save();
};

/** 推一次，全部推得上去 */
const push = async (database: AiaoRx, batchSize: number): Promise<void> => {
  const { failures } = await database.syncManager.push({ batchSize });
  expect(failures).toEqual([]);
  expect(server.rejections).toEqual([]);
};

interface Placed {
  readonly id: string;
  readonly parentId: string | null;
  readonly area: string;
}

/** 服务器与本机都是这几行 */
const expectRows = async (database: AiaoRx, entity: string, rows: readonly Placed[]): Promise<void> => {
  const adapter = (await database.getAdapter('pglite')) as AiaoRxAdapterPGlite;
  const local = await adapter.getRepository(classes.get(entity)!).find({ where: { combinator: 'and', rules: [] } });
  const outline = (found: readonly unknown[]): Placed[] =>
    (found as Placed[])
      .map(({ id, parentId, area }) => ({ id, parentId, area }))
      .sort((a, b) => a.id.localeCompare(b.id));
  expect(outline(await server.rows(entity))).toEqual(outline(rows));
  expect(outline(local)).toEqual(outline(rows));
};

const KINDS = [
  { kind: '服务器上有分区的表', folder: 'ZoneFolder', file: 'ZoneFile', target: '乙区' },
  { kind: '按条件同步的表', folder: 'PickFolder', file: 'PickFile', target: '甲区' }
];

describe.each(KINDS)('$kind', { timeout: 60_000 }, ({ folder, file, target: area }) => {
  it.each([1, 1000])('一批 %s 条：文件移到别的文件夹，删掉旧文件夹', async batchSize => {
    const database = await openDevice();
    const [old, target] = [await create(folder, { title: '旧' }), await create(folder, { title: '新', area })];
    const moved = await create(file, { title: '文件', parentId: old });
    await push(database, batchSize);
    await edit(file, moved, { parentId: target, area });
    await (await find(folder, old)).remove();
    await push(database, batchSize);
    await expectRows(database, file, [{ id: moved, parentId: target, area }]);
    await expectRows(database, folder, [{ id: target, parentId: null, area }]);
  });

  it.each([1, 1000])('一批 %s 条：把先建的文件夹移进后建的', async batchSize => {
    const database = await openDevice();
    const inner = await create(folder, { title: '里' });
    const kept = await create(file, { title: '文件', parentId: inner });
    const outer = await create(folder, { title: '外' });
    await edit(folder, inner, { parentId: outer });
    await push(database, batchSize);
    await expectRows(database, file, [{ id: kept, parentId: inner, area: '甲区' }]);
    await expectRows(database, folder, [
      { id: inner, parentId: outer, area: '甲区' },
      { id: outer, parentId: null, area: '甲区' }
    ]);
  });

  it('平常的新建、修改、删除，请求和以前一样：先删，再上级，再下级', async () => {
    const database = await openDevice();
    const [kept, other] = [await create(folder, { title: '甲' }), await create(folder, { title: '乙' })];
    const [edited, removed] = [
      await create(file, { title: '一', parentId: kept }),
      await create(file, { title: '二', parentId: other })
    ];
    await push(database, 1000);
    server.requests.length = 0;

    const added = await create(file, { title: '新的', parentId: kept });
    await edit(file, edited, { title: '改过' });
    await edit(folder, kept, { title: '改过' });
    await (await find(file, removed)).remove();
    await push(database, 1000);

    expect(server.requests).toEqual([
      [`删 ${file}#${removed}`],
      [`改 ${folder}#${kept}`],
      [`建 ${file}#${added}`, `改 ${file}#${edited}`]
    ]);
  });

  it('文件移走、旧文件夹删掉时才不一样：旧文件夹放到最后删', async () => {
    const database = await openDevice();
    const [old, target] = [await create(folder, { title: '旧' }), await create(folder, { title: '新' })];
    const moved = await create(file, { title: '一', parentId: old });
    await push(database, 1000);
    server.requests.length = 0;

    await edit(file, moved, { parentId: target });
    await (await find(folder, old)).remove();
    await push(database, 1000);

    expect(server.requests).toEqual([[`改 ${file}#${moved}`], [`删 ${folder}#${old}`]]);
  });
});
