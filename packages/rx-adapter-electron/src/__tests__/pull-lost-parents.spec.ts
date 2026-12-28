/**
 * @fileoverview 父行的唯一值给了别的记录、留不住，级联的外键把里面的东西一起带走：照删，但要说给应用听。
 *
 * 用 `CONFLICT_DETECTED` 说：父行一条，被带走的每行一条，`removedWith` 是留不住的那个父行。事务提交之后才发，每行只说一次。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库；本地库 SQLite 与 PGlite、不分区与分区的表各跑一遍。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  type Conflict,
  CONFLICT_DETECTED_EVENT,
  type ConflictDetectedEvent,
  Entity,
  EntityBase,
  type EntityType,
  getAiaoRxChangeKey,
  getEntityMetadata,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync, type PullResult } from '@aiao/rx-plugin-sync';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { BUCKET_COLUMN, BucketedRemote } from './bucketed-remote-fixture.js';
import {
  LOCAL_DATABASES,
  type LocalDatabase,
  ReferenceServer,
  REMOTE,
  type Row,
  ServerRemote,
  stopLocalDatabases
} from './reference-server-fixture.js';

const TITLE = { name: 'title', type: PropertyType.string } as const;

/** 名字不能重 */
@Entity({
  name: 'LostArea',
  properties: [{ ...TITLE, unique: true }],
  relations: [{ name: 'folders', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'LostFolder', mappedProperty: 'area' }]
})
class LostArea extends EntityBase {}

/** 名字不能重，跟着区一起删 */
@Entity({
  name: 'LostFolder',
  properties: [{ ...TITLE, unique: true }],
  relations: [
    {
      name: 'area',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'LostArea',
      mappedProperty: 'folders',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    },
    { name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'LostFile', mappedProperty: 'folder' },
    { name: 'notes', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'LostNote', mappedProperty: 'folder' },
    { name: 'tasks', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'LostTask', mappedProperty: 'folder' }
  ]
})
class LostFolder extends EntityBase {}

@Entity({
  name: 'LostFile',
  properties: [TITLE],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'LostFolder',
      mappedProperty: 'files',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class LostFile extends EntityBase {}

@Entity({
  name: 'LostNote',
  properties: [TITLE],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'LostFolder',
      mappedProperty: 'notes',
      nullable: true,
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
class LostNote extends EntityBase {}

@Entity({
  name: 'LostTask',
  properties: [TITLE],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'LostFolder',
      mappedProperty: 'tasks',
      nullable: true,
      onDelete: OnDeleteAction.RESTRICT
    }
  ]
})
class LostTask extends EntityBase {}

const ENTITIES = [LostArea, LostFolder, LostFile, LostNote, LostTask];
type Table = 'LostArea' | 'LostFolder' | 'LostFile' | 'LostNote' | 'LostTask';

const inFolder = (action: string): string => `"folderId" uuid REFERENCES public."LostFolder" ON DELETE ${action}`;

const TABLES = [
  { table: 'LostArea', columns: 'title text UNIQUE' },
  { table: 'LostFolder', columns: 'title text UNIQUE, "areaId" uuid REFERENCES public."LostArea" ON DELETE CASCADE' },
  { table: 'LostFile', columns: `title text, ${inFolder('CASCADE')}` },
  { table: 'LostNote', columns: `title text, ${inFolder('SET NULL')}` },
  { table: 'LostTask', columns: `title text, ${inFolder('RESTRICT')}` }
];

const REMOTES = {
  不分区: { tables: TABLES, Remote: ServerRemote },
  按区: {
    tables: TABLES.map(each => ({ ...each, columns: `${BUCKET_COLUMN}, ${each.columns}` })),
    Remote: BucketedRemote
  }
};

const describeRow = ({ title, folderId, areaId }: Row): string => `${title} ${folderId ?? areaId ?? '-'}`;

/** 一行的键，与 `Conflict.entityKey` 同形 */
const keyOf = (entity: Table, entityId: string): string =>
  getAiaoRxChangeKey({ namespace: 'public', entity, entityId });

/** 一台设备：自己的库，和别人共用一个远端 */
class Device {
  readonly #entities: ReadonlyMap<string, EntityType>;
  readonly #local: string;
  readonly rx: AiaoRx;
  /** 收到的冲突事件 */
  readonly events: ConflictDetectedEvent[] = [];

  private constructor(rx: AiaoRx, local: string, entities: readonly EntityType[]) {
    this.rx = rx;
    this.#local = local;
    this.#entities = new Map(entities.map(EntityClass => [getEntityMetadata(EntityClass).name, EntityClass]));
    rx.addEventListener(CONFLICT_DETECTED_EVENT, event => this.events.push(event));
  }

  static async open(
    clientId: string,
    server: ReferenceServer,
    { adapter, create }: LocalDatabase,
    Remote: typeof ServerRemote
  ): Promise<Device> {
    const entities = cloneEntityClasses(ENTITIES);
    const rx = new AiaoRx({
      dbName: `lost-parents-${crypto.randomUUID()}`,
      context: { clientId },
      entities,
      sync: { type: SyncType.Full, local: { adapter }, remote: { adapter: REMOTE } }
    });
    rx.adapter(adapter, create);
    rx.adapter(REMOTE, db => new Remote(db, server));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    await rx.connect(adapter);
    await rx.connect(REMOTE);
    await rx.versionManager.getCurrentBranch();
    return new Device(rx, adapter, entities);
  }

  async create(table: Table, title: string, values: Row = {}): Promise<string> {
    const id = crypto.randomUUID();
    await Object.assign(new (this.#entities.get(table)!)() as EntityBase, { id, title, ...values }).save();
    return id;
  }

  async update(table: Table, id: string, values: Row): Promise<void> {
    await Object.assign(await this.#find(table, id), values).save();
  }

  async remove(table: Table, id: string): Promise<void> {
    await (await this.#find(table, id)).remove();
  }

  async push(): Promise<void> {
    const { failures } = await this.rx.syncManager.push();
    expect(failures.map(({ error }) => String(error))).toEqual([]);
    expect(this.rx.syncState.snapshot.lastRejections).toEqual([]);
  }

  async pull(limit = 1000): Promise<PullResult> {
    const result = await this.rx.syncManager.pull({ fetchAll: true, limit });
    expect(result.failures.map(({ error }) => String(error))).toEqual([]);
    return result;
  }

  /** 下一个事务写完了、提交之前出错 */
  async failNextCommit(): Promise<void> {
    const adapter = (await this.rx.getAdapter(this.#local)) as unknown as { transaction: unknown };
    const transaction = adapter.transaction as (
      run: (executor: TransactionExecutor) => Promise<unknown>,
      ...rest: unknown[]
    ) => Promise<unknown>;
    const failing = (run: (executor: TransactionExecutor) => Promise<unknown>, ...rest: unknown[]) =>
      transaction.call(
        adapter,
        async executor => {
          const mergeChanges = executor.mergeChanges.bind(executor);
          let isWritten = false;
          Object.assign(executor, {
            mergeChanges: async (...args: Parameters<TransactionExecutor['mergeChanges']>) => {
              await mergeChanges(...args);
              isWritten = true;
            }
          });
          const result = await run(executor);
          if (!isWritten) return result;
          adapter.transaction = transaction;
          throw new Error('没有提交');
        },
        ...rest
      );
    adapter.transaction = failing;
  }

  /** 表里的行：`名字 在哪` */
  async rows(table: Table): Promise<string[]> {
    const adapter = await this.rx.getAdapter(this.#local);
    const found = await adapter
      .getRepository(this.#entities.get(table)!)
      .find({ where: { combinator: 'and', rules: [] } });
    return (found as unknown as Row[]).map(describeRow).sort();
  }

  #find(table: Table, id: string): Promise<EntityBase> {
    return firstValueFrom((this.#entities.get(table) as unknown as { get(id: string): never }).get(id));
  }
}

/** 说的是哪一行、跟着谁没的，按键排 */
const lostIn = (conflicts: readonly Conflict[]): (readonly [string, string | undefined])[] =>
  conflicts
    .map(({ entityKey, removedWith }) => [entityKey, removedWith] as const)
    .sort(([left], [right]) => (left < right ? -1 : 1));

const lostWith = (parent: string, ...keys: string[]): (readonly [string, string])[] =>
  [...keys].sort().map(key => [key, parent] as const);

const cases = Object.entries(LOCAL_DATABASES).flatMap(([local, database]) =>
  Object.entries(REMOTES).map(([kind, remote]) => ({ local, kind, database, remote }))
);

describe.each(cases)(
  '父行的唯一值给了别人，跟着没了的要说一声（本地 $local，$kind）',
  { timeout: PGLITE_TEST_TIMEOUT },
  ({ database, remote, kind }) => {
    const server = new ReferenceServer(remote.tables);
    const devices: Device[] = [];

    const open = async (name: string): Promise<Device> => {
      const device = await Device.open(name, server, database, remote.Remote);
      devices.push(device);
      return device;
    };

    /** 甲建好、推上去，乙也拉到了 */
    const openPair = async <T>(prepare: (mine: Device) => Promise<T>): Promise<[Device, Device, T]> => {
      const [mine, theirs] = [await open('甲'), await open('乙')];
      const prepared = await prepare(mine);
      await mine.push();
      await mine.pull();
      await theirs.pull();
      return [mine, theirs, prepared];
    };

    /** 远端、两台设备都一样，没有再说第二遍 */
    const expectSettled = async (mine: Device, theirs: Device): Promise<void> => {
      const said = mine.events.length;
      await mine.push();
      await theirs.pull();
      await mine.pull();
      expect(mine.events).toHaveLength(said);
      expect(theirs.events).toEqual([]);
      for (const { table } of TABLES) {
        const wanted = (await server.rows(table)).map(describeRow).sort();
        expect(await mine.rows(table as Table), table).toEqual(wanted);
        expect(await theirs.rows(table as Table), table).toEqual(wanted);
      }
    };

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    }, PGLITE_TEST_TIMEOUT);
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    }, PGLITE_TEST_TIMEOUT);

    it('别人删了文件夹、名字给了新的，本机放进去没推的：文件夹与新文件各说一条，原来就在里面的不说', async () => {
      const [mine, theirs, folder] = await openPair(async device => {
        const id = await device.create('LostFolder', '名');
        await device.create('LostFile', '原来的', { folderId: id });
        return id;
      });
      await theirs.remove('LostFolder', folder);
      await theirs.create('LostFolder', '名');
      await theirs.push();
      const file = await mine.create('LostFile', '新放的', { folderId: folder });

      const { conflictsResolved } = await mine.pull();
      expect(conflictsResolved).toBe(2);
      expect(mine.events).toHaveLength(1);
      const [{ conflicts, resolved, deferred }] = mine.events;
      expect([resolved, deferred]).toEqual([2, 0]);
      const parent = keyOf('LostFolder', folder);
      expect(lostIn(conflicts)).toEqual(lostWith(parent, parent, keyOf('LostFile', file)));
      for (const { local, remote: theirChange } of conflicts) {
        expect(local).toMatchObject({ entity: 'LostFile', entityId: file, type: 'INSERT', clientId: '甲' });
        expect(local.patch).toMatchObject({ title: '新放的' });
        expect(theirChange).toMatchObject({ entity: 'LostFolder', entityId: folder, type: 'DELETE' });
      }
      expect(await mine.rows('LostFile')).toEqual([]);
      await expectSettled(mine, theirs);
    });

    it('本机删了文件夹、名字给了新的，别人往里放：照删，文件夹与别人放的各说一条', async () => {
      const [mine, theirs, { folder, moved }] = await openPair(async device => ({
        folder: await device.create('LostFolder', '名'),
        moved: await device.create('LostFile', '挪来的')
      }));
      await mine.remove('LostFolder', folder);
      await mine.create('LostFolder', '名');
      const file = await theirs.create('LostFile', '别人放的', { folderId: folder });
      await theirs.update('LostFile', moved, { folderId: folder });
      await theirs.push();

      const { conflictsResolved } = await mine.pull();
      expect(conflictsResolved).toBe(3);
      expect(mine.events).toHaveLength(1);
      const [{ conflicts, resolved }] = mine.events;
      expect(resolved).toBe(3);
      const parent = keyOf('LostFolder', folder);
      expect(lostIn(conflicts)).toEqual(lostWith(parent, parent, keyOf('LostFile', file), keyOf('LostFile', moved)));
      for (const { local } of conflicts)
        expect(local).toMatchObject({ entity: 'LostFolder', entityId: folder, type: 'DELETE', clientId: '甲' });
      expect(conflicts.find(({ entityKey }) => entityKey === keyOf('LostFile', file))?.remote).toMatchObject({
        entityId: file,
        type: 'INSERT',
        patch: { title: '别人放的' }
      });
      expect(await mine.rows('LostFile')).toEqual([]);
      await expectSettled(mine, theirs);
    });

    it('上级的名字给了别人，里面一层层都没了：都说是跟着上级没的', async () => {
      const [mine, theirs, { area, folder }] = await openPair(async device => {
        const id = await device.create('LostArea', '区');
        return { area: id, folder: await device.create('LostFolder', '名', { areaId: id }) };
      });
      await theirs.remove('LostArea', area);
      await theirs.create('LostArea', '区');
      await theirs.push();
      const file = await mine.create('LostFile', '新放的', { folderId: folder });

      await mine.pull();
      const parent = keyOf('LostArea', area);
      expect(mine.events).toHaveLength(1);
      // 按区的一张表一张表地落库：删上级的时候，中间那一层是本来就有的，别人也没说要留
      const between = kind === '按区' ? [] : [keyOf('LostFolder', folder)];
      expect(lostIn(mine.events[0].conflicts)).toEqual(lostWith(parent, parent, ...between, keyOf('LostFile', file)));
      await expectSettled(mine, theirs);
    });

    it('本机删了上级、名字给了新的，别人在下一层放：上级、下一层、放的都说', async () => {
      const [mine, theirs, { area, folder }] = await openPair(async device => {
        const id = await device.create('LostArea', '区');
        return { area: id, folder: await device.create('LostFolder', '名', { areaId: id }) };
      });
      await mine.remove('LostArea', area);
      await mine.create('LostArea', '区');
      const file = await theirs.create('LostFile', '别人放的', { folderId: folder });
      const inner = await theirs.create('LostFolder', '别人的', { areaId: area });
      const deep = await theirs.create('LostFile', '更里面的', { folderId: inner });
      await theirs.push();

      const { conflictsResolved } = await mine.pull();
      const parent = keyOf('LostArea', area);
      const lost = mine.events.flatMap(({ conflicts }) => conflicts);
      expect(conflictsResolved).toBe(lost.length);
      // 按区的一张表一张表地落库，每一次都把留不住的父行带上
      expect(mine.events).toHaveLength(kind === '按区' ? 2 : 1);
      const unique = [...new Map(lost.map(conflict => [conflict.entityKey, conflict])).values()];
      expect(lostIn(unique)).toEqual(
        lostWith(
          parent,
          parent,
          keyOf('LostFolder', folder),
          keyOf('LostFolder', inner),
          keyOf('LostFile', file),
          keyOf('LostFile', deep)
        )
      );
      // 另一侧是本机真的删过的那一行，不是跟着上级补记的删除
      expect(lost.map(({ local }) => local.type)).toEqual(lost.map(() => 'DELETE'));
      expect(new Set(lost.map(({ local }) => local.entityId))).toEqual(new Set([area, folder]));
      await expectSettled(mine, theirs);
    });

    it('先留下来等着推，名字后来才给了别人：那时说一次，文件夹不重复算', async () => {
      const [mine, theirs, folder] = await openPair(device => device.create('LostFolder', '名'));
      await theirs.remove('LostFolder', folder);
      await theirs.push();
      const file = await mine.create('LostFile', '新放的', { folderId: folder });
      expect((await mine.pull()).conflictsResolved).toBe(0);
      expect(mine.events).toEqual([]);
      await theirs.create('LostFolder', '名');
      await theirs.push();

      const { conflictsResolved } = await mine.pull();
      expect(conflictsResolved).toBe(2);
      expect(mine.events).toHaveLength(1);
      const parent = keyOf('LostFolder', folder);
      expect(lostIn(mine.events[0].conflicts)).toEqual(lostWith(parent, parent, keyOf('LostFile', file)));
      await expectSettled(mine, theirs);
    });

    it('文件夹本机也改过、输给了别人的删除：还是一条，也写明跟着谁没的', async () => {
      const [mine, theirs, folder] = await openPair(async device => {
        const area = await device.create('LostArea', '区');
        return device.create('LostFolder', '名', { areaId: area });
      });
      await mine.update('LostFolder', folder, { areaId: null });
      const file = await mine.create('LostFile', '新放的', { folderId: folder });
      await theirs.remove('LostFolder', folder);
      await theirs.create('LostFolder', '名');
      await theirs.push();

      expect((await mine.pull()).conflictsResolved).toBe(2);
      const parent = keyOf('LostFolder', folder);
      expect(mine.events).toHaveLength(1);
      expect(lostIn(mine.events[0].conflicts)).toEqual(lostWith(parent, parent, keyOf('LostFile', file)));
      await expectSettled(mine, theirs);
    });

    it('从别处挪进去的挪回原处：只说文件夹没了', async () => {
      const [mine, theirs, { folder, file }] = await openPair(async device => {
        const home = await device.create('LostFolder', '原处');
        return {
          folder: await device.create('LostFolder', '名'),
          file: await device.create('LostFile', '挪来的', { folderId: home })
        };
      });
      await theirs.remove('LostFolder', folder);
      await theirs.create('LostFolder', '名');
      await theirs.push();
      await mine.update('LostFile', file, { folderId: folder });

      await mine.pull();
      const parent = keyOf('LostFolder', folder);
      expect(mine.events).toHaveLength(1);
      expect(lostIn(mine.events[0].conflicts)).toEqual(lostWith(parent, parent));
      expect(await mine.rows('LostFile')).toHaveLength(1);
      await expectSettled(mine, theirs);
    });

    it.each(['LostNote', 'LostTask'] as const)('外键不是级联的照旧，不说：%s', async table => {
      const [mine, theirs, folder] = await openPair(device => device.create('LostFolder', '名'));
      await theirs.remove('LostFolder', folder);
      await theirs.create('LostFolder', '名');
      await theirs.push();
      await mine.create(table, '新放的', { folderId: folder });

      expect((await mine.pull()).conflictsResolved).toBe(0);
      expect(mine.events).toEqual([]);
      expect(await mine.rows(table)).toEqual(['新放的 -']);
      await expectSettled(mine, theirs);
    });

    it('别人放进可以置空的：留着，不说', async () => {
      const [mine, theirs, folder] = await openPair(device => device.create('LostFolder', '名'));
      await mine.remove('LostFolder', folder);
      await mine.create('LostFolder', '名');
      await theirs.create('LostNote', '别人放的', { folderId: folder });
      await theirs.push();

      expect((await mine.pull()).conflictsResolved).toBe(0);
      expect(mine.events).toEqual([]);
      expect(await mine.rows('LostNote')).toEqual(['别人放的 -']);
    });

    it('文件夹留得住：不说', async () => {
      const [mine, theirs, folder] = await openPair(device => device.create('LostFolder', '名'));
      await theirs.remove('LostFolder', folder);
      await theirs.push();
      await mine.create('LostFile', '新放的', { folderId: folder });

      expect((await mine.pull()).conflictsResolved).toBe(0);
      expect(mine.events).toEqual([]);
      expect(await mine.rows('LostFile')).toEqual([`新放的 ${folder}`]);
      await expectSettled(mine, theirs);
    });

    it.each([1, 2, 1000])('隔着一层放的，上级的名字没有给别人：一层层都留下，不说（每页 %s 条）', async limit => {
      const [mine, theirs, { area, folder }] = await openPair(async device => {
        const id = await device.create('LostArea', '区');
        return { area: id, folder: await device.create('LostFolder', '名', { areaId: id }) };
      });
      await theirs.remove('LostArea', area);
      await theirs.push();
      await mine.create('LostFile', '新放的', { folderId: folder });

      await mine.pull(limit);
      expect(mine.events).toEqual([]);
      expect(await mine.rows('LostArea')).toEqual(['区 -']);
      expect(await mine.rows('LostFolder')).toEqual([`名 ${area}`]);
      expect(await mine.rows('LostFile')).toEqual([`新放的 ${folder}`]);
      await expectSettled(mine, theirs);
    });

    it('事务没有提交就不说；再拉一次才说', async () => {
      const [mine, theirs, folder] = await openPair(device => device.create('LostFolder', '名'));
      await theirs.remove('LostFolder', folder);
      await theirs.create('LostFolder', '名');
      await theirs.push();
      const file = await mine.create('LostFile', '新放的', { folderId: folder });

      await mine.failNextCommit();
      const outcome = await mine.rx.syncManager.pull({ fetchAll: true }).then(
        ({ failures }) => failures.map(({ error }) => String(error)),
        (error: unknown) => [String(error)]
      );
      expect(outcome.join()).toContain('没有提交');
      expect(mine.events).toEqual([]);

      await mine.pull();
      const parent = keyOf('LostFolder', folder);
      expect(mine.events).toHaveLength(1);
      expect(lostIn(mine.events[0].conflicts)).toEqual(lostWith(parent, parent, keyOf('LostFile', file)));
    });

    it.each([1, 2, 3])('一页一页拉、截在中间重来，每行还是只说一次（每页 %s 条）', async limit => {
      const [mine, theirs, folder] = await openPair(device => device.create('LostFolder', '名'));
      const kept = await theirs.create('LostFolder', '别的');
      const file = await theirs.create('LostFile', '别人放的', { folderId: folder });
      await theirs.push();
      await theirs.update('LostFile', file, { folderId: kept });
      await theirs.remove('LostFolder', folder);
      await theirs.push();
      await theirs.create('LostFolder', '名');
      await theirs.update('LostFile', file, { title: '改过的' });
      await theirs.push();
      const own = await mine.create('LostFile', '新放的', { folderId: folder });

      const { conflictsResolved } = await mine.pull(limit);
      const parent = keyOf('LostFolder', folder);
      const lost = mine.events.flatMap(({ conflicts }) => conflicts);
      expect(lostIn(lost)).toEqual(lostWith(parent, parent, keyOf('LostFile', own)));
      expect(conflictsResolved).toBe(2);
      await expectSettled(mine, theirs);
    });

    it('只拉这一张表也说', async () => {
      const [mine, theirs, folder] = await openPair(device => device.create('LostFolder', '名'));
      await theirs.remove('LostFolder', folder);
      await theirs.create('LostFolder', '名');
      await theirs.push();
      const file = await mine.create('LostFile', '新放的', { folderId: folder });

      const { failures, conflictsResolved } = await mine.rx.syncManager.pullRepository('public', 'LostFolder', {
        fetchAll: true
      });
      expect(failures).toEqual([]);
      expect(conflictsResolved).toBe(2);
      const parent = keyOf('LostFolder', folder);
      expect(mine.events).toHaveLength(1);
      expect(lostIn(mine.events[0].conflicts)).toEqual(lostWith(parent, parent, keyOf('LostFile', file)));
    });
  }
);
