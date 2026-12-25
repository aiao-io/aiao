import {
  AiaoRx,
  AiaoRxBranch,
  Entity,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  EntityBase,
  EntityLocalCreatedEvent,
  EntityLocalRemovedEvent,
  EntityLocalUpdatedEvent,
  getEntityMetadata,
  getEntityStatus,
  PropertyType,
  RelationKind,
  SyncType,
  TRANSACTION_BEGIN,
  TRANSACTION_ROLLBACK,
  transitionMetadata,
  WorktreeTableSet,
  type AiaoRxMutationsMap,
  type EntityType,
  type EntityUpdateData,
  type SwitchVersionActions
} from '@aiao/rx';
import { EncryptedConfigurationError } from '@aiao/rx-adapter-encrypted';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSqliteBase, type SqliteBaseOptions, type SqliteClientLike } from '../AiaoRxAdapterSqliteBase.js';
import type { SqliteBackupStorage } from '../backup/sqlite-backup.interface.js';
import { AiaoRxAdapterDesktopError } from '../desktop/desktop-error.js';
import { AiaoRxQueryCacheRowContractError } from '../query-cache-row-contract.js';
import { SqliteRepository } from '../repository/SqliteRepository.js';
import { SQLiteChangeType } from '../sqlite-backend.interface.js';
import { PRELUDE_BUSY_BACKOFF_MS } from '../sqlite-busy.js';
import type { SqliteChangeEvent, SQLiteCompatibleType, SqliteSuccessResult } from '../sqlite-core.interface.js';
import { AiaoRxAdapterSqliteError } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import { Todo } from './fixtures/Todo.js';

@Entity({
  name: 'InvalidEncryptedPrimary',
  properties: [{ name: 'secretId', type: PropertyType.string, primary: true, encrypted: true }]
})
class InvalidEncryptedPrimary extends EntityBase {}

@Entity({
  name: 'SecretNote',
  properties: [{ name: 'secret', type: PropertyType.string, encrypted: true, nullable: true }]
})
class SecretNote extends EntityBase {}

@Entity({
  name: 'QcContractRecipe',
  tableName: 'recipes',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'tag', type: PropertyType.string, nullable: true }
  ]
})
class QcContractRecipe extends EntityBase {}

@Entity({ name: 'MissingRepoEntity', repository: 'MissingRepo', properties: [] })
class MissingRepoEntity extends EntityBase {}

@Entity({ name: 'CustomRepoEntity', repository: 'Custom', properties: [] })
class CustomRepoEntity extends EntityBase {}

class CustomRepository<T extends EntityType> extends SqliteRepository<T> {}

class CacheEntity {
  id = 'cache-entity';
}

class TestAdapter extends AiaoRxAdapterSqliteBase {
  readonly name = 'test-sqlite';
  createClientCalls = 0;

  constructor(
    rx: AiaoRx,
    private readonly clientFactory: () => SqliteClientLike | Promise<SqliteClientLike>
  ) {
    super(rx);
  }

  protected async createClient(): Promise<SqliteClientLike> {
    this.createClientCalls += 1;
    return await this.clientFactory();
  }
}

class OptionsTestAdapter extends AiaoRxAdapterSqliteBase {
  readonly name = 'test-sqlite-options';

  constructor(rx: AiaoRx, options?: SqliteBaseOptions) {
    super(rx, options);
  }

  protected async createClient(): Promise<SqliteClientLike> {
    throw new Error('OptionsTestAdapter.createClient must not be called');
  }
}

function createAiaoRxMock(entities: EntityType[] = []): AiaoRx {
  return {
    config: { entities, dbName: 'sqlite-core-base-mock' },
    context: {},
    connect: vi.fn().mockResolvedValue(undefined),
    dispatchEvent: vi.fn(),
    // 适配器的 tableSet 转读实例上挂的那一套（US-314 B1.4）；没换挂过就是主表集
    worktreeTableSet: WorktreeTableSet.MAIN,
    // getEntityType：QueryCache 写入口在写完之后要把行同步回 identity cache，
    // 需要从 entityName 反查实体类。替身默认查不到 → 写入口只落 SQL、不做缓存维护，
    // 正是这些用例断言的范围（缓存协同由 sqlite-wasm 的 AC#21 集成用例覆盖）。
    schemaManager: { getEntityTypeByTableName: vi.fn(), getEntityMetadata: vi.fn(), getEntityType: vi.fn() }
  } as unknown as AiaoRx;
}

/**
 * 事务日志序幕会读一次「当前分支」。
 *
 * @remarks
 * C2 起这次读经 `executor.getRepository(AiaoRxBranch)` 直发到事务连接（翻转前它靠
 * `#transaction_lock` 快路径直通）。替身 client 若对它返回空结果，`#run_transaction`
 * 会以「currentBranch is undefined」失败 —— 与被测行为无关，纯粹是替身没答话。
 */
// 只匹配序幕那次**读**。写宽了会连 switchBranch 合法的分支表 UPDATE 一起吞掉 ——
// 既让「事务中执行分支切换 SQL」断言不到目标，也让「失败时包装错误」因替身不再抛错而
// 以错误的理由通过。
const BRANCH_TABLE_PATTERN = /^SELECT [^;]*FROM "rx\$rx_branch"/;
const branchRow = (sql: string) => ({
  sql,
  rowsAffected: 0,
  elapsed: 0,
  results: [
    {
      columns: ['__rowid', 'id', 'activated', 'createdAt', 'updatedAt'],
      rows: [[1, 'main', 1, ISO_CREATED, ISO_UPDATED]]
    }
  ]
});

function createClient(overrides: Partial<SqliteClientLike> = {}): SqliteClientLike {
  const { execute: executeOverride, ...rest } = overrides;
  const fallback = async (sql: string, bindings?: unknown[]) =>
    executeOverride ?
      ((await (executeOverride as (s: string, b?: unknown[]) => unknown)(sql, bindings)) as SqliteSuccessResult)
    : ({ sql: '', results: [], rowsAffected: 0, elapsed: 0 } as SqliteSuccessResult);

  return {
    // 事务序幕的分支读**始终**由这里应答，即使用例覆盖了 execute：
    // 序幕不是这些用例的被测对象，让它落进各自的覆盖实现只会制造与主题无关的失败。
    // 所有调用（含序幕）仍记录在同一个 mock 上，用 transactionSqls() 过滤即可。
    execute: vi
      .fn()
      .mockImplementation(async (sql: string, bindings?: unknown[]) =>
        BRANCH_TABLE_PATTERN.test(String(sql)) ? branchRow(String(sql)) : fallback(String(sql), bindings)
      ),
    disconnect: vi.fn().mockResolvedValue(undefined),
    version: vi.fn().mockResolvedValue('3.0.0'),
    addEventListener: vi.fn(),
    ...rest
  };
}

const okResult = (
  sql: string,
  results: SqliteSuccessResult['results'] = [],
  rowsAffected = 0
): SqliteSuccessResult => ({
  sql,
  rowsAffected,
  elapsed: 0,
  results
});

const executedSqls = (client: SqliteClientLike): string[] =>
  vi.mocked(client.execute).mock.calls.map(([sql]) => String(sql));

/**
 * `readActiveBranchIdOrMain`（`createTables` 建表前、`migrateSystemSchema` 收尾时都要调用，
 * 用来决定新/重建触发器该烙哪条分支）探测分支表是否存在的那次探针查询。与
 * `BRANCH_TABLE_PATTERN` 同一类「序幕」：只是被测方法决定分支 id 的内部手段，不是它对外
 * 承诺的业务 SQL，不该被按下标断言的用例固定住。
 */
const BRANCH_TABLE_EXISTENCE_PROBE_PATTERN = /^SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = \?/;

/**
 * 去掉事务序幕里那次「读当前分支」的 SQL，以及 `readActiveBranchIdOrMain` 建表/迁移前那次
 * 「分支表是否存在」探针查询。
 *
 * @remarks
 * C2 起 `#run_transaction` 在 BEGIN 之前会先读一次当前分支（供 `generate_table_set_trigger_sql` 用），
 * 于是它排在 `executedSqls()` 的最前面；`createTables` 在 BEGIN 之后、真正的建表 SQL 之前，
 * 又会先经 `readActiveBranchIdOrMain` 探一次分支表是否存在（必要时再读一次活动分支）。
 * 断言 `sqls[0]` 是 BEGIN、`sqls[1]` 是业务 SQL 的用例本意是「事务的第一条 / 第二条语句」，
 * 不是「client 收到的第一条 / 第二条语句」—— 用这个过滤器表达该本意，避免把这些序幕与
 * 探针的调度细节固定在测试里。
 */
const transactionSqls = (client: SqliteClientLike): string[] =>
  executedSqls(client).filter(
    sql =>
      !BRANCH_TABLE_PATTERN.test(sql) &&
      !BRANCH_TABLE_EXISTENCE_PROBE_PATTERN.test(sql) &&
      sql !== 'PRAGMA defer_foreign_keys = ON;'
  );

const emptyMutations = (): AiaoRxMutationsMap => ({
  create: new Map(),
  update: new Map(),
  remove: new Map()
});

const ISO_CREATED = '2026-01-01T00:00:00.000Z';
const ISO_UPDATED = '2026-01-02T00:00:00.000Z';
const TODO_COLUMNS = ['__rowid', 'id', 'title', 'completed', 'createdAt', 'updatedAt'];

const createRealAiaoRx = (dbName: string): AiaoRx => {
  const rx = new AiaoRx({
    dbName,
    entities: [Todo],
    sync: { local: { adapter: 'noop' }, type: SyncType.None }
  });
  rx.schemaManager.init();
  rx.entityManager.init();
  vi.spyOn(rx, 'connect').mockResolvedValue(undefined as never);
  return rx;
};

describe('AiaoRxAdapterSqliteBase', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('在创建 SQLite client 前拒绝非法加密 schema', async () => {
    const adapter = new TestAdapter(createAiaoRxMock([InvalidEncryptedPrimary]), () => createClient());

    await expect(adapter.connect()).rejects.toMatchObject({ code: 'encrypted_pk_forbidden' });
    expect(adapter.createClientCalls).toBe(0);
  });

  it('connect 时应该只注册一次变更监听器', async () => {
    const client = createClient();
    const adapter = new TestAdapter(createAiaoRxMock(), () => client);

    await adapter.connect();
    await adapter.connect();

    expect(adapter.createClientCalls).toBe(1);
    expect(client.addEventListener).toHaveBeenCalledTimes(3);
    expect(client.addEventListener).toHaveBeenNthCalledWith(
      1,
      SQLiteChangeType.SQLITE_INSERT,
      expect.any(Function),
      expect.any(String)
    );
    expect(client.addEventListener).toHaveBeenNthCalledWith(
      2,
      SQLiteChangeType.SQLITE_UPDATE,
      expect.any(Function),
      expect.any(String)
    );
    expect(client.addEventListener).toHaveBeenNthCalledWith(
      3,
      SQLiteChangeType.SQLITE_DELETE,
      expect.any(Function),
      expect.any(String)
    );
  });

  it('监听器注册失败时应该抛错并清理失败 client', async () => {
    const disconnectSpy = vi.fn().mockResolvedValue(undefined);
    const adapter = new TestAdapter(createAiaoRxMock(), () =>
      createClient({
        addEventListener: vi.fn(() => {
          throw new Error('boom');
        }),
        disconnect: disconnectSpy
      })
    );

    await expect(adapter.connect()).rejects.toThrow(AiaoRxAdapterSqliteError);
    await expect(adapter.connect()).rejects.toThrow('Failed to register SQLite change listeners');

    expect(adapter.createClientCalls).toBe(2);
    expect(disconnectSpy).toHaveBeenCalledTimes(2);
  });

  it('事务在 BEGIN 前失败时应该释放锁并派发回滚事件', async () => {
    const rx = createAiaoRxMock();
    // C2：序幕的分支读经 executor 直发 SQL（不再是 versionManager.getCurrentBranch），
    // 因此「读不到分支」要由替身 client 返回空结果来制造
    // 这里必须手工构造 client：createClient() 会**始终**应答分支查询（见其注释），
    // 而本用例的被测点正是「读不到分支时序幕失败」
    let branchRows = false;
    const client: SqliteClientLike = {
      execute: vi
        .fn()
        .mockImplementation(async (sql: string) =>
          BRANCH_TABLE_PATTERN.test(String(sql)) && branchRows ?
            branchRow(String(sql))
          : { sql: '', results: [], rowsAffected: 0, elapsed: 0 }
        ),
      disconnect: vi.fn().mockResolvedValue(undefined),
      version: vi.fn().mockResolvedValue('3.0.0'),
      addEventListener: vi.fn()
    };
    const adapter = new TestAdapter(rx, () => client);

    await expect(adapter.transaction(async () => undefined)).rejects.toThrow('currentBranch is undefined');

    expect(rx.dispatchEvent).toHaveBeenNthCalledWith(1, expect.objectContaining({ type: 'TRANSACTION_BEGIN' }));
    expect(rx.dispatchEvent).toHaveBeenNthCalledWith(2, expect.objectContaining({ type: 'TRANSACTION_ROLLBACK' }));

    branchRows = true;

    await expect(adapter.transaction(async () => 'ok')).resolves.toBe('ok');
  });

  describe('连接与生命周期', () => {
    it('createClient 自身抛错时保留原始错误并允许重试', async () => {
      let attempt = 0;
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => {
        attempt += 1;
        if (attempt === 1) throw new Error('client boom');
        return client;
      });

      await expect(adapter.connect()).rejects.toThrow('client boom');
      await expect(adapter.connect()).resolves.toBe(adapter);
      expect(adapter.createClientCalls).toBe(2);
    });

    it('version 委托底层 client.version', async () => {
      const client = createClient({ version: vi.fn().mockResolvedValue('3.45.0') });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.version()).resolves.toBe('3.45.0');
      expect(client.version).toHaveBeenCalledTimes(1);
    });

    it('disconnect 断开缓存 client 并拒绝后续 query/rawQuery/transaction', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await adapter.connect();
      await adapter.disconnect();

      expect(client.disconnect).toHaveBeenCalledTimes(1);
      await expect(adapter.query('SELECT 1')).rejects.toThrow('Adapter is disconnected');
      await expect(adapter.rawQuery('SELECT 1')).rejects.toThrow('Adapter is disconnected');
      await expect(adapter.transaction(async () => 0)).rejects.toThrow('Adapter is disconnected');
    });

    it('disconnect 等待尚未进入 client 队列的变更查询完成', async () => {
      let releaseConnect!: () => void;
      const connect = new Promise<void>(resolve => {
        releaseConnect = resolve;
      });
      const rx = createRealAiaoRx('sqlite-core-base-change-disconnect-race');
      vi.mocked(rx.connect).mockReturnValue(connect as never);

      let changeListener: ((event: SqliteChangeEvent) => void) | undefined;
      const client = createClient({
        addEventListener: vi.fn((_type: SQLiteChangeType, listener: (event: SqliteChangeEvent) => void) => {
          changeListener = listener;
        })
      });
      const adapter = new TestAdapter(rx, () => client);
      await adapter.connect();

      changeListener?.({
        type: SQLiteChangeType.SQLITE_INSERT,
        dbName: 'test-db',
        tableName: 'public$todos',
        rowIds: [1n],
        recordAt: new Date()
      });

      const disconnect = adapter.disconnect();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(client.disconnect).not.toHaveBeenCalled();

      releaseConnect();
      await disconnect;
      expect(client.disconnect).toHaveBeenCalledTimes(1);
    });

    // SQLC-020：client.disconnect() 抛错时，其后的 #cached_client/#client_promise 复位
    // 全部被跳过 —— 重连会复用那个已经（可能部分）拆掉的死实例。
    it('client.disconnect() 抛错也必须清掉缓存，重连要建新实例', async () => {
      const boom = createClient();
      boom.disconnect = vi.fn().mockRejectedValue(new Error('client disconnect failed'));
      const fresh = createClient();
      let attempt = 0;
      const adapter = new TestAdapter(createAiaoRxMock(), () => {
        attempt += 1;
        return attempt === 1 ? boom : fresh;
      });

      await adapter.connect();
      await expect(adapter.disconnect()).rejects.toThrow('client disconnect failed');

      // 重连必须走工厂重建，而不是复用那个已失败的实例
      await adapter.internalQuery('SELECT 1');
      expect(adapter.createClientCalls).toBe(2);
      expect(fresh.execute).toHaveBeenCalled();
    });

    it('未创建过 client 时 disconnect 为空操作', async () => {
      const adapter = new TestAdapter(createAiaoRxMock(), () => createClient());

      await expect(adapter.disconnect()).resolves.toBeUndefined();
      expect(adapter.createClientCalls).toBe(0);
    });

    it('断开后 internalQuery 重建 client 但不再注册监听器', async () => {
      const first = createClient();
      const second = createClient();
      let attempt = 0;
      const adapter = new TestAdapter(createAiaoRxMock(), () => {
        attempt += 1;
        return attempt === 1 ? first : second;
      });

      await adapter.connect();
      await adapter.disconnect();
      await adapter.internalQuery('SELECT 1');

      expect(adapter.createClientCalls).toBe(2);
      expect(second.execute).toHaveBeenCalledWith('SELECT 1', undefined);
      // 断开状态下创建的 client 不注册变更监听器
      expect(second.addEventListener).not.toHaveBeenCalled();
    });
  });

  // AiaoRx.connect() 的顺序是：adapter.connect() → 建表/系统迁移/水位线。就绪门若只看
  // 「适配器自己连上了没」，那么这两步之间到达的**外部**写会立刻入队执行，打在还没建出来的表上
  // （实测症状：`no such table: public$xxx`，e2e 里表现为偶发的写失败弹窗）。
  describe('开库撞上别的连接占着的锁（US-249）', () => {
    /** 持久化存储的适配器：连接时要先读恢复标记。 */
    class PersistentAdapter extends TestAdapter {
      protected override backupStorage(): SqliteBackupStorage {
        return this.persistentBackupStorage('test');
      }
    }

    /** 目录查询前 `failures` 次报错的客户端，之后交回一行都没有的结果集。 */
    const createBusyClient = (failures: number, error: Error = new Error('database is locked')) => {
      let remaining = failures;
      return createClient({
        execute: vi.fn(async (sql: string) => {
          if (/sqlite_(master|schema)/.test(sql) && remaining-- > 0) throw error;
          return okResult(sql, [{ columns: ['1'], rows: [] }]);
        })
      });
    };

    const catalogReads = (client: SqliteClientLike) =>
      executedSqls(client).filter(sql => /sqlite_(master|schema)/.test(sql));

    it('连接时读恢复标记撞锁：在同一条连接上退避重读，不重建客户端', async () => {
      const client = createBusyClient(2);
      const adapter = new PersistentAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.connect()).resolves.toBe(adapter);

      expect(catalogReads(client)).toHaveLength(3);
      expect(adapter.createClientCalls).toBe(1);
      expect(client.disconnect).not.toHaveBeenCalled();
      await adapter.disconnect();
    });

    it('读恢复标记一直撞锁：退避用尽后照原来的错误失败，关掉客户端，下一次连接从头再来', async () => {
      const lockFailure = new Error('database is locked');
      const busy = createBusyClient(Infinity, lockFailure);
      const clients = [busy, createBusyClient(0)];
      const adapter = new PersistentAdapter(createAiaoRxMock(), () => clients.shift()!);

      const error = await adapter.connect().catch((cause: unknown) => cause);

      expect(error).toMatchObject({ code: 'io_error', cause: lockFailure });
      expect(catalogReads(busy)).toHaveLength(PRELUDE_BUSY_BACKOFF_MS.length + 1);
      expect(busy.disconnect).toHaveBeenCalledTimes(1);
      await expect(adapter.connect()).resolves.toBe(adapter);
      await adapter.disconnect();
    }, 20_000);

    it('问表在不在撞锁：退避后重问；一直撞锁时用尽退避，原错误照抛', async () => {
      const recovering = createBusyClient(1);
      await expect(new TestAdapter(createAiaoRxMock(), () => recovering).isTableExisted(Todo)).resolves.toBe(false);
      expect(catalogReads(recovering)).toHaveLength(2);

      const lockFailure = new Error('database is locked');
      const busy = createBusyClient(Infinity, lockFailure);
      await expect(new TestAdapter(createAiaoRxMock(), () => busy).isTableExisted(Todo)).rejects.toBe(lockFailure);
      expect(catalogReads(busy)).toHaveLength(PRELUDE_BUSY_BACKOFF_MS.length + 1);
    }, 20_000);

    it('报的不是忙：不重试，原错误照抛', async () => {
      const failure = new Error('disk I/O error');
      const client = createBusyClient(1, failure);

      await expect(new TestAdapter(createAiaoRxMock(), () => client).isTableExisted(Todo)).rejects.toBe(failure);
      expect(catalogReads(client)).toHaveLength(1);
    });

    it('开库之外的事务外读不退避：撞锁当场失败', async () => {
      const lockFailure = new Error('database is locked');
      const client = createBusyClient(1, lockFailure);
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.internalQuery('SELECT * FROM sqlite_master')).rejects.toBe(lockFailure);
      expect(catalogReads(client)).toHaveLength(1);
    });
  });

  describe('就绪门：AiaoRX 引导窗口', () => {
    it('适配器已连上但 AiaoRX 建表未完成时，外部写必须等引导结束再入队', async () => {
      let finishBootstrap!: () => void;
      const bootstrap = new Promise<void>(resolve => {
        finishBootstrap = resolve;
      });
      const rx = createAiaoRxMock();
      vi.mocked(rx.connect).mockReturnValue(bootstrap as never);
      const client = createClient();
      const adapter = new TestAdapter(rx, () => client);

      // 这一步等价于 AiaoRx.connect() 里的 `await adapter.connect()` 刚返回的瞬间
      await adapter.connect();
      vi.mocked(client.execute).mockClear();

      const write = adapter.transaction(async tx => tx.execute('INSERT INTO "public$todo" ("id") VALUES (1)'), false);
      // 给足微任务轮次：真出问题时这里已经把 BEGIN/INSERT 发给 client 了
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(executedSqls(client)).toEqual([]);

      finishBootstrap();
      await write;

      expect(executedSqls(client).some(sql => sql.includes('INSERT INTO "public$todo"'))).toBe(true);
    });

    it('引导期事务跳过就绪门，不等 AiaoRx.connect() 自己', async () => {
      const rx = createAiaoRxMock();
      // AiaoRx.connect() 尚未 settle —— 引导期调用若也去等它，就是等自己
      vi.mocked(rx.connect).mockReturnValue(new Promise<never>(() => undefined) as never);
      const client = createClient();
      const adapter = new TestAdapter(rx, () => client);

      await adapter.connect();

      await expect(adapter.bootstrapTransaction(async tx => tx.execute('SELECT 1'), false)).resolves.toBeDefined();
    });

    it('connect 未完成时 rawQuery 不得再等 AiaoRx.connect()（插件 install 窗口）', async () => {
      const rx = createAiaoRxMock();
      vi.mocked(rx.connect).mockReturnValue(new Promise<never>(() => undefined) as never);
      const client = createClient();
      const adapter = new TestAdapter(rx, () => client);

      await adapter.connect();

      await expect(adapter.rawQuery('SELECT 1')).resolves.toEqual({
        rowsAffected: 0,
        rows: [],
        columns: []
      });
    });
  });

  describe('仓库注册与获取', () => {
    it('getRepository 未知 repository 时抛错', () => {
      const adapter = new TestAdapter(createAiaoRxMock(), () => createClient());

      expect(() => adapter.getRepository(MissingRepoEntity)).toThrow(AiaoRxAdapterSqliteError);
      expect(() => adapter.getRepository(MissingRepoEntity)).toThrow(`Repository 'MissingRepo' not found`);
    });

    it('getRepository 缓存并复用同一实例', () => {
      const adapter = new TestAdapter(createAiaoRxMock(), () => createClient());

      const first = adapter.getRepository(AiaoRxBranch);
      const second = adapter.getRepository(AiaoRxBranch);

      expect(first).toBeInstanceOf(SqliteRepository);
      expect(second).toBe(first);
    });

    it('构造函数可注册自定义 repositories', () => {
      const repositories = { Custom: CustomRepository } as unknown as NonNullable<SqliteBaseOptions['repositories']>;
      const adapter = new OptionsTestAdapter(createAiaoRxMock(), { repositories });

      expect(adapter.getRepository(CustomRepoEntity)).toBeInstanceOf(CustomRepository);
    });
  });

  describe('表与序列', () => {
    it('isTableExisted 依据查询行数判断表是否存在', async () => {
      const client = createClient({
        execute: vi
          .fn()
          .mockResolvedValueOnce(okResult('SELECT', [{ columns: ['name'], rows: [['public$todos']] }]))
          .mockResolvedValueOnce(okResult('SELECT', []))
      });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.isTableExisted(Todo)).resolves.toBe(true);
      await expect(adapter.isTableExisted(Todo)).resolves.toBe(false);
      expect(client.execute).toHaveBeenCalledWith(expect.stringContaining('sqlite_master'), ['public$todos']);
    });

    it('createTables 在单一事务中执行建表与 trigger SQL', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.createTables([Todo])).resolves.toBe(true);

      const sqls = transactionSqls(client);
      expect(sqls[0]).toContain('BEGIN');
      expect(sqls[1]).toContain('CREATE TABLE');
      expect(sqls[1]).toContain('"public$todos"');
      expect(sqls[1]).toContain('CREATE TRIGGER');
      expect(sqls.at(-1)).toContain('COMMIT');
    });

    it('getAiaoRxChangeSequence 读取序列值，空结果回退为 0', async () => {
      const client = createClient({
        execute: vi
          .fn()
          .mockResolvedValueOnce(okResult('SELECT', [{ columns: ['seq'], rows: [[42]] }]))
          .mockResolvedValueOnce(okResult('SELECT', []))
      });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.getAiaoRxChangeSequence()).resolves.toBe(42);
      await expect(adapter.getAiaoRxChangeSequence()).resolves.toBe(0);
      expect(client.execute).toHaveBeenCalledWith(expect.stringContaining('sqlite_sequence'), ['rx$rx_change']);
    });

    it('setAiaoRxChangeSequence 依序执行 DELETE 与 INSERT', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await adapter.setAiaoRxChangeSequence(42);

      expect(client.execute).toHaveBeenNthCalledWith(1, 'BEGIN;');
      expect(client.execute).toHaveBeenNthCalledWith(2, 'PRAGMA defer_foreign_keys = ON;');
      expect(client.execute).toHaveBeenNthCalledWith(3, 'DELETE FROM sqlite_sequence WHERE name = ?', ['rx$rx_change']);
      expect(client.execute).toHaveBeenNthCalledWith(4, 'INSERT INTO sqlite_sequence(name, seq) VALUES(?, ?)', [
        'rx$rx_change',
        42
      ]);
      expect(client.execute).toHaveBeenNthCalledWith(5, 'COMMIT;');
    });
  });

  describe('rowid 实体缓存', () => {
    it('缓存的增删查与全量清理', () => {
      const adapter = new TestAdapter(createAiaoRxMock(), () => createClient());
      const cacheEntityType = CacheEntity as unknown as EntityType;
      const entity = new CacheEntity() as unknown as InstanceType<EntityType>;
      const uncached = new CacheEntity() as unknown as InstanceType<EntityType>;

      adapter.cacheRowIdEntity(1n, entity);
      expect(adapter.getEntityByRowId(1n, cacheEntityType)).toBe(entity);
      expect(adapter.getRowIdByEntity(entity)).toBe(1n);
      expect(adapter.getEntityByRowId(2n, cacheEntityType)).toBeUndefined();

      // 未缓存实体删除为空操作
      adapter.removeCacheEntity(uncached);
      expect(adapter.getEntityByRowId(1n, cacheEntityType)).toBe(entity);

      adapter.removeCacheEntity(entity);
      expect(adapter.getEntityByRowId(1n, cacheEntityType)).toBeUndefined();
      expect(adapter.getRowIdByEntity(entity)).toBeUndefined();

      adapter.cacheRowIdEntity(3n, entity);
      adapter.cleanAllCache();
      expect(adapter.getEntityByRowId(3n, cacheEntityType)).toBeUndefined();
      expect(adapter.getRowIdByEntity(entity)).toBeUndefined();
    });
  });

  describe('query 与 rawQuery', () => {
    it('query 经队列执行并透传 bindings', async () => {
      const client = createClient({
        execute: vi.fn().mockResolvedValue(okResult('SELECT ?', [{ columns: ['a'], rows: [[1]] }]))
      });
      const rx = createAiaoRxMock();
      const adapter = new TestAdapter(rx, () => client);

      const result = await adapter.query('SELECT ?', [1]);

      expect(client.execute).toHaveBeenCalledWith('SELECT ?', [1]);
      expect(rx.connect).toHaveBeenCalledWith('test-sqlite');
      expect(result.results[0].rows).toEqual([[1]]);
    });

    it('rawQuery 提取 rows/columns，空结果回退为空数组', async () => {
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          if (sql === 'SELECT 1') {
            return okResult(sql, [{ columns: ['a'], rows: [[1]] }], 3);
          }
          if (sql === 'SELECT 2') {
            return okResult(sql, []);
          }
          return okResult(sql);
        })
      });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.rawQuery('SELECT 1')).resolves.toEqual({
        rowsAffected: 3,
        rows: [[1]],
        columns: ['a']
      });
      await expect(adapter.rawQuery('SELECT 2')).resolves.toEqual({ rowsAffected: 0, rows: [], columns: [] });
    });

    it('internalQuery 直接执行 SQL 不触发 rx.connect', async () => {
      const client = createClient();
      const rx = createAiaoRxMock();
      const adapter = new TestAdapter(rx, () => client);

      await adapter.internalQuery('PRAGMA user_version', [1]);

      expect(client.execute).toHaveBeenCalledWith('PRAGMA user_version', [1]);
      expect(rx.connect).not.toHaveBeenCalled();
    });
  });

  describe('transaction', () => {
    it('成功提交时按序执行 BEGIN/COMMIT 并派发事件', async () => {
      const client = createClient();
      const rx = createAiaoRxMock();
      const adapter = new TestAdapter(rx, () => client);

      const result = await adapter.transaction(async tx => {
        // 回调收到的是本次事务的 executor，不再是裸 client（C2：持有 executor 才算在本事务内）。
        // 断言它的**事务身份**与透传能力，而不是对象同一性。
        expect(tx.state).toBe('active');
        expect(typeof tx.id).toBe('string');
        await tx.execute('SELECT executor-passthrough');
        expect(client.execute).toHaveBeenCalledWith('SELECT executor-passthrough', undefined);
        return 42;
      });

      expect(result).toBe(42);
      const sqls = transactionSqls(client);
      expect(sqls[0]).toContain('BEGIN;');
      expect(executedSqls(client)).toContain('PRAGMA defer_foreign_keys = ON;');
      expect(sqls.at(-1)).toContain('COMMIT;');
      expect(rx.dispatchEvent).toHaveBeenNthCalledWith(1, expect.objectContaining({ type: 'TRANSACTION_BEGIN' }));
      expect(rx.dispatchEvent).toHaveBeenNthCalledWith(2, expect.objectContaining({ type: 'TRANSACTION_COMMIT' }));
    });

    /**
     * RXD-062：事务事件必须带本次事务的身份。
     *
     * 此前派发的是三个模块级单例事件（`new TransactionBeginEvent()` 等），AiaoRx 侧只能靠
     * 一个全实例的深度计数认亲——两个适配器并发 BEGIN 会被当成 savepoint 嵌套，其中一个
     * ROLLBACK 就清空了另一个的挂起事件队列。身份是把这条链接上的那一环。
     */
    it('事务事件带唯一身份，且同一事务的 BEGIN/COMMIT 用同一个', async () => {
      const rx = createAiaoRxMock();
      const adapter = new TestAdapter(rx, () => createClient());

      await adapter.transaction(async () => 'first');
      await adapter.transaction(async () => 'second');

      const ids = vi
        .mocked(rx.dispatchEvent)
        .mock.calls.map(([event]) => event as { type: string; transactionId?: string });

      const [begin1, commit1, begin2, commit2] = ids;
      expect([begin1.type, commit1.type, begin2.type, commit2.type]).toEqual([
        'TRANSACTION_BEGIN',
        'TRANSACTION_COMMIT',
        'TRANSACTION_BEGIN',
        'TRANSACTION_COMMIT'
      ]);
      expect(begin1.transactionId).toEqual(expect.any(String));
      // 同一次事务的开始与提交必须同身份，否则 AiaoRx 侧找不到要排空的那个队列
      expect(commit1.transactionId).toBe(begin1.transactionId);
      expect(commit2.transactionId).toBe(begin2.transactionId);
      // 不同事务必须是不同身份，否则并发时又会被并成一个上下文
      expect(begin2.transactionId).not.toBe(begin1.transactionId);
    });

    it('回滚事件沿用本次事务的身份', async () => {
      const rx = createAiaoRxMock();
      const adapter = new TestAdapter(rx, () => createClient());

      await expect(
        adapter.transaction(async () => {
          throw new Error('boom');
        })
      ).rejects.toThrow('boom');

      const events = vi
        .mocked(rx.dispatchEvent)
        .mock.calls.map(([event]) => event as { type: string; transactionId?: string });
      const begin = events.find(event => event.type === 'TRANSACTION_BEGIN');
      const rollback = events.find(event => event.type === 'TRANSACTION_ROLLBACK');

      expect(begin?.transactionId).toEqual(expect.any(String));
      expect(rollback?.transactionId).toBe(begin?.transactionId);
    });

    it('transactionLog=false 时跳过事务日志切换', async () => {
      const client = createClient();
      const rx = createAiaoRxMock();
      const adapter = new TestAdapter(rx, () => client);

      await expect(adapter.transaction(async () => 'no-log', false)).resolves.toBe('no-log');
      // 「没读分支」这件事只能看 SQL：C2 起序幕的分支读经 executor 直发
      // （`versionManager.getCurrentBranch` 已不在这条路上，对它下断言等于什么都没验）。
      expect(executedSqls(client).filter(sql => BRANCH_TABLE_PATTERN.test(sql))).toHaveLength(0);
      const sqls = transactionSqls(client);
      expect(sqls).toHaveLength(2);
      expect(sqls[0]).toContain('BEGIN;');
      expect(executedSqls(client)).toContain('PRAGMA defer_foreign_keys = ON;');
      expect(sqls[1]).toContain('COMMIT;');
    });

    it('BEGIN 被另一个 writer 拒绝时不回滚未开启的事务、不关闭连接，退避后重开事务', async () => {
      let rejectBegin = true;
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          if (sql.startsWith('BEGIN') && rejectBegin) {
            rejectBegin = false;
            throw new Error('database is locked');
          }
          if (sql === 'ROLLBACK') throw new Error('cannot rollback - no transaction is active');
          return okResult(sql);
        })
      });
      const callback = vi.fn(async () => 'done');
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.transaction(callback, false)).resolves.toBe('done');

      expect(callback).toHaveBeenCalledTimes(1);
      expect(executedSqls(client)).not.toContain('ROLLBACK');
      expect(executedSqls(client).filter(sql => sql.startsWith('BEGIN'))).toHaveLength(2);
      expect(client.disconnect).not.toHaveBeenCalled();
      await expect(adapter.query('SELECT after rejected BEGIN')).resolves.toMatchObject({
        sql: 'SELECT after rejected BEGIN'
      });
    });

    it('BEGIN 一直被另一个 writer 拒绝：有限次重开之后照原错误失败，不回滚未开启的事务，也不关闭连接', async () => {
      const lockFailure = new Error('database is locked');
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          if (sql.startsWith('BEGIN')) throw lockFailure;
          if (sql === 'ROLLBACK') throw new Error('cannot rollback - no transaction is active');
          return okResult(sql);
        })
      });
      const callback = vi.fn(async () => 'unreachable');
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);
      const logging = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const error = await adapter.transaction(callback, false).catch((cause: unknown) => cause);
      logging.mockRestore();

      expect(error).toBe(lockFailure);
      expect(callback).not.toHaveBeenCalled();
      expect(executedSqls(client)).not.toContain('ROLLBACK');
      expect(client.disconnect).not.toHaveBeenCalled();
      await expect(adapter.query('SELECT after rejected BEGIN')).resolves.toMatchObject({
        sql: 'SELECT after rejected BEGIN'
      });
    }, 20_000);

    describe('桌面宿主自己已经等过锁', () => {
      /** 宿主等锁的上限，Electron 与 Tauri 都是 5 秒 */
      const HOST_WAIT_MS = 5_000;
      const hostBusy = () => new AiaoRxAdapterDesktopError('database_busy', 'database is locked');

      beforeEach(() => {
        vi.useFakeTimers();
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      /** `matches` 的语句每次都等满上限再报忙；`failRollback` 时回滚也失败。 */
      const createHostClient = (matches: (sql: string) => boolean, failRollback = false) =>
        createClient({
          execute: vi.fn(async (sql: string) => {
            if (failRollback && sql === 'ROLLBACK') throw new Error('disk I/O error');
            if (!matches(sql)) return okResult(sql);
            await new Promise(resolve => setTimeout(resolve, HOST_WAIT_MS));
            throw hostBusy();
          })
        });

      /** 跑一笔写事务到有结果为止，交回错误与用掉的毫秒数 */
      const runToFailure = async (adapter: TestAdapter, callback: () => Promise<unknown>) => {
        const startedAt = performance.now();
        const settled = adapter.transaction(callback, false).catch((cause: unknown) => cause);
        await vi.runAllTimersAsync();
        return { error: await settled, elapsed: performance.now() - startedAt };
      };

      it('BEGIN 每次都等满再报忙：5 秒报 database_busy，事务体没跑，连接照常可用', async () => {
        const client = createHostClient(sql => sql.startsWith('BEGIN'));
        const callback = vi.fn(async () => 'unreachable');
        const adapter = new TestAdapter(createAiaoRxMock(), () => client);

        const { error, elapsed } = await runToFailure(adapter, callback);

        expect(error).toMatchObject({ name: 'AiaoRxAdapterDesktopError', code: 'database_busy' });
        expect(elapsed).toBe(HOST_WAIT_MS);
        expect(callback).not.toHaveBeenCalled();
        expect(executedSqls(client)).not.toContain('ROLLBACK');
        expect(client.disconnect).not.toHaveBeenCalled();
      });

      it('COMMIT 每次都等满再报忙：5 秒报 database_busy，事务仍开着、回滚成功之后才算没写进去', async () => {
        const client = createHostClient(sql => sql === 'COMMIT;');
        const adapter = new TestAdapter(createAiaoRxMock(), () => client);

        const { error, elapsed } = await runToFailure(adapter, async () => 'unreachable');

        expect(error).toMatchObject({ code: 'database_busy' });
        expect(elapsed).toBe(HOST_WAIT_MS);
        expect(executedSqls(client).slice(-2)).toEqual(['COMMIT;', 'ROLLBACK']);
        expect(client.disconnect).not.toHaveBeenCalled();
      });

      it('COMMIT 到时限、回滚也失败：关掉这条连接，开着的事务不留给下一笔', async () => {
        const client = createHostClient(sql => sql === 'COMMIT;', true);
        const adapter = new TestAdapter(createAiaoRxMock(), () => client);
        const logging = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        await runToFailure(adapter, async () => 'unreachable');
        logging.mockRestore();

        expect(client.disconnect).toHaveBeenCalledTimes(1);
      });

      it('COMMIT 撞忙后重发，宿主没了答复：提交结果不明，照原错误抛，不报成忙', async () => {
        const lost = new AiaoRxAdapterDesktopError('host_unavailable', 'the host went away');
        let commits = 0;
        const client = createClient({
          execute: vi.fn(async (sql: string) => {
            if (sql !== 'COMMIT;') return okResult(sql);
            throw ++commits === 1 ? hostBusy() : lost;
          })
        });
        const adapter = new TestAdapter(createAiaoRxMock(), () => client);

        const { error } = await runToFailure(adapter, async () => 'unknown');

        expect(error).toBe(lost);
        expect(commits).toBe(2);
      });
    });

    describe('COMMIT 撞上写锁（US-249）', () => {
      /** 序幕与提交退避用尽时交回类型化忙错误的适配器，同 sqlite-wasm 主线程 IndexedDB 的做法。 */
      class BusyErrorAdapter extends TestAdapter {
        protected override transactionBusyError(error: unknown): unknown {
          return new AiaoRxAdapterSqliteError('等待写锁超时', { cause: error, code: 'lock_timeout' });
        }
      }

      const commits = (client: SqliteClientLike) =>
        executedSqls(client).filter(sql => sql.trimEnd().endsWith('COMMIT;'));
      const triggerRebuilds = (client: SqliteClientLike) =>
        executedSqls(client).filter(sql => sql.includes('CREATE TRIGGER'));

      it('第一次 COMMIT 报 database is locked：事务仍开着，退避后只重发 COMMIT，不回滚、不重跑事务体', async () => {
        let rejectCommit = true;
        const client = createClient({
          execute: vi.fn(async (sql: string) => {
            if (sql.trimEnd().endsWith('COMMIT;') && rejectCommit) {
              rejectCommit = false;
              throw new Error('database is locked');
            }
            return okResult(sql);
          })
        });
        const callback = vi.fn(async () => 'done');
        const rx = createAiaoRxMock([Todo]);
        const adapter = new BusyErrorAdapter(rx, () => client);

        await expect(adapter.transaction(callback)).resolves.toBe('done');

        expect(callback).toHaveBeenCalledTimes(1);
        expect(executedSqls(client)).not.toContain('ROLLBACK');
        expect(commits(client)).toEqual(['COMMIT;', 'COMMIT;']);
        // 收尾那次装回触发器只跑一次：开头一次、收尾一次，重发的只有 COMMIT
        expect(triggerRebuilds(client)).toHaveLength(2);
        expect(rx.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'TRANSACTION_COMMIT' }));
        expect(rx.dispatchEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'TRANSACTION_ROLLBACK' }));
      });

      it('COMMIT 一直报 database is locked：退避用尽交回类型化忙错误并回滚，连接照常可用', async () => {
        const client = createClient({
          execute: vi.fn(async (sql: string) => {
            if (sql.trimEnd().endsWith('COMMIT;')) throw new Error('database is locked');
            return okResult(sql);
          })
        });
        const callback = vi.fn(async () => 'unreachable');
        const adapter = new BusyErrorAdapter(createAiaoRxMock(), () => client);

        const error = await adapter.transaction(callback, false).catch((cause: unknown) => cause);

        expect(error).toBeInstanceOf(AiaoRxAdapterSqliteError);
        expect(error).toMatchObject({ code: 'lock_timeout' });
        expect(callback).toHaveBeenCalledTimes(1);
        expect(commits(client)).toHaveLength(PRELUDE_BUSY_BACKOFF_MS.length + 1);
        expect(executedSqls(client).filter(sql => sql === 'ROLLBACK')).toHaveLength(1);
        expect(client.disconnect).not.toHaveBeenCalled();
        await expect(adapter.query('SELECT after busy COMMIT')).resolves.toMatchObject({
          sql: 'SELECT after busy COMMIT'
        });
      }, 20_000);

      it('收尾装回触发器时报 database is locked：不接着发 COMMIT，照原错误回滚', async () => {
        const lockFailure = new Error('database is locked');
        let rebuildCount = 0;
        const client = createClient({
          execute: vi.fn(async (sql: string) => {
            // 第一次装触发器是序幕（开头），第二次是收尾
            if (sql.includes('CREATE TRIGGER') && ++rebuildCount === 2) throw lockFailure;
            return okResult(sql);
          })
        });
        const callback = vi.fn(async () => 'unreachable');
        const adapter = new BusyErrorAdapter(createAiaoRxMock([Todo]), () => client);

        const error = await adapter.transaction(callback).catch((cause: unknown) => cause);

        expect(error).toBe(lockFailure);
        expect(callback).toHaveBeenCalledTimes(1);
        expect(commits(client)).toEqual([]);
        expect(executedSqls(client).filter(sql => sql === 'ROLLBACK')).toHaveLength(1);
      });

      it('COMMIT 报的不是忙（如推迟到提交的外键检查）：不重发，照原错误回滚', async () => {
        const constraintFailure = new Error('FOREIGN KEY constraint failed');
        const client = createClient({
          execute: vi.fn(async (sql: string) => {
            if (sql.trimEnd().endsWith('COMMIT;')) throw constraintFailure;
            return okResult(sql);
          })
        });
        const adapter = new BusyErrorAdapter(createAiaoRxMock(), () => client);

        const error = await adapter.transaction(async () => 'unreachable', false).catch((cause: unknown) => cause);

        expect(error).toBe(constraintFailure);
        expect(commits(client)).toHaveLength(1);
        expect(executedSqls(client).filter(sql => sql === 'ROLLBACK')).toHaveLength(1);
      });
    });

    it('BEGIN 成功后事务配置失败时应该执行物理回滚', async () => {
      const setupFailure = new Error('defer foreign keys boom');
      let transactionActive = false;
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN;') transactionActive = true;
          if (sql === 'PRAGMA defer_foreign_keys = ON;') throw setupFailure;
          if (sql === 'ROLLBACK') transactionActive = false;
          return okResult(sql);
        })
      });
      const callback = vi.fn(async () => 'unreachable');
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      const error = await adapter.transaction(callback, false).catch((cause: unknown) => cause);

      expect(error).toBe(setupFailure);
      expect(callback).not.toHaveBeenCalled();
      expect(transactionActive).toBe(false);
      expect(transactionSqls(client)).toHaveLength(2);
      expect(transactionSqls(client)[1]).toBe('ROLLBACK');
    });

    it('BEGIN 监听器抛错后应该释放锁并允许后续独立写入', async () => {
      const client = createClient();
      const rx = createAiaoRxMock();
      const beginFailure = new Error('begin listener boom');
      let shouldFailBegin = true;
      vi.mocked(rx.dispatchEvent).mockImplementation((event: unknown) => {
        if ((event as { type?: string }).type === 'TRANSACTION_BEGIN' && shouldFailBegin) {
          shouldFailBegin = false;
          throw beginFailure;
        }
      });
      const adapter = new TestAdapter(rx, () => client);

      const error = await adapter.transaction(async () => 'unreachable', false).catch((cause: unknown) => cause);

      await expect(
        adapter.runInTransaction(async transactionClient => {
          await transactionClient.execute('UPDATE after_begin_listener_failure');
          return 'written';
        }, false)
      ).resolves.toBe('written');
      await expect(adapter.transaction(async () => 'next', false)).resolves.toBe('next');

      const sqls = transactionSqls(client);
      expect.soft(error).toBe(beginFailure);
      expect.soft(rx.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'TRANSACTION_ROLLBACK' }));
      expect.soft(sqls[0]).toContain('BEGIN');
      expect.soft(sqls).toContain('UPDATE after_begin_listener_failure');
      expect.soft(sqls.filter(sql => sql.includes('BEGIN'))).toHaveLength(2);
      expect.soft(sqls.filter(sql => sql.includes('COMMIT'))).toHaveLength(2);
    });

    it('BEGIN 监听器抛错后应该解除真实 AiaoRX 的事件缓冲', async () => {
      const rx = new AiaoRx({
        dbName: 'sqlite-core-begin-listener-failure',
        entities: [Todo],
        sync: { local: { adapter: 'noop' }, type: SyncType.None }
      });
      const rollbackFailure = new Error('real rollback listener boom');
      const rollbackListener = () => {
        throw rollbackFailure;
      };
      const client = createClient();
      const adapter = new TestAdapter(rx, () => client);
      rx.adapter('noop', () => adapter);
      rx.addEventListener(TRANSACTION_ROLLBACK, rollbackListener);
      rx.init();
      vi.spyOn(rx, 'connect').mockResolvedValue(undefined as never);
      const entityListener = vi.fn();
      const beginFailure = new Error('real begin listener boom');
      const beginListener = () => {
        throw beginFailure;
      };
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      rx.addEventListener(ENTITY_LOCAL_CREATE_EVENT, entityListener);
      rx.addEventListener(TRANSACTION_BEGIN, beginListener);

      try {
        const error = await adapter.transaction(async () => 'unreachable', false).catch((cause: unknown) => cause);
        const event = new EntityLocalCreatedEvent([]);
        rx.dispatchEvent(event);

        expect(error).toBe(beginFailure);
        expect(entityListener).toHaveBeenCalledWith(event);
        // 只断言**事务 SQL**：BEGIN listener 抛在派发 BEGIN 那一步，事务的任何语句都不该落库。
        // 不能断言 `executedSqls(client)` 整体为空 —— 版本管理的活分支查询
        // （`SELECT ... FROM "rx$rx_branch" WHERE "activated" = 1`）与本事务无关，
        // 它落进观察窗口的时刻取决于就绪门的微任务时序（C1 之后早一个 tick），断言它等于
        // 把无关查询的调度时序锁死在测试里。
        expect(executedSqls(client).filter(sql => /BEGIN|COMMIT|ROLLBACK|PRAGMA/.test(sql))).toEqual([]);
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('TRANSACTION_ROLLBACK listener threw'),
          rollbackFailure
        );
      } finally {
        errorSpy.mockRestore();
        rx.removeEventListener(TRANSACTION_BEGIN, beginListener);
        rx.removeEventListener(TRANSACTION_ROLLBACK, rollbackListener);
        rx.removeEventListener(ENTITY_LOCAL_CREATE_EVENT, entityListener);
        await adapter.disconnect();
        await rx.disconnectAll();
      }
    });

    it('事务内经 executor 的查询直发到事务连接，不再入队', async () => {
      // C2 语义反转：旧实现里事务体内的**裸** `adapter.query()` 会走直通快路径落进当前事务；
      // 那正是 `SQLC-001` —— 外部并发写因此被卷进他人事务并跟着回滚消失。
      // 现在事务内的读写必须经 executor；裸 `adapter.query()` 是外部调用，一律重新排队
      //（在事务体内那样写会挂起，属预期语义，不在此用例范围内）。
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      const result = await adapter.transaction(async executor => {
        await executor.execute('SELECT inner');
        return 'done';
      });

      expect(result).toBe('done');
      const sqls = transactionSqls(client);
      expect(sqls.indexOf('SELECT inner')).toBeGreaterThan(0);
      expect(sqls.at(-1)).toContain('COMMIT');
    });

    it('事务内经 executor 的 mutations 复用当前事务，不新开', async () => {
      // 旧实现靠 `#transaction_lock` 判断「已在事务中就直接执行」；C2 改为按 executor 身份，
      // 因此内层写必须走 `executor.mutations()`。裸 `adapter.mutations()` 现在是外部调用。
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      const result = await adapter.transaction(async executor => executor.mutations(emptyMutations()));

      expect(result).toEqual([]);
      const beginCount = executedSqls(client).filter(sql => sql.includes('BEGIN')).length;
      expect(beginCount).toBe(1);
    });

    it('事务外 mutations 自动包裹在事务中', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.mutations(emptyMutations())).resolves.toEqual([]);

      const sqls = transactionSqls(client);
      expect(sqls[0]).toContain('BEGIN');
      expect(sqls.at(-1)).toContain('COMMIT');
    });

    it('事务函数抛错时执行 ROLLBACK 并原样抛出事务体的错误', async () => {
      const client = createClient();
      const rx = createAiaoRxMock();
      const adapter = new TestAdapter(rx, () => client);
      const failure = new Error('inner boom');

      const error = await adapter
        .transaction(async () => {
          throw failure;
        })
        .catch((err: unknown) => err);

      expect(error).toBe(failure);
      expect(executedSqls(client)).toContain('ROLLBACK');
      expect(rx.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'TRANSACTION_ROLLBACK' }));
    });

    // COMMIT 成功后才派发 TRANSACTION_COMMIT_EVENT，但 catch 只判断 transactionStarted，
    // 于是监听器一抛错就照发 ROLLBACK，还把监听器的错误包装成事务错误往外抛 ——
    // 调用方以为事务失败了，而数据其实已经提交。这是对结果撒谎。
    // 与本仓既有策略一致（见 sqlite-wasm 的 #dispatch_group）：监听器抛错属于监听器自身缺陷，就地记录并继续。
    it('COMMIT 成功后监听器抛错不得回滚，也不得把事务报成失败', async () => {
      const client = createClient();
      const rx = createAiaoRxMock();
      const listenerFailure = new Error('listener boom');
      vi.mocked(rx.dispatchEvent).mockImplementation((event: unknown) => {
        if ((event as { type?: string }).type === 'TRANSACTION_COMMIT') throw listenerFailure;
      });
      const adapter = new TestAdapter(rx, () => client);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(adapter.transaction(async () => 'committed-value')).resolves.toBe('committed-value');

      const sqls = transactionSqls(client);
      expect(sqls.some(sql => sql.includes('COMMIT'))).toBe(true);
      expect(sqls).not.toContain('ROLLBACK');
      expect(rx.dispatchEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'TRANSACTION_ROLLBACK' }));
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('COMMIT 自身失败时仍然回滚并派发回滚事件', async () => {
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          if (sql.includes('COMMIT')) throw new Error('commit boom');
          return okResult(sql);
        })
      });
      const rx = createAiaoRxMock();
      const adapter = new TestAdapter(rx, () => client);

      await expect(adapter.transaction(async () => 'x')).rejects.toThrow('commit boom');

      expect(executedSqls(client)).toContain('ROLLBACK');
      expect(rx.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'TRANSACTION_ROLLBACK' }));
    });

    it('ROLLBACK 失败时应该保留原始错误并关闭异常连接', async () => {
      const transactionFailure = new Error('inner boom');
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          if (sql === 'ROLLBACK') throw new Error('rollback boom');
          return okResult(sql);
        })
      });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const error = await adapter
        .transaction(async () => {
          throw transactionFailure;
        })
        .catch((err: unknown) => err);

      expect(error).toBe(transactionFailure);
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('ROLLBACK failed'), expect.any(Error));
      expect(client.disconnect).toHaveBeenCalledTimes(1);
      await expect(adapter.query('SELECT after rollback failure')).rejects.toThrow('Adapter is disconnected');
      errorSpy.mockRestore();
    });

    it('ROLLBACK 失败后应该拒绝失败前已经排队的事务', async () => {
      let releaseTransaction!: () => void;
      let transactionEntered!: () => void;
      const releasePromise = new Promise<void>(resolve => {
        releaseTransaction = resolve;
      });
      const enteredPromise = new Promise<void>(resolve => {
        transactionEntered = resolve;
      });
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          if (sql === 'ROLLBACK') throw new Error('rollback boom');
          return okResult(sql);
        })
      });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);
      const queuedCallback = vi.fn(async () => 'must not run');
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const failedTransaction = adapter.transaction(async () => {
        transactionEntered();
        await releasePromise;
        throw new Error('first transaction boom');
      }, false);
      const queuedQuery = adapter.query('SELECT queued after rollback failure');
      await enteredPromise;
      const queuedTransaction = adapter.transaction(queuedCallback, false);
      releaseTransaction();

      await expect(failedTransaction).rejects.toThrow('first transaction boom');
      await expect(queuedQuery).rejects.toThrow('Adapter is disconnected');
      await expect(queuedTransaction).rejects.toThrow('Adapter is disconnected');
      expect(queuedCallback).not.toHaveBeenCalled();
      expect(adapter.createClientCalls).toBe(1);
      expect(executedSqls(client)).not.toContain('SELECT queued after rollback failure');
      errorSpy.mockRestore();
    });

    it('事务体抛出的领域错误应该原样冒泡，保留类与判别位', async () => {
      class BranchNotMaterializableError extends Error {
        readonly code = 'branch_not_materializable';
        readonly reason = 'branch_marked_corrupted';
        constructor() {
          super('Branch cannot be materialized');
          this.name = 'BranchNotMaterializableError';
          Object.setPrototypeOf(this, BranchNotMaterializableError.prototype);
        }
      }
      const domainFailure = new BranchNotMaterializableError();
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      const error = await adapter
        .transaction(async () => {
          throw domainFailure;
        }, false)
        .catch((err: unknown) => err);

      // 包装成 AiaoRxAdapterSqliteError 会同时抹掉原型与 code/reason：调用方只剩文案可匹配，
      // 而 PGlite 那一端是原样冒泡的——同一段业务代码在两个后端上要走不同的 catch 分支。
      expect(error).toBe(domainFailure);
      expect(error).toBeInstanceOf(BranchNotMaterializableError);
      expect((error as BranchNotMaterializableError).code).toBe('branch_not_materializable');
    });

    it('非 Error 拒绝时使用默认事务错误消息', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      const error = await adapter.transaction(() => Promise.reject('plain failure')).catch((err: unknown) => err);

      expect(error).toBeInstanceOf(AiaoRxAdapterSqliteError);
      expect(error).toMatchObject({ message: 'Transaction Error' });
    });

    it('client 提供 beginTransactionSql 时用其替换默认 BEGIN', async () => {
      const client = createClient({ beginTransactionSql: vi.fn(() => 'PRAGMA write_hint;\nBEGIN IMMEDIATE;') });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await adapter.transaction(async () => 'ok');

      const sqls = transactionSqls(client);
      expect(sqls[0]).toContain('PRAGMA write_hint;\nBEGIN IMMEDIATE;');
      expect(executedSqls(client)).toContain('PRAGMA defer_foreign_keys = ON;');
    });

    it('client 未提供 beginTransactionSql 时沿用默认 BEGIN', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await adapter.transaction(async () => 'ok');

      const sqls = transactionSqls(client);
      expect(sqls[0]).toContain('BEGIN;');
      expect(executedSqls(client)).toContain('PRAGMA defer_foreign_keys = ON;');
    });

    it('beginTransactionSql 返回 Promise（Comlink 远端代理）时会被等待', async () => {
      const client = createClient({
        beginTransactionSql: vi.fn(() => Promise.resolve('PRAGMA write_hint;\nBEGIN IMMEDIATE;'))
      });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await adapter.transaction(async () => 'ok');

      const sqls = transactionSqls(client);
      expect(sqls[0]).toContain('PRAGMA write_hint;');
      expect(sqls[0]).toContain('BEGIN IMMEDIATE;');
      expect(sqls[0]).not.toContain('[object Promise]');
    });
  });

  describe('saveMany / removeMany', () => {
    it('saveMany 在事务中创建实体并回查同步状态', async () => {
      const rx = createRealAiaoRx('sqlite-core-base-save-many');
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          if (sql.trimStart().startsWith('SELECT')) {
            return okResult(sql, [
              { columns: TODO_COLUMNS, rows: [[1, 'todo-save', 'saved-in-db', 0, ISO_CREATED, ISO_UPDATED]] }
            ]);
          }
          return okResult(sql, [], 1);
        })
      });
      const adapter = new TestAdapter(rx, () => client);
      const entity = rx.entityManager.createEntityRef(Todo, {
        id: 'todo-save',
        title: 'local-title',
        completed: false,
        createdAt: new Date(ISO_CREATED),
        updatedAt: new Date(ISO_CREATED)
      } as EntityUpdateData<typeof Todo>);

      const saved = await adapter.saveMany([entity]);

      expect(saved).toHaveLength(1);
      expect(saved[0]).toBe(entity);
      expect(entity.title).toBe('saved-in-db');
      expect(getEntityStatus(entity)).toMatchObject({ local: true, modified: false });
      expect(adapter.getEntityByRowId(1n, Todo)).toBe(entity);
      const sqls = transactionSqls(client);
      expect(sqls[0]).toContain('BEGIN');
      expect(sqls.some(sql => sql.startsWith('INSERT INTO "public$todos"'))).toBe(true);
      expect(sqls.at(-1)).toContain('COMMIT');
    });

    it('removeMany 在事务中删除本地实体并同步状态', async () => {
      const rx = createRealAiaoRx('sqlite-core-base-remove-many');
      const client = createClient();
      const adapter = new TestAdapter(rx, () => client);
      const entity = rx.entityManager.createEntityRef(
        Todo,
        {
          id: 'todo-gone',
          title: 'to-remove',
          completed: false,
          createdAt: new Date(ISO_CREATED),
          updatedAt: new Date(ISO_CREATED)
        } as EntityUpdateData<typeof Todo>,
        { local: true, modified: false }
      );

      const removed = await adapter.removeMany([entity]);

      expect(removed).toHaveLength(1);
      expect(removed[0]).toBe(entity);
      expect(getEntityStatus(entity)).toMatchObject({ removed: true, local: false, modified: false });
      const deleteSql = executedSqls(client).find(sql => sql.startsWith('DELETE FROM "public$todos"'));
      expect(deleteSql).toContain(`'todo-gone'`);
    });
  });

  // 本包所有物理表名都由 get_table_name(name, namespace) => `${namespace}$${name}` 生成，
  // 而 QueryCacheEngine 传进来的是**逻辑实体名**（如 'Todo'）。此前三个方法把它直接当表名，
  // 真机执行必然 `no such table: Todo`；updatedAt 也被硬编码为列名，自定义 columnName 的实体会再次失败。
  // 对照 PGlite 适配器同名方法，它走的是 schemaManager.getEntityMetadata → metadata.tableName。
  // QueryCache 的 upsertMany / deleteByIds 是**真实数据写路径**（QueryCacheEngine 的
  // create/update/delete/pull 全经此写本地缓存），由 RxJS Observable 驱动、落地时机不可控。
  // 它们原先走 internalQuery → 不入队、不看 #transaction_lock，而 #client() 是同一个连接，
  // 于是只要有 transaction() 在跑，这些写入就会被该事务的 ROLLBACK 一并回滚 ——
  // 远端同步下来的数据静默丢失，调用方却拿到 void 成功信号。
  describe('QueryCache 写入必须串行化', () => {
    const createOrderedClient = () => {
      const order: string[] = [];
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          order.push(sql);
          return okResult(sql);
        })
      });
      return { client, order };
    };

    it('upsertMany 不得插进正在执行的事务窗口', async () => {
      const { client, order } = createOrderedClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);
      let releaseTx!: () => void;
      const gate = new Promise<void>(resolve => {
        releaseTx = resolve;
      });

      const tx = adapter.transaction(async () => {
        await gate;
        return 'tx-done';
      });
      // 事务已进入执行窗口后才发起 QueryCache 写入
      await Promise.resolve();
      const write = firstValueFrom(adapter.upsertMany('todos', [{ id: 'a', updatedAt: 'x' }]));
      releaseTx();
      await Promise.all([tx, write]);

      const commitIndex = order.findIndex(sql => sql.includes('COMMIT'));
      const upsertIndex = order.findIndex(sql => sql.startsWith('INSERT INTO'));
      expect(commitIndex).toBeGreaterThanOrEqual(0);
      expect(upsertIndex).toBeGreaterThan(commitIndex);
    });

    it('deleteByIds 不得插进正在执行的事务窗口', async () => {
      const { client, order } = createOrderedClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);
      let releaseTx!: () => void;
      const gate = new Promise<void>(resolve => {
        releaseTx = resolve;
      });

      const tx = adapter.transaction(async () => {
        await gate;
        return 'tx-done';
      });
      await Promise.resolve();
      const del = firstValueFrom(adapter.deleteByIds('todos', ['id-1']));
      releaseTx();
      await Promise.all([tx, del]);

      const commitIndex = order.findIndex(sql => sql.includes('COMMIT'));
      const deleteIndex = order.findIndex(sql => sql.startsWith('DELETE FROM'));
      expect(commitIndex).toBeGreaterThanOrEqual(0);
      expect(deleteIndex).toBeGreaterThan(commitIndex);
    });

    it('事务窗口内发起的 QueryCache 写入排到事务之后，不被卷进事务', async () => {
      // C2 语义反转。旧契约是「事务内部调用 QueryCache 写入仍走快路径」——那意味着
      // QueryCache 的写会落进当时正开着的事务并跟着它回滚，正是 `SQLC-001`。
      // 新契约：QueryCache 是外部写入方，一律重新排队，因此它**必然**排在 COMMIT 之后。
      // 注意不能在事务体内 `await` 它：队列的唯一槽位正被本事务占用，那样写会挂起
      //（这是 C2 明确接受的故障形态——把静默数据损坏换成明确挂起）。
      const { client, order } = createOrderedClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      let releaseTx!: () => void;
      const gate = new Promise<void>(resolve => {
        releaseTx = resolve;
      });

      const tx = adapter.transaction(async () => {
        await gate;
        return 'ok';
      });
      await Promise.resolve();
      const upsert = firstValueFrom(adapter.upsertMany('todos', [{ id: 'a', updatedAt: 'x' }]));
      releaseTx();

      await expect(tx).resolves.toBe('ok');
      await upsert;

      const commitIndex = order.findIndex(sql => sql.includes('COMMIT'));
      const upsertIndex = order.findIndex(sql => sql.startsWith('INSERT INTO'));
      expect(commitIndex).toBeGreaterThanOrEqual(0);
      expect(upsertIndex).toBeGreaterThan(commitIndex);
    });
  });

  describe('QueryCache 表名与列名解析', () => {
    // 经 `transitionMetadata` 而不是手搓字面量：`EntityMetadata` 上的 `relationMap` /
    // `foreignKeyNames` / `foreignKeyColumnNames` 都是非可选的，手搓的残缺对象靠 `as never`
    // 骗过类型，再逼被测代码写一串 `?.` 去伺候一个真实运行时不存在的形状 —— 那些 `?.`
    // 是桩逼出来的，不是生产需要的。
    const createMetadataAiaoRx = (namespace: string = 'public') => {
      const rx = createAiaoRxMock();
      vi.mocked(rx.schemaManager.getEntityMetadata).mockReturnValue(
        transitionMetadata({
          name: 'Todo',
          namespace,
          tableName: 'todos',
          properties: [
            { name: 'id', type: PropertyType.uuid, primary: true },
            { name: 'updatedAt', type: PropertyType.date, columnName: 'updated_at' }
          ]
        }) as never
      );
      return rx;
    };

    /**
     * 主键列被 `columnName` 重命名的实体。
     *
     * QueryCache 的三个入口都要按它断言：`client.execute` 是 mock，没有真 SQLite 解析 SQL，
     * 于是「WHERE 里写死字面量 id」这种在真机上必然 `no such column: id` 的语句，
     * 在只用默认主键的用例里可以一路报绿（SQLC-014 曾经就是这么漏过去的）。
     */
    const createCustomPkAiaoRx = () => {
      const rx = createAiaoRxMock();
      vi.mocked(rx.schemaManager.getEntityMetadata).mockReturnValue(
        transitionMetadata({
          name: 'Todo',
          namespace: 'public',
          tableName: 'todos',
          properties: [
            { name: 'id', type: PropertyType.uuid, primary: true, columnName: 'todo_id' },
            { name: 'updatedAt', type: PropertyType.date, columnName: 'updated_at' }
          ]
        }) as never
      );
      return rx;
    };

    it('getMetadataByIds 用 namespace$tableName 与映射后的列名', async () => {
      const client = createClient({
        execute: vi.fn().mockResolvedValue(okResult('SELECT', [{ columns: ['id', 'updated_at'], rows: [] }]))
      });
      const adapter = new TestAdapter(createMetadataAiaoRx(), () => client);

      await firstValueFrom(adapter.getMetadataByIds('Todo', ['id-1']));

      expect(vi.mocked(client.execute).mock.calls[0][0]).toContain(
        'SELECT "id", "updated_at" FROM "public$todos" WHERE "id" IN'
      );
    });

    it('QueryCache 读写通过限定名称定位非 public 实体', async () => {
      const client = createClient();
      const rx = createMetadataAiaoRx('shop');
      const adapter = new TestAdapter(rx, () => client);

      await firstValueFrom(adapter.getMetadataByIds('shop:Todo', ['id-1']));
      await firstValueFrom(adapter.upsertMany('shop:Todo', [{ id: 'id-1', updatedAt: ISO_UPDATED }]));
      await firstValueFrom(adapter.deleteByIds('shop:Todo', ['id-1']));

      expect(rx.schemaManager.getEntityMetadata).toHaveBeenCalledWith('Todo', 'shop');
      const statements = executedSqls(client);
      expect(statements.some(sql => sql.startsWith('SELECT') && sql.includes('FROM "shop$todos"'))).toBe(true);
      expect(statements.some(sql => sql.startsWith('INSERT INTO "shop$todos"'))).toBe(true);
      expect(statements.some(sql => sql.startsWith('DELETE FROM "shop$todos"'))).toBe(true);
      expect(statements.some(sql => sql.includes('"shop:Todo"'))).toBe(false);
    });

    it('QueryCache 写后维护实例缓存时按限定名称找实体类，不写死 public（RV-061）', async () => {
      const client = createClient();
      const rx = createMetadataAiaoRx('shop');
      const adapter = new TestAdapter(rx, () => client);

      await firstValueFrom(adapter.upsertMany('shop:Todo', [{ id: 'id-1', updatedAt: ISO_UPDATED }]));
      await firstValueFrom(adapter.deleteByIds('shop:Todo', ['id-1']));

      const lookups = vi.mocked(rx.schemaManager.getEntityType).mock.calls;
      expect(lookups).toEqual([
        ['Todo', 'shop'],
        ['Todo', 'shop']
      ]);
    });

    it('getMetadataByIds 用自定义物理主键列，不写死字面量 id', async () => {
      const client = createClient({
        execute: vi.fn().mockResolvedValue(okResult('SELECT', [{ columns: ['todo_id', 'updated_at'], rows: [] }]))
      });
      const adapter = new TestAdapter(createCustomPkAiaoRx(), () => client);

      await firstValueFrom(adapter.getMetadataByIds('Todo', ['id-1']));

      const sql = String(vi.mocked(client.execute).mock.calls[0][0]);
      expect(sql).toContain('SELECT "todo_id", "updated_at" FROM "public$todos" WHERE "todo_id" IN');
      // 逐字钉住回归形态：真机上这两段都是 `no such column: id`
      expect(sql).not.toContain('SELECT id,');
      expect(sql).not.toContain('WHERE id ');
    });

    it('upsertMany 用 namespace$tableName', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createMetadataAiaoRx(), () => client);

      await firstValueFrom(adapter.upsertMany('Todo', [{ id: 'a', updatedAt: 'x' }]));

      const upsertCalls = vi.mocked(client.execute).mock.calls.filter(([sql]) => String(sql).startsWith('INSERT INTO'));
      expect(upsertCalls).toHaveLength(1);
      expect(upsertCalls[0][0]).toContain('INSERT INTO "public$todos"');
      expect(upsertCalls[0][0]).toContain('ON CONFLICT ("id") DO UPDATE SET');
    });

    it('upsertMany 使用自定义物理主键列作为冲突目标', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createCustomPkAiaoRx(), () => client);

      await firstValueFrom(adapter.upsertMany('Todo', [{ id: 'a', updatedAt: 'x' }]));

      const upsertSql = vi
        .mocked(client.execute)
        .mock.calls.map(([sql]) => String(sql))
        .find(sql => sql.startsWith('INSERT INTO'));
      expect(upsertSql).toContain('("todo_id", "updated_at")');
      expect(upsertSql).toContain('ON CONFLICT ("todo_id") DO UPDATE SET "updated_at" = excluded."updated_at"');
    });

    it('deleteByIds 用 namespace$tableName', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createMetadataAiaoRx(), () => client);

      await firstValueFrom(adapter.deleteByIds('Todo', ['id-1']));

      const deleteCalls = vi.mocked(client.execute).mock.calls.filter(([sql]) => String(sql).startsWith('DELETE FROM'));
      expect(deleteCalls).toHaveLength(1);
      expect(deleteCalls[0][0]).toContain('DELETE FROM "public$todos" WHERE "id" IN');
    });

    it('deleteByIds 用自定义物理主键列，不写死字面量 id', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createCustomPkAiaoRx(), () => client);

      await firstValueFrom(adapter.deleteByIds('Todo', ['id-1']));

      const deleteSql = vi
        .mocked(client.execute)
        .mock.calls.map(([sql]) => String(sql))
        .find(sql => sql.startsWith('DELETE FROM'));
      expect(deleteSql).toContain('DELETE FROM "public$todos" WHERE "todo_id" IN');
      expect(deleteSql).not.toContain('WHERE id ');
    });

    it('upsertMany 接受以物理列名为键的远端行', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createCustomPkAiaoRx(), () => client);

      // 契约放行「行以物理列名为键」，此时 id 只能从 todo_id 上取；
      // 取错拿到的是字符串 "undefined"，两次回读全落空 → 写进去了但一个事件都不发。
      await firstValueFrom(adapter.upsertMany('Todo', [{ todo_id: 'a', updated_at: 'x' } as never]));

      const sqls = vi.mocked(client.execute).mock.calls.map(([sql]) => String(sql));
      expect(sqls.find(sql => sql.startsWith('INSERT INTO'))).toContain('("todo_id", "updated_at")');
      const selects = sqls.filter(sql => sql.includes('FROM "public$todos"') && sql.startsWith('SELECT'));
      expect(selects.length).toBeGreaterThan(0);
      const idBindings = vi
        .mocked(client.execute)
        .mock.calls.filter(([sql]) => String(sql).startsWith('SELECT'))
        .flatMap(([, bindings]) => (bindings ?? []) as unknown[]);
      expect(idBindings).toContain('a');
      expect(idBindings).not.toContain('undefined');
    });

    it('metadata 缺失时回退到原名，不静默拼出错误的 namespace 前缀', async () => {
      const client = createClient();
      const rx = createAiaoRxMock();
      vi.mocked(rx.schemaManager.getEntityMetadata).mockReturnValue(undefined);
      const adapter = new TestAdapter(rx, () => client);

      await firstValueFrom(adapter.deleteByIds('unknown_table', ['id-1']));

      const deleteCalls = vi.mocked(client.execute).mock.calls.filter(([sql]) => String(sql).startsWith('DELETE FROM'));
      expect(deleteCalls).toHaveLength(1);
      expect(deleteCalls[0][0]).toContain('DELETE FROM "unknown_table" WHERE "id" IN');
    });
  });

  // QueryCache 的回填是「把远端副本抄进本地表」，不是本地变更。可 `upsertMany` /
  // `deleteByIds` 是裸 SQL，表上的 AFTER INSERT/UPDATE/DELETE 触发器照样开火，
  // 于是每次拉取都往 rx_change 里堆一批「本地改动」。在 querycache 不可回推的年代这批行
  // 只是垃圾；一旦离线写要靠这张表当出站队列，它就变成 pull → log → push → pull 的回声环。
  describe('QueryCache 回填不得产生 changelog 行', () => {
    const createOrderedClient = () => {
      const order: string[] = [];
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          order.push(String(sql));
          return okResult(String(sql));
        })
      });
      return { client, order };
    };

    const sandwichIndexes = (order: string[], bodyPredicate: (sql: string) => boolean) => ({
      begin: order.findIndex(sql => sql.includes('BEGIN')),
      drop: order.findIndex(sql => sql.includes('DROP TRIGGER IF EXISTS')),
      body: order.findIndex(bodyPredicate),
      rebuild: order.findIndex(sql => sql.includes('CREATE TRIGGER')),
      commit: order.findIndex(sql => sql.includes('COMMIT'))
    });

    it('upsertMany 在同一事务内删触发器 → 写入 → 重建触发器', async () => {
      const { client, order } = createOrderedClient();
      const adapter = new TestAdapter(createAiaoRxMock([Todo]), () => client);

      await firstValueFrom(adapter.upsertMany('todos', [{ id: 'a', updatedAt: 'x' }]));

      const at = sandwichIndexes(order, sql => sql.startsWith('INSERT INTO'));
      expect(at.begin).toBeGreaterThanOrEqual(0);
      expect(at.drop).toBeGreaterThan(at.begin);
      expect(at.body).toBeGreaterThan(at.drop);
      expect(at.rebuild).toBeGreaterThan(at.body);
      // 三明治必须与写入同事务：拆出去提交的话，中间那个没有触发器的窗口会对并发写敞开。
      expect(at.commit).toBeGreaterThan(at.rebuild);
    });

    it('deleteByIds 在同一事务内删触发器 → 删除 → 重建触发器', async () => {
      const { client, order } = createOrderedClient();
      const adapter = new TestAdapter(createAiaoRxMock([Todo]), () => client);

      await firstValueFrom(adapter.deleteByIds('todos', ['id-1']));

      const at = sandwichIndexes(order, sql => sql.startsWith('DELETE FROM'));
      expect(at.begin).toBeGreaterThanOrEqual(0);
      expect(at.drop).toBeGreaterThan(at.begin);
      expect(at.body).toBeGreaterThan(at.drop);
      expect(at.rebuild).toBeGreaterThan(at.body);
      expect(at.commit).toBeGreaterThan(at.rebuild);
    });

    // 多 chunk 时三明治只做一次：每个 chunk 都删建一遍触发器，代价随远端页大小线性放大，
    // 而中间那些重建窗口没有任何用处 —— 整批写入本来就在一个事务里。
    it('多 chunk 写入只做一次删建', async () => {
      const { client, order } = createOrderedClient();
      const adapter = new TestAdapter(createAiaoRxMock([Todo]), () => client);
      // 每行 2 列，绑定上限 999 → 分块阈值 499，1000 行必然跨块
      const rows = Array.from({ length: 1000 }, (_, index) => ({ id: `id-${index}`, updatedAt: 'x' }));

      await firstValueFrom(adapter.upsertMany('todos', rows));

      const insertIndexes = order.flatMap((sql, index) => (sql.startsWith('INSERT INTO') ? [index] : []));
      expect(insertIndexes.length).toBeGreaterThan(1);
      // 重建 SQL 自身是幂等的（DROP + CREATE 成对），所以只数 CREATE 才能区分「重建了几次」
      expect(order.filter(sql => sql.includes('CREATE TRIGGER'))).toHaveLength(1);
      // 每一块都落在同一个停用窗口里
      expect(insertIndexes.at(-1)).toBeLessThan(order.findIndex(sql => sql.includes('CREATE TRIGGER')));
    });

    // 空批次连事务都不该开，更不该为它删建一轮触发器。
    it('空批次不动触发器', async () => {
      const { client, order } = createOrderedClient();
      const adapter = new TestAdapter(createAiaoRxMock([Todo]), () => client);

      await firstValueFrom(adapter.upsertMany('todos', []));
      await firstValueFrom(adapter.deleteByIds('todos', []));

      expect(order.filter(sql => sql.includes('TRIGGER'))).toHaveLength(0);
    });
  });

  // 摘掉触发器的代价：变更行原本是实时查询**唯一**的通知来源（触发器 → `rx_change`
  // → `handle_rx_change` → `EntityLocal*Event` → `QueryManager` 增量合并）。不补上
  // 这段通知，QueryCache 的缓存写就成了一次静默写：库里对了，屏幕上不动 —— 删掉的行
  // 还挂在列表里，直到用户刷新页面才消失。
  describe('QueryCache 回填仍要通知实时查询', () => {
    const TODO_ROW = [1, 'todo-1', '旧标题', 0, ISO_CREATED, ISO_UPDATED];

    /**
     * 让回读看见写：写之前的 SELECT 拿 `before`，写之后拿 `after`。
     * 事件正是靠这一前一后的差别分出 INSERT / UPDATE，并取到 inversePatch。
     */
    const createRowImageClient = (before: SQLiteCompatibleType[][], after = before) => {
      let written = false;
      return createClient({
        execute: vi.fn(async (sql: string) => {
          const head = sql.trimStart();
          if (head.startsWith('SELECT'))
            return okResult(sql, [{ columns: TODO_COLUMNS, rows: written ? after : before }]);
          if (head.startsWith('INSERT') || head.startsWith('DELETE')) written = true;
          return okResult(sql, [], 1);
        })
      });
    };

    const dispatched = (rx: AiaoRx, type: string) =>
      vi
        .mocked(rx.dispatchEvent)
        .mock.calls.map(([event]) => event)
        .filter(event => (event as { type: string }).type === type);

    const setup = (dbName: string, before: SQLiteCompatibleType[][], after = before) => {
      const rx = createRealAiaoRx(dbName);
      vi.spyOn(rx, 'dispatchEvent');
      return { rx, adapter: new TestAdapter(rx, () => createRowImageClient(before, after)) };
    };

    it('deleteByIds 派发 DELETE 事件，inversePatch 是删除前的整行', async () => {
      const { rx, adapter } = setup('sqlite-core-base-qc-notify-delete', [TODO_ROW], []);

      await firstValueFrom(adapter.deleteByIds('Todo', ['todo-1']));

      const events = dispatched(rx, ENTITY_LOCAL_REMOVE_EVENT);
      expect(events).toHaveLength(1);
      expect((events[0] as EntityLocalRemovedEvent).entities).toEqual([
        {
          type: 'DELETE',
          namespace: 'public',
          entity: 'Todo',
          id: 'todo-1',
          patch: null,
          // 删除前的整行快照：`query_need_refresh_remove` 的门控直接拿它当旧实体用，
          // 给个空对象等于让所有带 where 的查询判成「与我无关」，删了也不刷新。
          inversePatch: expect.objectContaining({ id: 'todo-1', title: '旧标题' }),
          recordAt: expect.any(Date)
        }
      ]);
    });

    // 表里没有的 id 删不掉任何行，触发器也不会开火，事件同样不该有。
    it('deleteByIds 对表里不存在的 id 不派发', async () => {
      const { rx, adapter } = setup('sqlite-core-base-qc-notify-delete-missing', []);

      await firstValueFrom(adapter.deleteByIds('Todo', ['todo-1']));

      expect(dispatched(rx, ENTITY_LOCAL_REMOVE_EVENT)).toHaveLength(0);
    });

    it('upsertMany 对表里没有的 id 派发 INSERT 事件', async () => {
      const inserted = [2, 'todo-2', '新行', 0, ISO_CREATED, ISO_UPDATED];
      const { rx, adapter } = setup('sqlite-core-base-qc-notify-insert', [], [inserted]);

      await firstValueFrom(
        adapter.upsertMany('Todo', [
          { id: 'todo-2', title: '新行', completed: 0, createdAt: ISO_CREATED, updatedAt: ISO_UPDATED }
        ])
      );

      const events = dispatched(rx, ENTITY_LOCAL_CREATE_EVENT);
      expect(events).toHaveLength(1);
      expect((events[0] as EntityLocalCreatedEvent).entities).toEqual([
        {
          type: 'INSERT',
          namespace: 'public',
          entity: 'Todo',
          id: 'todo-2',
          patch: {
            id: 'todo-2',
            title: '新行',
            completed: false,
            createdAt: new Date(ISO_CREATED),
            updatedAt: new Date(ISO_UPDATED)
          },
          inversePatch: null,
          recordAt: expect.any(Date)
        }
      ]);
      expect(dispatched(rx, ENTITY_LOCAL_UPDATE_EVENT)).toHaveLength(0);
    });

    it('upsertMany 对表里已有的 id 派发 UPDATE 事件，inversePatch 是旧值', async () => {
      const updated = [1, 'todo-1', '新标题', 0, ISO_CREATED, ISO_UPDATED];
      const { rx, adapter } = setup('sqlite-core-base-qc-notify-update', [TODO_ROW], [updated]);

      await firstValueFrom(
        adapter.upsertMany('Todo', [
          { id: 'todo-1', title: '新标题', completed: 0, createdAt: ISO_CREATED, updatedAt: ISO_UPDATED }
        ])
      );

      const events = dispatched(rx, ENTITY_LOCAL_UPDATE_EVENT);
      expect(events).toHaveLength(1);
      const [data] = (events[0] as EntityLocalUpdatedEvent).entities;
      expect(data).toMatchObject({ type: 'UPDATE', namespace: 'public', entity: 'Todo', id: 'todo-1' });
      expect(data.patch).toMatchObject({ title: '新标题' });
      // 旧值来自写前那次回读，不是从新行倒推：`need_refresh_update` 用它重建旧实体做门控。
      expect(data.inversePatch).toMatchObject({ title: '旧标题' });
      expect(dispatched(rx, ENTITY_LOCAL_CREATE_EVENT)).toHaveLength(0);
    });

    // patch 会被 `QueryManager.#serialize` 摊进 `createEntityRef`，命中缓存时走
    // `EntityStatus.replace` 的 `Object.assign` —— 一次类型转换都不做。塞进去远端原样的
    // ISO 字符串，实体的 `updatedAt` 就从 Date 变成 string，下游 `.toISOString()` 当场抛错。
    it('patch 用的是落地后回读的行，不是远端原样的 JSON', async () => {
      const landed = [1, 'todo-1', '新标题', 1, ISO_CREATED, ISO_UPDATED];
      const { rx, adapter } = setup('sqlite-core-base-qc-notify-decoded', [TODO_ROW], [landed]);

      await firstValueFrom(
        adapter.upsertMany('Todo', [
          { id: 'todo-1', title: '新标题', completed: true, createdAt: ISO_CREATED, updatedAt: ISO_UPDATED }
        ])
      );

      const [data] = (dispatched(rx, ENTITY_LOCAL_UPDATE_EVENT)[0] as EntityLocalUpdatedEvent).entities;
      expect(data.patch['updatedAt']).toEqual(new Date(ISO_UPDATED));
      expect(data.patch['completed']).toBe(true);
      expect(data.inversePatch['completed']).toBe(false);
    });

    // 传进来的是物理表名（元数据查不到）时没有 namespace/entity 可填，事件无从命名。
    // 这条路径本就只在调用方直接给物理表名时走到，与实时查询无关。
    it('元数据查不到时不派发', async () => {
      const rx = createAiaoRxMock([Todo]);
      const adapter = new TestAdapter(rx, () => createRowImageClient([TODO_ROW]));

      await firstValueFrom(adapter.deleteByIds('todos', ['todo-1']));
      await firstValueFrom(adapter.upsertMany('todos', [{ id: 'todo-2', updatedAt: ISO_UPDATED }]));

      // 事务自身的 BEGIN/COMMIT 事件照发，被禁的只是实体级通知。
      expect(dispatched(rx, ENTITY_LOCAL_REMOVE_EVENT)).toHaveLength(0);
      expect(dispatched(rx, ENTITY_LOCAL_CREATE_EVENT)).toHaveLength(0);
      expect(dispatched(rx, ENTITY_LOCAL_UPDATE_EVENT)).toHaveLength(0);
    });
  });

  // 远端行的列集在落地前就要判：`upsertMany` 的 INSERT 列清单取自 `data[0]` 的键，
  // 实体元数据在这条路径上一次都没被读过，于是 `EntityBase.createdAt` 的
  // `default: () => new Date()`（仓储层的东西）根本不参与，而本地表把该列建成了 NOT NULL。
  // 远端不带这一列时，今天冒出来的是一条 `NOT NULL constraint failed: public$recipes.createdAt`：
  // 本地表名 + 远端没有的列名 + 适配器内部的调用栈，三重误导（US-022）。
  describe('QueryCache 远端行的列契约', () => {
    const createContractAiaoRx = () => {
      const rx = createAiaoRxMock();
      vi.mocked(rx.schemaManager.getEntityMetadata).mockReturnValue(getEntityMetadata(QcContractRecipe) as never);
      return rx;
    };
    const completeRow = (id: string) => ({
      id,
      title: `t-${id}`,
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-02T00:00:00.000Z'
    });

    it('远端行缺非空列时抛列契约错误，且一条 SQL 都不发（AC#1 / AC#2）', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createContractAiaoRx(), () => client);

      await expect(
        firstValueFrom(adapter.upsertMany('QcContractRecipe', [{ id: 'a', title: 'Pasta', updatedAt: 'x' }]))
      ).rejects.toBeInstanceOf(AiaoRxQueryCacheRowContractError);

      // 判在事务之前：既没有 INSERT，也没有 BEGIN —— 半批脏数据无从产生
      expect(executedSqls(client).filter(sql => sql.startsWith('INSERT INTO'))).toHaveLength(0);
      expect(executedSqls(client).filter(sql => sql.includes('BEGIN'))).toHaveLength(0);
    });

    it('异构行集被拦下，不按首行列集把后续行绑成 undefined（AC#4）', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createContractAiaoRx(), () => client);

      await expect(
        firstValueFrom(adapter.upsertMany('QcContractRecipe', [{ ...completeRow('a'), tag: 'x' }, completeRow('b')]))
      ).rejects.toBeInstanceOf(AiaoRxQueryCacheRowContractError);
      expect(executedSqls(client).filter(sql => sql.startsWith('INSERT INTO'))).toHaveLength(0);
    });

    it('列集完整时照常落地（AC#5）', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createContractAiaoRx(), () => client);

      await firstValueFrom(adapter.upsertMany('QcContractRecipe', [completeRow('a'), completeRow('b')]));

      const upsertCalls = vi.mocked(client.execute).mock.calls.filter(([sql]) => String(sql).startsWith('INSERT INTO'));
      expect(upsertCalls).toHaveLength(1);
      expect(upsertCalls[0][0]).toContain('INSERT INTO "public$recipes"');
    });
  });

  // 契约显式放行「远端多带本地没有的列」（AC#3），可 INSERT 的列清单却取自 `data[0]` 的**全部**键，
  // 于是那些多出来的列会原样进 SQL，换来一条 `no such column: remoteOnly` —— 正是契约文件要消灭的
  // 那类误导性报错。落地的列必须由实体元数据说了算，而不是由远端载荷说了算。
  describe('QueryCache 写入只落实体认识的列', () => {
    const createContractAiaoRx = () => {
      const rx = createAiaoRxMock();
      vi.mocked(rx.schemaManager.getEntityMetadata).mockReturnValue(getEntityMetadata(QcContractRecipe) as never);
      return rx;
    };
    const completeRow = (id: string) => ({
      id,
      title: `t-${id}`,
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-02T00:00:00.000Z'
    });
    const upsertCall = (client: SqliteClientLike) =>
      vi.mocked(client.execute).mock.calls.find(([sql]) => String(sql).startsWith('INSERT INTO'));

    it('远端多带的未知列既不进列清单也不进绑定值（AC#3）', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createContractAiaoRx(), () => client);

      await firstValueFrom(
        adapter.upsertMany('QcContractRecipe', [
          { ...completeRow('a'), remoteOnly: 'x' },
          { ...completeRow('b'), remoteOnly: 'y' }
        ])
      );

      const call = upsertCall(client);
      expect(call?.[0]).not.toContain('remoteOnly');
      // 列少一个、绑定值也要少一个：只删列名会让整批的占位符与值错位
      expect(call?.[1]).not.toContain('x');
      expect(call?.[1]).toHaveLength(8);
    });

    it('关系外键列不被当成未知列滤掉', async () => {
      // 表列 = propertyMap ∪ 有物理列的关系（见 create_table_sql）。只按 propertyMap 过滤，
      // 会把合法的外键值静默丢掉 —— 比多写一列更难查
      const client = createClient();
      const rx = createAiaoRxMock();
      vi.mocked(rx.schemaManager.getEntityMetadata).mockReturnValue(
        transitionMetadata({
          name: 'QcRelChild',
          namespace: 'public',
          tableName: 'rel_children',
          properties: [
            { name: 'id', type: PropertyType.uuid, primary: true },
            { name: 'updatedAt', type: PropertyType.date }
          ],
          relations: [
            { name: 'owner', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'QcOwner', mappedProperty: 'children' }
          ]
        }) as never
      );
      const adapter = new TestAdapter(rx, () => client);

      await firstValueFrom(
        adapter.upsertMany('QcRelChild', [{ id: 'a', updatedAt: '2026-08-02T00:00:00.000Z', owner: 'owner-1' }])
      );

      expect(upsertCall(client)?.[0]).toContain('"ownerId"');
      expect(upsertCall(client)?.[1]).toContain('owner-1');
    });

    // 外键列有三种等价写法，白名单必须与契约（US-024）、与 `transformEntityToSql` 同口径。
    // 少收哪一种，那种写法的远端行就会被契约放行、再被这里静默滤掉：值不落地、SQL 不报错、
    // 没有任何一处抛异常 —— 比 `no such column` 难查一个量级。
    // 关系显式写了 `columnName`，三种写法才互不同形：`owner` / `owner_id` / `ownerId`。
    it.each(['owner', 'owner_id', 'ownerId'])('外键列的第三种写法也落进物理列：%s', async key => {
      const client = createClient();
      const rx = createAiaoRxMock();
      vi.mocked(rx.schemaManager.getEntityMetadata).mockReturnValue(
        transitionMetadata({
          name: 'QcAliasChild',
          namespace: 'public',
          tableName: 'alias_children',
          properties: [
            { name: 'id', type: PropertyType.uuid, primary: true },
            { name: 'updatedAt', type: PropertyType.date }
          ],
          relations: [
            {
              name: 'owner',
              kind: RelationKind.MANY_TO_ONE,
              mappedEntity: 'QcOwner',
              mappedProperty: 'children',
              columnName: 'owner_id'
            }
          ]
        }) as never
      );
      const adapter = new TestAdapter(rx, () => client);

      await firstValueFrom(
        adapter.upsertMany('QcAliasChild', [
          { id: 'a', updatedAt: '2026-08-02T00:00:00.000Z', [key]: 'owner-1' } as never
        ])
      );

      expect(upsertCall(client)?.[0]).toContain('"owner_id"');
      expect(upsertCall(client)?.[0]).not.toContain('"ownerId"');
      expect(upsertCall(client)?.[1]).toContain('owner-1');
    });

    // 三种写法既然一律放行，同一行里混用两种就必须 fail-fast。
    // SQLite 对重复列名**不报错**：`INSERT INTO t ("id","owner_id","owner_id") VALUES (?,?,?)`
    // 照常执行，留下的是第一次出现的那个值，第二个静默丢弃 —— 库里是个「写入成功」的错值，
    // 从上到下没有任何一层会出声。这比 PGlite 侧的后者覆盖前者更糟：那边至少还能靠归一发现。
    it.each([
      ['外键两种写法', { owner_id: 'owner-1', ownerId: 'owner-2' }, 'owner_id'],
      ['属性名与物理列名', { nickName: '阿花', nick_name: '阿猫' }, 'nick_name']
    ])('同一个列混用两种写法时 fail-fast，不静默取一个：%s', async (_label, extra, column) => {
      const client = createClient();
      const rx = createAiaoRxMock();
      vi.mocked(rx.schemaManager.getEntityMetadata).mockReturnValue(
        transitionMetadata({
          name: 'QcDupChild',
          namespace: 'public',
          tableName: 'dup_children',
          properties: [
            { name: 'id', type: PropertyType.uuid, primary: true },
            { name: 'updatedAt', type: PropertyType.date },
            { name: 'nickName', type: PropertyType.string, columnName: 'nick_name' }
          ],
          relations: [
            {
              name: 'owner',
              kind: RelationKind.MANY_TO_ONE,
              mappedEntity: 'QcOwner',
              mappedProperty: 'children',
              columnName: 'owner_id'
            }
          ]
        }) as never
      );
      const adapter = new TestAdapter(rx, () => client);

      await expect(
        firstValueFrom(
          adapter.upsertMany('QcDupChild', [
            {
              id: 'a',
              updatedAt: '2026-08-02T00:00:00.000Z',
              nickName: '阿花',
              owner_id: 'owner-1',
              ...extra
            } as never
          ])
        )
      ).rejects.toThrow(new RegExp(`QcDupChild[\\s\\S]*"${column}" twice`));
      // 判在事务之前：这一批一行都不该被尝试写入
      expect(upsertCall(client)).toBeUndefined();
    });

    it('metadata 查不到时一列都不滤，照旧按远端键集落地', async () => {
      // 这条路径上调用方传的是物理表名、列名也已是物理列名，没有可对照的元数据，
      // 「过滤」就只剩猜 —— 与表名回退同一口径：不擅自加工
      const client = createClient();
      const rx = createAiaoRxMock();
      vi.mocked(rx.schemaManager.getEntityMetadata).mockReturnValue(undefined);
      const adapter = new TestAdapter(rx, () => client);

      await firstValueFrom(adapter.upsertMany('raw_rows', [{ id: 'a', updatedAt: 'x', whatever: 1 }]));

      expect(upsertCall(client)?.[0]).toContain('"whatever"');
    });
  });

  describe('QueryCache 方法', () => {
    it('getMetadataByIds 空数组直接返回空 Map', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      const map = await firstValueFrom(adapter.getMetadataByIds('todos', []));

      expect(map.size).toBe(0);
      expect(client.execute).not.toHaveBeenCalled();
    });

    it('getMetadataByIds 分片查询并合并各结果集', async () => {
      const client = createClient({
        execute: vi
          .fn()
          .mockResolvedValueOnce(
            okResult('SELECT', [
              {
                columns: ['id', 'updatedAt'],
                rows: [
                  ['id-1', '2026-01-01T00:00:00.000Z'],
                  ['id-2', '2026-01-02T00:00:00.000Z']
                ]
              }
            ])
          )
          .mockResolvedValueOnce(okResult('SELECT', []))
      });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);
      const ids = Array.from({ length: 1000 }, (_, index) => `id-${index + 1}`);

      const map = await firstValueFrom(adapter.getMetadataByIds('todos', ids));

      expect(client.execute).toHaveBeenCalledTimes(2);
      // 该用例的 mock 不返回 metadata，按契约回退到原名
      expect(vi.mocked(client.execute).mock.calls[0][0]).toContain(
        'SELECT "id", "updatedAt" FROM "todos" WHERE "id" IN'
      );
      expect(vi.mocked(client.execute).mock.calls[0][1]).toHaveLength(999);
      expect(vi.mocked(client.execute).mock.calls[1][1]).toHaveLength(1);
      expect(map.size).toBe(2);
      expect(map.get('id-1')).toBe('2026-01-01T00:00:00.000Z');
    });

    it('upsertMany 空数组直接完成', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await firstValueFrom(adapter.upsertMany('todos', []));

      expect(client.execute).not.toHaveBeenCalled();
    });

    it('upsertMany 按列数分片批量写入', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);
      const data = Array.from({ length: 500 }, (_, index) => ({
        id: `id-${index}`,
        updatedAt: `2026-01-01T00:00:00.${String(index % 1000).padStart(3, '0')}Z`
      }));

      await firstValueFrom(adapter.upsertMany('todos', data));

      const upsertCalls = vi.mocked(client.execute).mock.calls.filter(([sql]) => String(sql).startsWith('INSERT INTO'));
      expect(upsertCalls).toHaveLength(2);
      const [firstSql, firstParams] = upsertCalls[0];
      expect(String(firstSql)).toContain('INSERT INTO "todos" ("id", "updatedAt") VALUES');
      expect(String(firstSql)).toContain('ON CONFLICT ("id") DO UPDATE SET "updatedAt" = excluded."updatedAt"');
      expect(firstParams).toHaveLength(998);
      expect(upsertCalls[1][1]).toHaveLength(2);
    });

    it('deleteByIds 空数组直接完成', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await firstValueFrom(adapter.deleteByIds('todos', []));

      expect(client.execute).not.toHaveBeenCalled();
    });

    it('deleteByIds 分片删除', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);
      const ids = Array.from({ length: 1000 }, (_, index) => `id-${index}`);

      await firstValueFrom(adapter.deleteByIds('todos', ids));

      const deleteCalls = vi.mocked(client.execute).mock.calls.filter(([sql]) => String(sql).startsWith('DELETE FROM'));
      expect(deleteCalls).toHaveLength(2);
      expect(deleteCalls[0][0]).toContain('DELETE FROM "todos" WHERE "id" IN');
      expect(deleteCalls[0][1]).toHaveLength(999);
      expect(deleteCalls[1][1]).toHaveLength(1);
    });
  });

  describe('encryption facade', () => {
    it('无加密列时所有方法抛 no_encrypted_columns 且 facade 单例缓存', async () => {
      const adapter = new TestAdapter(createAiaoRxMock(), () => createClient());
      await adapter.connect();

      const facade = adapter.encryption;
      expect(adapter.encryption).toBe(facade);

      await expect(facade.unlock({ keyBytes: new Uint8Array(32) })).rejects.toMatchObject({
        code: 'no_encrypted_columns'
      });
      expect(() => facade.lock()).toThrow(EncryptedConfigurationError);
      expect(() => facade.isInitialized()).toThrow(EncryptedConfigurationError);
      expect(() => facade.isLocked).toThrow(EncryptedConfigurationError);
      expect(() => facade.lockChange$).toThrow(EncryptedConfigurationError);
      expect(adapter.encryptionContext.keyring).toBeNull();
    });

    it('有加密列时委托 Keyring 完成解锁/加锁与状态查询', async () => {
      const client = createClient({ execute: vi.fn(async (sql: string) => okResult(sql)) });
      const rx = createAiaoRxMock([SecretNote]);
      const adapter = new TestAdapter(rx, () => client);
      await adapter.connect();

      expect(adapter.encryptionContext.keyring).not.toBeNull();
      expect(adapter.encryptionContext.namespace).toBe('sqlite-core-base-mock');
      expect(adapter.encryption.isLocked).toBe(true);
      await expect(adapter.encryption.isInitialized()).resolves.toBe(false);

      await adapter.encryption.unlock({ keyBytes: new Uint8Array(32).fill(7) });

      expect(adapter.encryption.isLocked).toBe(false);
      await expect(firstValueFrom(adapter.encryption.lockChange$)).resolves.toBe(false);
      const insertSql = executedSqls(client).find(sql => sql.startsWith('INSERT OR FAIL INTO rx_db_keyring'));
      expect(insertSql).toBeDefined();

      adapter.encryption.lock();
      expect(adapter.encryption.isLocked).toBe(true);
    });
  });

  describe('SQLite 变更事件监听', () => {
    it('连接后变更事件进入 handle_rx_change，断开后被忽略', async () => {
      const client = createClient();
      const rx = createAiaoRxMock();
      const adapter = new TestAdapter(rx, () => client);
      await adapter.connect();

      const handler = vi.mocked(client.addEventListener).mock.calls[0][1];
      const event: SqliteChangeEvent = {
        type: SQLiteChangeType.SQLITE_INSERT,
        dbName: 'test-db',
        tableName: 'nope$missing_table',
        rowIds: [1n],
        recordAt: new Date()
      };

      handler(event);
      expect(rx.schemaManager.getEntityTypeByTableName).toHaveBeenCalledWith('missing_table', 'nope');

      await adapter.disconnect();
      handler(event);
      expect(rx.schemaManager.getEntityTypeByTableName).toHaveBeenCalledTimes(1);
    });
  });

  describe('switchBranch / mergeChanges 委托', () => {
    it('switchBranch 在事务中执行分支切换 SQL', async () => {
      const client = createClient();
      const rx = createRealAiaoRx('sqlite-core-base-switch-branch');
      const adapter = new TestAdapter(rx, () => client);

      // 契约要求适配器在事务内、动第一行之前 await 这个回调；这里顺手断一次，
      // 免得「委托给 switch_branch」退化成「委托给一个不校验任何前置条件的 switch_branch」。
      const prepare = vi.fn(async () => undefined);
      await adapter.switchBranch({ branchId: 'feature', prepare });

      expect(prepare).toHaveBeenCalledWith({ executor: expect.anything(), targetBranchId: 'feature' });
      const sqls = transactionSqls(client);
      expect(sqls[0]).toContain('BEGIN');
      expect(sqls.some(sql => sql.includes('"rx$rx_branch"') && sql.includes(`'feature'`))).toBe(true);
      expect(sqls.at(-1)).toContain('COMMIT');
    });

    it('switchBranch 失败时包装错误信息', async () => {
      const client = createClient({
        execute: vi.fn(async (sql: string) => {
          if (sql.includes('rx$rx_branch')) throw new Error('branch update boom');
          return okResult(sql);
        })
      });
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);

      await expect(adapter.switchBranch({ branchId: 'feature', prepare: async () => undefined })).rejects.toThrow(
        'switch branch feature failed'
      );
    });

    it('mergeChanges 空 actions 也走完整事务提交', async () => {
      const client = createClient();
      const adapter = new TestAdapter(createAiaoRxMock(), () => client);
      const actions: SwitchVersionActions = { deletes: new Map(), inserts: new Map(), updates: new Map() };

      await expect(adapter.mergeChanges(actions)).resolves.toBeUndefined();

      const sqls = transactionSqls(client);
      expect(sqls[0]).toContain('BEGIN');
      expect(sqls.at(-1)).toContain('COMMIT');
    });
  });

  describe('physicalTableNames', () => {
    it('把本家族的命名空间折叠规则说出来，而不是让调用方去猜', () => {
      const adapter = new TestAdapter(createAiaoRxMock(), () => createClient());

      // `todos` 是 `@Entity({ tableName })` 给的逻辑名，`public$todos` 是本家族真正建出来的表。
      // 两个都登记：raw 判定宁可多认一个名字（多认只是多挡一条本来也跑不通的语句），
      // 也不能少认——少认那一个恰好是绕过捕获的写会用的名字。
      expect(adapter.physicalTableNames(getEntityMetadata(Todo))).toEqual(['todos', 'public$todos']);
    });

    it('折叠出来的名字与本家族建表用的是同一个函数', () => {
      const adapter = new TestAdapter(createAiaoRxMock(), () => createClient());
      const metadata = getEntityMetadata(Todo);

      // 这条断言是这次改动的**全部意义**：名字由 `get_table_name_by_metadata()` 给出，
      // 而不是在别处按 `'$'` 再拼一遍。拼法一改，这里跟着变；抄来的那一份不会。
      expect(adapter.physicalTableNames(metadata)).toContain(
        get_table_name_by_metadata(metadata, WorktreeTableSet.MAIN)
      );
    });
  });

  // SharedWorker 上多个标签页共用一个客户端（US-314 B2.3b）：真实的 SharedWorker 用例在 wa-sqlite / sqlite-wasm 的
  // shared-client.spec.ts，这里钉住基类自己的几个分支
  describe('共用客户端', () => {
    class SharedClientAdapter extends TestAdapter {
      get owner(): string {
        return this.clientOwner;
      }

      constructor(
        rx: AiaoRx,
        factory: () => SqliteClientLike,
        private readonly lockName: string
      ) {
        super(rx, factory);
      }

      protected override sharedClientLockName(): string {
        return this.lockName;
      }
    }

    const sharedClient = (overrides: Partial<SqliteClientLike> = {}) =>
      createClient({
        release: vi.fn().mockResolvedValue(undefined),
        rollbackOrphanTransaction: vi.fn().mockResolvedValue(false),
        ...overrides
      });

    // 这组用例会盯住、甚至替换 `navigator.locks`，不还原的话会漏到后面的用例里
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('每个排队任务在跨标签页的锁里跑；拿到锁先回滚死掉的标签页留下的事务', async () => {
      const rollbackOrphanTransaction = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
      const client = sharedClient({ rollbackOrphanTransaction });
      const lockName = `sqlite-core-shared-${Math.random().toString(36).slice(2)}`;
      const adapter = new SharedClientAdapter(createAiaoRxMock(), () => client, lockName);
      const request = vi.spyOn(navigator.locks, 'request');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      await expect(adapter.transaction(async () => 'done', false)).resolves.toBe('done');

      expect(request).toHaveBeenCalledWith(lockName, expect.any(Function));
      expect(rollbackOrphanTransaction).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('rolled back a transaction left open'));
      // 回滚发生在本任务发出第一条语句（BEGIN）之前
      expect(rollbackOrphanTransaction.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(client.execute).mock.invocationCallOrder[0]
      );
    });

    it('断开只交还自己那一份：带持有者键登记监听、release 而不是 disconnect', async () => {
      const client = sharedClient();
      const adapter = new SharedClientAdapter(createAiaoRxMock(), () => client, 'sqlite-core-shared-release');
      await adapter.connect();

      await adapter.disconnect();

      expect(client.addEventListener).toHaveBeenCalledWith(
        SQLiteChangeType.SQLITE_INSERT,
        expect.any(Function),
        adapter.owner
      );
      expect(client.release).toHaveBeenCalledWith(adapter.owner);
      expect(client.disconnect).not.toHaveBeenCalled();
    });

    it('客户端交还不了持有者时断开报错，不把别的标签页还在用的连接关掉', async () => {
      const client = sharedClient({ release: undefined });
      const adapter = new SharedClientAdapter(createAiaoRxMock(), () => client, 'sqlite-core-shared-no-release');
      await adapter.connect();

      await expect(adapter.disconnect()).rejects.toThrow('cannot release a holder');
      expect(client.disconnect).not.toHaveBeenCalled();
    });

    it('环境里没有 Web Locks 时排队任务报错', async () => {
      const adapter = new SharedClientAdapter(createAiaoRxMock(), () => sharedClient(), 'sqlite-core-shared-no-locks');
      vi.spyOn(navigator, 'locks', 'get').mockReturnValue(undefined as unknown as LockManager);

      await expect(adapter.transaction(async () => 'never', false)).rejects.toThrow('Web Locks API');
    });
  });
});
