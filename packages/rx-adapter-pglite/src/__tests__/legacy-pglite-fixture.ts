/**
 * 造「`@aiao/rxdb` 时代的旧库」：先用现在的代码建库写数据，再把它降级成 0.0.28 的形状（schema `rxdb`、表 `rxdb.rxdb_*`、
 * 旧名通知触发器、旧函数体、旧行名、旧名密钥环）。
 *
 * @remarks
 * **本文件里的旧名是故意的**——它们是升级用例的输入，不能被改名替换改掉。
 *
 * 降级不靠反向 `RENAME`：那样造出来的旧库与升级代码用同一套取名推算，推算错了两边一起错、用例照样绿。
 * 这里拿现在的建表语句按旧名重放，让 PostgreSQL 自己给主键、序列、非空约束、截短的索引起旧名——与 0.0.28
 * 当年建库时同一个来源；再把数据逐表拷过去、序列读数带过去、现名对象整个删掉。
 */
import { getEntityMetadata, WorktreeTableSet, type AiaoRxIdentity, type EntityType } from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import type { PGliteQueryable } from '../backup/pglite-backup-compat.js';
import { create_tables_statements } from '../table/create_tables_sql.js';

/**
 * 把适配器的内部查询包成 {@link PGliteQueryable}。
 *
 * @param adapter - 已连接的适配器
 * @returns 查询入口
 */
export const adapterQueryable = (adapter: AiaoRxAdapterPGlite): PGliteQueryable => ({
  query: <T>(sql: string, params?: unknown[]) => adapter.internalQuery<T>(sql, params)
});

/** 夹具能造的旧库版本：0.0.28 是 7，0.0.29 是 9；8 是开发分支上标过的号。 */
export type LegacySystemSchemaVersion = 7 | 8 | 9;

/** 降级要用到的、只能在连着现名库时拿到的东西。 */
export interface LegacyFixtureCapture {
  /** 系统表的现名建表语句（不含建 schema）。 */
  readonly systemTableStatements: readonly string[];
}

/** 系统实体：现名命名空间 `rx` 下的那些。 */
const systemEntitiesOf = (adapter: AiaoRxAdapterPGlite): EntityType[] =>
  adapter.rx.config.entities.filter(EntityType => getEntityMetadata(EntityType).namespace === 'rx');

/**
 * 在现名库还连着时，记下系统表的建表语句。
 *
 * @param adapter - 已连接的适配器
 * @returns 降级要用的捕获
 */
export const captureLegacyFixture = async (adapter: AiaoRxAdapterPGlite): Promise<LegacyFixtureCapture> => {
  const statements = await create_tables_statements(adapter, WorktreeTableSet.MAIN, systemEntitiesOf(adapter));
  return { systemTableStatements: statements.filter(statement => !/^CREATE SCHEMA/i.test(statement.trim())) };
};

/** 现名建表语句 → 旧名：顺序要紧，`idx_rx_rx_` 必须先于 `idx_rx_`。 */
const LEGACY_DDL_REWRITES: ReadonlyArray<readonly [RegExp, string]> = [
  [/"rx"\."rx_/g, '"rxdb"."rxdb_'],
  [/"rx\.rx_/g, '"rxdb.rxdb_'],
  [/"idx_rx_rx_/g, '"idx_rxdb_rxdb_'],
  [/"idx_rx_/g, '"idx_rxdb_']
];

const toLegacyDdl = (statement: string): string =>
  LEGACY_DDL_REWRITES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), statement);

/** 0.0.28 之后才有的系统表：造 7 时删掉。 */
const TABLES_ADDED_AFTER_7 = [
  'rxdb_grant_state',
  'rxdb_sync_bucket_progress',
  'rxdb_sync_bucket_row',
  'rxdb_sync_identity_binding',
  'rxdb_worktree',
  'rxdb_commit_fork_point'
];

const legacyTableOf = (table: string): string => table.replace(/^rx_/, 'rxdb_');

/** 旧库夹具认得的两个身份：库的主人与另一个人。 */
export const LEGACY_FIXTURE_OWNER: AiaoRxIdentity = { scope: 'https://legacy-upgrade.example', subject: 'anon' };
export const LEGACY_FIXTURE_STRANGER: AiaoRxIdentity = { scope: LEGACY_FIXTURE_OWNER.scope, subject: 'someone-else' };

/**
 * {@link LEGACY_FIXTURE_OWNER} 的两种身份摘要，写死的真实值：`legacy` 由 npm 上的 0.0.29 算出，`current` 是 0.0.30 起落盘的值。
 *
 * @remarks
 * 不用现在的代码算：摘要的算法变了，用同一份代码造出来的旧库与被测代码一起变，用例照样绿。
 */
export const OWNER_DIGESTS = {
  legacy: '8f011970b3fc75941735bb22c8a2b0ecb1e953e91cd0810ccadb6d146ce9656a',
  current: 'bd034c8e668364aa96cbbc24c36cc9e7ce9b77af0ac802725046fcd97d03b148'
} as const;

/** 现行摘要 → 0.0.29 的摘要；不是 {@link LEGACY_FIXTURE_OWNER} 的就抛错，夹具不猜。 */
const toLegacyDigest = (digest: string): string => {
  if (digest !== OWNER_DIGESTS.current) throw new Error(`旧库夹具没有登记身份摘要 ${digest} 在 0.0.29 的值`);
  return OWNER_DIGESTS.legacy;
};

const IDENTITY_ROW_PREFIX = '__rx_identity__:';

/** 现名迁移表行名 → 旧行名（造夹具用的反向规则）。 */
const toLegacyMigrationName = (name: string, version: LegacySystemSchemaVersion): string => {
  if (name.startsWith(IDENTITY_ROW_PREFIX)) {
    return `__rxdb_identity__:${toLegacyDigest(name.slice(IDENTITY_ROW_PREFIX.length))}`;
  }
  if (name.startsWith('__rx_system_schema__:')) return `__rxdb_system_schema__:${version}`;
  if (!name.startsWith('__rx_')) return name;
  return `__rxdb_${name.slice('__rx_'.length)}`.replace(/:@aiao\/rx-/, ':@aiao/rxdb-');
};

const copySystemTables = async (pg: PGliteQueryable, tables: readonly string[]): Promise<void> => {
  for (const table of tables) {
    const columns = await pg.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'rx' AND table_name = $1 ORDER BY ordinal_position`,
      [table]
    );
    const list = columns.rows.map(row => `"${row.column_name}"`).join(', ');
    await pg.query(`INSERT INTO "rxdb"."${legacyTableOf(table)}" (${list}) SELECT ${list} FROM "rx"."${table}"`);
  }
};

const copySequences = async (pg: PGliteQueryable, tables: readonly string[]): Promise<void> => {
  for (const table of tables) {
    const owned = await pg.query<{ sequence: string; column: string }>(
      `SELECT s.relname AS "sequence", a.attname AS "column"
       FROM pg_depend d
       JOIN pg_class s ON s.oid = d.objid AND s.relkind = 'S'
       JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
       WHERE d.classid = 'pg_class'::regclass AND d.refobjid = $1::regclass AND d.deptype = 'a'`,
      [`"rx"."${table}"`]
    );
    for (const { sequence, column } of owned.rows) {
      const state = await pg.query<{ last_value: string; is_called: boolean }>(
        `SELECT last_value::text AS last_value, is_called FROM "rx"."${sequence}"`
      );
      const { last_value, is_called } = state.rows[0]!;
      await pg.query(`SELECT setval(pg_get_serial_sequence($1, $2), $3::bigint, $4)`, [
        `"rxdb"."${legacyTableOf(table)}"`,
        column,
        last_value,
        is_called
      ]);
    }
  }
};

/** 业务表的变更触发器函数改回旧名：旧函数体写的是旧表名与旧 GUC。 */
const rewriteTriggerBodiesToLegacy = async (pg: PGliteQueryable): Promise<void> => {
  const functions = await pg.query<{ definition: string }>(
    `SELECT pg_get_functiondef(p.oid) AS definition FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND strpos(p.prosrc, '"rx"."rx_change"') > 0`
  );
  for (const { definition } of functions.rows) {
    await pg.query(
      definition
        .replaceAll('"rx"."rx_change"', '"rxdb"."rxdb_change"')
        .replaceAll("'rx.transaction_id'", "'rxdb.transaction_id'")
    );
  }
};

const rewriteMigrationRowsToLegacy = async (pg: PGliteQueryable, version: LegacySystemSchemaVersion): Promise<void> => {
  const rows = await pg.query<{ id: number; name: string }>(`SELECT "id", "name" FROM "rxdb"."rxdb_migration"`);
  for (const { id, name } of rows.rows) {
    // 0.0.28 没有引导指纹、身份绑定与同步插件的认领行
    const dropIn7 = name.startsWith('__rx_bootstrap__') || name.startsWith('__rx_identity') || name.includes(':sync:');
    if (version === 7 && dropIn7) {
      await pg.query(`DELETE FROM "rxdb"."rxdb_migration" WHERE "id" = $1`, [id]);
      continue;
    }
    await pg.query(`UPDATE "rxdb"."rxdb_migration" SET "name" = $1 WHERE "id" = $2`, [
      toLegacyMigrationName(name, version),
      id
    ]);
  }
};

/** 同步插件的身份绑定行：指纹换成 0.0.29 的值。 */
const rewriteSyncIdentityToLegacy = async (pg: PGliteQueryable): Promise<void> => {
  const rows = await pg.query<{ id: string; identityFingerprint: string }>(
    `SELECT "id", "identityFingerprint" FROM "rxdb"."rxdb_sync_identity_binding"`
  );
  for (const { id, identityFingerprint } of rows.rows) {
    await pg.query(`UPDATE "rxdb"."rxdb_sync_identity_binding" SET "identityFingerprint" = $1 WHERE "id" = $2`, [
      toLegacyDigest(identityFingerprint),
      id
    ]);
  }
};

const downgradeKeyring = async (pg: PGliteQueryable): Promise<void> => {
  const exists = await pg.query<{ present: boolean }>(`SELECT to_regclass('rx_db_keyring') IS NOT NULL AS present`);
  if (!exists.rows[0]?.present) return;
  // 建表语句照抄 0.0.28 的 `rxdb_db_keyring`，主键与非空约束的旧名由 PostgreSQL 自己起
  await pg.query(`
    CREATE TABLE rxdb_db_keyring (
      id TEXT PRIMARY KEY,
      "createdAt" BIGINT NOT NULL,
      kdf TEXT NOT NULL,
      salt TEXT NOT NULL,
      kid TEXT NOT NULL,
      verifier TEXT NOT NULL
    )
  `);
  await pg.query(`INSERT INTO rxdb_db_keyring SELECT * FROM rx_db_keyring`);
  await pg.query(`DROP TABLE rx_db_keyring`);
};

/** 造 7 时把 0.0.28 之后才加的列与表去掉，形状贴近真实的 0.0.28 库。 */
const stripObjectsAddedAfter = async (pg: PGliteQueryable, version: LegacySystemSchemaVersion): Promise<void> => {
  if (version === 9) return;
  await pg.query(`ALTER TABLE "rxdb"."rxdb_sync" DROP COLUMN "remoteBackendId"`);
  if (version === 8) return;
  await pg.query(`ALTER TABLE "rxdb"."rxdb_change" DROP COLUMN "tableSetSuffix"`);
  for (const table of TABLES_ADDED_AFTER_7) await pg.query(`DROP TABLE IF EXISTS "rxdb"."${table}" CASCADE`);
};

const runDowngrade = async (
  db: PGliteQueryable,
  capture: LegacyFixtureCapture,
  tables: readonly string[],
  version: LegacySystemSchemaVersion
): Promise<void> => {
  await db.query('CREATE SCHEMA "rxdb"');
  for (const statement of capture.systemTableStatements) await db.query(toLegacyDdl(statement));
  await copySystemTables(db, tables);
  await copySequences(db, tables);
  // 外键是 DEFERRABLE INITIALLY DEFERRED：拷完数据先把挂起的检查跑掉，否则后面的 ALTER TABLE 报「有挂起的触发器事件」
  await db.query('SET CONSTRAINTS ALL IMMEDIATE');
  await db.query('DROP SCHEMA "rx" CASCADE');
  await rewriteTriggerBodiesToLegacy(db);
  for (const table of ['rxdb_change', 'rxdb_branch', 'rxdb_migration']) {
    await db.query(
      `CREATE TRIGGER "${table}_notify_trigger" AFTER INSERT OR UPDATE OR DELETE ON "rxdb"."${table}"
       FOR EACH ROW EXECUTE FUNCTION notify_change()`
    );
  }
  await rewriteMigrationRowsToLegacy(db, version);
  if (tables.includes('rx_sync_identity_binding')) await rewriteSyncIdentityToLegacy(db);
  await downgradeKeyring(db);
  await stripObjectsAddedAfter(db, version);
};

/**
 * 把现名库降级成旧库，整段在一个事务里。
 *
 * @param db - 查询入口：直接开在磁盘数据目录上的 PGlite，或连着内存库的适配器（{@link adapterQueryable}）
 * @param capture - 连着现名库时记下的建表语句
 * @param version - 旧库标成哪个系统 schema 版本
 *
 * @remarks
 * 用显式的 `BEGIN` / `COMMIT` 而不是 `transaction()`：适配器的事务会先设事务 ID、挂延迟约束，降级不需要那些，
 * 只需要「全做或全不做」。
 */
export const downgradeToLegacyDatabase = async (
  db: PGliteQueryable,
  capture: LegacyFixtureCapture,
  version: LegacySystemSchemaVersion
): Promise<void> => {
  const tables = (
    await db.query<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'rx' ORDER BY 1`)
  ).rows.map(row => row.tablename);
  await db.query('BEGIN');
  try {
    await runDowngrade(db, capture, tables, version);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
};

/** 目录快照：比对「升级库」与「新库」是否逐项相同。 */
export interface CatalogSnapshot {
  readonly schemas: readonly string[];
  readonly relations: readonly string[];
  readonly constraints: readonly string[];
  readonly triggers: readonly string[];
  readonly functions: readonly string[];
}

const strings = async (pg: PGliteQueryable, sql: string): Promise<string[]> =>
  (await pg.query<{ value: string }>(sql)).rows.map(row => row.value);

/**
 * 读目录快照（用户 schema 里的 schema、关系、约束、触发器、函数），按名字排序。
 *
 * @param pg - 可查询的入口
 * @returns 快照
 */
export const readCatalogSnapshot = async (pg: PGliteQueryable): Promise<CatalogSnapshot> => ({
  schemas: await strings(
    pg,
    `SELECT nspname AS value FROM pg_namespace
     WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema' ORDER BY 1`
  ),
  relations: await strings(
    pg,
    `SELECT n.nspname || '.' || c.relname || ':' || c.relkind::text AS value FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') ORDER BY 1`
  ),
  constraints: await strings(
    pg,
    `SELECT conrelid::regclass::text || ':' || conname || ':' || contype::text AS value FROM pg_constraint c
     JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`
  ),
  triggers: await strings(
    pg,
    `SELECT tgrelid::regclass::text || ':' || tgname AS value FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`
  ),
  functions: await strings(
    pg,
    `SELECT n.nspname || '.' || p.proname AS value FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`
  )
});

/** 快照里属于墓碑 schema `rxdb` 的条目：升级库比新库多出来的只该是这些。 */
export const withoutTombstone = (snapshot: CatalogSnapshot): CatalogSnapshot => ({
  schemas: snapshot.schemas.filter(value => value !== 'rxdb'),
  relations: snapshot.relations.filter(value => !value.startsWith('rxdb.')),
  constraints: snapshot.constraints.filter(value => !value.startsWith('rxdb.')),
  triggers: snapshot.triggers.filter(value => !value.startsWith('rxdb.')),
  functions: snapshot.functions.filter(value => !value.startsWith('rxdb.'))
});
