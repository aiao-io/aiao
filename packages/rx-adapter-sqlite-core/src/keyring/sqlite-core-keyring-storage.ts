import { EncryptedConfigurationError, type KeyringRow, type KeyringStorageBinding } from '@aiao/rx-adapter-encrypted';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { settleLegacyKeyringTable } from '../system/legacy-system-upgrade.js';
import { SQLITE_KEYRING_TABLE } from './keyring-table.js';

/**
 * `rx_db_keyring` 单例表，首次写入时创建。
 *
 * - `id` 固定为 `'singleton'` 并设为主键，保证只有一行。
 * - 其余列均为 `TEXT NOT NULL`（kdf、salt、kid、verifier），
 *   唯有 `createdAt` 是 `INTEGER NOT NULL`（unix 毫秒）。
 */
/**
 * 判定是否为主键/唯一约束冲突。
 *
 * @remarks
 * SQLite 各绑定（wa-sqlite / sqlite-wasm / sqliteai / node）抛出的错误对象结构不一，
 * 但消息里都带 SQLite 原生的 `UNIQUE constraint failed` / `PRIMARY KEY must be unique` 文本。
 * 只匹配这两类，其余错误原样上抛（SQLC-029）。
 */
const isUniqueConstraintViolation = (cause: unknown): boolean => {
  const message = cause instanceof Error ? cause.message : String(cause);
  return (
    /UNIQUE constraint failed|PRIMARY KEY must be unique/i.test(message) ||
    message.toLowerCase().includes(`constraint failed: ${SQLITE_KEYRING_TABLE}`)
  );
};

const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ${SQLITE_KEYRING_TABLE} (
    id TEXT PRIMARY KEY,
    createdAt INTEGER NOT NULL,
    kdf TEXT NOT NULL,
    salt TEXT NOT NULL,
    kid TEXT NOT NULL,
    verifier TEXT NOT NULL
  )
`;

const SELECT_SQL = `SELECT id, createdAt, kdf, salt, kid, verifier FROM ${SQLITE_KEYRING_TABLE} WHERE id = 'singleton'`;

const INSERT_SQL = `INSERT OR FAIL INTO ${SQLITE_KEYRING_TABLE} (id, createdAt, kdf, salt, kid, verifier) VALUES (?, ?, ?, ?, ?, ?)`;

/**
 * 把密钥环单例行持久化到适配器自带的 SQLite 数据库。
 * wa-sqlite 与 sqliteai 两个继承类都会用到。
 */
export class SqliteCoreKeyringStorage implements KeyringStorageBinding {
  #ensured = false;

  constructor(private readonly adapter: AiaoRxAdapterSqliteBase) {}

  async readSingleton(): Promise<KeyringRow | null> {
    await this.#ensureTable();
    const result = await this.adapter.internalQuery(SELECT_SQL);
    const rows = result.results[0]?.rows ?? [];
    if (rows.length === 0) return null;
    const row = rows[0];
    // SELECT 列：0=id, 1=createdAt, 2=kdf, 3=salt, 4=kid, 5=verifier
    return {
      id: 'singleton',
      createdAt: Number(row[1]),
      kdf: String(row[2]) as KeyringRow['kdf'],
      salt: String(row[3]),
      kid: String(row[4]),
      verifier: String(row[5])
    };
  }

  async writeSingleton(row: KeyringRow): Promise<void> {
    await this.#ensureTable();
    try {
      await this.adapter.writeQuery(INSERT_SQL, [row.id, row.createdAt, row.kdf, row.salt, row.kid, row.verifier]);
    } catch (cause) {
      // 只有真正的唯一约束冲突才是单例冲突。把磁盘满、表不存在、权限错误、
      // 连接已断开一律报成「已存在单例行」会让调用方按错误的方向排查，
      // 也会让重试逻辑对一个根本不会自愈的故障反复重试（SQLC-029）
      if (!isUniqueConstraintViolation(cause)) throw cause;
      throw new EncryptedConfigurationError({
        code: 'keyring_singleton_conflict',
        message: `${SQLITE_KEYRING_TABLE} already contains a singleton row`,
        cause
      });
    }
  }

  /**
   * 建表之前先收拢改名之前的旧名密钥环（护栏），两步在同一个事务里。
   *
   * @remarks
   * 读空即被当成「还没有密钥环」，解锁时会用新盐另起一个，已加密的列从此解不开——所以**永不在旧名表还在的时候
   * 建现名表**：旧名在、现名不在就先改名再读；两张都有单例行就报 `keyring_singleton_conflict`，不替人挑
   * （判据见 `settleLegacyKeyringTable`）。连接引导里的旧名升级正常会先做完这件事；这里兜住「升级之前就读密钥环」的顺序。
   */
  async #ensureTable(): Promise<void> {
    if (this.#ensured) return;
    await this.adapter.transaction(async executor => {
      await settleLegacyKeyringTable(executor);
      await executor.execute(CREATE_TABLE_SQL);
    }, false);
    this.#ensured = true;
  }
}
