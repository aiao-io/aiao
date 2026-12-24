/**
 * @fileoverview IndexedDB 存储上，`save()` 与事务返回时数据必须已经写进 IndexedDB：此刻刷新页面不丢最后一次写入。
 *
 * @remarks
 * 「此刻刷新」用冻结来造：写入一返回就同步开一个只读事务读出整个文件存储——IndexedDB 保证它看不到之后才创建的写事务。
 * 在它之前已经创建、还没提交的写事务它会等，所以冻结只证明「写已经发起」；「写完了才返回」由占住写事务的那条用例单独证明。
 * 把冻结的内容灌进另一个库名再连接，就是刷新之后重新打开。
 */

import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  EntityBase,
  getEntityStatus,
  PropertyType,
  SKIP_BRANCH_SWITCH_PREPARE,
  SWITCH_BRANCH_COMMIT,
  SWITCH_BRANCH_ROLLBACK,
  SyncType,
  type EntityType,
  type SwitchVersionActions
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { PGlite } from '@electric-sql/pglite';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { pgliteIdbDatabaseName } from '../backup/pglite-restore-fs.js';
import type { PGliteClientOptions } from '../pglite.interface.js';
import { AiaoRxAdapterPGliteError } from '../pglite.utils.js';
import { PGliteClient } from '../PGliteClient.js';

/** Emscripten IDBFS 的库版本与文件存储名 */
const IDBFS_VERSION = 21;
const FILE_STORE = 'FILE_DATA';

@Entity({
  name: 'DurabilityNote',
  tableName: 'durability_note',
  log: false,
  properties: [{ name: 'title', type: PropertyType.string }]
})
class DurabilityNote extends EntityBase {
  title!: string;
}

interface Titled {
  readonly id: string;
  title: string;
  save(): Promise<unknown>;
  remove(): Promise<unknown>;
}

interface Opened {
  readonly rx: AiaoRx;
  /** 这个库在 IndexedDB 里的库名 */
  readonly storage: string;
  readonly adapter: AiaoRxAdapterPGlite;
  readonly Logged: EntityType;
  readonly Unlogged: EntityType;
}

interface StoredFiles {
  readonly keys: readonly string[];
  readonly values: readonly unknown[];
}

const opened: AiaoRx[] = [];
const peeks: IDBDatabase[] = [];

const uniqueName = (): string => `durability-${crypto.randomUUID().slice(0, 8)}`;

/**
 * 造一个实例并连接。
 *
 * @param options - 适配器选项
 * @param beforeConnect - 连接之前做的准备：往它的 IndexedDB 库里灌数据，或装插件
 */
const open = async (
  options: PGliteClientOptions = { store: 'idb' },
  beforeConnect: (storage: string, rx: AiaoRx) => Promise<void> = async () => undefined
): Promise<Opened> => {
  const [Logged, Unlogged] = cloneEntityClasses([Todo, DurabilityNote]);
  const rx = new AiaoRx({
    dbName: uniqueName(),
    entities: [Logged, Unlogged],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, options));
  opened.push(rx);
  const storage = pgliteIdbDatabaseName(rx.config.dbName);
  await beforeConnect(storage, rx);
  const adapter = (await rx.connect('pglite')) as AiaoRxAdapterPGlite;
  return { rx, storage, adapter, Logged, Unlogged };
};

const draft = (EntityClass: EntityType, title: string): Titled => {
  const entity = new EntityClass() as unknown as Titled;
  entity.title = title;
  return entity;
};

const titlesOf = async ({ rx }: Opened, EntityClass: EntityType): Promise<string[]> => {
  const rows = await firstValueFrom(
    rx.entityManager.getRepository(EntityClass).find({ where: { combinator: 'and', rules: [] } })
  );
  return rows.map(row => (row as unknown as Titled).title).sort();
};

const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** 另开一条连接旁观这个库的文件存储，不经过 PGlite。 */
const peek = async ({ storage }: Opened): Promise<IDBDatabase> => {
  const connection = await settled(indexedDB.open(storage));
  peeks.push(connection);
  return connection;
};

/** 冻结此刻的全部文件：事务在调用时同步创建，之后才创建的写事务一律看不到。 */
const freeze = async (connection: IDBDatabase): Promise<StoredFiles> => {
  const store = connection.transaction(FILE_STORE, 'readonly').objectStore(FILE_STORE);
  const [keys, values] = await Promise.all([settled(store.getAllKeys()), settled(store.getAll())]);
  return { keys: keys as string[], values };
};

/** 把冻结下来的文件灌进一个新库名，再连接它——等于在冻结那一刻刷新页面。 */
const reopen = (from: Opened, files: StoredFiles, options: PGliteClientOptions = { store: 'idb' }): Promise<Opened> =>
  open(options, async storage => {
    const request = indexedDB.open(storage, IDBFS_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(FILE_STORE).createIndex('timestamp', 'timestamp', { unique: false });
    };
    const connection = await settled(request);
    const transaction = connection.transaction(FILE_STORE, 'readwrite');
    const written = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const store = transaction.objectStore(FILE_STORE);
    files.keys.forEach((key, index) => store.put(files.values[index], key.replace(from.storage, storage)));
    await written;
    connection.close();
  });

/** 占着文件存储的一个只读事务：放开之前，任何写事务都排在它后面。 */
const holdWrites = (connection: IDBDatabase): (() => void) => {
  const store = connection.transaction(FILE_STORE, 'readonly').objectStore(FILE_STORE);
  let held = true;
  const keepAlive = (): void => {
    if (held) store.count().onsuccess = keepAlive;
  };
  keepAlive();
  return () => {
    held = false;
  };
};

/** 让某个库的写入像配额用满那样失败：整个写事务中止。 */
const exhaustQuota = ({ storage }: Opened): { restore(): void } => {
  const put = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey
  ) {
    if (this.transaction.db.name !== storage) return put.call(this, value, key);
    this.transaction.abort();
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  });
  return { restore: () => spy.mockRestore() };
};

const rejectionOf = (operation: Promise<unknown>): Promise<unknown> =>
  operation.then(
    () => undefined,
    (error: unknown) => error
  );

const expectQuotaError = (error: unknown, code: string): void => {
  expect(error).toBeInstanceOf(AiaoRxAdapterPGliteError);
  expect((error as AiaoRxAdapterPGliteError).code).toBe(code);
  expect(((error as Error).cause as DOMException).name).toBe('QuotaExceededError');
};

/** 已经提交、没写进 IndexedDB */
const expectDurabilityLost = (error: unknown): void => expectQuotaError(error, 'DURABILITY_LOST');

/** 之前的提交还写不进去，这一次没有执行 */
const expectNotExecuted = (error: unknown): void => expectQuotaError(error, 'STORAGE_NOT_WRITABLE');

/** 在配额用满的情况下跑一次写入，交回它的错误；返回之前恢复配额，并把没写进去的补上。 */
const writeWithoutQuota = async (db: Opened, write: () => Promise<unknown>): Promise<unknown> => {
  const quota = exhaustQuota(db);
  const error = await rejectionOf(write());
  quota.restore();
  await db.adapter.query('SELECT 1');
  return error;
};

const LOCAL_EVENTS = [ENTITY_LOCAL_CREATE_EVENT, ENTITY_LOCAL_UPDATE_EVENT, ENTITY_LOCAL_REMOVE_EVENT] as const;

/** 记下某个实体此后的本地事件，形如 `INSERT:<id>`。 */
const recordEvents = ({ rx }: Opened, entityName: string): string[] => {
  const seen: string[] = [];
  for (const type of LOCAL_EVENTS) {
    rx.addEventListener(type, event => {
      for (const { entity, type: operation, id } of event.entities) {
        if (entity === entityName) seen.push(`${operation}:${String(id)}`);
      }
    });
  }
  return seen;
};

afterEach(async () => {
  vi.restoreAllMocks();
  for (const connection of peeks.splice(0)) connection.close();
  const instances = opened.splice(0);
  for (const rx of instances) await rx.disconnectAll();
  for (const rx of instances) await ((await rx.getAdapter('pglite')) as AiaoRxAdapterPGlite).dropStorage();
});

describe('IndexedDB 存储：写入返回即已落盘', () => {
  it('save() 返回后立刻刷新，记变更日志与 log: false 的实体都还在', async () => {
    const db = await open();
    const connection = await peek(db);

    await draft(db.Logged, 'logged').save();
    const afterLogged = await freeze(connection);
    await draft(db.Unlogged, 'unlogged').save();
    const afterUnlogged = await freeze(connection);

    const loggedOnly = await reopen(db, afterLogged);
    expect(await titlesOf(loggedOnly, loggedOnly.Logged)).toEqual(['logged']);
    const both = await reopen(db, afterUnlogged);
    expect(await titlesOf(both, both.Unlogged)).toEqual(['unlogged']);
  });

  it('transaction() 返回后立刻刷新，事务里的写入都在', async () => {
    const db = await open();
    const connection = await peek(db);

    await db.adapter.transaction(async executor => {
      const repository = executor.getRepository(db.Unlogged);
      await repository.create(draft(db.Unlogged, 'first') as never);
      await repository.create(draft(db.Unlogged, 'second') as never);
    });
    const files = await freeze(connection);

    const reopened = await reopen(db, files);
    expect(await titlesOf(reopened, reopened.Unlogged)).toEqual(['first', 'second']);
  });

  // PGlite 的 syncToFs() 在已有落盘排队时提前返回：每次保存等到的必须是包含它自己那次提交的落盘
  it('并发保存夹着别的查询：每个 save() 返回时，它自己的写入已经落盘', async () => {
    const db = await open();
    const connection = await peek(db);
    const titles = ['a', 'b', 'c'];

    const frozen = await Promise.all(
      titles.map(async title => {
        const saving = draft(db.Unlogged, title).save();
        const noise = [db.adapter.internalQuery('SELECT 1'), db.adapter.query('SELECT 1')];
        await saving;
        const files = await freeze(connection);
        await Promise.all(noise);
        return files;
      })
    );

    for (const [index, files] of frozen.entries()) {
      const reopened = await reopen(db, files);
      expect(await titlesOf(reopened, reopened.Unlogged)).toContain(titles[index]);
    }
  });

  it('IndexedDB 还没写完时 save() 不返回', async () => {
    const db = await open();
    const release = holdWrites(await peek(db));

    const saving = draft(db.Unlogged, 'held').save();
    const outcome = await Promise.race([
      saving.then(() => 'returned'),
      new Promise<string>(resolve => setTimeout(() => resolve('waiting'), 1000))
    ]);
    release();
    await saving;

    expect(outcome).toBe('waiting');
  });

  it('读不多付一次落盘：只有提交过写入的事务才等', async () => {
    const db = await open();
    await draft(db.Unlogged, 'row').save();
    // 每次落盘都要遍历一遍 IndexedDB 里的文件清单，恰好开一个键游标
    const listings = vi.spyOn(IDBIndex.prototype, 'openKeyCursor');

    await titlesOf(db, db.Unlogged);
    const byRead = listings.mock.calls.length;
    await draft(db.Unlogged, 'another').save();
    const byWrite = listings.mock.calls.length - byRead;

    // PGlite 自己在 BEGIN 之后落盘一次；写入再加提交之后的这一次
    expect({ byRead, byWrite }).toEqual({ byRead: 1, byWrite: 2 });
  });
});

describe('IndexedDB 存储：落盘失败', () => {
  it('配额用满时 save() 报 DURABILITY_LOST；写入按已提交收尾，恢复之后一起落盘', async () => {
    const db = await open();
    const connection = await peek(db);
    const note = draft(db.Unlogged, 'lost');

    const quota = exhaustQuota(db);
    const error = await rejectionOf(note.save());
    quota.restore();

    expectDurabilityLost(error);
    // 事务已经提交在内存库里：按回滚收尾的话，再存一次就会撞主键
    expect(getEntityStatus(note as object)).toMatchObject({ local: true, modified: false });
    expect(await titlesOf(db, db.Unlogged)).toEqual(['lost']);

    const afterRead = await reopen(db, await freeze(connection));
    expect(await titlesOf(afterRead, afterRead.Unlogged)).toEqual(['lost']);
    await draft(db.Unlogged, 'later').save();
    const reopened = await reopen(db, await freeze(connection));
    expect(await titlesOf(reopened, reopened.Unlogged)).toEqual(['later', 'lost']);
  });

  it('配额一直没恢复：后面的读写都不执行、报 STORAGE_NOT_WRITABLE，恢复之后重做一次即可', async () => {
    const db = await open();
    const [first, second] = [draft(db.Unlogged, 'first'), draft(db.Unlogged, 'second')];

    const quota = exhaustQuota(db);
    expectDurabilityLost(await rejectionOf(first.save()));
    expectNotExecuted(await rejectionOf(second.save()));
    expectNotExecuted(await rejectionOf(titlesOf(db, db.Unlogged)));
    quota.restore();

    expect(getEntityStatus(second as object).local).toBe(false);
    expect(await titlesOf(db, db.Unlogged)).toEqual(['first']);
    await second.save();
    const reopened = await reopen(db, await freeze(await peek(db)));
    expect(await titlesOf(reopened, reopened.Unlogged)).toEqual(['first', 'second']);
  });

  it('删除已提交而落盘失败：照样通知订阅者', async () => {
    const db = await open();
    const [single, batch] = [draft(db.Unlogged, 'single'), draft(db.Unlogged, 'batch')];
    await single.save();
    await batch.save();
    const events = recordEvents(db, 'DurabilityNote');

    expectDurabilityLost(await writeWithoutQuota(db, () => single.remove()));
    expectDurabilityLost(await writeWithoutQuota(db, () => db.adapter.removeMany([batch as never])));

    expect(events).toEqual([`DELETE:${single.id}`, `DELETE:${batch.id}`]);
  });

  it('saveMany() 已提交而落盘失败：实体按已保存收尾', async () => {
    const db = await open();
    const note = draft(db.Unlogged, 'batch');

    expectDurabilityLost(await writeWithoutQuota(db, () => db.adapter.saveMany([note as never])));

    expect(getEntityStatus(note as object)).toMatchObject({ local: true, modified: false });
    // 按未保存收尾的话，这里会再插一次、撞主键
    note.title = 'renamed';
    await note.save();
    expect(await titlesOf(db, db.Unlogged)).toEqual(['renamed']);
  });

  it('QueryCache 回填与按 id 删除已提交而落盘失败：照样通知订阅者', async () => {
    const db = await open();
    const events = recordEvents(db, 'DurabilityNote');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const row = { id, title: 'remote', createdAt: now, updatedAt: now };

    expectDurabilityLost(
      await writeWithoutQuota(db, () => firstValueFrom(db.adapter.upsertMany('DurabilityNote', [row])))
    );
    expectDurabilityLost(
      await writeWithoutQuota(db, () => firstValueFrom(db.adapter.deleteByIds('DurabilityNote', [id])))
    );

    expect(events).toEqual([`INSERT:${id}`, `DELETE:${id}`]);
  });

  it('合并远端变更已提交而落盘失败：照样通知订阅者', async () => {
    const db = await open();
    const events = recordEvents(db, 'Todo');
    const id = crypto.randomUUID();
    const now = new Date();
    const patch = { id, title: 'pulled', completed: false, createdAt: now, updatedAt: now };
    const actions: SwitchVersionActions = {
      deletes: new Map(),
      inserts: new Map([[`public:Todo:${id}`, { patch, inversePatch: null }]]),
      updates: new Map()
    };

    expectDurabilityLost(await writeWithoutQuota(db, () => db.adapter.mergeChanges(actions, undefined, true)));

    expect(events).toEqual([`INSERT:${id}`]);
  });

  it('切分支已提交而落盘失败：原样报 DURABILITY_LOST，分支事件照派', async () => {
    const db = await open({ store: 'idb' }, async (_storage, rx) => void rx.use(aiaoRxPluginHistory));
    await db.rx.versionManager.createBranch('feature');
    const events = recordEvents(db, 'AiaoRxBranch');
    const actions: SwitchVersionActions = { deletes: new Map(), inserts: new Map(), updates: new Map() };

    const error = await writeWithoutQuota(db, () =>
      db.adapter.switchBranch({ branchId: 'feature', actions, prepare: SKIP_BRANCH_SWITCH_PREPARE })
    );

    expectDurabilityLost(error);
    // 建分支那条 INSERT 走 NOTIFY，可能这时才到
    expect(events).toEqual(expect.arrayContaining(['UPDATE:feature', 'UPDATE:main']));
  });

  it('versionManager 切分支已提交而落盘失败：派 COMMIT 不派 ROLLBACK，当前分支是新的', async () => {
    const db = await open({ store: 'idb' }, async (_storage, rx) => void rx.use(aiaoRxPluginHistory));
    await db.rx.versionManager.createBranch('feature');
    const seen: string[] = [];
    for (const type of [SWITCH_BRANCH_COMMIT, SWITCH_BRANCH_ROLLBACK] as const) {
      db.rx.addEventListener(type, event => seen.push(event.type));
    }

    expectDurabilityLost(await writeWithoutQuota(db, () => db.rx.versionManager.switchBranch('feature')));

    expect(seen).toEqual([SWITCH_BRANCH_COMMIT]);
    expect((await db.rx.versionManager.getCurrentBranch())?.id).toBe('feature');
  });

  it('撤销已提交而落盘失败：进重做栈，恢复之后能重做回来', async () => {
    const db = await open({ store: 'idb' }, async (_storage, rx) => void rx.use(aiaoRxPluginHistory));
    await draft(db.Logged, 'undone').save();
    const history = db.rx.versionManager.history();

    expectDurabilityLost(await writeWithoutQuota(db, () => history.undo()));
    expect(await titlesOf(db, db.Logged)).toEqual([]);

    await history.redo();
    expect(await titlesOf(db, db.Logged)).toEqual(['undone']);
  });
});

describe('relaxedDurability: true', () => {
  it('save() 不等落盘', async () => {
    // PGlite 在这个模式下新建库、关闭时，后台落盘会撞上正被删改的文件或已关的连接，抛未处理的错误：
    // 所以开在已经建好的库上，用完不断开、留给页面销毁
    const seed = await open();
    const files = await freeze(await peek(seed));
    const db = await reopen(seed, files, { store: 'idb', relaxedDurability: true });
    opened.splice(opened.indexOf(db.rx), 1);
    const release = holdWrites(await peek(db));

    await draft(db.Unlogged, 'relaxed').save();
    release();

    expect(await titlesOf(db, db.Unlogged)).toEqual(['relaxed']);
  });
});

describe('PGliteClient.flushCommits', () => {
  const clients: PGliteClient[] = [];

  afterEach(async () => {
    for (const client of clients.splice(0)) await client.disconnect();
  });

  const connect = async (options: PGliteClientOptions): Promise<PGliteClient> => {
    const client = new PGliteClient();
    await client.init(uniqueName(), options);
    clients.push(client);
    return client;
  };

  it('轮到落盘时别的事务已经中止、还没回滚：照样落盘，不把它的错误算到自己头上', async () => {
    const client = await connect({ store: 'idb' });
    await client.exec('CREATE TABLE flush_probe (id int)');

    await client.transaction(async tx => {
      await tx.query('INSERT INTO flush_probe VALUES (1)');
      await expect(tx.query('SELECT * FROM missing_table')).rejects.toThrow(/missing_table/);
      const listings = vi.spyOn(IDBIndex.prototype, 'openKeyCursor');
      await expect(client.flushCommits()).resolves.toBeUndefined();
      expect(listings).toHaveBeenCalledTimes(1);
    });
  });

  it('内存库上什么都不做', async () => {
    const client = await connect({ store: 'memory', relaxedDurability: false });
    await client.transaction(tx => tx.query('CREATE TABLE flush_memory (id int)'));
    const entries = [vi.spyOn(PGlite.prototype, 'runExclusive'), vi.spyOn(PGlite.prototype, 'syncToFs')];

    await expect(client.flushCommits()).resolves.toBeUndefined();

    for (const entry of entries) expect(entry).not.toHaveBeenCalled();
  });
});
