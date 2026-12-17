import { isUniqueConstraintViolation } from '@aiao/rx';
import { EncryptedConfigurationError, type KeyringRow, type KeyringStorageBinding } from '@aiao/rx-adapter-encrypted';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import type { PGliteQueryable } from '../backup/pglite-backup-compat.js';
import { AiaoRxAdapterPGliteError } from '../pglite.utils.js';
import { LEGACY_KEYRING_TABLE } from '../system/legacy_system_names.js';
import { renameTableAndDerivedObjects } from '../system/legacy_table_renames.js';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';

/** 密钥环单例表的现名：裸 SQL、不带 schema，落在 `search_path` 的第一个 schema（`public`）里。 */
export const PGLITE_KEYRING_TABLE = 'rx_db_keyring';

/**
 * PGlite（PostgreSQL 方言）的 `rx_db_keyring` 单例表。
 *
 * - `id` 固定为 `'singleton'` 主键，保证只存一行。
 * - `createdAt` 为 `BIGINT`（unix 毫秒）。
 * - PG 占位符为 `$1..$6`。
 */
const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS rx_db_keyring (
    id TEXT PRIMARY KEY,
    "createdAt" BIGINT NOT NULL,
    kdf TEXT NOT NULL,
    salt TEXT NOT NULL,
    kid TEXT NOT NULL,
    verifier TEXT NOT NULL
  )
`;

const SELECT_SQL = `SELECT id, "createdAt", kdf, salt, kid, verifier FROM rx_db_keyring WHERE id = 'singleton'`;

const INSERT_SQL = `INSERT INTO rx_db_keyring (id, "createdAt", kdf, salt, kid, verifier) VALUES ($1, $2, $3, $4, $5, $6)`;

/**
 * 旧名表所在的 schema（不存在为 `NULL`）与现名表在不在。
 *
 * @remarks
 * 两个名字都按 `search_path` 解析，与上面那几条不带 schema 的语句看到的是同一张表。
 */
const PROBE_SQL = `
  SELECT
    (SELECT n.nspname::text
     FROM pg_catalog.pg_class AS c
     JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
     WHERE c.oid = to_regclass($1::text)) AS "legacySchema",
    to_regclass($2::text) IS NOT NULL AS "current"
`;

interface KeyringTableProbe {
  readonly legacySchema: string | null;
  readonly current: boolean;
}

const keyringConflict = (): EncryptedConfigurationError =>
  new EncryptedConfigurationError({
    code: 'keyring_singleton_conflict',
    message:
      `${LEGACY_KEYRING_TABLE} (pre-rename keyring) and ${PGLITE_KEYRING_TABLE} both exist; ` +
      'refusing to pick one because each may hold a different salt'
  });

const probeKeyringTables = async (tx: PGliteQueryable): Promise<KeyringTableProbe> => {
  const result = await tx.query<KeyringTableProbe>(PROBE_SQL, [LEGACY_KEYRING_TABLE, PGLITE_KEYRING_TABLE]);
  const [probe] = result.rows;
  if (!probe) throw new AiaoRxAdapterPGliteError('The keyring table probe returned no row.');
  return probe;
};

/**
 * 把旧名密钥环表 `rxdb_db_keyring` 改成现名，连同主键与非空约束。
 *
 * @param tx - 调用方的事务（系统升级的那一个，或读路径护栏自己开的那一个）
 * @returns 真的改了名为 `true`；没有旧名表为 `false`
 * @throws {@link EncryptedConfigurationError} `keyring_singleton_conflict`：新旧两张表同时存在
 *
 * @remarks
 * 这是唯一一张「漏迁移就丢数据」的表：读空即被当成「还没有密钥环」，解锁时用随机新盐另起一个，派生出另一把钥匙，
 * 已加密的列从此解不开。所以规则是：旧名在、新名不在 → 改名；两者都在 → 报错，不择一（两边可能各是一份盐）；
 * 永不在旧名存在时新建现名表。与 sqlite-core 的密钥环同一口径。
 */
export const upgradeLegacyKeyringTable = async (tx: PGliteQueryable): Promise<boolean> => {
  const { legacySchema, current } = await probeKeyringTables(tx);
  if (legacySchema === null) return false;
  if (current) throw keyringConflict();
  await renameTableAndDerivedObjects(tx, legacySchema, LEGACY_KEYRING_TABLE, PGLITE_KEYRING_TABLE);
  return true;
};

/**
 * 把 keyring 单例行持久化到 PGlite 数据库。
 * 与 `SqliteCoreKeyringStorage` 接口对齐，但使用 PostgreSQL 语法：
 * 编号占位符、BIGINT 存毫秒时间戳、驼峰标识符加双引号。
 */
export class PgliteKeyringStorage implements KeyringStorageBinding {
  #ensured = false;

  constructor(private readonly adapter: AiaoRxAdapterPGlite) {}

  async readSingleton(): Promise<KeyringRow | null> {
    await this.#ensureTable();
    const result = await this.adapter.internalQuery(SELECT_SQL);
    const rows = (result.rows ?? []) as Array<Record<string, unknown>>;
    if (rows.length === 0) return null;
    const row = rows[0];
    return {
      id: 'singleton',
      createdAt: Number(row['createdAt']),
      kdf: String(row['kdf']) as KeyringRow['kdf'],
      salt: String(row['salt']),
      kid: String(row['kid']),
      verifier: String(row['verifier'])
    };
  }

  async writeSingleton(row: KeyringRow): Promise<void> {
    await this.#ensureTable();
    try {
      await this.adapter.writeQuery(INSERT_SQL, [row.id, row.createdAt, row.kdf, row.salt, row.kid, row.verifier]);
    } catch (cause) {
      // 走核心那一份判别而不是只认 `.code === '23505'`：PGlite 把错误跨 worker 回传、或上层
      // 再包一层之后 SQLSTATE 会掉，只认 code 的那一版于是把一次主键冲突原样当普通写失败抛出去，
      // 调用方看不到 `keyring_singleton_conflict`。核心版同时认 SQLSTATE 与 PG/SQLite 两家的
      // 消息文本，且已经是 `sqlite-core-keyring-storage.ts` 声明对齐的那个口径（SQLC-029）。
      if (!isUniqueConstraintViolation(cause)) throw cause;
      throw new EncryptedConfigurationError({
        code: 'keyring_singleton_conflict',
        message: 'rx_db_keyring already contains a singleton row',
        cause
      });
    }
  }

  /**
   * 确保现名表在：有旧名表就改名过来，没有才新建。
   *
   * @remarks
   * 读路径护栏（与系统升级各管一边）：系统升级在 `connect()` 里把旧名表随系统表同事务改名，但密钥环的读写不经过
   * 那条路径也走得到这里——只要旧名表还在，`CREATE TABLE IF NOT EXISTS` 就会建出一张空的现名表，随后解锁读空、
   * 用新盐另起密钥环，旧密文从此解不开。所以先探：旧名在就改名，两张都在就报错，都不在才新建。
   */
  async #ensureTable(): Promise<void> {
    if (this.#ensured) return;
    const probe = await probeKeyringTables({
      query: <T>(sql: string, params?: unknown[]) => this.adapter.internalQuery<T>(sql, params)
    });
    if (probe.legacySchema !== null && probe.current) throw keyringConflict();
    if (probe.legacySchema === null) {
      await this.adapter.writeQuery(CREATE_TABLE_SQL);
    } else {
      // 改名连带主键、非空约束，几条 DDL 放进同一个事务：中途失败就整体回到旧名，不留半截。
      await this.adapter.transaction(
        executor =>
          upgradeLegacyKeyringTable({
            query: <T>(sql: string, params?: unknown[]) =>
              (executor as PGliteTransactionExecutor).queryRaw<T>(sql, params)
          }),
        false
      );
    }
    this.#ensured = true;
  }
}
