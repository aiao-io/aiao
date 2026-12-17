/**
 * US-217 AC#4 / AC#13：归档不含明文与密钥；恢复后保持锁定，keyring 元数据原样保留，认证域不同则写入前拒绝。
 *
 * @remarks
 * 「解压后的全部载荷」：归档本身不压缩，行值按原字节写入，所以直接在归档字节里搜索即可覆盖全部载荷。
 * 对照归档把同一哨兵写进非加密列，证明这种搜索确实能发现明文。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import type { SqliteBackupHarness } from '../testing.js';
import {
  BACKUP_PASSPHRASE,
  backupErrorCode,
  chunkedSource,
  CLEAN_TARGET,
  collectingSink,
  createBackupAiaoRx,
  ENCRYPTED_ENTITIES,
  makeNote,
  persistentTargetState,
  PLAIN_ENTITIES,
  restoreInto,
  rowsOf,
  scratchLocation,
  uniqueDbName,
  type BackupAiaoRx,
  type BackupLocation,
  type BackupSecret
} from './backup/sqlite-backup-fixture.js';

const SENTINEL = 'SENTINEL-plaintext-4b1d9e';

/** 随 `testing` 入口发布：import 时不构造编码器，与库代码同一条规矩（抖音 iOS 没有原生编码器）。 */
let encoder: TextEncoder | undefined;

/** 在字节里找子串（朴素匹配，归档几十 MB 也够快）。 */
const containsBytes = (haystack: Uint8Array, text: string): boolean => {
  const needle = (encoder ??= new TextEncoder()).encode(text);
  const first = needle[0];
  for (let index = haystack.indexOf(first); index !== -1; index = haystack.indexOf(first, index + 1)) {
    if (needle.every((byte, offset) => haystack[index + offset] === byte)) return true;
  }
  return false;
};

const readKeyring = async (adapter: AiaoRxAdapterSqliteBase): Promise<unknown[][]> =>
  rowsOf(await adapter.query('SELECT id, createdAt, kdf, salt, kid, verifier FROM rx_db_keyring'));

const secretsOf = async (adapter: AiaoRxAdapterSqliteBase, entities: BackupAiaoRx['entities']): Promise<string[]> => {
  const rows = await adapter.getRepository(entities[0] as typeof BackupSecret).find({
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'label', sort: 'asc' }]
  });
  return rows.map(row => row.secret);
};

/**
 * 加密域。
 *
 * @param harness - 后端
 */
export const backupEncryptionSuite = (harness: SqliteBackupHarness): void => {
  const scratch = scratchLocation(harness);
  describe(`${harness.adapterName} backup encryption`, () => {
    const opened: BackupAiaoRx[] = [];

    afterEach(async () => {
      await Promise.all(opened.splice(0).map(db => db.close()));
    });

    const open = (dbName: string, location: BackupLocation, entities = ENCRYPTED_ENTITIES): BackupAiaoRx => {
      const db = createBackupAiaoRx(harness, dbName, entities, location);
      opened.push(db);
      return db;
    };

    /**
     * 建一个含哨兵密文的加密库并备份；`locked` 决定备份时 keyring 的状态。
     * 源库放在 scratch 位置，同名的持久化目标因此总是「新位置」。
     */
    const encryptedBackup = async (dbName: string, locked: boolean) => {
      const source = open(dbName, scratch);
      const adapter = await source.connect();
      await adapter.encryption.unlock({ passphrase: BACKUP_PASSPHRASE });
      const Secret = source.entities[0] as typeof BackupSecret;
      const secret = new Secret();
      secret.label = 'only';
      secret.secret = SENTINEL;
      await secret.save();
      if (locked) adapter.encryption.lock();
      const keyring = await readKeyring(adapter);
      const out = collectingSink();
      const result = await adapter.backup(out.sink);
      await source.close();
      return { archive: out.bytes(), result, keyring };
    };

    for (const locked of [true, false]) {
      it(`omits the sentinel and passphrase when backed up ${locked ? 'locked' : 'unlocked'}`, async () => {
        const { archive, result } = await encryptedBackup(uniqueDbName('backup-enc'), locked);
        expect(result.manifest.encryption).not.toBeNull();
        expect(containsBytes(archive, SENTINEL)).toBe(false);
        expect(containsBytes(archive, BACKUP_PASSPHRASE)).toBe(false);
      });
    }

    it('detects the sentinel in a control archive that stores it as plaintext', async () => {
      const source = open(uniqueDbName('backup-enc-ctl'), scratch, PLAIN_ENTITIES);
      const adapter = await source.connect();
      const note = makeNote(source.entities, 'control');
      note.remark = SENTINEL;
      await note.save();
      const out = collectingSink();
      await adapter.backup(out.sink);
      expect(containsBytes(out.bytes(), SENTINEL)).toBe(true);
    });

    for (const kind of harness.storageKinds) {
      it(`restores into a new ${kind} location locked, with the keyring metadata unchanged`, async () => {
        const dbName = uniqueDbName('backup-enc');
        const { archive, keyring } = await encryptedBackup(dbName, true);
        const target = open(dbName, kind);
        await restoreInto(target, chunkedSource(archive).stream);
        const adapter = await target.connect();

        expect(keyring).toHaveLength(1);
        expect(await readKeyring(adapter)).toEqual(keyring);
        expect(adapter.encryption.isLocked).toBe(true);
        await expect(secretsOf(adapter, target.entities)).rejects.toThrow();
        await expect(adapter.encryption.unlock({ passphrase: 'not-the-passphrase' })).rejects.toThrow();
        expect(adapter.encryption.isLocked).toBe(true);
        await adapter.encryption.unlock({ passphrase: BACKUP_PASSPHRASE });
        expect(await secretsOf(adapter, target.entities)).toEqual([SENTINEL]);
      });
    }

    it('rejects a target with a different authentication domain before writing', async () => {
      const { archive } = await encryptedBackup(uniqueDbName('backup-enc'), true);
      const dbName = uniqueDbName('backup-enc-other');
      // SQLite 归档只有十来 KB：块要切得足够小，「没读完」才能说明是在读载荷之前拒绝的。
      const { stream, probe } = chunkedSource(archive, 512);
      expect(await backupErrorCode(restoreInto(open(dbName, 'persistent'), stream))).toBe('auth_domain_mismatch');
      expect(probe.pulledBytes).toBeLessThan(archive.byteLength);
      expect(await persistentTargetState(harness, dbName)).toEqual(CLEAN_TARGET);
    });

    for (const kind of harness.storageKinds) {
      it(`rejects restoring an encrypted archive into an unencrypted ${kind} schema`, async () => {
        const dbName = uniqueDbName('backup-enc');
        const { archive } = await encryptedBackup(dbName, true);
        const target = open(dbName, kind, PLAIN_ENTITIES);
        expect(await backupErrorCode(restoreInto(target, chunkedSource(archive).stream))).toBe('incompatible_archive');
        if (kind === 'persistent') expect(await persistentTargetState(harness, dbName)).toEqual(CLEAN_TARGET);
      });
    }
  });
};
