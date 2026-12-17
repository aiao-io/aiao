/**
 * US-040：恢复归档时核对身份绑定（PGlite）。SQLite 一族的同一组断言在 `rx-adapter-sqlite-core` 的共享备份套件里。
 *
 * 别的身份的归档在提交之前被拒、目标保持空库；同一身份、没有绑定的归档、以及不声明身份的目标照常恢复，
 * 没有绑定的库由第一次连接就地绑定到目标的身份（US-035）。
 */
import { AiaoRxIdentityMismatchError, isAiaoRxBackupError, type AiaoRx, type AiaoRxIdentity } from '@aiao/rx';
import { afterEach, describe, expect, it } from 'vitest';
import { restorePGliteDatabase } from '../../backup/restore-pglite-database.js';
import {
  chunkedSource,
  collectingSink,
  createBackupAiaoRx,
  idbTargetState,
  PLAIN_ENTITIES,
  readNotes,
  SEEDED_NOTES,
  seedNotes,
  uniqueDbName,
  type BackupAiaoRx
} from './backup-test-fixture.js';

const alice: AiaoRxIdentity = { scope: 'https://backup.test', subject: 'alice' };
const bob: AiaoRxIdentity = { scope: 'https://backup.test', subject: 'bob' };

const opened: AiaoRx[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map(rx => rx.disconnectAll()));
});

const track = (target: BackupAiaoRx): BackupAiaoRx => {
  opened.push(target.rx);
  return target;
};

/** 以给定身份（不给即不声明身份）打开并播种一个内存源库，返回它的归档字节。 */
const backupAs = async (identity?: AiaoRxIdentity): Promise<Uint8Array> => {
  const source = track(
    createBackupAiaoRx(uniqueDbName('backup-identity-src'), PLAIN_ENTITIES, { store: 'memory' }, identity)
  );
  const adapter = await source.connect();
  await seedNotes(source.entities);
  const out = collectingSink();
  await adapter.backup(out.sink);
  return out.bytes();
};

const idbTarget = (identity?: AiaoRxIdentity, dbName = uniqueDbName('backup-identity-dst')): BackupAiaoRx =>
  track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }, identity));

describe('PGlite restore checks the identity the archive is bound to (US-040)', () => {
  it('refuses an archive bound to another identity before committing; the target stays empty and opens as its own identity', async () => {
    const archive = await backupAs(alice);
    const target = idbTarget(bob);
    const error = await restorePGliteDatabase(chunkedSource(archive).stream, target).then(
      () => undefined,
      (reason: unknown) => reason
    );
    expect(isAiaoRxBackupError(error) && error.code).toBe('incompatible_archive');
    expect(isAiaoRxBackupError(error) && error.details.field).toBe('identity');
    expect(await idbTargetState(target)).toEqual({ empty: true, marker: false });
    const adapter = await target.connect();
    expect(await readNotes(adapter, target.entities)).toEqual([]);
  });

  it('restores an archive bound to the same identity', async () => {
    const target = idbTarget(alice);
    await restorePGliteDatabase(chunkedSource(await backupAs(alice)).stream, target);
    expect(await readNotes(await target.connect(), target.entities)).toEqual(SEEDED_NOTES);
  });

  it('restores an unbound archive into an identity target, which binds to that identity on first connect', async () => {
    const dbName = uniqueDbName('backup-identity-dst');
    const target = idbTarget(bob, dbName);
    await restorePGliteDatabase(chunkedSource(await backupAs()).stream, target);
    expect(await readNotes(await target.connect(), target.entities)).toEqual(SEEDED_NOTES);
    await target.rx.disconnectAll();
    const stranger = idbTarget(alice, dbName);
    await expect(stranger.connect()).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
  });

  it('restores a bound archive into a target that declares no identity', async () => {
    const target = idbTarget();
    await restorePGliteDatabase(chunkedSource(await backupAs(alice)).stream, target);
    expect(await readNotes(await target.connect(), target.entities)).toEqual(SEEDED_NOTES);
  });
});
