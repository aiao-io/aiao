/**
 * @fileoverview 被远端拒绝的改动，切走分支再切回来不再落回本机，也切得回去；合并、对比、撤销重做同一口径。
 *
 * 推送被拒的变更还留在变更日志里，本机的业务行已经对齐成远端的样子。切分支按日志重放：照样重放它的话，
 * 远端拒绝过的值就又回来了，待推数是零，再推再拉都改不掉；它若是新建在别人已经删掉的文件夹下面，
 * 重放撞上外键，这条分支再也切不进去。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库；本地库 SQLite 与 PGlite 各跑一遍。
 */
import {
  AiaoRx,
  AiaoRxChange,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  getAiaoRxChangeKey,
  type LocalAiaoRxAdapter,
  OnDeleteAction,
  type Plugin,
  PropertyType,
  RelationKind,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { firstValueFrom, map } from 'rxjs';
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

const TEXTS = [
  { name: 'title', type: PropertyType.string },
  { name: 'note', type: PropertyType.string, nullable: true }
] as const;

@Entity({
  name: 'ReplayFolder',
  properties: [...TEXTS],
  relations: [{ name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ReplayFile', mappedProperty: 'folder' }]
})
class ReplayFolder extends EntityBase {}

@Entity({
  name: 'ReplayFile',
  properties: [...TEXTS],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ReplayFolder',
      mappedProperty: 'files',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class ReplayFile extends EntityBase {}

const ENTITIES = [ReplayFolder, ReplayFile];
type Table = 'ReplayFolder' | 'ReplayFile';

const TABLES = [
  { table: 'ReplayFolder', columns: 'title text, note text' },
  {
    table: 'ReplayFile',
    columns: 'title text, note text, "folderId" uuid REFERENCES public."ReplayFolder" ON DELETE CASCADE'
  }
];

const describeRow = ({ id, title, note, folderId }: Row): string =>
  [id, title, note ?? '-', folderId ?? '-'].map(String).join(' ');

const outline = (rows: readonly Row[]): string[] => rows.map(describeRow).sort();

/** 一台设备：自己的库，和别人共用一个远端 */
class Device {
  readonly #entities: ReadonlyMap<Table, EntityType>;
  readonly #local: string;
  readonly rx: AiaoRx;

  private constructor(rx: AiaoRx, local: string, [folder, file]: readonly EntityType[]) {
    this.rx = rx;
    this.#local = local;
    this.#entities = new Map([
      ['ReplayFolder', folder],
      ['ReplayFile', file]
    ]);
  }

  /** @param plugins - 历史与同步之外还要装的 */
  static async open(
    clientId: string,
    server: ReferenceServer,
    { adapter, create }: LocalDatabase,
    plugins: readonly Plugin[] = []
  ): Promise<Device> {
    const entities = cloneEntityClasses(ENTITIES);
    const rx = new AiaoRx({
      dbName: `rejected-replay-${crypto.randomUUID()}`,
      context: { clientId },
      entities,
      sync: { type: SyncType.Full, local: { adapter }, remote: { adapter: REMOTE } }
    });
    rx.adapter(adapter, create);
    rx.adapter(REMOTE, db => new ServerRemote(db, server));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    for (const plugin of plugins) rx.use(plugin);
    await rx.connect(adapter);
    await rx.connect(REMOTE);
    await rx.versionManager.getCurrentBranch();
    return new Device(rx, adapter, entities);
  }

  async create(table: Table, values: Row): Promise<string> {
    const id = crypto.randomUUID();
    await Object.assign(new (this.#entities.get(table)!)() as EntityBase, { id, ...values }).save();
    return id;
  }

  async update(table: Table, id: string, values: Row): Promise<void> {
    await Object.assign(await this.#find(table, id), values).save();
  }

  async remove(table: Table, id: string): Promise<void> {
    await (await this.#find(table, id)).remove();
  }

  /** 推送；交回这一次被拒的行：`id 原因` */
  async push(): Promise<string[]> {
    const seen = this.rx.syncState.snapshot.lastRejections;
    const { failures } = await this.rx.syncManager.push();
    expect(failures).toEqual([]);
    const { lastRejections } = this.rx.syncState.snapshot;
    if (lastRejections === seen) return [];
    return lastRejections.map(({ entityId, reason }) => `${entityId} ${reason}`).sort();
  }

  async pull(): Promise<void> {
    await this.rx.syncManager.pull({ fetchAll: true });
  }

  /** 从当前分支分出一条，切过去 */
  async fork(branchId: string): Promise<void> {
    await this.rx.versionManager.createBranch(branchId);
    await this.switchTo(branchId);
  }

  async switchTo(branchId: string): Promise<void> {
    await this.rx.versionManager.switchBranch(branchId);
  }

  /** 还有几条没推上去：与界面上的待推数同一个来源 */
  pendingCount(): Promise<number> {
    return firstValueFrom(this.rx.versionManager.pushableHistories$.pipe(map(({ length }) => length)));
  }

  rows(): Promise<string[]> {
    return this.#read(async executor => {
      const rows: Row[] = [];
      for (const EntityClass of this.#entities.values()) {
        const result = await executor.query(`SELECT * FROM ${executor.tableRef(EntityClass)}`);
        const toRow = (values: readonly unknown[]): Row =>
          Object.fromEntries(result.columns.map((name, index) => [name, values[index]]));
        rows.push(...result.rows.map(toRow));
      }
      return outline(rows);
    });
  }

  /** 变更日志里最后一条 */
  lastChange(): Promise<AiaoRxChange> {
    return this.#read(async executor => {
      const [last] = await executor.getRepository(AiaoRxChange).find({
        where: { combinator: 'and', rules: [] },
        orderBy: [{ field: 'id', sort: 'desc' }],
        limit: 1
      });
      return last;
    });
  }

  /** 照推送一侧的写法把一条变更标成被拒，业务行不动 */
  async markRejected(change: AiaoRxChange): Promise<void> {
    const entity = { namespace: change.namespace, entity: change.entity, entityId: String(change.entityId) };
    const rejection = { code: '23503', reason: 'dependency', message: '上级已经不在', entity } as const;
    const adapter = await this.#adapter();
    await adapter.transaction(executor =>
      executor.getRepository(AiaoRxChange).update(change, { rejectedAt: new Date(), rejection })
    );
  }

  /** 照拉取的写法删掉一行：不进变更日志 */
  async dropQuietly(table: Table, id: string): Promise<void> {
    const adapter = await this.#adapter();
    const key = getAiaoRxChangeKey({ namespace: 'public', entity: table, entityId: id } as AiaoRxChange);
    const deletes = new Map([[key, { patch: null, inversePatch: null }]]);
    await adapter.transaction(executor =>
      executor.mergeChanges({ deletes, updates: new Map(), inserts: new Map() }, undefined, true)
    );
  }

  async #read<T>(run: (executor: TransactionExecutor) => Promise<T>): Promise<T> {
    return (await this.#adapter()).transaction(run, false);
  }

  async #adapter(): Promise<LocalAiaoRxAdapter> {
    return (await this.rx.getAdapter(this.#local)) as unknown as LocalAiaoRxAdapter;
  }

  async #find(table: Table, id: string): Promise<EntityBase> {
    const EntityClass = this.#entities.get(table)! as unknown as { get(id: string): never };
    return (await firstValueFrom(EntityClass.get(id))) as EntityBase;
  }
}

describe.each(Object.entries(LOCAL_DATABASES))(
  '被远端拒绝的改动，切分支不再重放（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    const devices: Device[] = [];
    let mine: Device;
    let other: Device;

    const open = async (name: string): Promise<Device> => {
      const device = await Device.open(name, server, local);
      devices.push(device);
      return device;
    };

    const serverRows = async (): Promise<string[]> =>
      outline([...(await server.rows('ReplayFolder')), ...(await server.rows('ReplayFile'))]);

    /** 本机与远端相同；再拉一次也还是这样 */
    const expectLikeServer = async (): Promise<void> => {
      expect(await mine.rows()).toEqual(await serverRows());
      await mine.pull();
      expect(await mine.rows()).toEqual(await serverRows());
    };

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      mine = await open('甲');
      other = await open('乙');
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    it('新建在别人删掉的文件夹下、被拒：切走之后切得回来', async () => {
      const folder = await mine.create('ReplayFolder', { title: 'K' });
      await mine.push();
      await mine.fork('feature');
      await mine.switchTo('main');
      await other.pull();
      await other.remove('ReplayFolder', folder);
      await other.push();
      const file = await mine.create('ReplayFile', { title: 'x', folderId: folder });
      expect(await mine.push()).toEqual([`${file} dependency`]);
      await mine.pull();
      expect(await mine.rows()).toEqual([]);
      await mine.switchTo('feature');
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual([]);
      await expectLikeServer();
    });

    it('旧版本已经卡在 feature 上的库：升级后切得回 main', async () => {
      const folder = await mine.create('ReplayFolder', { title: 'K' });
      await mine.push();
      await mine.rx.versionManager.createBranch('feature');
      await mine.create('ReplayFile', { title: 'x', folderId: folder });
      const refused = await mine.lastChange();
      await mine.switchTo('feature');
      // 卡住的库就是这个样子：停在 feature 上，main 的日志末尾是被拒的新建，它的上级已经随拉取删掉了
      await mine.markRejected(refused);
      await mine.dropQuietly('ReplayFolder', folder);
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual([]);
      await mine.switchTo('feature');
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual([]);
    });

    it('修改、删除、新建各被拒一条：切走再切回，还是对齐后的样子', async () => {
      const [a, b, gone] = [
        await mine.create('ReplayFolder', { title: 'A' }),
        await mine.create('ReplayFolder', { title: 'B' }),
        await mine.create('ReplayFolder', { title: 'P' })
      ];
      await mine.push();
      await other.pull();
      await other.remove('ReplayFolder', gone);
      await other.push();
      await mine.rx.versionManager.createBranch('feature');
      await server.lock(a);
      await server.lock(b);
      await mine.update('ReplayFolder', a, { title: 'A2' });
      await mine.remove('ReplayFolder', b);
      await mine.create('ReplayFile', { title: 'n', folderId: gone });
      expect(await mine.push()).toHaveLength(3);
      await mine.pull();
      const aligned = await mine.rows();
      await mine.switchTo('feature');
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual(aligned);
      expect(await mine.pendingCount()).toBe(0);
      await expectLikeServer();
    });

    it('修改被拒，又拉到别人改的值：切走再切回，留着别人改的', async () => {
      const a = await mine.create('ReplayFolder', { title: 'A' });
      await mine.push();
      await mine.rx.versionManager.createBranch('feature');
      await server.lock(a);
      await mine.update('ReplayFolder', a, { title: 'A2' });
      expect(await mine.push()).toEqual([`${a} denied`]);
      await server.unlock(a);
      await other.pull();
      await other.update('ReplayFolder', a, { title: '别人改的' });
      await other.push();
      await mine.pull();
      await mine.switchTo('feature');
      await mine.switchTo('main');
      await expectLikeServer();
    });

    it.each(['squash', 'normal'] as const)('被拒的值不合并到别的分支，也不推给别的设备（%s）', async strategy => {
      const [a, b] = [
        await mine.create('ReplayFolder', { title: 'A' }),
        await mine.create('ReplayFolder', { title: 'B' })
      ];
      await mine.push();
      await mine.rx.versionManager.createBranch('feature');
      await server.lock(a);
      await mine.update('ReplayFolder', a, { title: 'A2' });
      await mine.update('ReplayFolder', b, { title: 'B2' });
      expect(await mine.push()).toEqual([`${a} denied`]);
      const { versionManager } = mine.rx;
      const { entries } = await versionManager.compareBranches('feature', 'main');
      expect(entries.map(({ entityId }) => entityId)).toEqual([b]);
      await mine.switchTo('feature');
      // `main` 上算数的只有「新建 A、新建 B、B 改名」，折叠起来是两条
      const merged = strategy === 'normal' ? 3 : 2;
      const preview = await versionManager.previewMerge('main', { strategy });
      expect(preview.merged).toBe(merged);
      expect(preview.entries.find(({ entityId }) => entityId === a)?.patch).toMatchObject({ title: 'A' });
      expect((await versionManager.mergeBranch('main', { strategy })).merged).toBe(merged);
      expect(await mine.rows()).toEqual([`${a} A - -`, `${b} B2 - -`].sort());
      await mine.push();
      expect((await server.log()).some(({ branchId, patch }) => branchId === 'feature' && patch?.title === 'A2')).toBe(
        false
      );
    });

    it('被拒之后在两条分支上改、撤销、切换、重做：被拒的值不出现', async () => {
      const a = await mine.create('ReplayFolder', { title: 'A', note: 'n' });
      await mine.push();
      await server.lock(a);
      await mine.update('ReplayFolder', a, { title: 'A2' });
      expect(await mine.push()).toEqual([`${a} denied`]);
      await mine.fork('feature');
      await mine.update('ReplayFolder', a, { note: 'n2' });
      await mine.rx.versionManager.history().undo();
      expect(await mine.rows()).toEqual([`${a} A n -`]);
      await mine.rx.versionManager.history().redo();
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual([`${a} A n -`]);
      await mine.switchTo('feature');
      expect(await mine.rows()).toEqual([`${a} A n2 -`]);
      await mine.rx.versionManager.history().undo();
      expect(await mine.rows()).toEqual([`${a} A n -`]);
      await mine.switchTo('main');
      await expectLikeServer();
    });

    it('子分支也改过同一行：切回 main 是远端的样子，文件回到恢复的旧文件夹下', async () => {
      const [from, to] = [
        await mine.create('ReplayFolder', { title: 'H' }),
        await mine.create('ReplayFolder', { title: 'N' })
      ];
      const file = await mine.create('ReplayFile', { title: 'x', folderId: from });
      await mine.push();
      await server.lock(file);
      await mine.update('ReplayFile', file, { folderId: to });
      await mine.remove('ReplayFolder', from);
      await mine.fork('feature');
      await mine.update('ReplayFile', file, { title: 'x2' });
      expect(await mine.push()).toEqual([`${file} denied`, `${from} dependency`].sort());
      await mine.switchTo('main');
      expect(await mine.push()).toEqual([]);
      await expectLikeServer();
      expect(await mine.rows()).toContain(`${file} x - ${from}`);
    });

    /** 远端的标题是别人改的「远」，本机停在 main 上、还是自己没推的「我」，`before` 在这之前就分出去了；这一行已经锁住 */
    const createContested = async (): Promise<string> => {
      const id = await mine.create('ReplayFolder', { title: '旧', note: 'n' });
      await mine.push();
      await mine.rx.versionManager.createBranch('before');
      await other.pull();
      await other.update('ReplayFolder', id, { title: '远' });
      await other.push();
      // 本机改得更晚，拉取时留下本机的
      await mine.update('ReplayFolder', id, { title: '我' });
      await mine.pull();
      expect(await mine.rows()).toContain(`${id} 我 n -`);
      await server.lock(id);
      return id;
    };

    it('在子分支上推送，父分支的改动被拒：子分支没改过的字段是远端的值，来回切换都不变', async () => {
      const a = await createContested();
      await mine.fork('work');
      await mine.update('ReplayFolder', a, { note: 'n2' });
      expect(await mine.push()).toEqual([`${a} denied`]);
      expect(await mine.rows()).toEqual([`${a} 远 n2 -`]);
      for (let round = 0; round < 2; round++) {
        await mine.switchTo('main');
        expect(await mine.rows()).toEqual([`${a} 远 n -`]);
        await mine.switchTo('work');
        expect(await mine.rows()).toEqual([`${a} 远 n2 -`]);
      }
      await mine.switchTo('main');
      await expectLikeServer();
    });

    it('在子分支上推送，远端没有这一行可对齐：切回 main 没有被拒的值，新建的也不在', async () => {
      const [gone, folder] = [
        await mine.create('ReplayFolder', { title: 'A', note: 'n' }),
        await mine.create('ReplayFolder', { title: 'K' })
      ];
      await mine.push();
      await mine.rx.versionManager.createBranch('before');
      await other.pull();
      await other.remove('ReplayFolder', gone);
      await other.remove('ReplayFolder', folder);
      await other.push();
      await mine.update('ReplayFolder', gone, { title: 'A2' });
      const file = await mine.create('ReplayFile', { title: 'x', folderId: folder });
      await mine.fork('work');
      await mine.update('ReplayFolder', gone, { note: 'n2' });
      await mine.update('ReplayFile', file, { note: 'n2' });
      expect(await mine.push()).toEqual([`${gone} gone`, `${file} dependency`].sort());
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual([`${gone} A n -`, `${folder} K - -`].sort());
      await mine.switchTo('before');
      await mine.switchTo('main');
      await mine.pull();
      expect(await mine.rows()).toEqual([]);
    });

    it.each(['后来又改了别的记录', '后来新建又删掉一条'])(
      '别的分支上没推的改动写在这次推送的最后一条之前（%s）：照样对齐，来回切换都不变',
      async later => {
        const b = await mine.create('ReplayFolder', { title: 'B', note: 'n' });
        const a = await createContested();
        await mine.switchTo('before');
        await mine.update('ReplayFolder', a, { note: 'n2' });
        await mine.switchTo('main');
        if (later === '后来又改了别的记录') await mine.update('ReplayFolder', b, { note: 'b2' });
        else await mine.remove('ReplayFolder', await mine.create('ReplayFolder', { title: 'C' }));
        expect(await mine.push()).toEqual([`${a} denied`]);
        const aligned = await mine.rows();
        expect(aligned).toContain(`${a} 远 n -`);
        for (let round = 0; round < 2; round++) {
          await mine.switchTo('before');
          expect(await mine.rows()).toContain(`${a} 远 n2 -`);
          await mine.switchTo('main');
          expect(await mine.rows()).toEqual(aligned);
        }
        await expectLikeServer();
      }
    );

    it('别的分支上还有同一行没推的改动，本机没有对齐：切过去看不到被拒的值', async () => {
      const [a, b] = [
        await mine.create('ReplayFolder', { title: 'A', note: 'n' }),
        await mine.create('ReplayFolder', { title: 'B', note: 'n' })
      ];
      await mine.push();
      await mine.rx.versionManager.createBranch('feature');
      await server.lock(a);
      await server.lock(b);
      await mine.update('ReplayFolder', a, { title: 'A2' });
      await mine.remove('ReplayFolder', b);
      await mine.switchTo('feature');
      await mine.update('ReplayFolder', a, { note: 'n2' });
      await mine.update('ReplayFolder', b, { note: 'n2' });
      await mine.switchTo('main');
      expect(await mine.push()).toEqual([`${a} denied`, `${b} denied`].sort());
      for (let round = 0; round < 2; round++) {
        await mine.switchTo('feature');
        expect(await mine.rows()).toEqual([`${a} A n2 -`, `${b} B n2 -`].sort());
        await mine.switchTo('main');
        await expectLikeServer();
      }
    });

    it('被拒的那条排在日志末尾：新分支的分叉点落在它前面，别的设备看到的也是', async () => {
      const a = await mine.create('ReplayFolder', { title: 'A' });
      await mine.push();
      const kept = (await mine.lastChange()).id;
      await server.lock(a);
      await mine.update('ReplayFolder', a, { title: 'A2' });
      await mine.push();
      const branch = await mine.rx.versionManager.createBranch('feature');
      expect(branch.fromChangeId).toBe(kept);
    });
  }
);

describe.each(Object.entries(LOCAL_DATABASES))(
  '被远端拒绝的改动，提交与从提交建分支（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    let mine: Device;

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      mine = await Device.open('甲', server, local, [aiaoRxPluginWorkingTree]);
      await mine.rx.workingTree.enable();
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      await mine.rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    /** 建成了；没建成时报错里带着成因 */
    const CREATED = { ok: true, branch: expect.anything() };

    const commit = async (message: string): Promise<string> => {
      const { workingTree } = mine.rx;
      const { branchId, activationRevision, headRevision, workingTreeRevision } = await workingTree.status();
      const result = await workingTree.commit(message, {
        expectedBranch: { branchId, activationRevision },
        expectedHeadRevision: headRevision,
        expectedWorkingTreeRevision: workingTreeRevision,
        authorId: '甲',
        operationId: crypto.randomUUID()
      });
      if (!result.ok) throw new Error(`提交「${message}」没有成功`);
      return result.commitId;
    };

    it('提交之后才被拒：不能从那个提交建分支，更早的提交照样能', async () => {
      const a = await mine.create('ReplayFolder', { title: 'A' });
      const before = await commit('建好');
      await mine.push();
      await server.lock(a);
      await mine.update('ReplayFolder', a, { title: 'A2' });
      const refused = await commit('改名');
      expect(await mine.push()).toEqual([`${a} denied`]);
      await expect(mine.rx.workingTree.checkBranchFromCommit(refused)).resolves.toEqual({
        ok: false,
        reason: 'history_rewritten'
      });
      await expect(mine.rx.workingTree.createBranchFromCommit('again', before)).resolves.toEqual(CREATED);
      await mine.switchTo('again');
      expect(await mine.rows()).toEqual([`${a} A - -`]);
    });

    it('被拒之后再提交：从它建的分支、照常建的分支都读到对齐后的样子', async () => {
      const a = await mine.create('ReplayFolder', { title: 'A' });
      await mine.push();
      await commit('建好');
      await server.lock(a);
      await mine.update('ReplayFolder', a, { title: 'A2' });
      expect(await mine.push()).toEqual([`${a} denied`]);
      const b = await mine.create('ReplayFolder', { title: 'B' });
      const head = await commit('又建一个');
      const rows = [`${a} A - -`, `${b} B - -`].sort();
      await expect(mine.rx.workingTree.createBranchFromCommit('from-commit', head)).resolves.toEqual(CREATED);
      await mine.rx.versionManager.createBranch('plain');
      for (const branchId of ['from-commit', 'main', 'plain', 'main']) {
        await mine.switchTo(branchId);
        expect(await mine.rows(), branchId).toEqual(rows);
      }
    });
  }
);
