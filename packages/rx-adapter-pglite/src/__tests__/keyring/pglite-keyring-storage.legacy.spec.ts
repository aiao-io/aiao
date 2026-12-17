/**
 * 密钥环读路径护栏：旧名表 `rxdb_db_keyring`（`@aiao/rxdb` 时代）在时先改名再读，永不另建一张空的现名表。
 *
 * @remarks
 * 本文件里的旧名是故意的——它们模拟旧库里的那张表。
 */
import type { AiaoRx } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { PgliteKeyringStorage } from '../../keyring/pglite-keyring-storage.js';

const KEYRING_COLUMNS = `
  id TEXT PRIMARY KEY,
  "createdAt" BIGINT NOT NULL,
  kdf TEXT NOT NULL,
  salt TEXT NOT NULL,
  kid TEXT NOT NULL,
  verifier TEXT NOT NULL
`;

const adapters = new Set<AiaoRxAdapterPGlite>();

afterEach(async () => {
  const pending = [...adapters];
  adapters.clear();
  await Promise.all(pending.map(adapter => adapter.disconnect()));
});

let databaseIndex = 0;

const createAdapter = async (): Promise<AiaoRxAdapterPGlite> => {
  const rx = {
    config: { dbName: `pglite-keyring-legacy-${++databaseIndex}`, entities: [] },
    context: {},
    connect: vi.fn(async () => undefined),
    dispatchEvent: vi.fn(),
    schemaManager: { getEntityMetadata: vi.fn(), getEntityTypeByTableName: vi.fn() }
  } as unknown as AiaoRx;
  const adapter = new AiaoRxAdapterPGlite(rx, { store: 'memory' });
  adapters.add(adapter);
  await adapter.connect();
  return adapter;
};

const insertRow = (adapter: AiaoRxAdapterPGlite, table: string, salt: string) =>
  adapter.internalQuery(
    `INSERT INTO ${table} (id, "createdAt", kdf, salt, kid, verifier) VALUES ('singleton', 1, 'argon2id', $1, 'kid', 'verifier')`,
    [salt]
  );

const keyringObjects = async (adapter: AiaoRxAdapterPGlite): Promise<string[]> => {
  const result = await adapter.internalQuery<{ name: string }>(
    `SELECT c.relname::text || ':' || con.conname::text AS name
     FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
     WHERE c.relname IN ('rxdb_db_keyring', 'rx_db_keyring') ORDER BY 1`
  );
  return result.rows.map(row => row.name);
};

describe('PgliteKeyringStorage legacy table guard', () => {
  it('旧名表在、现名表不在：先改名（连同主键与非空约束）再读，读到的是旧行', async () => {
    const adapter = await createAdapter();
    await adapter.internalQuery(`CREATE TABLE rxdb_db_keyring (${KEYRING_COLUMNS})`);
    await insertRow(adapter, 'rxdb_db_keyring', 'legacy-salt');

    const row = await new PgliteKeyringStorage(adapter).readSingleton();

    expect(row?.salt).toBe('legacy-salt');
    expect(await keyringObjects(adapter)).toEqual([
      'rx_db_keyring:rx_db_keyring_createdAt_not_null',
      'rx_db_keyring:rx_db_keyring_id_not_null',
      'rx_db_keyring:rx_db_keyring_kdf_not_null',
      'rx_db_keyring:rx_db_keyring_kid_not_null',
      'rx_db_keyring:rx_db_keyring_pkey',
      'rx_db_keyring:rx_db_keyring_salt_not_null',
      'rx_db_keyring:rx_db_keyring_verifier_not_null'
    ]);
  });

  it('新旧两张表都在：报 keyring_singleton_conflict，两张表原样', async () => {
    const adapter = await createAdapter();
    await adapter.internalQuery(`CREATE TABLE rxdb_db_keyring (${KEYRING_COLUMNS})`);
    await adapter.internalQuery(`CREATE TABLE rx_db_keyring (${KEYRING_COLUMNS})`);
    await insertRow(adapter, 'rxdb_db_keyring', 'legacy-salt');
    const before = await keyringObjects(adapter);

    await expect(new PgliteKeyringStorage(adapter).readSingleton()).rejects.toMatchObject({
      code: 'keyring_singleton_conflict'
    });
    expect(await keyringObjects(adapter)).toEqual(before);
  });

  it('两张都不在：建现名表，读空为 null，不建旧名表', async () => {
    const adapter = await createAdapter();

    await expect(new PgliteKeyringStorage(adapter).readSingleton()).resolves.toBeNull();
    const tables = await adapter.internalQuery<{ legacy: boolean; current: boolean }>(
      `SELECT to_regclass('rxdb_db_keyring') IS NOT NULL AS legacy, to_regclass('rx_db_keyring') IS NOT NULL AS current`
    );
    expect(tables.rows[0]).toEqual({ legacy: false, current: true });
  });
});
