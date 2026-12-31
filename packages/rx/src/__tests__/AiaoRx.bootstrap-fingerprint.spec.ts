/**
 * @fileoverview 引导指纹只缓存迁移链完成状态；表存在性与物理约束每次连接都检查。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../AiaoRx.js';
import {
  FINGERPRINT_KEYS,
  fingerprintSchemaInput,
  pickSchemaFingerprintInput
} from '../backup/schema-fingerprint-encoding.js';
import { EntityBase } from '../entity/entity-base.js';
import { Entity } from '../entity/entity.decorator.js';
import { PropertyType, SyncType } from '../entity/metadata-options.interface.js';
import type { EntityStorageOverride } from '../entity/storage-override.js';
import { AiaoRxTabsGateway } from '../gateway/AiaoRxTabsGateway.js';
import { getEntityMetadata } from '../rx-utils.js';
import type { AiaoRxOptions } from '../rx.interface.js';
import {
  clearBootstrapFingerprintsSql,
  computeBootstrapFingerprint,
  isBootstrapComplete,
  readBootstrapFingerprints
} from '../system/bootstrap-fingerprint.js';
import { AiaoRxMigration } from '../system/migration.js';
import type { TransactionExecutor } from '../transaction/transaction-executor.interface.js';
import { fakeTableRef } from './fixtures/fake-table-ref.js';
import { createMockAdapter } from './fixtures/test-db-setup.js';
import { Post, TEST_ENTITIES, User } from './fixtures/test-entities.js';

const databases = new Set<AiaoRx>();
let databaseSequence = 0;

const isBootstrapFingerprintRow = (record: { name: string }): boolean => record.name.startsWith('__rx_bootstrap__');

/** 造一个「表已存在」的库，并给 `AiaoRxMigration` 换一份**有存储**的仓库桩。 */
const createExistingDatabase = (
  migrations: AiaoRxOptions['migrations'] = [],
  options: Pick<AiaoRxOptions, 'entityStorage'> = {},
  stored: { name: string }[] = []
) => {
  databaseSequence += 1;
  const database = new AiaoRx({
    dbName: `rx-bootstrap-fp-${databaseSequence}`,
    entities: TEST_ENTITIES,
    sync: { local: { adapter: 'local' }, type: SyncType.None } as AiaoRxOptions['sync'],
    migrations,
    ...options
  });
  const adapter = createMockAdapter(database);
  database.adapter('local', () => adapter);
  adapter.isTableExisted.mockResolvedValue(true);
  // 默认桩不保存行：完整引导写下的指纹行会丢，第二次连接永远失配。换成有存储的一份，
  // 只替换 AiaoRxMigration 的仓库（与 migration-watermark 的 RXD-036 组同口径）。
  const migrationRepository = {
    find: vi.fn(async () => stored.slice()),
    count: vi.fn(async () => stored.length),
    create: vi.fn(async (record: { name: string }) => {
      stored.push(record);
      return record;
    }),
    update: vi.fn(),
    remove: vi.fn()
  };
  const defaultGetRepository = adapter.getRepository.getMockImplementation();
  adapter.getRepository.mockImplementation((EntityType: unknown) =>
    EntityType === AiaoRxMigration ?
      (migrationRepository as never)
    : (defaultGetRepository?.(EntityType as never) as never)
  );
  // 删指纹走语句，不走仓库：让它也落到同一份存储上
  const transaction = adapter.transaction.getMockImplementation()!;
  adapter.transaction.mockImplementation(fun =>
    transaction(executor =>
      fun({
        ...executor,
        query: async (sql, params) => {
          if (sql === clearBootstrapFingerprintsSql(fakeTableRef(AiaoRxMigration))) {
            stored.splice(0, stored.length, ...stored.filter(record => !isBootstrapFingerprintRow(record)));
          }
          return executor.query(sql, params);
        }
      })
    )
  );
  databases.add(database);
  return { database, adapter, migrationRepository, stored };
};

const storageDeclarations = (key = 'region'): EntityStorageOverride[] => [
  {
    entity: User,
    generatedColumns: [
      {
        name: 'name_hot',
        expression: { kind: 'jsonScalar', property: 'name', key, dataType: 'string', jsonText: true }
      }
    ],
    indexes: [{ name: 'user_hot_lookup', properties: ['name_hot'], method: 'btree' }]
  },
  { entity: Post, indexes: [{ name: 'post_title_lookup', properties: ['title'], method: 'btree' }] }
];

afterEach(async () => {
  const pending = Array.from(databases);
  databases.clear();
  try {
    await Promise.all(pending.map(database => database.disconnectAll()));
  } finally {
    vi.restoreAllMocks();
  }
});

describe('引导指纹', () => {
  it('指纹未命中时完整引导并写入指纹行', async () => {
    const { database, adapter, migrationRepository } = createExistingDatabase();
    database.init();

    await database.connect('local');

    // 完整引导：系统表与实体表逐张探测
    expect(adapter.isTableExisted).toHaveBeenCalledWith(AiaoRxMigration);
    expect(adapter.isTableExisted.mock.calls.length).toBeGreaterThan(1);
    // 指纹行随完整引导写进迁移表
    expect(migrationRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: expect.stringMatching(/^__rx_bootstrap__/) }) as never
    );
  });

  it('结构未变时二次连接跳过迁移，仍检查物理表与约束', async () => {
    const { database, adapter, migrationRepository } = createExistingDatabase([
      { name: 'init-schema', up: vi.fn(async () => undefined), down: vi.fn(async () => undefined) }
    ]);
    adapter.checkEntityConstraints = vi.fn(async () => undefined);
    database.init();
    await database.connect('local');

    const migrateSystemSchema = vi.spyOn(adapter, 'migrateSystemSchema');
    adapter.isTableExisted.mockClear();
    migrationRepository.find.mockClear();
    migrationRepository.create.mockClear();
    vi.mocked(adapter.checkEntityConstraints).mockClear();
    await database.disconnectAll();

    await database.connect('local');

    // 逐表探测保留（既有库补建缺失表是每次连接的自愈契约）
    expect(adapter.isTableExisted.mock.calls.length).toBeGreaterThan(1);
    // 两轮迁移事务跳过：守卫读了一次迁移表，runMigrations 没有再读
    expect(migrationRepository.find).toHaveBeenCalledTimes(1);
    // 指纹无需重写，物理约束仍须重查
    expect(migrationRepository.create).not.toHaveBeenCalled();
    expect(adapter.checkEntityConstraints).toHaveBeenCalledOnce();
    // 系统 schema 版本检查仍然每次都做
    expect(migrateSystemSchema).toHaveBeenCalledTimes(1);
  });

  it('完整引导升级业务表：应用迁移在里面跑，排在约束检查与写指纹之前；指纹命中时不升级', async () => {
    const steps: string[] = [];
    const { database, adapter, migrationRepository } = createExistingDatabase([
      { name: 'add-column', up: vi.fn(async () => void steps.push('应用迁移')), down: vi.fn(async () => undefined) }
    ]);
    adapter.checkEntityConstraints = vi.fn(async () => void steps.push('约束检查'));
    const upgradeEntityTables = adapter.upgradeEntityTables.bind(adapter);
    const upgrade = vi.spyOn(adapter, 'upgradeEntityTables').mockImplementation(async (EntityTypes, migrate) => {
      steps.push('开始升级');
      await upgradeEntityTables(EntityTypes, migrate);
      steps.push('升级完');
    });
    const save = migrationRepository.create.getMockImplementation()!;
    migrationRepository.create.mockImplementation(async record => {
      if (isBootstrapFingerprintRow(record)) steps.push('写指纹');
      return save(record);
    });

    await database.connect('local');
    expect(steps).toEqual(['开始升级', '应用迁移', '升级完', '约束检查', '写指纹']);
    // 系统表由系统迁移负责，不交给它
    expect(upgrade).toHaveBeenCalledExactlyOnceWith(TEST_ENTITIES, expect.any(Function));

    await database.disconnectAll();
    await database.connect('local');
    expect(upgrade).toHaveBeenCalledOnce();
  });

  describe('会话起点（撤销只看它之后的改动）', () => {
    const EARLIER = new Date('2026-01-02T03:04:05.000Z');
    const connectedAt = (value: Date | undefined) =>
      vi.spyOn(AiaoRxTabsGateway.prototype, 'firstConnectedAt', 'get').mockReturnValue(value);
    const fingerprintTime = (stored: { name: string }[]) =>
      (stored.find(isBootstrapFingerprintRow) as AiaoRxMigration | undefined)?.executedAt;

    it.each([
      ['网关给了更早的连接时刻', EARLIER],
      ['网关还没给', undefined]
    ])('这次打开升级了库：取升级收尾的时刻（%s）', async (_case, value) => {
      connectedAt(value);
      const { database, stored } = createExistingDatabase();

      await database.connect('local');

      expect(fingerprintTime(stored)).toBeInstanceOf(Date);
      expect(database.firstConnectedAt).toBe(fingerprintTime(stored));
    });

    it('没有升级的普通打开：起点还是连接时刻，不会往前也不会往后挪', async () => {
      const { database, stored } = createExistingDatabase();
      await database.connect('local');
      await database.disconnectAll();
      expect(database.firstConnectedAt).toBeUndefined();
      const upgradedAt = fingerprintTime(stored)!;

      const later = new Date(upgradedAt.getTime() + 60_000);
      const gateway = connectedAt(later);
      await database.connect('local');
      expect(database.firstConnectedAt).toBe(later);

      // 网关没给时刻：交给撤销自己的起点，不能退回到上次升级，那会把以前会话的改动也算进来
      gateway.mockReturnValue(undefined);
      const { database: reopened } = createExistingDatabase([], {}, [
        Object.assign(new AiaoRxMigration(), {
          name: stored.find(isBootstrapFingerprintRow)!.name,
          executedAt: EARLIER
        })
      ]);
      await reopened.connect('local');
      expect(reopened.firstConnectedAt).toBeUndefined();
    });

    it('升级时设备时钟偏快，记下的时刻还没到：不用它，否则在那之前每次打开都没有可撤销的内容', async () => {
      const first = createExistingDatabase();
      await first.database.connect('local');
      const row = first.stored.find(isBootstrapFingerprintRow) as AiaoRxMigration;
      const now = new Date();
      connectedAt(now);

      const reopenedWith = async (executedAt: Date) => {
        const stored = [Object.assign(new AiaoRxMigration(), { name: row.name, executedAt })];
        const { database } = createExistingDatabase([], {}, stored);
        await database.connect('local');
        return database.firstConnectedAt;
      };

      expect(await reopenedWith(new Date(now.getTime() + 2 * 86_400_000))).toBe(now);
    });

    it('先开的标签页升级了库：后开的沿用它的连接时刻，但不早于升级收尾', async () => {
      const first = createExistingDatabase();
      await first.database.connect('local');
      const upgradedAt = fingerprintTime(first.stored)!;

      connectedAt(EARLIER);
      const second = createExistingDatabase([], {}, first.stored);
      await second.database.connect('local');

      expect(second.database.firstConnectedAt).toBe(upgradedAt);
      expect(fingerprintTime(first.stored), '走快速路径，不改写').toBe(upgradedAt);
    });
  });

  it('完整引导收尾：约束检查与索引收敛之后，在同一个事务里重建变更触发器、写指纹；指纹命中时不重建', async () => {
    const steps: string[] = [];
    const executors: TransactionExecutor[] = [];
    const { database, adapter, migrationRepository, stored } = createExistingDatabase([
      { name: 'add-column', up: vi.fn(async () => void steps.push('应用迁移')), down: vi.fn(async () => undefined) }
    ]);
    adapter.checkEntityConstraints = vi.fn(async () => void steps.push('约束检查'));
    adapter.reconcileEntityIndexes = vi.fn(async () => void steps.push('索引收敛'));
    adapter.rebuildChangeTriggers = vi.fn(async (_entities, executor) => {
      steps.push('重建触发器');
      executors.push(executor);
    });
    const save = migrationRepository.create.getMockImplementation()!;
    migrationRepository.create.mockImplementation(async record => {
      if (isBootstrapFingerprintRow(record)) steps.push('写指纹');
      return save(record);
    });
    const transaction = adapter.transaction.getMockImplementation()!;
    adapter.transaction.mockImplementation(async (fun, log) => {
      steps.push('开事务');
      const result = await transaction(fun, log);
      steps.push('提交');
      return result;
    });

    await database.connect('local');
    const finish = steps.indexOf('约束检查');
    expect(steps.slice(finish, finish + 6)).toEqual(['约束检查', '索引收敛', '开事务', '重建触发器', '写指纹', '提交']);
    expect(steps.indexOf('应用迁移')).toBeLessThan(finish);
    expect(adapter.rebuildChangeTriggers).toHaveBeenCalledExactlyOnceWith(database.config.entities, executors[0]);

    await database.disconnectAll();
    await database.connect('local');
    expect(adapter.rebuildChangeTriggers).toHaveBeenCalledOnce();
    expect(stored.filter(isBootstrapFingerprintRow)).toHaveLength(1);
  });

  it('别的结构引导过之后再换回来：重走完整引导，库里只留自己的指纹', async () => {
    const stored: { name: string }[] = [];
    const rebuilt: string[] = [];
    const openWith = async (label: string, entityStorage: EntityStorageOverride[] | undefined) => {
      const { database, adapter } = createExistingDatabase([], { entityStorage }, stored);
      adapter.checkEntityConstraints = vi.fn(async () => undefined);
      adapter.rebuildChangeTriggers = vi.fn(async () => void rebuilt.push(label));
      await database.connect('local');
      await database.disconnectAll();
      return stored.filter(isBootstrapFingerprintRow).map(({ name }) => name);
    };

    const first = await openWith('A', undefined);
    const second = await openWith('B', storageDeclarations());
    const third = await openWith('A', undefined);

    expect(rebuilt).toEqual(['A', 'B', 'A']);
    expect(second).toHaveLength(1);
    expect(second).not.toEqual(first);
    expect(third).toEqual(first);
  });

  it('0.0.31 在后面补写了它的指纹：不走快速路径', async () => {
    const { database, adapter, stored } = createExistingDatabase();
    adapter.rebuildChangeTriggers = vi.fn(async () => undefined);
    await database.connect('local');
    await database.disconnectAll();
    stored.push({ name: `__rx_bootstrap__${'0'.repeat(64)}` });

    await database.connect('local');

    expect(adapter.rebuildChangeTriggers).toHaveBeenCalledTimes(2);
    expect(stored.filter(isBootstrapFingerprintRow)).toHaveLength(1);
  });

  it.each(['upgradeEntityTables', 'rebuildChangeTriggers'] as const)(
    '%s 失败：连接失败、不写指纹，下次打开重走',
    async step => {
      const { database, adapter, stored } = createExistingDatabase();
      const run = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('database is locked'));
      adapter[step] = run;

      await expect(database.connect('local')).rejects.toThrow('database is locked');
      expect(stored.some(isBootstrapFingerprintRow)).toBe(false);

      await database.connect('local');
      expect(run).toHaveBeenCalledTimes(2);
      expect(stored.some(isBootstrapFingerprintRow)).toBe(true);
    }
  );

  it('指纹命中仍补建丢失的业务表', async () => {
    const { database, adapter } = createExistingDatabase();
    database.init();
    await database.connect('local');
    await database.disconnectAll();
    const missing = TEST_ENTITIES[0]!;
    adapter.isTableExisted.mockImplementation(async entity => entity !== missing);
    adapter.createTables.mockClear();
    await database.connect('local');
    expect(adapter.createTables).toHaveBeenCalledWith(expect.arrayContaining([missing]));
  });

  it('指纹命中仍拒绝当前物理约束漂移', async () => {
    const { database, adapter } = createExistingDatabase();
    adapter.checkEntityConstraints = vi.fn(async () => undefined);
    database.init();
    await database.connect('local');
    await database.disconnectAll();
    vi.mocked(adapter.checkEntityConstraints).mockRejectedValueOnce(new Error('physical constraint drift'));
    await expect(database.connect('local')).rejects.toThrow('physical constraint drift');
  });

  it('指纹失配时回落完整引导并重写指纹行', async () => {
    const { database, adapter, stored } = createExistingDatabase();
    database.init();
    await database.connect('local');

    // 模拟另一个版本连接过：指纹行被改写（这里直接摘掉）
    stored.splice(0, stored.length, ...stored.filter(record => !isBootstrapFingerprintRow(record)));
    adapter.isTableExisted.mockClear();
    await database.disconnectAll();

    await database.connect('local');

    // 失配 → 完整引导：逐表探测回来了，指纹行也被重写
    expect(adapter.isTableExisted.mock.calls.length).toBeGreaterThan(1);
    expect(stored.some(isBootstrapFingerprintRow)).toBe(true);
  });

  it.each([
    { name: '新增存储声明', before: undefined, after: storageDeclarations() },
    { name: '变更生成列表达式', before: storageDeclarations(), after: storageDeclarations('country') },
    {
      name: '变更加速索引',
      before: storageDeclarations(),
      after: storageDeclarations().map<EntityStorageOverride>(declaration =>
        declaration.entity === User ?
          { ...declaration, indexes: [{ name: 'user_hot_lookup', properties: ['role'], method: 'btree' as const }] }
        : declaration
      )
    },
    { name: '移除存储声明', before: storageDeclarations(), after: undefined }
  ])('$name 时不复用旧实例的引导完成标记', async ({ before, after }) => {
    const first = createExistingDatabase([], { entityStorage: before });
    first.adapter.checkEntityConstraints = vi.fn(async () => undefined);
    first.database.init();
    await first.database.connect('local');
    await first.database.disconnectAll();
    expect(first.stored.filter(isBootstrapFingerprintRow)).toHaveLength(1);

    const second = createExistingDatabase([], { entityStorage: after }, first.stored);
    second.adapter.checkEntityConstraints = vi.fn(async () => undefined);
    second.database.init();
    await second.database.connect('local');
    expect(second.adapter.checkEntityConstraints).toHaveBeenCalledOnce();
    expect(first.stored.filter(isBootstrapFingerprintRow)).toHaveLength(1);
    await second.database.disconnectAll();
    second.migrationRepository.create.mockClear();
    second.migrationRepository.find.mockClear();
    await second.database.connect('local');
    expect(second.migrationRepository.find).toHaveBeenCalledOnce();
    expect(second.migrationRepository.create).not.toHaveBeenCalled();
  });

  it('首装建表时指纹行随水位线同一批写入', async () => {
    const { database, adapter } = createExistingDatabase();
    adapter.isTableExisted.mockResolvedValue(false);
    const initialMigrations: AiaoRxMigration[] = [];
    adapter.createTables.mockImplementation(async (_entityTypes, entities = []) => {
      initialMigrations.push(
        ...entities.filter((entity): entity is AiaoRxMigration => entity instanceof AiaoRxMigration)
      );
      return true;
    });
    database.init();

    await database.connect('local');

    expect(initialMigrations.some(record => isBootstrapFingerprintRow(record))).toBe(true);
  });
});

describe('computeBootstrapFingerprint / readBootstrapFingerprints', () => {
  const base = {
    entities: TEST_ENTITIES,
    systemMigrations: ['0001-a', '0002-b'],
    userMigrations: ['init-schema']
  };

  it.each([
    { name: '生成列', changed: storageDeclarations('country') },
    {
      name: '加速索引',
      changed: storageDeclarations().map<EntityStorageOverride>(declaration => ({
        ...declaration,
        indexes: [{ name: 'changed_lookup', properties: ['id'], method: 'btree' as const }]
      }))
    }
  ])('$name 变化改变引导指纹', ({ changed }) => {
    const fingerprint = computeBootstrapFingerprint({ ...base, entityStorage: storageDeclarations() });
    expect(computeBootstrapFingerprint({ ...base, entityStorage: changed })).not.toBe(fingerprint);
    expect(computeBootstrapFingerprint(base)).not.toBe(fingerprint);
  });

  it('存储声明与实体声明的顺序不改变指纹', () => {
    const input = { ...base, entityStorage: storageDeclarations() };
    expect(
      computeBootstrapFingerprint({
        ...input,
        entities: [...input.entities].reverse(),
        entityStorage: [...input.entityStorage].reverse()
      })
    ).toBe(computeBootstrapFingerprint(input));
  });

  it('同一索引声明绑定不同实体时改变指纹', () => {
    const indexes: NonNullable<EntityStorageOverride['indexes']> = [
      { name: 'id_lookup', properties: ['id'], method: 'btree' }
    ];
    const first = { ...base, entityStorage: [{ entity: User, indexes }] };
    const second = { ...base, entityStorage: [{ entity: Post, indexes }] };
    expect(computeBootstrapFingerprint(first)).not.toBe(computeBootstrapFingerprint(second));
  });

  it('未声明实例存储与声明为空是同一个指纹', () => {
    expect(computeBootstrapFingerprint({ ...base, entityStorage: [] })).toBe(computeBootstrapFingerprint(base));
  });

  it('0.0.31 写下的指纹不算数：完整引导多了步骤，已有的库要重走一遍', () => {
    const recordedBy0031 = fingerprintSchemaInput({
      schema: pickSchemaFingerprintInput(base.entities, [...FINGERPRINT_KEYS, 'checks', 'exclusions', 'log']),
      migrations: { system: base.systemMigrations, user: base.userMigrations }
    });
    expect(computeBootstrapFingerprint(base)).not.toBe(recordedBy0031);
  });

  it('基类新加的字段改变指纹；它不在子类自己的 properties 里', () => {
    const withBase = (extra: readonly Uncapitalize<string>[]) => {
      @Entity({
        name: 'FingerprintBase',
        abstract: true,
        properties: (['title', ...extra] as const).map(name => ({ name, type: PropertyType.string }))
      })
      class FingerprintBase extends EntityBase {}

      @Entity({ name: 'FingerprintChild', properties: [{ name: 'note', type: PropertyType.string }] })
      class FingerprintChild extends FingerprintBase {}
      return computeBootstrapFingerprint({ ...base, entities: [FingerprintChild] });
    };
    expect(withBase([])).toBe(withBase([]));
    expect(withBase(['level'])).not.toBe(withBase([]));
  });

  it('不同实例的存储声明不污染类元数据或其他实例的指纹', () => {
    const metadata = getEntityMetadata(User);
    const columns = [...metadata.generatedColumnMap.entries()];
    const indexes = [...metadata.indexMap.entries()];
    const plainFingerprint = computeBootstrapFingerprint(base);
    const first = createExistingDatabase([], { entityStorage: storageDeclarations() });
    const firstInput = { ...base, entityStorage: first.database.config.entityStorage };
    const firstFingerprint = computeBootstrapFingerprint(firstInput);
    const second = createExistingDatabase([], { entityStorage: storageDeclarations('country') });
    expect(computeBootstrapFingerprint({ ...base, entityStorage: second.database.config.entityStorage })).not.toBe(
      firstFingerprint
    );
    expect(computeBootstrapFingerprint(firstInput)).toBe(firstFingerprint);
    expect(computeBootstrapFingerprint(base)).toBe(plainFingerprint);
    expect([...metadata.generatedColumnMap.entries()]).toEqual(columns);
    expect([...metadata.indexMap.entries()]).toEqual(indexes);
  });

  it('实体集或迁移集任一变化都会改变指纹，指纹行解析与顺序无关', () => {
    const base = {
      entities: TEST_ENTITIES,
      systemMigrations: ['0001-a', '0002-b'],
      userMigrations: ['init-schema']
    };
    const fingerprint = computeBootstrapFingerprint(base);
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    // 声明顺序不影响指纹
    expect(computeBootstrapFingerprint({ ...base, systemMigrations: ['0002-b', '0001-a'] })).toBe(fingerprint);
    // 任一维度变化都会失配
    expect(computeBootstrapFingerprint({ ...base, entities: TEST_ENTITIES.slice(0, -1) })).not.toBe(fingerprint);
    expect(computeBootstrapFingerprint({ ...base, systemMigrations: ['0001-a'] })).not.toBe(fingerprint);
    expect(computeBootstrapFingerprint({ ...base, userMigrations: [] })).not.toBe(fingerprint);
    // 解析：多条指纹行都读出来，非指纹行不混入
    expect(readBootstrapFingerprints(['__rx_bootstrap__abc', '0001-a', '__rx_bootstrap__def'])).toEqual(
      new Set(['abc', 'def'])
    );
  });

  it('库里只有自己这一条指纹才算引导完成', () => {
    expect(isBootstrapComplete(new Set(['abc']), 'abc')).toBe(true);
    expect(isBootstrapComplete(new Set(['abc', 'def']), 'abc')).toBe(false);
    expect(isBootstrapComplete(new Set(['def']), 'abc')).toBe(false);
    expect(isBootstrapComplete(new Set(), 'abc')).toBe(false);
  });
});
