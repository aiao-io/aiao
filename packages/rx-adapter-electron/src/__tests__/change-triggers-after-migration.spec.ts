/**
 * @fileoverview 表结构升级之后（应用在迁移里手写改表，或平台自动补列），变更日志记的是新结构。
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
  type MigrationExecutor,
  type MigrationType,
  type Plugin,
  PropertyType,
  type QueryCacheEntityMetadata,
  type RemoteChange,
  type RemoteMergeResult,
  RX_SYSTEM_SCHEMA_WATERMARK,
  type SwitchVersionActions,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { type Observable, of } from 'rxjs';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { ADAPTER_NAME as SQLITE } from '../electron-adapter.interface.js';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { migration, REOPENABLE_LOCALS, type ReopenableLocal, stopReopenableLocals } from './reopenable-locals.js';

const REMOTE = 'recording-remote';
const NOTE = { name: 'Note', namespace: 'app', tableName: 'note' } as const;
const TITLE = { name: 'title', type: PropertyType.string } as const;

/** 上一版：只有标题 */
@Entity({ ...NOTE, properties: [TITLE] })
class NoteBefore extends EntityBase {}

const LEVEL = { name: 'level', type: PropertyType.string } as const;

/** 这一版：多了 `level` */
@Entity({ ...NOTE, properties: [TITLE, { ...LEVEL, nullable: true }] })
class NoteAfter extends EntityBase {}

/** 这一版：多了必填、带默认值的 `state` */
@Entity({ ...NOTE, properties: [TITLE, { name: 'state', type: PropertyType.string, default: 'draft' }] })
class NoteWithDefault extends EntityBase {}

/** 标题改名成 `heading` */
@Entity({ ...NOTE, properties: [{ name: 'heading', type: PropertyType.string }] })
class NoteRenamed extends EntityBase {}

/** 表改名成 `memo` */
@Entity({ ...NOTE, tableName: 'memo', properties: [TITLE] })
class NoteMoved extends EntityBase {}

/** 关掉变更日志，同时去掉 `level` */
@Entity({ ...NOTE, log: false, properties: [TITLE] })
class NoteUnlogged extends EntityBase {}

type Row = Record<string, unknown>;
type Migrate = (Note: EntityType) => MigrationType[];

const ADD_LEVEL = '0001-add-level';
const addLevelSql = (table: string): string => `ALTER TABLE ${table} ADD COLUMN "level" TEXT`;
const addLevel: Migrate = Note => [
  migration(ADD_LEVEL, executor => executor.query(addLevelSql(executor.tableRef(Note))))
];

/** 旧库的 `level` 从哪来：应用自己写迁移，或者平台自动补（US-045） */
const LEVEL_ADDED: readonly (readonly [string, Migrate | undefined])[] = [
  ['手写迁移', addLevel],
  ['自动补列', undefined]
];

const BACKFILL_LEVEL = `SET "level" = 'normal' WHERE "level" IS NULL`;

/** 迁移里回填：列早就在，或者就在这条迁移里补上 */
const BACKFILLS: readonly (readonly [string, EntityType, Migrate])[] = [
  [
    '回填已有的列',
    NoteAfter,
    Note => [
      migration('0001-backfill', executor => executor.query(`UPDATE ${executor.tableRef(Note)} ${BACKFILL_LEVEL}`))
    ]
  ],
  [
    '用 addColumn 补列再回填',
    NoteBefore,
    Note => [
      migration('0001-backfill', async executor => {
        await executor.addColumn(Note, LEVEL);
        await executor.query(`UPDATE ${executor.tableRef(Note)} ${BACKFILL_LEVEL}`);
      })
    ]
  ]
];

const moveTable: Migrate = Note => [
  migration('0001-rename-table', executor => {
    // 迁移拿到的是新表名，旧表名只能自己写
    const table = executor.tableRef(Note);
    const [previous, next] = table.includes('$') ? ['"app$note"', table] : ['"app"."note"', '"memo"'];
    return executor.query(`ALTER TABLE ${previous} RENAME TO ${next}`);
  })
];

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

  static async open(
    local: ReopenableLocal,
    dbName: string,
    Version: EntityType,
    options: OpenOptions = {}
  ): Promise<Library> {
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

  /** 拉取到别的设备新建的一条笔记；与同步插件同一个写入口 */
  pulled(patch: Row): Promise<void> {
    const id = crypto.randomUUID();
    const inserts: SwitchVersionActions['inserts'] = new Map([
      [`app:Note:${id}`, { patch: { id, ...patch }, inversePatch: null }]
    ]);
    return this.unlogged(executor =>
      executor.mergeChanges({ inserts, updates: new Map(), deletes: new Map() }, undefined, true)
    );
  }

  /** 库里第一条笔记 */
  async first(): Promise<EntityBase & Row> {
    const [row] = await this.unlogged((executor, Note) =>
      executor.getRepository(Note).find({ where: { combinator: 'and', rules: [] }, limit: 1 })
    );
    return row as EntityBase & Row;
  }

  /** 最近一条变更的 id */
  async newestChangeId(): Promise<string> {
    const [change] = await this.unlogged(executor =>
      executor.getRepository(AiaoRxChange).find({
        where: { combinator: 'and', rules: [] },
        orderBy: [{ field: 'id', sort: 'desc' }],
        limit: 1
      })
    );
    return String(change.id);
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

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '表结构升级之后，变更日志记的是新结构（%s）',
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
    const previousVersion = async (options?: OpenOptions, Version: EntityType = NoteBefore): Promise<string> => {
      const dbName = `change-triggers-${crypto.randomUUID()}`;
      const library = await open(dbName, Version, options);
      await library.create({ title: '旧行' });
      if (options?.pushed) await library.rx.syncManager.push();
      await close(library);
      return dbName;
    };

    afterEach(async () => {
      vi.restoreAllMocks();
      for (const { rx } of opened.splice(0)) await rx.disconnectAll();
    });

    it.each(LEVEL_ADDED)('%s，打开后第一次单独保存就带新列，修改与新增都是', async (_how, migrate) => {
      const library = await open(await previousVersion(), NoteAfter, { migrate });

      await library.update(await library.first(), { level: 'high' });
      await library.create({ title: '新行', level: 'low' });

      expect(await library.changes('title', 'level')).toEqual([
        { type: 'INSERT', branchId: 'main', patch: { title: '旧行' }, inversePatch: undefined },
        { type: 'UPDATE', branchId: 'main', patch: { level: 'high' }, inversePatch: { level: null } },
        { type: 'INSERT', branchId: 'main', patch: { title: '新行', level: 'low' }, inversePatch: undefined }
      ]);
    });

    it.each(LEVEL_ADDED)('%s，改了新列能撤销', async (_how, migrate) => {
      const library = await open(await previousVersion(), NoteAfter, { migrate });
      const history = library.rx.versionManager.history();
      await library.update(await library.first(), { level: 'high' });

      await history.undo();

      expect((await library.first())['level']).toBeNull();
    });

    it.each(BACKFILLS)('%s：迁移里写的值撤销不掉，之后自己改的能撤销', async (_how, Before, migrate) => {
      const dbName = await previousVersion(undefined, Before);
      const library = await open(dbName, NoteAfter, { migrate });
      // 同一个库再开一份，相当于另一个标签页：它沿用前一份的会话起点
      const other = await open(dbName, NoteAfter, { migrate });
      const levelOf = async (opened: Library) => (await opened.first())['level'];

      await library.rx.versionManager.history().undo();
      await other.rx.versionManager.history().undo();
      expect(await levelOf(library)).toBe('normal');

      await library.update(await library.first(), { level: 'high' });
      await library.rx.versionManager.history().undo();
      expect(await levelOf(library)).toBe('normal');
    });

    it('没有升级的普通打开：这次的改动能撤销，上次打开时的改动撤销不到', async () => {
      const dbName = await previousVersion();
      const upgraded = await open(dbName, NoteAfter);
      await upgraded.update(await upgraded.first(), { level: 'high' });
      await close(upgraded);

      const library = await open(dbName, NoteAfter);
      await library.update(await library.first(), { title: '改过' });
      const history = library.rx.versionManager.history();
      await history.undo();
      await history.undo();

      const row = await library.first();
      expect([row['title'], row['level']]).toEqual(['旧行', 'high']);
    });

    it('后开的标签页不截掉先开那个的撤销范围', async () => {
      const dbName = await previousVersion();
      const library = await open(dbName, NoteAfter);
      await library.update(await library.first(), { level: 'high' });

      await open(dbName, NoteAfter);
      await library.rx.versionManager.history().undo();

      expect((await library.first())['level']).toBeNull();
    });

    it.each(LEVEL_ADDED)('%s，补列之前删掉的行能恢复，补列之后对旧行的改动能撤销', async (_how, migrate) => {
      const dbName = await previousVersion();
      const before = await open(dbName, NoteBefore);
      const doomed = await before.create({ title: '要删的' });
      await doomed.remove();
      await close(before);

      const library = await open(dbName, NoteAfter, { migrate });
      const { versionManager } = library.rx;
      const titles = () =>
        library.unlogged(async (executor, Note) => {
          const rows = await executor.getRepository(Note).find({ where: { combinator: 'and', rules: [] } });
          return (rows as unknown as Row[]).map(({ title, level }) => [title, level]).sort();
        });

      const row = await library.first();
      await versionManager.restoreEntity(row, { changeId: await library.newestChangeId() });
      expect(await titles(), '删掉的行回来，新列为空').toEqual([
        ['旧行', null],
        ['要删的', null]
      ]);

      await library.update(row, { title: '改过', level: 'high' });
      await versionManager.history().undo();
      expect(await titles()).toEqual([
        ['旧行', null],
        ['要删的', null]
      ]);
    });

    it('自动补的列带默认值：建分支之后新建的旧行，切走再切回来仍是默认值', async () => {
      const dbName = await previousVersion();
      const before = await open(dbName, NoteBefore);
      await before.rx.versionManager.createBranch('feature');
      await before.create({ title: '分支之后' });
      await close(before);

      const library = await open(dbName, NoteWithDefault);
      await library.rx.versionManager.switchBranch('feature');
      await library.rx.versionManager.switchBranch('main');

      const rows = await library.unlogged((executor, Note) =>
        executor.getRepository(Note).find({ where: { combinator: 'and', rules: [] } })
      );
      expect((rows as unknown as Row[]).map(({ title, state }) => [title, state]).sort()).toEqual([
        ['分支之后', 'draft'],
        ['旧行', 'draft']
      ]);
    });

    it('迁移里 addColumn 之后回填：只记在当前分支上，别的分支仍是空的', async () => {
      const dbName = await previousVersion();
      const before = await open(dbName, NoteBefore);
      await before.rx.versionManager.createBranch('feature');
      await before.create({ title: '分支之后' });
      await close(before);
      const library = await open(dbName, NoteAfter, {
        migrate: Note => [
          migration('0001-backfill-level', async (executor: MigrationExecutor) => {
            await executor.addColumn(Note, LEVEL);
            await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'low'`);
          })
        ]
      });
      const levels = async () => {
        const rows = await library.unlogged((executor, Note) =>
          executor.getRepository(Note).find({ where: { combinator: 'and', rules: [] } })
        );
        return (rows as unknown as Row[]).map(({ title, level }) => [title, level]).sort();
      };

      await library.rx.versionManager.switchBranch('feature');
      expect(await levels()).toEqual([['旧行', null]]);
      await library.rx.versionManager.switchBranch('main');
      expect(await levels()).toEqual([
        ['分支之后', 'low'],
        ['旧行', 'low']
      ]);
    });

    it('系统表也要一起升级的旧库：迁移写一张正要加列的表，写得进去，也进日志', async () => {
      const dbName = await previousVersion();
      const before = await open(dbName, NoteBefore);
      // 0.0.29 及更早的库没有现在的水位，打开时先按最新的实体重建触发器，再跑应用迁移
      await before.unlogged(executor =>
        executor.query(
          `DELETE FROM ${executor.tableRef(AiaoRxMigration)} WHERE "name" = '${RX_SYSTEM_SCHEMA_WATERMARK}'`
        )
      );
      await close(before);

      const library = await open(dbName, NoteAfter, {
        migrate: Note => [
          migration('0001-trim-titles', executor =>
            executor.query(`UPDATE ${executor.tableRef(Note)} SET "title" = '改过'`)
          )
        ]
      });

      expect((await library.changes('title')).at(-1)).toMatchObject({ type: 'UPDATE', patch: { title: '改过' } });
    });

    it('迁移里先 addColumn 再回填：回填进日志，也推得出去', async () => {
      const pushed: Row[] = [];
      const dbName = await previousVersion({ pushed });
      pushed.length = 0;
      const migrate: Migrate = Note => [
        migration('0001-backfill-level', async (executor: MigrationExecutor) => {
          await executor.addColumn(Note, LEVEL);
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'low'`);
        })
      ];

      const library = await open(dbName, NoteAfter, { migrate, pushed });

      expect((await library.changes('level')).at(-1)).toMatchObject({ type: 'UPDATE', patch: { level: 'low' } });
      await library.rx.syncManager.push();
      expect(pushed).toEqual([expect.objectContaining({ level: 'low' })]);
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
        await executor.query(addLevelSql(executor.tableRef(Note)));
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

    it.each(LEVEL_ADDED)('%s，停在别的分支、还开着第二套检出表：两套表各记到自己的分支', async (_how, migrate) => {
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

      const library = await open(dbName, NoteAfter, { migrate, plugins });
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

    it('升级提交之后就中断：再次打开照常', async () => {
      const dbName = await previousVersion();
      const interrupted = open(dbName, NoteAfter, {
        migrate: addLevel,
        // 紧跟在升级业务表后面的那一步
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

    describe('先后用两种结构打开过同一个库', () => {
      it('换回来再打开：新列的改动进日志', async () => {
        const dbName = `change-triggers-${crypto.randomUUID()}`;
        const first = await open(dbName, NoteAfter);
        await first.create({ title: '旧行', level: 'low' });
        await close(first);
        await close(await open(dbName, NoteBefore));

        const library = await open(dbName, NoteAfter);
        await library.update(await library.first(), { level: 'high' });

        expect((await library.changes('level')).at(-1)).toMatchObject({ type: 'UPDATE', patch: { level: 'high' } });
      });

      it('应用回滚一次再升回来：推送里有新列', async () => {
        const dbName = `change-triggers-${crypto.randomUUID()}`;
        const first = await open(dbName, NoteAfter, { migrate: addLevel, pushed: [] });
        await first.create({ title: '旧行' });
        await first.rx.syncManager.push();
        await close(first);
        await close(await open(dbName, NoteBefore, { pushed: [] }));

        const pushed: Row[] = [];
        const library = await open(dbName, NoteAfter, { migrate: addLevel, pushed });
        await library.update(await library.first(), { level: 'high' });
        await library.rx.syncManager.push();

        expect(pushed).toEqual([expect.objectContaining({ level: 'high' })]);
      });

      it('停在分支上来回切：新列的值不丢', async () => {
        const dbName = `change-triggers-${crypto.randomUUID()}`;
        const first = await open(dbName, NoteAfter);
        await first.rx.versionManager.createBranch('feature');
        await first.rx.versionManager.switchBranch('feature');
        await close(first);
        await close(await open(dbName, NoteBefore));

        const library = await open(dbName, NoteAfter);
        await library.create({ title: '新行', level: 'keep-me' });
        await library.rx.versionManager.switchBranch('main');
        await library.rx.versionManager.switchBranch('feature');

        expect((await library.first())['level']).toBe('keep-me');
      });
    });

    it('改表名：每次写入只记一条，表上只剩一套触发器', async () => {
      const library = await open(await previousVersion(), NoteMoved, { migrate: moveTable });

      await library.update(await library.first(), { title: '改过' });
      await library.create({ title: '新行' });

      expect((await library.changes('title')).map(({ type, patch }) => [type, patch])).toEqual([
        ['INSERT', { title: '旧行' }],
        ['UPDATE', { title: '改过' }],
        ['INSERT', { title: '新行' }]
      ]);
    });

    it('关掉变更日志，再删掉旧触发器引用着的列：照常增删改，不再记日志', async () => {
      const dbName = `change-triggers-${crypto.randomUUID()}`;
      const before = await open(dbName, NoteAfter);
      await before.create({ title: '旧行', level: 'high' });
      await close(before);
      const library = await open(dbName, NoteUnlogged, {
        // SQLite 不许删触发器还引用着的列，那边只关日志
        migrate: Note =>
          local.adapter === SQLITE ?
            []
          : [
              migration('0001-drop-level', executor =>
                executor.query(`ALTER TABLE ${executor.tableRef(Note)} DROP COLUMN "level"`)
              )
            ]
      });

      await library.create({ title: '新行' });
      const row = await library.first();
      await library.update(row, { title: '改过' });
      await row.remove();

      expect(await library.changes('title')).toHaveLength(1);
    });

    it('旧标签页在新版本打开之后才拉取到改动：重新打开也不重建，新版本自己拉取到一次才恢复', async () => {
      const dbName = await previousVersion();
      const stale = await open(dbName, NoteBefore);
      const current = await open(dbName, NoteAfter, { migrate: addLevel });
      await stale.pulled({ title: '别的设备写的' });
      await close(stale);
      await close(current);

      const library = await open(dbName, NoteAfter, { migrate: addLevel });
      const row = await library.first();
      const newestPatch = async () => (await library.changes('level')).at(-1)?.patch ?? {};
      await library.update(row, { level: 'missed' });
      expect(await newestPatch()).toEqual({});

      await library.pulled({ title: '又一条' });
      await library.update(row, { level: 'high' });
      expect(await newestPatch()).toEqual({ level: 'high' });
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

    it.each([
      ['改名', (table: string) => [`ALTER TABLE ${table} RENAME COLUMN "title" TO "heading"`]],
      [
        '删列',
        (table: string) => [
          `ALTER TABLE ${table} ADD COLUMN "heading" TEXT`,
          ...(local.adapter === SQLITE ?
            ['insert', 'update', 'delete'].map(suffix => `DROP TRIGGER "app$note_${suffix}"`)
          : []),
          `ALTER TABLE ${table} DROP COLUMN "title"`
        ]
      ]
    ])('%s之前还没推送的改动：推出去仍是旧列名', async (_change, statements) => {
      const dbName = await previousVersion({ pushed: [] });
      const before = await open(dbName, NoteBefore, { pushed: [] });
      await before.create({ title: '没推送' });
      await close(before);
      const pushed: Row[] = [];
      const migrate: Migrate = Note => [
        migration('0001-change-title', async executor => {
          for (const sql of statements(executor.tableRef(Note))) await executor.query(sql);
        })
      ];

      const library = await open(dbName, NoteRenamed, { migrate, pushed });
      await library.rx.syncManager.push();

      expect(pushed).toHaveLength(1);
      expect(pushed[0]).toMatchObject({ title: '没推送' });
      expect(pushed[0]).not.toHaveProperty('heading');
    });
  }
);

afterAll(stopReopenableLocals);
