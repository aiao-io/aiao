/**
 * `@aiao/rxdb` 时代（0.0.28）留下的备份与恢复遗留物：旧格式归档、旧名恢复标记。
 *
 * @remarks
 * 本文件里的旧名（`rxdb-backup`、manifest 键 `rxdb`、标记库 `rxdb-pglite-restore`）是故意的——它们模拟旧版本写下的东西。
 * 旧归档恢复出来的是旧名库（schema `rxdb`），恢复后的核对要能读它；首次 `connect()` 再把它升级成现名。
 */
import {
  AiaoRxBackupArchiveReader,
  AiaoRxBackupArchiveWriter,
  RX_SYSTEM_SCHEMA_WATERMARK,
  type AiaoRx,
  type AiaoRxBackupManifest
} from '@aiao/rx';
import { afterEach, describe, expect, it } from 'vitest';
import { hasRestoreMarker } from '../../backup/pglite-restore-lock.js';
import { cleanupIncompletePGliteRestore, restorePGliteDatabase } from '../../backup/restore-pglite-database.js';
import { adapterQueryable, captureLegacyFixture, downgradeToLegacyDatabase } from '../legacy-pglite-fixture.js';
import {
  backupErrorCode,
  chunkedSource,
  collectingSink,
  createBackupAiaoRx,
  idbStorageOf,
  PLAIN_ENTITIES,
  readNotes,
  SEEDED_NOTES,
  seedNotes,
  uniqueDbName,
  type BackupAiaoRx
} from './backup-test-fixture.js';

const opened: AiaoRx[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map(rx => rx.disconnectAll()));
});

const track = (target: BackupAiaoRx): BackupAiaoRx => {
  opened.push(target.rx);
  return target;
};

/** 现名内存库写好数据、降级成 0.0.28 形状的旧库，再备份：数据目录是旧名库，manifest 记系统 schema 7。 */
const legacyLayoutArchive = async (): Promise<Uint8Array> => {
  const source = track(createBackupAiaoRx(uniqueDbName('backup-legacy-src'), PLAIN_ENTITIES, { store: 'memory' }));
  const adapter = await source.connect();
  await seedNotes(source.entities);
  await downgradeToLegacyDatabase(adapterQueryable(adapter), await captureLegacyFixture(adapter), 7);
  const out = collectingSink();
  const result = await adapter.backup(out.sink);
  expect(result.manifest.rx.systemSchemaVersion).toBe(7);
  return out.bytes();
};

/** 把归档重新打包成 0.0.28 写的样子：`format: 'rxdb-backup'`，版本段键 `rxdb`；条目与数据逐字不变。 */
const toLegacyManifestArchive = async (bytes: Uint8Array): Promise<Uint8Array> => {
  const reader = new AiaoRxBackupArchiveReader(chunkedSource(bytes).stream.getReader());
  const { rx, ...rest } = await reader.readManifest();
  const legacyManifest = { ...rest, format: 'rxdb-backup', rxdb: rx } as unknown as AiaoRxBackupManifest;
  const out = collectingSink();
  const writer = out.sink.getWriter();
  const archive = new AiaoRxBackupArchiveWriter(writer);
  await archive.writeManifest(legacyManifest);
  for (let item = await reader.next(); item.type !== 'end'; item = await reader.next()) {
    if (item.type === 'entry') await archive.beginEntry(item.header);
    else await archive.writeData(item.bytes);
  }
  await archive.finish();
  await writer.close();
  return out.bytes();
};

/** 照 0.0.28 的做法在旧名标记库里写一个「恢复进行中」标记。 */
const writeLegacyRestoreMarker = (storageKey: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open('rxdb-pglite-restore', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('markers');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('markers', 'readwrite');
      transaction.objectStore('markers').put(Date.now(), storageKey);
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error);
      };
    };
  });

describe('PGlite restore of pre-rename artifacts', () => {
  it('0.0.28 格式的归档（rxdb-backup、键 rxdb、旧名库）恢复成功，首次 connect() 升级成现名，数据完整', async () => {
    const archive = await toLegacyManifestArchive(await legacyLayoutArchive());
    const target = track(createBackupAiaoRx(uniqueDbName('backup-legacy-dst'), PLAIN_ENTITIES, { store: 'memory' }));

    const result = await restorePGliteDatabase(chunkedSource(archive).stream, target);
    expect(result.manifest.rx.systemSchemaVersion).toBe(7);

    const adapter = await target.connect(result.database);
    expect((await readNotes(adapter, target.entities)).map(note => note.title)).toEqual(
      SEEDED_NOTES.map(note => note.title)
    );
    const schemas = await adapter.internalQuery<{ name: string }>(
      `SELECT schemaname || '.' || tablename AS name FROM pg_tables
       WHERE (schemaname = 'rx' AND tablename = 'rx_change') OR schemaname = 'rxdb' ORDER BY 1`
    );
    expect(schemas.rows.map(row => row.name)).toEqual(['rx.rx_change', 'rxdb.rxdb_migration']);
    const names = await adapter.internalQuery<{ name: string }>(`SELECT "name" FROM "rx"."rx_migration"`);
    expect(names.rows.map(row => row.name)).toContain(RX_SYSTEM_SCHEMA_WATERMARK);
  });

  it('旧名标记库里的「恢复进行中」标记同样拒绝打开；清理把它一并删掉', async () => {
    const dbName = uniqueDbName('backup-legacy-marker');
    const target = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    const { storageKey } = idbStorageOf(target);
    await writeLegacyRestoreMarker(storageKey);
    expect(await hasRestoreMarker(storageKey)).toBe(true);

    const blocked = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    expect(await backupErrorCode(blocked.connect())).toBe('restore_incomplete');

    expect(await cleanupIncompletePGliteRestore(target)).toBe(true);
    expect(await hasRestoreMarker(storageKey)).toBe(false);
    const reader = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    expect(await readNotes(await reader.connect(), reader.entities)).toEqual([]);
  });
});
