import {
  ACTIVE_BRANCH_KEY,
  AiaoRx,
  AiaoRxChange,
  AiaoRxConstraintDriftError,
  AiaoRxMigration,
  AiaoRxSystemMigrationLockError,
  AmbiguousActiveBranchError,
  compileCheckConstraint,
  encodeAiaoRxChangeEntityId,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RX_CHANGE_CODEC_WATERMARK,
  RX_SYSTEM_SCHEMA_VERSION,
  RX_SYSTEM_SCHEMA_WATERMARK,
  RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
  SyncType,
  UnsupportedAiaoRxSystemVersionError,
  uuid,
  WorktreeBranchHeldError,
  WorktreeTableSet,
  type EntityType,
  type MigrationType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { PGliteRepository } from '../repository/PGliteRepository.js';
import { remove_all_triggers_sql } from '../table/remove_trigger_sql.js';

const adapters = new Set<AiaoRxAdapterPGlite>();
const databases = new Set<AiaoRx>();
const temporaryDirectories = new Set<string>();
let databaseIndex = 0;

@Entity({
  name: 'PGliteLegacyTodo',
  properties: [{ name: 'title', type: PropertyType.string }]
})
class PGliteLegacyTodo extends EntityBase {
  title!: string;
}

@Entity({
  name: 'BootstrapVersioned',
  namespace: 'bootstrap',
  tableName: 'versioned',
  log: false,
  properties: [{ name: 'qty', type: PropertyType.integer }],
  checks: [{ name: 'positive', rule: { combinator: 'and', rules: [{ field: 'qty', operator: '>', value: 0 }] } }]
})
class BootstrapVersionA extends EntityBase {
  qty!: number;
}

@Entity({
  name: 'BootstrapVersioned',
  namespace: 'bootstrap',
  tableName: 'versioned',
  log: false,
  properties: [{ name: 'qty', type: PropertyType.integer }],
  checks: [{ name: 'nonnegative', rule: { combinator: 'and', rules: [{ field: 'qty', operator: '>=', value: 0 }] } }]
})
class BootstrapVersionB extends EntityBase {
  qty!: number;
}

const bootstrapFixture = async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'aiao-bootstrap-schema-'));
  temporaryDirectories.add(dataDir);
  const dbName = `bootstrap-schema-${++databaseIndex}`;
  return (entity: EntityType, migrations: MigrationType[] = []) => {
    const database = new AiaoRx({
      dbName,
      entities: [entity],
      migrations,
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    database.adapter('pglite', rx => new AiaoRxAdapterPGlite(rx, { dataDir }));
    databases.add(database);
    return database;
  };
};

const createLegacyDatabase = async (): Promise<AiaoRxAdapterPGlite> => {
  databaseIndex += 1;
  const rx = {
    config: {
      dbName: `pglite-system-migration-${databaseIndex}`,
      entities: [AiaoRxChange, AiaoRxMigration]
    },
    context: {},
    connect: vi.fn(async () => undefined),
    dispatchEvent: vi.fn(),
    schemaManager: {
      getEntityMetadata: vi.fn(),
      getEntityTypeByTableName: vi.fn()
    }
  } as unknown as AiaoRx;
  const adapter = new AiaoRxAdapterPGlite(rx, { store: 'memory' });
  adapters.add(adapter);
  await adapter.connect();
  await adapter.internalQuery('CREATE SCHEMA IF NOT EXISTS "rx"');
  await adapter.internalQuery(`
    CREATE TABLE "rx"."rx_migration" (
      "id" serial PRIMARY KEY,
      "name" varchar NOT NULL,
      "executedAt" timestamptz NOT NULL DEFAULT now()
    )
  `);
  await adapter.internalQuery(`
    CREATE TABLE "rx"."rx_change" (
      "id" serial PRIMARY KEY,
      "entityId" uuid NOT NULL
    )
  `);
  await adapter.internalQuery(`INSERT INTO "rx"."rx_change" ("entityId") VALUES ($1::uuid)`, [
    '550e8400-e29b-41d4-a716-446655440000'
  ]);
  return adapter;
};

const getEntityIdColumnType = async (adapter: AiaoRxAdapterPGlite): Promise<string | undefined> => {
  const result = await adapter.internalQuery<{ data_type: string }>(`
    SELECT data_type FROM information_schema.columns
    WHERE table_schema = 'rx' AND table_name = 'rx_change' AND column_name = 'entityId'
  `);
  return result.rows[0]?.data_type;
};

const getWatermarks = async (adapter: AiaoRxAdapterPGlite): Promise<Array<{ id: number; name: string }>> => {
  const result = await adapter.internalQuery<{ id: number; name: string }>(`
    SELECT "id", "name" FROM "rx"."rx_migration"
    WHERE "name" LIKE '\\_\\_rx\\_%' ESCAPE '\\'
    ORDER BY "id"
  `);
  return result.rows;
};

const getChangeRejectionColumns = async (
  adapter: AiaoRxAdapterPGlite
): Promise<Array<{ column_name: string; is_nullable: string; column_default: string | null }>> => {
  const result = await adapter.internalQuery<{
    column_name: string;
    is_nullable: string;
    column_default: string | null;
  }>(`
    SELECT column_name, is_nullable, column_default FROM information_schema.columns
    WHERE table_schema = 'rx' AND table_name = 'rx_change' AND column_name IN ('rejectedAt', 'rejection')
    ORDER BY column_name
  `);
  return result.rows;
};

/**
 * 把库标成「停在模式 6」：写上模式 6 与当前 codec 的水位线。
 *
 * @param adapter - 目标适配器
 */
const markSystemSchemaVersion6 = async (adapter: AiaoRxAdapterPGlite): Promise<void> => {
  await adapter.internalQuery(`INSERT INTO "rx"."rx_migration" ("name") VALUES ($1::text), ($2::text)`, [
    `${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}6`,
    RX_CHANGE_CODEC_WATERMARK
  ]);
};

/**
 * 造一张 v4 形态的 `rx_branch`：有 `activated`，没有 `activeKey`，也没有那条唯一索引。
 *
 * @param adapter - 目标适配器
 * @param branches - 要写进去的分支行
 *
 * @remarks
 * 不复用 `create_table_sql`：那条路径产出的是**当前**形态，用它建表就等于让被测的升级
 * 步骤面对一张已经升级过的表，测什么都是绿的。
 */
const createLegacyBranchTable = async (
  adapter: AiaoRxAdapterPGlite,
  branches: ReadonlyArray<{ id: string; activated: boolean }>
): Promise<void> => {
  await adapter.internalQuery(`
    CREATE TABLE "rx"."rx_branch" (
      "id" varchar PRIMARY KEY,
      "activated" boolean NOT NULL DEFAULT false,
      "fromChangeId" integer,
      "local" boolean NOT NULL DEFAULT true,
      "remote" boolean NOT NULL DEFAULT false,
      "createdAt" timestamptz,
      "updatedAt" timestamptz
    )
  `);
  for (const branch of branches) {
    await adapter.internalQuery(`INSERT INTO "rx"."rx_branch" ("id", "activated") VALUES ($1::text, $2::boolean)`, [
      branch.id,
      branch.activated
    ]);
  }
};

const getBranchColumns = async (adapter: AiaoRxAdapterPGlite): Promise<string[]> => {
  const result = await adapter.internalQuery<{ column_name: string }>(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'rx' AND table_name = 'rx_branch'
    ORDER BY column_name
  `);
  return result.rows.map(row => row.column_name);
};

const getBranchIndexes = async (adapter: AiaoRxAdapterPGlite): Promise<string[]> => {
  const result = await adapter.internalQuery<{ indexname: string }>(`
    SELECT indexname FROM pg_indexes
    WHERE schemaname = 'rx' AND tablename = 'rx_branch'
    ORDER BY indexname
  `);
  return result.rows.map(row => row.indexname);
};

const getBranchRows = async (
  adapter: AiaoRxAdapterPGlite
): Promise<Array<{ id: string; activated: boolean; activeKey: string | null }>> => {
  const result = await adapter.internalQuery<{ id: string; activated: boolean; activeKey: string | null }>(
    `SELECT "id", "activated", "activeKey" FROM "rx"."rx_branch" ORDER BY "id"`
  );
  return result.rows;
};

/**
 * 每行的 `xmin`——Postgres 里写它的那个事务号。行被重写过它就变，没被重写它就不变。
 *
 * @param adapter - 目标适配器
 * @returns 按 `id` 排序的 `id` → `xmin` 列表
 */
const getBranchRowVersions = async (adapter: AiaoRxAdapterPGlite): Promise<Array<{ id: string; xmin: string }>> => {
  const result = await adapter.internalQuery<{ id: string; xmin: string }>(
    `SELECT "id", "xmin"::text AS "xmin" FROM "rx"."rx_branch" ORDER BY "id"`
  );
  return result.rows;
};

const getBusinessChangeTriggers = async (adapter: AiaoRxAdapterPGlite): Promise<string[]> => {
  const result = await adapter.internalQuery<{ trigger_name: string }>(`
    SELECT DISTINCT trigger_name FROM information_schema.triggers
    WHERE trigger_schema = 'public' AND trigger_name LIKE '%_change_trigger'
    ORDER BY trigger_name
  `);
  return result.rows.map(row => row.trigger_name);
};

const getChangeTriggerFunctionDefinition = async (
  adapter: AiaoRxAdapterPGlite,
  EntityType: typeof PGliteLegacyTodo
): Promise<string> => {
  const metadata = getEntityMetadata(EntityType);
  const result = await adapter.internalQuery<{ definition: string }>(
    `SELECT pg_get_functiondef(procedure.oid) AS definition
     FROM pg_proc AS procedure
     JOIN pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
     WHERE namespace.nspname = $1::text AND procedure.proname = $2::text`,
    [metadata.namespace, `${metadata.tableName}_change_trigger_fn`]
  );
  return result.rows[0]?.definition ?? '';
};

const createDiskLegacyAdapter = async (dataDir: string, dbName: string): Promise<AiaoRxAdapterPGlite> => {
  const rx = {
    config: {
      dbName,
      entities: [AiaoRxChange, AiaoRxMigration, PGliteLegacyTodo]
    },
    context: {},
    connect: vi.fn(async () => undefined),
    dispatchEvent: vi.fn(),
    schemaManager: {
      getEntityMetadata: vi.fn(),
      getEntityTypeByTableName: vi.fn()
    }
  } as unknown as AiaoRx;
  const adapter = new AiaoRxAdapterPGlite(rx, { dataDir });
  adapters.add(adapter);
  await adapter.connect();
  return adapter;
};

/** 工作树插件后加的三张系统表：只读检出位的登记表（US-313）、提交的分叉点（US-314）与浅边界（US-329） */
const laterWorkingTreeTables = (rx: AiaoRx) =>
  rx.systemEntities.filter(EntityClass =>
    ['Worktree', 'CommitForkPoint', 'CommitShallow'].includes(getEntityMetadata(EntityClass).name)
  );

/** 提交工作树里的全部改动，交回提交 id。 */
const commitAll = async (rx: AiaoRx, message: string): Promise<string> => {
  const status = await rx.workingTree.status();
  const result = await rx.workingTree.commit(message, {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'working-tree-reopen',
    operationId: uuid()
  });
  if (!result.ok) throw new Error(`提交「${message}」没落库：${JSON.stringify(result.conflict)}`);
  return result.commitId;
};

afterEach(async () => {
  const pendingDatabases = Array.from(databases);
  databases.clear();
  await Promise.all(pendingDatabases.map(database => database.disconnectAll()));
  const pending = Array.from(adapters);
  adapters.clear();
  await Promise.all(pending.map(adapter => adapter.disconnect()));
  const directories = Array.from(temporaryDirectories);
  temporaryDirectories.clear();
  await Promise.all(directories.map(directory => rm(directory, { recursive: true, force: true })));
});

describe('PGlite system schema migration', () => {
  it('历史 A 指纹不能放行 B 迁移后的物理约束，A → B → A 重开必须拒绝', async () => {
    const create = await bootstrapFixture();
    const a = create(BootstrapVersionA);
    await a.connect('pglite');
    await a.disconnectAll();
    const metaA = getEntityMetadata(BootstrapVersionA);
    const metaB = getEntityMetadata(BootstrapVersionB);
    const checkA = compileCheckConstraint(metaA, metaA.checkMap.get('positive')!);
    const checkB = compileCheckConstraint(metaB, metaB.checkMap.get('nonnegative')!);
    const b = create(BootstrapVersionB, [
      {
        name: 'bootstrap-version-b',
        up: async executor => {
          await executor.query(
            `ALTER TABLE "bootstrap"."versioned" DROP CONSTRAINT "${checkA.name}", ADD CONSTRAINT "${checkB.name}" CHECK (${checkB.expression})`
          );
        },
        down: async () => undefined
      }
    ]);
    await b.connect('pglite');
    await b.disconnectAll();
    await expect(create(BootstrapVersionA).connect('pglite')).rejects.toBeInstanceOf(AiaoRxConstraintDriftError);
  });

  it('指纹命中仍补建磁盘库中丢失的业务表', async () => {
    const create = await bootstrapFixture();
    const initial = create(BootstrapVersionA);
    const adapter = await initial.connect('pglite');
    await adapter.internalQuery('DROP TABLE "bootstrap"."versioned" CASCADE');
    await initial.disconnectAll();
    const reopened = create(BootstrapVersionA);
    const current = await reopened.connect('pglite');
    expect(await current.isTableExisted(BootstrapVersionA)).toBe(true);
    await expect(current.checkEntityConstraints([BootstrapVersionA])).resolves.toBeUndefined();
  });

  it('AiaoRx.connect 自动升级磁盘旧库，旧 change 可切换分支并撤销', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'aiao-pglite-legacy-'));
    temporaryDirectories.add(dataDir);
    const dbName = `pglite-connect-migration-${++databaseIndex}`;
    const createDatabase = async (): Promise<{ rx: AiaoRx; adapter: AiaoRxAdapterPGlite }> => {
      const rx = new AiaoRx({
        dbName,
        entities: [PGliteLegacyTodo],
        sync: { local: { adapter: 'pglite' }, type: SyncType.None }
      });
      rx.adapter('pglite', database => new AiaoRxAdapterPGlite(database, { dataDir }));
      rx.use(aiaoRxPluginHistory);
      const adapter = await rx.connect('pglite');
      databases.add(rx);
      return { rx, adapter };
    };

    const initial = await createDatabase();
    const todo = initial.rx.entityManager.instantiate(PGliteLegacyTodo);
    todo.title = 'legacy';
    await todo.save();
    const legacyCreatedAt = new Date(Date.now() + 60_000);
    await initial.adapter.internalQuery(`DELETE FROM "rx"."rx_change"`);
    await initial.adapter.internalQuery(`DELETE FROM "rx"."rx_migration" WHERE "name" IN ($1, $2)`, [
      RX_SYSTEM_SCHEMA_WATERMARK,
      RX_CHANGE_CODEC_WATERMARK
    ]);
    await initial.adapter.internalQuery(
      `ALTER TABLE "rx"."rx_change" ALTER COLUMN "entityId" TYPE uuid USING "entityId"::uuid`
    );
    await initial.adapter.internalQuery(
      `INSERT INTO "rx"."rx_change"
       ("type", "namespace", "entity", "branchId", "entityId", "inversePatch", "patch", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5::uuid, $6, $7, $8, $8)`,
      ['INSERT', 'public', 'PGliteLegacyTodo', 'main', todo.id, null, '{"title":"legacy"}', legacyCreatedAt]
    );
    await initial.rx.disconnectAll();
    databases.delete(initial.rx);

    const reopened = await createDatabase();
    expect(await getEntityIdColumnType(reopened.adapter)).toBe('text');
    const changes = await reopened.adapter
      .getRepository<typeof AiaoRxChange, PGliteRepository<typeof AiaoRxChange>>(AiaoRxChange)
      .findAll({
        where: { combinator: 'and', rules: [{ field: 'entityId', operator: '=', value: todo.id }] }
      });
    expect(changes).toHaveLength(1);
    expect(changes[0].patch).toEqual({ title: 'legacy' });

    await reopened.rx.versionManager.createBranch('legacy-history');
    await reopened.rx.versionManager.switchBranch('legacy-history');
    expect(
      await reopened.adapter.getRepository(PGliteLegacyTodo).find({ where: { combinator: 'and', rules: [] } })
    ).toHaveLength(1);
    await reopened.rx.versionManager.switchBranch('main');

    // legacy-history 继承了这条旧 change：它在的时候撤销不了（US-315），删掉之后照常撤销
    const legacyTodos = () =>
      reopened.adapter.getRepository(PGliteLegacyTodo).find({ where: { combinator: 'and', rules: [] } });
    await reopened.rx.versionManager.history(PGliteLegacyTodo).undo();
    expect(await legacyTodos()).toHaveLength(1);
    await reopened.rx.versionManager.removeBranch('legacy-history');
    await reopened.rx.versionManager.history(PGliteLegacyTodo).undo();
    expect(await legacyTodos()).toHaveLength(0);
  });

  it('把旧 UUID entityId 升级为 text，保留旧 change，并且重复执行不改写水位', async () => {
    const adapter = await createLegacyDatabase();

    await adapter.migrateSystemSchema();

    expect(await getEntityIdColumnType(adapter)).toBe('text');
    const change = await adapter.internalQuery<{ entityId: string }>(
      `SELECT "entityId" FROM "rx"."rx_change" WHERE "id" = 1`
    );
    expect(change.rows[0]?.entityId).toBe('550e8400-e29b-41d4-a716-446655440000');
    const firstWatermarks = await getWatermarks(adapter);
    expect(firstWatermarks.map(row => row.name)).toEqual([RX_SYSTEM_SCHEMA_WATERMARK, RX_CHANGE_CODEC_WATERMARK]);

    await adapter.migrateSystemSchema();

    expect(await getWatermarks(adapter)).toEqual(firstWatermarks);
  });

  it('DDL 与 watermark 任一步失败都回滚，并允许下一次完整重试', async () => {
    const adapter = await createLegacyDatabase();
    await adapter.internalQuery(`
      CREATE FUNCTION "rx"."reject_codec_watermark"() RETURNS trigger AS $$
      BEGIN
        IF NEW."name" LIKE '__rx_change_codec__:%' THEN
          RAISE EXCEPTION 'injected codec watermark failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await adapter.internalQuery(`
      CREATE TRIGGER "reject_codec_watermark"
      BEFORE INSERT ON "rx"."rx_migration"
      FOR EACH ROW EXECUTE FUNCTION "rx"."reject_codec_watermark"()
    `);

    await expect(adapter.migrateSystemSchema()).rejects.toThrow('injected codec watermark failure');
    expect(await getEntityIdColumnType(adapter)).toBe('uuid');
    expect(await getWatermarks(adapter)).toEqual([]);

    await adapter.internalQuery(`DROP TRIGGER "reject_codec_watermark" ON "rx"."rx_migration"`);
    await expect(adapter.migrateSystemSchema()).resolves.toBeUndefined();
    expect(await getEntityIdColumnType(adapter)).toBe('text');
    expect((await getWatermarks(adapter)).map(row => row.name)).toEqual([
      RX_SYSTEM_SCHEMA_WATERMARK,
      RX_CHANGE_CODEC_WATERMARK
    ]);
  });

  it('旧 writer 持锁时中止升级且不启动业务 trigger，释放后可重试', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'aiao-pglite-migration-lock-'));
    temporaryDirectories.add(dataDir);
    const dbName = `pglite-migration-lock-${++databaseIndex}`;
    const initializer = await createDiskLegacyAdapter(dataDir, dbName);
    await initializer.internalQuery('CREATE SCHEMA IF NOT EXISTS "rx"');
    await initializer.internalQuery(`
      CREATE TABLE "rx"."rx_migration" (
        "id" serial PRIMARY KEY,
        "name" varchar NOT NULL,
        "executedAt" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await initializer.internalQuery(`
      CREATE TABLE "rx"."rx_change" (
        "id" serial PRIMARY KEY,
        "entityId" uuid NOT NULL
      )
    `);
    await initializer.createTables([PGliteLegacyTodo]);
    const legacyTodoTableName = getEntityMetadata(PGliteLegacyTodo).tableName;
    await initializer.internalQuery(
      `DROP TRIGGER "${legacyTodoTableName}_change_trigger" ON "public"."${legacyTodoTableName}"`
    );
    await initializer.internalQuery(`DROP FUNCTION "public"."${legacyTodoTableName}_change_trigger_fn"() CASCADE`);
    await initializer.disconnect();
    adapters.delete(initializer);

    const writer = await createDiskLegacyAdapter(dataDir, dbName);
    const migrator = await createDiskLegacyAdapter(dataDir, dbName);
    await writer.internalQuery('BEGIN');
    await writer.internalQuery(`INSERT INTO "rx"."rx_change" ("entityId") VALUES ($1::uuid)`, [
      '550e8400-e29b-41d4-a716-446655440001'
    ]);

    try {
      await expect(migrator.migrateSystemSchema()).rejects.toBeInstanceOf(AiaoRxSystemMigrationLockError);
      expect(await getEntityIdColumnType(migrator)).toBe('uuid');
      expect(await getWatermarks(migrator)).toEqual([]);
      expect(await getBusinessChangeTriggers(migrator)).toEqual([]);
    } finally {
      await writer.internalQuery('ROLLBACK');
      await writer.disconnect();
      adapters.delete(writer);
    }

    await expect(migrator.migrateSystemSchema()).resolves.toBeUndefined();
    expect(await getEntityIdColumnType(migrator)).toBe('text');
    expect((await getWatermarks(migrator)).map(row => row.name)).toEqual([
      RX_SYSTEM_SCHEMA_WATERMARK,
      RX_CHANGE_CODEC_WATERMARK
    ]);
    expect(await getBusinessChangeTriggers(migrator)).toEqual([`${legacyTodoTableName}_change_trigger`]);

    const currentPeer = await createDiskLegacyAdapter(dataDir, dbName);
    await expect(migrator.migrateSystemSchema()).resolves.toBeUndefined();
    await currentPeer.disconnect();
    adapters.delete(currentPeer);
  });

  it('升级旧 trigger 到 transaction-local setting，并保留激活分支', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'aiao-pglite-trigger-context-'));
    temporaryDirectories.add(dataDir);
    const dbName = `pglite-trigger-context-${++databaseIndex}`;
    const branchId = 'feature-before-trigger-migration';
    const createDatabase = async (): Promise<{ rx: AiaoRx; adapter: AiaoRxAdapterPGlite }> => {
      const rx = new AiaoRx({
        dbName,
        entities: [PGliteLegacyTodo],
        sync: { local: { adapter: 'pglite' }, type: SyncType.None }
      });
      rx.adapter('pglite', database => new AiaoRxAdapterPGlite(database, { dataDir }));
      rx.use(aiaoRxPluginHistory);
      const adapter = await rx.connect('pglite');
      databases.add(rx);
      return { rx, adapter };
    };

    const initial = await createDatabase();
    await initial.rx.versionManager.createBranch(branchId);
    await initial.rx.versionManager.switchBranch(branchId);
    const todoMetadata = getEntityMetadata(PGliteLegacyTodo);
    await initial.adapter.internalQuery(`
      CREATE OR REPLACE FUNCTION "${todoMetadata.namespace}"."${todoMetadata.tableName}_change_trigger_fn"()
      RETURNS TRIGGER AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await initial.adapter.internalQuery(`DELETE FROM "rx"."rx_migration" WHERE "name" = $1::text`, [
      RX_SYSTEM_SCHEMA_WATERMARK
    ]);
    await initial.adapter.internalQuery(
      `INSERT INTO "rx"."rx_migration" ("name", "executedAt") VALUES ($1::text, now())`,
      [`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}${RX_SYSTEM_SCHEMA_VERSION - 1}`]
    );
    await initial.rx.disconnectAll();
    databases.delete(initial.rx);

    const reopened = await createDatabase();
    const definition = await getChangeTriggerFunctionDefinition(reopened.adapter, PGliteLegacyTodo);
    expect(definition).toMatch(/current_setting\('rx\.transaction_id'(?:::text)?, true\)/);
    expect(definition).toContain(`'${branchId}'`);

    const todo = reopened.rx.entityManager.instantiate(PGliteLegacyTodo);
    todo.title = 'migrated trigger context';
    let transactionId = '';
    await reopened.adapter.transaction(async executor => {
      transactionId = executor.id;
      await executor.saveMany([todo]);
    });
    const change = await reopened.adapter.internalQuery<{ branchId: string; transactionId: string | null }>(
      `SELECT "branchId", "transactionId" FROM "rx"."rx_change" WHERE "entityId" = $1::text`,
      [encodeAiaoRxChangeEntityId(todo.id)]
    );
    const matchingChange = change.rows.find(row => row.transactionId === transactionId);
    expect(matchingChange).toEqual({ branchId, transactionId });
  });

  // FR-048 的「至多一个 active」那一半架在 `rx_branch.activeKey` 的可空唯一列上。该列是在
  // v4 水位线**之后**才进 schema 的，而既有库的升级路径只按表粒度补建、从不看列——不在这里补，
  // 那批库的约束就永远缺席，且不报任何错。
  it('给既有库补 activeKey 列与唯一索引，并回填当前 active 分支', async () => {
    const adapter = await createLegacyDatabase();
    await createLegacyBranchTable(adapter, [
      { id: 'main', activated: false },
      { id: 'feature-x', activated: true }
    ]);

    await adapter.migrateSystemSchema();

    expect(await getBranchColumns(adapter)).toContain('activeKey');
    expect(await getBranchIndexes(adapter)).toContain('idx_rx_rx_branch_activeKey');
    expect(await getBranchRows(adapter)).toEqual([
      { id: 'feature-x', activated: true, activeKey: ACTIVE_BRANCH_KEY },
      { id: 'main', activated: false, activeKey: null }
    ]);

    // 索引得真的在管事。只断言它存在的话，建到别的列上（比如 `activated`）照样能过，
    // 而那样的索引对「两行 active」毫无阻挡。
    await expect(
      adapter.internalQuery(`UPDATE "rx"."rx_branch" SET "activeKey" = $1::text WHERE "id" = 'main'`, [
        ACTIVE_BRANCH_KEY
      ])
    ).rejects.toThrow();
  });

  it('零 active 的既有库把 main 激活并写上哨兵值', async () => {
    const adapter = await createLegacyDatabase();
    await createLegacyBranchTable(adapter, [
      { id: 'main', activated: false },
      { id: 'feature-x', activated: false }
    ]);

    await adapter.migrateSystemSchema();

    expect(await getBranchRows(adapter)).toEqual([
      { id: 'feature-x', activated: false, activeKey: null },
      { id: 'main', activated: true, activeKey: ACTIVE_BRANCH_KEY }
    ]);
  });

  it('多 active 的既有库整体回滚，不猜一个留下', async () => {
    const adapter = await createLegacyDatabase();
    await createLegacyBranchTable(adapter, [
      { id: 'feature-x', activated: true },
      { id: 'main', activated: true }
    ]);

    await expect(adapter.migrateSystemSchema()).rejects.toBeInstanceOf(AmbiguousActiveBranchError);

    // 「整体回滚」要连**同一次迁移里的其它步骤**一起验，只看列没加回来是不够的：
    // entityId 的 ALTER 排在补列之前，它留在库里就说明这次升级其实是半截的。
    expect(await getBranchColumns(adapter)).not.toContain('activeKey');
    expect(await getBranchIndexes(adapter)).not.toContain('idx_rx_rx_branch_activeKey');
    expect(await getWatermarks(adapter)).toEqual([]);
    expect(await getEntityIdColumnType(adapter)).toBe('uuid');
  });

  // 这一步在**每一次** `migrateSystemSchema()` 上都会跑，新库也不例外：水位线是本方法最后
  // 才写的，所以第一次 connect() 同样走完整条升级路径。回填因此必须幂等到**一行都不写**，
  // 而不只是「写回同一个值」——`rx_branch` 挂着 NOTIFY 触发器，白写一遍就会异步派发出一条
  // `inversePatch:{}` 的裸 AiaoRxBranch UPDATE 事件，落进调用方的事件流里（清库后的下一个用例、
  // 或者业务侧的 `ENTITY_LOCAL_UPDATE_EVENT` 订阅），且没有任何东西会报错。
  it('库已是目标形态时一行都不写', async () => {
    const adapter = await createLegacyDatabase();
    await createLegacyBranchTable(adapter, [
      { id: 'main', activated: true },
      { id: 'feature-x', activated: false }
    ]);
    // 手工补到「当前形态」：列、唯一索引、哨兵值都已就位，只差水位线——这正是新库第一次
    // 走到这里时的样子。
    await adapter.internalQuery(`ALTER TABLE "rx"."rx_branch" ADD COLUMN "activeKey" varchar`);
    await adapter.internalQuery(
      `CREATE UNIQUE INDEX "idx_rx_rx_branch_activeKey" ON "rx"."rx_branch" ("activeKey" bpchar_ops)`
    );
    await adapter.internalQuery(`UPDATE "rx"."rx_branch" SET "activeKey" = $1::text WHERE "id" = 'main'`, [
      ACTIVE_BRANCH_KEY
    ]);
    const versionsBefore = await getBranchRowVersions(adapter);

    await adapter.migrateSystemSchema();

    expect(await getBranchRowVersions(adapter)).toEqual(versionsBefore);
    expect(await getBranchRows(adapter)).toEqual([
      { id: 'feature-x', activated: false, activeKey: null },
      { id: 'main', activated: true, activeKey: ACTIVE_BRANCH_KEY }
    ]);
  });

  // 可写检出位在 `activeKey` 上写自己的持有键（US-314 B1.2）。这一步从前把「不是 active 行的非空键」
  // 一律清掉——那时这一列只有哨兵一种非空值。持有键不是哨兵：清掉它等于把检出位手里的分支悄悄放掉，
  // 唯一索引从此拦不住别的检出位再拿它，也没有任何东西会报错。
  describe('可写检出位的持有键（US-314 B1.2）', () => {
    const holderKey = WorktreeTableSet.of('wt_held', []).holderKey;

    /**
     * 造一张「当前形态、只差水位线」的分支表，再按给定的键回填。
     *
     * @param branches - 分支行与各自的 `activeKey`
     */
    const createCurrentBranchTable = async (
      adapter: AiaoRxAdapterPGlite,
      branches: ReadonlyArray<{ id: string; activated: boolean; activeKey: string | null }>
    ): Promise<void> => {
      await createLegacyBranchTable(adapter, branches);
      await adapter.internalQuery(`ALTER TABLE "rx"."rx_branch" ADD COLUMN "activeKey" varchar`);
      await adapter.internalQuery(
        `CREATE UNIQUE INDEX "idx_rx_rx_branch_activeKey" ON "rx"."rx_branch" ("activeKey" bpchar_ops)`
      );
      for (const branch of branches) {
        await adapter.internalQuery(`UPDATE "rx"."rx_branch" SET "activeKey" = $1::text WHERE "id" = $2::text`, [
          branch.activeKey,
          branch.id
        ]);
      }
    };

    it('重跑迁移不抹持有键，也不重写任何一行', async () => {
      const adapter = await createLegacyDatabase();
      await createCurrentBranchTable(adapter, [
        { id: 'main', activated: true, activeKey: ACTIVE_BRANCH_KEY },
        { id: 'feature-x', activated: false, activeKey: holderKey }
      ]);
      const versionsBefore = await getBranchRowVersions(adapter);

      await adapter.migrateSystemSchema();

      expect(await getBranchRowVersions(adapter)).toEqual(versionsBefore);
      expect(await getBranchRows(adapter)).toEqual([
        { id: 'feature-x', activated: false, activeKey: holderKey },
        { id: 'main', activated: true, activeKey: ACTIVE_BRANCH_KEY }
      ]);
    });

    // 主检出位停在一条分支上（`activated`），这条分支的 `activeKey` 却是别人的持有键：两边都认为分支是自己的。
    // 回填哨兵等于替主检出位把它抢过来，只能整条迁移回滚，留给人去看。
    it('主检出位停着的分支上是持有键时整体回滚', async () => {
      const adapter = await createLegacyDatabase();
      await createCurrentBranchTable(adapter, [
        { id: 'main', activated: true, activeKey: holderKey },
        { id: 'feature-x', activated: false, activeKey: null }
      ]);

      await expect(adapter.migrateSystemSchema()).rejects.toBeInstanceOf(WorktreeBranchHeldError);

      expect(await getBranchRows(adapter)).toEqual([
        { id: 'feature-x', activated: false, activeKey: null },
        { id: 'main', activated: true, activeKey: holderKey }
      ]);
      expect(await getWatermarks(adapter)).toEqual([]);
      expect(await getEntityIdColumnType(adapter)).toBe('uuid');
    });

    // 零 active 的恢复目标是确定的 main，而 main 在可写检出位手里。点亮它就是抢，换一条点亮是替用户切分支。
    it('零 active 而 main 被持有时整体回滚，不抢持有键', async () => {
      const adapter = await createLegacyDatabase();
      await createCurrentBranchTable(adapter, [
        { id: 'main', activated: false, activeKey: holderKey },
        { id: 'feature-x', activated: false, activeKey: null }
      ]);

      await expect(adapter.migrateSystemSchema()).rejects.toBeInstanceOf(WorktreeBranchHeldError);

      expect(await getBranchRows(adapter)).toEqual([
        { id: 'feature-x', activated: false, activeKey: null },
        { id: 'main', activated: false, activeKey: holderKey }
      ]);
      expect(await getWatermarks(adapter)).toEqual([]);
    });
  });

  // 系统模式升级会改触发器的形状：影子表集的触发器同样是旧的，要按各自持有分支重建（US-314 B1.3）。
  // 迁移跑在插件装好之前，读不到检出位登记表，靠的是持有键本身就是表集后缀。
  describe('可写检出位的表集（US-314 B1.3）', () => {
    /** 真库：带业务实体与历史插件，系统迁移能整条跑完 */
    const createMemoryDatabase = async (): Promise<{ rx: AiaoRx; adapter: AiaoRxAdapterPGlite }> => {
      const rx = new AiaoRx({
        dbName: `pglite-worktree-table-set-${++databaseIndex}`,
        entities: [PGliteLegacyTodo],
        sync: { local: { adapter: 'pglite' }, type: SyncType.None }
      });
      rx.adapter('pglite', database => new AiaoRxAdapterPGlite(database, { store: 'memory' }));
      rx.use(aiaoRxPluginHistory);
      const adapter = await rx.connect('pglite');
      databases.add(rx);
      return { rx, adapter };
    };

    /** 把系统模式水位退回上一版，让 migrateSystemSchema 整条重跑 */
    const rewindSystemSchema = async (adapter: AiaoRxAdapterPGlite): Promise<void> => {
      await adapter.internalQuery(`DELETE FROM "rx"."rx_migration" WHERE "name" = $1::text`, [
        RX_SYSTEM_SCHEMA_WATERMARK
      ]);
      await adapter.internalQuery(`INSERT INTO "rx"."rx_migration" ("name", "executedAt") VALUES ($1::text, now())`, [
        `${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}${RX_SYSTEM_SCHEMA_VERSION - 1}`
      ]);
    };

    it('给每一套现存的影子表集按持有分支重建触发器', async () => {
      const { rx, adapter } = await createMemoryDatabase();
      const tableSet = WorktreeTableSet.of('wt_mig', [PGliteLegacyTodo]);
      await rx.versionManager.createBranch('held');
      await adapter.internalQuery(`UPDATE "rx"."rx_branch" SET "activeKey" = $1::text WHERE "id" = 'held'`, [
        tableSet.holderKey
      ]);
      await adapter.transaction(
        executor =>
          adapter.createWorktreeTableSet(executor, tableSet, {
            branchId: 'held',
            actions: { inserts: new Map(), updates: new Map(), deletes: new Map() }
          }),
        false
      );
      // 模拟升级前的旧触发器：先把影子表的触发器删光，迁移要把它们按持有分支建回来
      for (const statement of remove_all_triggers_sql(adapter, tableSet).split('---STATEMENT_SEPARATOR---')) {
        if (statement.trim()) await adapter.internalQuery(statement.trim());
      }
      for (const statement of remove_all_triggers_sql(adapter, WorktreeTableSet.MAIN).split(
        '---STATEMENT_SEPARATOR---'
      )) {
        if (statement.trim()) await adapter.internalQuery(statement.trim());
      }
      await adapter.internalQuery('ALTER TABLE "rx"."rx_change" DROP COLUMN "tableSetSuffix"');
      await rewindSystemSchema(adapter);

      await adapter.migrateSystemSchema();

      const metadata = getEntityMetadata(PGliteLegacyTodo);
      const id = uuid();
      await adapter.internalQuery(
        `INSERT INTO "public$wt_mig"."${metadata.tableName}" ("id", "title", "createdAt", "updatedAt")
         VALUES ($1::uuid, $2::text, now(), now())`,
        [id, 'in worktree']
      );
      const change = await adapter.internalQuery<{ branchId: string; tableSetSuffix: string | null }>(
        `SELECT "branchId", "tableSetSuffix" FROM "rx"."rx_change" WHERE "entityId" = $1::text`,
        [encodeAiaoRxChangeEntityId(id)]
      );
      expect(change.rows).toEqual([{ branchId: 'held', tableSetSuffix: tableSet.suffix }]);
      const main = new PGliteLegacyTodo({ title: 'main after migration' });
      await main.save();
      const mainChange = await adapter.internalQuery<{ tableSetSuffix: string | null }>(
        `SELECT "tableSetSuffix" FROM "rx"."rx_change" WHERE "entityId" = $1::text`,
        [encodeAiaoRxChangeEntityId(main.id)]
      );
      expect(mainChange.rows).toEqual([{ tableSetSuffix: null }]);
    });

    it('认不出的持有键整体回滚：不知道该重建哪一套表', async () => {
      const { rx, adapter } = await createMemoryDatabase();
      await rx.versionManager.createBranch('held');
      await adapter.internalQuery(`UPDATE "rx"."rx_branch" SET "activeKey" = '*worktree:wt1*' WHERE "id" = 'held'`);
      await rewindSystemSchema(adapter);

      await expect(adapter.migrateSystemSchema()).rejects.toThrow(/持有键/);

      expect((await getWatermarks(adapter)).map(row => row.name)).not.toContain(RX_SYSTEM_SCHEMA_WATERMARK);
    });
  });

  // US-218 FR-021：模式 7 给 AiaoRxChange 加 rejectedAt / rejection 两列。既有库按表粒度补建、从不看列，
  // 不在迁移里补，那批库第一次收到拒绝回执时写本地就会因列不存在而失败。
  it('模式 7 升级后记录物理表集来源，旧日志为空，重复迁移保持不变', async () => {
    const adapter = await createLegacyDatabase();
    await adapter.internalQuery(
      `INSERT INTO "rx"."rx_migration" ("name", "executedAt") VALUES ($1, now()), ($2, now())`,
      ['__rx_system_schema__:7', RX_CHANGE_CODEC_WATERMARK]
    );

    await adapter.migrateSystemSchema();

    const columns = await adapter.internalQuery<{ is_nullable: string; column_default: string | null }>(
      `SELECT is_nullable, column_default FROM information_schema.columns
       WHERE table_schema = 'rx' AND table_name = 'rx_change' AND column_name = 'tableSetSuffix'`
    );
    expect(columns.rows).toEqual([{ is_nullable: 'YES', column_default: null }]);
    const changes = await adapter.internalQuery<{ tableSetSuffix: string | null }>(
      `SELECT "tableSetSuffix" FROM "rx"."rx_change"`
    );
    expect(changes.rows).toEqual([{ tableSetSuffix: null }]);
    const watermarks = await getWatermarks(adapter);
    expect(watermarks.map(row => row.name)).toContain(RX_SYSTEM_SCHEMA_WATERMARK);

    await adapter.migrateSystemSchema();
    expect(await getWatermarks(adapter)).toEqual(watermarks);
  });

  it('模式 8 的库升级后 AiaoRxSync 多出可空的 remoteBackendId，旧行为空，重复迁移不报错', async () => {
    const adapter = await createLegacyDatabase();
    await adapter.internalQuery(`
      CREATE TABLE "rx"."rx_sync" (
        "id" varchar PRIMARY KEY,
        "lastPullRemoteChangeId" integer
      )
    `);
    await adapter.internalQuery(
      `INSERT INTO "rx"."rx_sync" ("id", "lastPullRemoteChangeId") VALUES ('public:Todo:main', 42)`
    );
    await adapter.internalQuery(
      `INSERT INTO "rx"."rx_migration" ("name", "executedAt") VALUES ($1, now()), ($2, now())`,
      [`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}8`, RX_CHANGE_CODEC_WATERMARK]
    );

    await adapter.migrateSystemSchema();

    const readBackendIdColumn = () =>
      adapter.internalQuery<{ is_nullable: string; column_default: string | null }>(
        `SELECT is_nullable, column_default FROM information_schema.columns
         WHERE table_schema = 'rx' AND table_name = 'rx_sync' AND column_name = 'remoteBackendId'`
      );
    expect((await readBackendIdColumn()).rows).toEqual([{ is_nullable: 'YES', column_default: null }]);
    const rows = await adapter.internalQuery<{ lastPullRemoteChangeId: number; remoteBackendId: string | null }>(
      `SELECT "lastPullRemoteChangeId", "remoteBackendId" FROM "rx"."rx_sync"`
    );
    expect(rows.rows).toEqual([{ lastPullRemoteChangeId: 42, remoteBackendId: null }]);
    expect((await getWatermarks(adapter)).map(row => row.name)).toContain(RX_SYSTEM_SCHEMA_WATERMARK);

    await adapter.internalQuery(`DELETE FROM "rx"."rx_migration" WHERE "name" = $1::text`, [
      RX_SYSTEM_SCHEMA_WATERMARK
    ]);
    await expect(adapter.migrateSystemSchema()).resolves.toBeUndefined();
    expect((await readBackendIdColumn()).rows).toHaveLength(1);
  });

  it('模式 6 的库升级后 AiaoRxChange 多出可空的 rejectedAt、rejection，旧行两列为空', async () => {
    const adapter = await createLegacyDatabase();
    await markSystemSchemaVersion6(adapter);

    await adapter.migrateSystemSchema();

    expect(await getChangeRejectionColumns(adapter)).toEqual([
      { column_name: 'rejectedAt', is_nullable: 'YES', column_default: null },
      { column_name: 'rejection', is_nullable: 'YES', column_default: null }
    ]);
    const rows = await adapter.internalQuery<{ rejectedAt: Date | null; rejection: unknown }>(
      `SELECT "rejectedAt", "rejection" FROM "rx"."rx_change"`
    );
    expect(rows.rows).toEqual([{ rejectedAt: null, rejection: null }]);
    expect((await getWatermarks(adapter)).map(watermark => watermark.name)).toContain(RX_SYSTEM_SCHEMA_WATERMARK);
  });

  it('两列已在、水位线仍停在模式 6 时重复迁移不报错', async () => {
    const adapter = await createLegacyDatabase();
    await markSystemSchemaVersion6(adapter);
    await adapter.migrateSystemSchema();
    // 退回模式 6 的水位线，模拟「列已补上、水位线未写」的库再走一遍升级。
    await adapter.internalQuery(`DELETE FROM "rx"."rx_migration" WHERE "name" = $1::text`, [
      RX_SYSTEM_SCHEMA_WATERMARK
    ]);

    await expect(adapter.migrateSystemSchema()).resolves.toBeUndefined();

    expect(await getChangeRejectionColumns(adapter)).toHaveLength(2);
  });

  // 工作树插件后加的两张系统表：只读检出位的登记表（US-313）与提交的分叉点（US-314）。在它们出现之前建的库上重开，
  // 连接期要把它们补建出来、旧数据与旧提交都还在；旧提交没有分叉点，从它建分支报 fork_point_unknown（RV-083 P2-3）
  it('工作树插件后加的系统表：既有库重开时补建，旧提交照常可读，旧提交建不了分支、新提交建得了', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'aiao-pglite-working-tree-reopen-'));
    temporaryDirectories.add(dataDir);
    const dbName = `pglite-working-tree-reopen-${++databaseIndex}`;
    const open = async (): Promise<{ rx: AiaoRx; adapter: AiaoRxAdapterPGlite }> => {
      const rx = new AiaoRx({
        dbName,
        entities: [PGliteLegacyTodo],
        sync: { local: { adapter: 'pglite' }, type: SyncType.None }
      });
      rx.adapter('pglite', database => new AiaoRxAdapterPGlite(database, { dataDir }));
      rx.use(aiaoRxPluginHistory);
      rx.use(aiaoRxPluginWorkingTree);
      const adapter = await rx.connect('pglite');
      databases.add(rx);
      return { rx, adapter };
    };
    const saveTodo = async (rx: AiaoRx, title: string) => {
      const todo = rx.entityManager.instantiate(PGliteLegacyTodo);
      todo.title = title;
      await todo.save();
    };

    const initial = await open();
    await initial.rx.workingTree.enable();
    await saveTodo(initial.rx, 'old');
    const oldCommit = await commitAll(initial.rx, 'old');
    // 退回三张表出现之前的形状
    await initial.adapter.internalQuery(`DROP TABLE "rx"."rx_worktree"`);
    await initial.adapter.internalQuery(`DROP TABLE "rx"."rx_commit_fork_point"`);
    await initial.adapter.internalQuery(`DROP TABLE "rx"."rx_commit_shallow"`);
    await initial.rx.disconnectAll();
    databases.delete(initial.rx);

    const reopened = await open();
    for (const EntityClass of laterWorkingTreeTables(reopened.rx)) {
      expect(await reopened.adapter.isTableExisted(EntityClass)).toBe(true);
    }
    expect(
      await reopened.adapter.getRepository(PGliteLegacyTodo).find({ where: { combinator: 'and', rules: [] } })
    ).toHaveLength(1);
    expect((await reopened.rx.workingTree.listCommits()).entries.map(entry => entry.commitId)).toContain(oldCommit);
    await expect(reopened.rx.workingTree.checkBranchFromCommit(oldCommit)).resolves.toEqual({
      ok: false,
      reason: 'fork_point_unknown'
    });

    await saveTodo(reopened.rx, 'new');
    const newCommit = await commitAll(reopened.rx, 'new');
    await expect(reopened.rx.workingTree.createBranchFromCommit('from-new', newCommit)).resolves.toMatchObject({
      ok: true
    });
  });

  it('高版本水位在 ALTER 或业务写入前 fail-fast', async () => {
    const adapter = await createLegacyDatabase();
    await adapter.internalQuery(`INSERT INTO "rx"."rx_migration" ("name") VALUES ('__rx_change_codec__:2')`);

    await expect(adapter.migrateSystemSchema()).rejects.toBeInstanceOf(UnsupportedAiaoRxSystemVersionError);

    expect(await getEntityIdColumnType(adapter)).toBe('uuid');
    const changes = await adapter.internalQuery<{ entityId: string }>(`SELECT "entityId" FROM "rx"."rx_change"`);
    expect(changes.rows).toEqual([{ entityId: '550e8400-e29b-41d4-a716-446655440000' }]);
  });
});
