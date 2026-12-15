/**
 * 密钥环读路径上的旧名护栏（真实 SQLite）：改名之前的库里密钥环叫旧名。
 *
 * @remarks
 * 读空即被当成「还没有密钥环」，解锁时会用新盐另起一个、旧密文从此解不开：读路径必须先把旧表收拢过来再读，
 * 两张都有单例行就报 `keyring_singleton_conflict`，不替人挑。
 *
 * 夹具里的旧表名是迁移的输入，故意写成字面量而不从被测模块取；本文件按文件名落在旧名账本的 `legacyModules` 里。
 * 升级事务里的同一判据在 `system/legacy-system-upgrade.spec.ts`，加密库端到端在 `shared-legacy-upgrade.suite.ts`。
 */
import { EncryptedConfigurationError, type KeyringRow } from '@aiao/rx-adapter-encrypted';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiaoRxAdapterSqliteBase } from '../../AiaoRxAdapterSqliteBase.js';
import { SqliteCoreKeyringStorage } from '../../keyring/sqlite-core-keyring-storage.js';
import type { SQLiteCompatibleType, SqliteSuccessResult } from '../../sqlite-core.interface.js';
import { createRealSqliteDatabase, type RealSqliteDatabase } from '../fixtures/real-sqlite.js';

type QueryHandler = (sql: string, params?: SQLiteCompatibleType[]) => Promise<SqliteSuccessResult>;

const okResult = (sql: string, rows: SQLiteCompatibleType[][] = []): SqliteSuccessResult => ({
  sql,
  rowsAffected: 0,
  elapsed: 0,
  results: [{ columns: [], rows }]
});

/** 真实 SQLite 上的最小适配器替身：读、写、事务都落在同一个库上，事务用 BEGIN / COMMIT 包起来。 */
const createRealAdapter = (db: RealSqliteDatabase): AiaoRxAdapterSqliteBase => {
  const query: QueryHandler = async (sql, params = []) =>
    okResult(sql, db.all(sql, params) as SQLiteCompatibleType[][]);
  const transaction = async (work: (executor: { execute: QueryHandler }) => Promise<unknown>) => {
    db.exec('BEGIN;');
    try {
      const result = await work({ execute: query });
      db.exec('COMMIT;');
      return result;
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    }
  };
  return { internalQuery: query, writeQuery: query, transaction } as unknown as AiaoRxAdapterSqliteBase;
};

const KEYRING_DDL = (table: string) =>
  `CREATE TABLE ${table} (id TEXT PRIMARY KEY, createdAt INTEGER NOT NULL, kdf TEXT NOT NULL, salt TEXT NOT NULL, kid TEXT NOT NULL, verifier TEXT NOT NULL);`;

const tableNames = (db: RealSqliteDatabase): string[] =>
  db.all(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).map(row => String(row[0]));

const singletonRow: KeyringRow = {
  id: 'singleton',
  createdAt: 1735689600000,
  kdf: 'pbkdf2-sha256-600000',
  salt: 'salt-b64',
  kid: 'kid-b64',
  verifier: 'verifier-envelope'
};

describe('SqliteCoreKeyringStorage 旧名密钥环护栏（真实 SQLite）', () => {
  const databases: RealSqliteDatabase[] = [];

  afterEach(() => {
    for (const db of databases.splice(0)) db.close();
  });

  const open = async (sql: string): Promise<RealSqliteDatabase> => {
    const db = await createRealSqliteDatabase();
    databases.push(db);
    db.exec(sql);
    return db;
  };

  it('只有旧名表：先改名再读，读出旧单例行，永不另建现名空表', async () => {
    const db = await open(
      `${KEYRING_DDL('rxdb_db_keyring')} INSERT INTO rxdb_db_keyring VALUES ('singleton', 1735689600000, 'pbkdf2-sha256-600000', 'salt-b64', 'kid-b64', 'verifier-envelope');`
    );
    const storage = new SqliteCoreKeyringStorage(createRealAdapter(db));

    await expect(storage.readSingleton()).resolves.toEqual(singletonRow);
    expect(tableNames(db)).toEqual(['rx_db_keyring']);
  });

  it('新旧两张都有单例行：报 keyring_singleton_conflict，不替人挑，两张都不动', async () => {
    const row = `('singleton', 1, 'pbkdf2-sha256-600000', 'salt', 'kid', 'verifier')`;
    const db = await open(
      `${KEYRING_DDL('rxdb_db_keyring')} INSERT INTO rxdb_db_keyring VALUES ${row}; ` +
        `${KEYRING_DDL('rx_db_keyring')} INSERT INTO rx_db_keyring VALUES ${row};`
    );
    const storage = new SqliteCoreKeyringStorage(createRealAdapter(db));

    const error = await storage.readSingleton().catch((err: unknown) => err);

    expect(error).toBeInstanceOf(EncryptedConfigurationError);
    expect(error).toMatchObject({ code: 'keyring_singleton_conflict' });
    expect(tableNames(db)).toEqual(['rx_db_keyring', 'rxdb_db_keyring']);
  });

  it('旧名是空表（旧客户端重开时只建了表）：删掉旧名空表，照常读现名', async () => {
    const db = await open(
      `${KEYRING_DDL('rxdb_db_keyring')} ${KEYRING_DDL('rx_db_keyring')} ` +
        `INSERT INTO rx_db_keyring VALUES ('singleton', 1735689600000, 'pbkdf2-sha256-600000', 'salt-b64', 'kid-b64', 'verifier-envelope');`
    );
    const storage = new SqliteCoreKeyringStorage(createRealAdapter(db));

    await expect(storage.readSingleton()).resolves.toEqual(singletonRow);
    expect(tableNames(db)).toEqual(['rx_db_keyring']);
  });

  it('没有旧名表：照常建现名表', async () => {
    const db = await open('SELECT 1;');
    const storage = new SqliteCoreKeyringStorage(createRealAdapter(db));

    await expect(storage.readSingleton()).resolves.toBeNull();
    expect(tableNames(db)).toEqual(['rx_db_keyring']);
  });
});
