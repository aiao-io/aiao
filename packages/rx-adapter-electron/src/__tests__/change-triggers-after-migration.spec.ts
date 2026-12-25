/**
 * @fileoverview 应用在迁移里手写改表之后，变更日志记的是新结构。
 *
 * 变更触发器按列清单生成。改完表不重建它，新列的改动照常写进业务表，却不进 `rx_change`：
 * 同步不会推它，撤销也看不见它，而且没有任何报错。
 *
 * 断言只看 `rx_change` 与推送请求，不看触发器文本。读日志用不记日志的事务：
 * SQLite 每开一次记日志的事务都会重挂触发器，那样读一次就把要验的问题治好了。
 *
 * 两种本地库各跑一遍，库都落盘，才能关掉再打开。
 */
import {
  AiaoRx,
  AiaoRxAdapterRemoteBase,
  AiaoRxChange,
  AiaoRxMigration,
  type AiaoRxOptions,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  type IAiaoRxAdapter,
  type IAiaoRxChange,
  type IRepository,
  type LocalAiaoRxAdapter,
  type MigrationType,
  type Plugin,
  PropertyType,
  type QueryCacheEntityMetadata,
  type RemoteChange,
  type RemoteMergeResult,
  type SwitchVersionActions,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { PGlite } from '@electric-sql/pglite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Observable, of } from 'rxjs';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { ADAPTER_NAME as SQLITE } from '../electron-adapter.interface.js';
import { createElectronPgliteHost, type ElectronPgliteHost } from '../pglite-host/electron-pglite-host.js';
import { AiaoRxAdapterElectronPGlite } from '../pglite/AiaoRxAdapterElectronPGlite.js';
import { ADAPTER_NAME as PGLITE } from '../pglite/pglite-adapter.interface.js';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { createElectronWorktreeAdapter, stopElectronTestHost } from './electron-adapter-factory.js';

const REMOTE = 'recording-remote';
const NOTE = { name: 'Note', namespace: 'app', tableName: 'note' } as const;
const TITLE = { name: 'title', type: PropertyType.string } as const;

/** 上一版：只有标题 */
@Entity({ ...NOTE, properties: [TITLE] })
class NoteBefore extends EntityBase {}

/** 这一版：多了 `level` */
@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.string, nullable: true }] })
class NoteAfter extends EntityBase {}

/** 标题改名成 `heading` */
@Entity({ ...NOTE, properties: [{ name: 'heading', type: PropertyType.string }] })
class NoteRenamed extends EntityBase {}

type Row = Record<string, unknown>;
type Migrate = (Note: EntityType) => MigrationType[];

const migration = (name: string, up: (executor: TransactionExecutor) => Promise<unknown>): MigrationType => ({
  name,
  up: async executor => {
    await up(executor);
  },
  down: () => Promise.reject(new Error('用例不回退迁移'))
});

const ADD_LEVEL = '0001-add-level';
const addLevel: Migrate = Note => [
  migration(ADD_LEVEL, executor => executor.query(`ALTER TABLE ${executor.tableRef(Note)} ADD COLUMN "level" TEXT`))
];

interface Local {
  readonly adapter: string;
  readonly create: (rx: AiaoRx) => LocalAiaoRxAdapter;
}

const workspace = mkdtempSync(join(tmpdir(), 'rx-change-triggers-'));
const pgliteHosts = new Map<string, ElectronPgliteHost>();

const pgliteHostOf = (dbName: string): ElectronPgliteHost => {
  const known = pgliteHosts.get(dbName);
  if (known) return known;
  const host = createElectronPgliteHost({
    createRuntime: async () => new PGlite(join(workspace, dbName)),
    postNotify: () => undefined
  });
  pgliteHosts.set(dbName, host);
  return host;
};

const LOCALS: Readonly<Record<string, Local>> = {
  SQLite: { adapter: SQLITE, create: rx => createElectronWorktreeAdapter(rx) as unknown as LocalAiaoRxAdapter },
  PGlite: {
    adapter: PGLITE,
    create: rx => {
      const host = pgliteHostOf(rx.config.dbName);
      return new AiaoRxAdapterElectronPGlite(rx, {
        transport: { request: payload => host.handle(payload, 1), subscribe: () => () => undefined }
      }) as unknown as LocalAiaoRxAdapter;
    }
  }
};

const neverWrites = (): Promise<never> => Promise.reject(new Error('远端只经 mergeChanges 写入'));

/** 全部接受、只记下推送请求的远端 */
class RecordingRemote extends AiaoRxAdapterRemoteBase implements IAiaoRxAdapter {
  readonly name = REMOTE;
  readonly pushed: Row[];
  saveMany = neverWrites;
  removeMany = neverWrites;
  mutations = neverWrites;

  constructor(rx: AiaoRx, pushed: Row[]) {
    super(rx);
    this.pushed = pushed;
  }

  connect(): Promise<IAiaoRxAdapter> {
    return Promise.resolve(this);
  }

  disconnect(): Promise<void> {
    return Promise.resolve();
  }

  version(): Promise<string> {
    return Promise.resolve(REMOTE);
  }

  backendId(): Promise<string> {
    return Promise.resolve(REMOTE);
  }

  isTableExisted(): Promise<boolean> {
    return Promise.resolve(true);
  }

  getRepository<T extends EntityType, RT extends IRepository<T> = IRepository<T>>(): RT {
    return { find: () => Promise.resolve([]), count: () => Promise.resolve(0) } as unknown as RT;
  }

  mergeChanges(
    { inserts, updates }: SwitchVersionActions,
    _branchId?: string,
    changes: IAiaoRxChange[] = []
  ): Promise<RemoteMergeResult> {
    for (const { patch } of [...inserts.values(), ...updates.values()]) this.pushed.push({ ...patch });
    return Promise.resolve({
      results: changes.map(({ id }) => ({ localId: id, status: 'applied' as const, remoteId: id }))
    });
  }

  pullChanges(): Promise<RemoteChange[]> {
    return Promise.resolve([]);
  }

  getChangeCount(sinceId: number) {
    return Promise.resolve({ count: 0, latestChangeId: sinceId });
  }

  fetchMetadata(): Observable<QueryCacheEntityMetadata[]> {
    return of([]);
  }

  findByIds<T>(): Observable<T[]> {
    return of([]);
  }

  override pushBranches(branches: Row[]): Promise<{ synced: number; skipped: string[] }> {
    return Promise.resolve({ synced: branches.length, skipped: [] });
  }
}

interface OpenOptions {
  readonly migrate?: Migrate;
  readonly plugins?: readonly Plugin[];
  /** 传了就接上远端，推送请求记在这里 */
  readonly pushed?: Row[];
  /** 连接之前动一下适配器 */
  readonly prepare?: (adapter: LocalAiaoRxAdapter) => void;
}

/** 打开着的一个库 */
class Library {
  readonly #adapter: LocalAiaoRxAdapter;
  readonly #Note: EntityType;
  readonly rx: AiaoRx;

  private constructor(rx: AiaoRx, adapter: LocalAiaoRxAdapter, Note: EntityType) {
    this.rx = rx;
    this.#adapter = adapter;
    this.#Note = Note;
  }

  static async open(local: Local, dbName: string, Version: EntityType, options: OpenOptions = {}): Promise<Library> {
    const { migrate = () => [], plugins = [], pushed, prepare } = options;
    const [Note] = cloneEntityClasses([Version]);
    const sync: AiaoRxOptions['sync'] =
      pushed ?
        { type: SyncType.Full, local: { adapter: local.adapter }, remote: { adapter: REMOTE } }
      : { type: SyncType.None, local: { adapter: local.adapter } };
    const rx = new AiaoRx({
      dbName,
      context: { clientId: 'device' },
      entities: [Note],
      migrations: migrate(Note),
      sync
    });
    rx.adapter(local.adapter, db => {
      const adapter = local.create(db);
      prepare?.(adapter);
      return adapter as unknown as IAiaoRxAdapter;
    });
    rx.use(aiaoRxPluginHistory);
    if (pushed) {
      rx.adapter(REMOTE, db => new RecordingRemote(db, pushed));
      rx.use(aiaoRxPluginSync);
    }
    for (const plugin of plugins) rx.use(plugin);
    try {
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
      if (pushed) await rx.connect(REMOTE);
      return new Library(rx, adapter, Note);
    } catch (error) {
      await rx.disconnectAll();
      throw error;
    }
  }

  async create(values: Row): Promise<EntityBase & Row> {
    const row = Object.assign(new (this.#Note as new () => EntityBase & Row)(), values);
    await row.save();
    return row;
  }

  async update(row: EntityBase & Row, values: Row): Promise<void> {
    Object.assign(row, values);
    await row.save();
  }

  /** 不记日志、也不重挂触发器的事务 */
  unlogged<T>(work: (executor: TransactionExecutor, Note: EntityType) => Promise<T>): Promise<T> {
    return this.#adapter.transaction(executor => work(executor, this.#Note), false) as Promise<T>;
  }

  /** 库里第一条笔记 */
  async first(): Promise<EntityBase & Row> {
    const [row] = await this.unlogged((executor, Note) =>
      executor.getRepository(Note).find({ where: { combinator: 'and', rules: [] }, limit: 1 })
    );
    return row as EntityBase & Row;
  }

  /** 笔记的变更日志，按发生顺序；只留断言要看的键 */
  async changes(...keys: string[]): Promise<Row[]> {
    const rows = await this.unlogged(executor =>
      executor.getRepository(AiaoRxChange).find({
        where: { combinator: 'and', rules: [{ field: 'entity', operator: '=', value: 'Note' }] },
        orderBy: [{ field: 'id', sort: 'asc' }]
      })
    );
    const pick = (patch: Row | null | undefined): Row | undefined =>
      patch ? Object.fromEntries(keys.filter(key => key in patch).map(key => [key, patch[key]])) : undefined;
    return rows.map(({ type, branchId, patch, inversePatch }) => ({
      type,
      branchId,
      patch: pick(patch),
      inversePatch: pick(inversePatch)
    }));
  }
}

describe.each(Object.entries(LOCALS))(
  '迁移手写改表之后，变更日志记的是新结构（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const opened: Library[] = [];

    const open = async (dbName: string, Version: EntityType, options?: OpenOptions): Promise<Library> => {
      const library = await Library.open(local, dbName, Version, options);
      opened.push(library);
      return library;
    };
    const close = async (library: Library): Promise<void> => {
      opened.splice(opened.indexOf(library), 1);
      await library.rx.disconnectAll();
    };

    /** 上一版的应用留下的库：一条笔记；接了远端的已经推上去 */
    const previousVersion = async (options?: OpenOptions): Promise<string> => {
      const dbName = `change-triggers-${crypto.randomUUID()}`;
      const library = await open(dbName, NoteBefore, options);
      await library.create({ title: '旧行' });
      if (options?.pushed) await library.rx.syncManager.push();
      await close(library);
      return dbName;
    };

    afterEach(async () => {
      vi.restoreAllMocks();
      for (const { rx } of opened.splice(0)) await rx.disconnectAll();
    });
    afterAll(async () => {
      for (const host of pgliteHosts.values()) await host.closeAll();
      pgliteHosts.clear();
      stopElectronTestHost();
    });

    it('加列：打开后第一次单独保存就带新列，修改与新增都是', async () => {
      const library = await open(await previousVersion(), NoteAfter, { migrate: addLevel });

      await library.update(await library.first(), { level: 'high' });
      await library.create({ title: '新行', level: 'low' });

      expect(await library.changes('title', 'level')).toEqual([
        { type: 'INSERT', branchId: 'main', patch: { title: '旧行' }, inversePatch: undefined },
        { type: 'UPDATE', branchId: 'main', patch: { level: 'high' }, inversePatch: { level: null } },
        { type: 'INSERT', branchId: 'main', patch: { title: '新行', level: 'low' }, inversePatch: undefined }
      ]);
    });

    it('加列：改了新列能撤销', async () => {
      const library = await open(await previousVersion(), NoteAfter, { migrate: addLevel });
      const history = library.rx.versionManager.history();
      await library.update(await library.first(), { level: 'high' });

      await history.undo();

      expect((await library.first())['level']).toBeNull();
    });

    it('改名：写得进去，日志用新名字', async () => {
      const migrate: Migrate = Note => [
        migration('0001-rename-title', executor =>
          executor.query(`ALTER TABLE ${executor.tableRef(Note)} RENAME COLUMN "title" TO "heading"`)
        )
      ];
      const library = await open(await previousVersion(), NoteRenamed, { migrate });

      await library.update(await library.first(), { heading: '改过' });

      expect((await library.changes('title', 'heading')).at(-1)).toEqual({
        type: 'UPDATE',
        branchId: 'main',
        patch: { heading: '改过' },
        inversePatch: { heading: '旧行' }
      });
    });

    it('删列：写得进去', async () => {
      const dbName = `change-triggers-${crypto.randomUUID()}`;
      const before = await open(dbName, NoteAfter);
      await before.create({ title: '旧行', level: 'high' });
      await close(before);
      const migrate: Migrate = Note => [
        migration('0001-drop-level', async executor => {
          const table = executor.tableRef(Note);
          // SQLite 不许删触发器还引用着的列，应用只能先自己删触发器
          if (local.adapter === SQLITE) {
            for (const suffix of ['insert', 'update', 'delete']) {
              await executor.query(`DROP TRIGGER "app$note_${suffix}"`);
            }
          }
          await executor.query(`ALTER TABLE ${table} DROP COLUMN "level"`);
        })
      ];
      const library = await open(dbName, NoteBefore, { migrate });

      await library.update(await library.first(), { title: '改过' });

      expect((await library.changes('title', 'level')).at(-1)).toEqual({
        type: 'UPDATE',
        branchId: 'main',
        patch: { title: '改过' },
        inversePatch: { title: '旧行' }
      });
    });

    it('迁移早就跑过、触发器还是旧的库：升级后第一次打开就治好', async () => {
      const dbName = await previousVersion();
      const outdated = await open(dbName, NoteBefore);
      // 0.0.32 之前的版本跑完这条迁移之后的样子：列、迁移行与引导指纹都在，触发器没有重建
      await outdated.unlogged(async (executor, Note) => {
        await addLevel(Note)[0].up(executor);
        const migrations = executor.getRepository(AiaoRxMigration);
        for (const name of [ADD_LEVEL, `__rx_bootstrap__${'0'.repeat(64)}`]) {
          await migrations.create(Object.assign(outdated.rx.entityManager.instantiate(AiaoRxMigration), { name }));
        }
      });
      await close(outdated);

      const library = await open(dbName, NoteAfter, { migrate: addLevel });
      await library.update(await library.first(), { level: 'high' });

      expect((await library.changes('level')).at(-1)).toMatchObject({ type: 'UPDATE', patch: { level: 'high' } });
    });

    it('停在别的分支、还开着第二套检出表：两套表各记到自己的分支', async () => {
      const plugins = [aiaoRxPluginWorkingTree];
      const dbName = await previousVersion({ plugins });
      const before = await open(dbName, NoteBefore, { plugins });
      await before.rx.workingTree.enable();
      await before.rx.versionManager.createBranch('held');
      const checkout = await before.rx.workingTree.checkouts.add('held');
      await before.rx.versionManager.createBranch('feature');
      await before.rx.versionManager.switchBranch('feature');
      await before.rx.workingTree.checkouts.release(checkout.id);
      await close(before);

      const library = await open(dbName, NoteAfter, { migrate: addLevel, plugins });
      const newest = async () => (await library.changes('level')).at(-1);
      await library.update(await library.first(), { level: 'high' });
      expect(await newest()).toMatchObject({ branchId: 'feature', patch: { level: 'high' } });

      const { checkouts } = library.rx.workingTree;
      await checkouts.mount(checkout.id);
      await library.update(await library.first(), { level: 'low' });
      expect(await newest()).toMatchObject({ branchId: 'held', patch: { level: 'low' } });

      await checkouts.mountMain();
      await library.update(await library.first(), { level: 'mid' });
      expect(await newest()).toMatchObject({
        branchId: 'feature',
        patch: { level: 'mid' },
        inversePatch: { level: 'high' }
      });
      await checkouts.release(checkout.id);
    });

    it('迁移提交之后就中断：再次打开补上', async () => {
      const dbName = await previousVersion();
      const interrupted = open(dbName, NoteAfter, {
        migrate: addLevel,
        // 排在应用迁移之后、重建触发器之前的那一步
        prepare: adapter =>
          vi
            .spyOn(adapter as Required<Pick<LocalAiaoRxAdapter, 'checkEntityConstraints'>>, 'checkEntityConstraints')
            .mockRejectedValueOnce(new Error('进程被杀'))
      });
      await expect(interrupted).rejects.toThrow('进程被杀');

      const library = await open(dbName, NoteAfter, { migrate: addLevel });
      await library.update(await library.first(), { level: 'high' });

      expect((await library.changes('level')).at(-1)).toMatchObject({ type: 'UPDATE', patch: { level: 'high' } });
    });

    it('只在完整引导里重建：第二次打开不再重建', async () => {
      const dbName = await previousVersion();
      const rebuilds: unknown[][] = [];
      const prepare = (adapter: LocalAiaoRxAdapter) => {
        const spy = vi.spyOn(
          adapter as Required<Pick<LocalAiaoRxAdapter, 'rebuildChangeTriggers'>>,
          'rebuildChangeTriggers'
        );
        rebuilds.push(spy.mock.calls);
      };
      for (let round = 0; round < 2; round++) {
        await close(await open(dbName, NoteAfter, { migrate: addLevel, prepare }));
      }

      expect(rebuilds.map(calls => calls.length)).toEqual([1, 0]);
    });

    it('还没写迁移、表里缺列：原来能做的照样能做', async () => {
      const library = await open(await previousVersion(), NoteAfter);
      const row = await library.first();

      await library.update(row, { title: '改过' });
      await row.remove();

      expect((await library.changes('title')).slice(1)).toEqual([
        { type: 'UPDATE', branchId: 'main', patch: { title: '改过' }, inversePatch: { title: '旧行' } },
        { type: 'DELETE', branchId: 'main', patch: undefined, inversePatch: { title: '改过' } }
      ]);
    });

    it('推送：请求里有新列', async () => {
      const dbName = await previousVersion({ pushed: [] });
      const pushed: Row[] = [];
      const library = await open(dbName, NoteAfter, { migrate: addLevel, pushed });

      await library.update(await library.first(), { level: 'high' });
      const { failures } = await library.rx.syncManager.push();

      expect(failures).toEqual([]);
      expect(pushed).toEqual([expect.objectContaining({ level: 'high' })]);
    });
  }
);

afterAll(() => rmSync(workspace, { recursive: true, force: true }));
