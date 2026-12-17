/**
 * US-217 AC#5 / AC#6 / AC#7 / AC#8 / AC#10：不兼容、损坏、目标不空 / 忙、不支持的组合、取消与 I/O 失败。
 *
 * 每条持久化目标上的失败都同时断言两件事：错误码对，且目标回到「从未恢复过」（没有任何对象、没有标记）。
 */
import {
  AiaoRx,
  AiaoRxBackupArchiveReader,
  AiaoRxBackupArchiveWriter,
  Entity,
  EntityBase,
  isAiaoRxBackupError,
  PropertyType,
  RelationKind,
  SyncType
} from '@aiao/rx';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import type { SqliteRestoreStage } from '../backup/sqlite-backup.interface.js';
import type {
  SqliteBackupEngineObjects,
  SqliteBackupHarness,
  SqliteBackupUnsupportedConfiguration
} from '../testing.js';
import {
  backupErrorCode,
  chunkedSource,
  CLEAN_TARGET,
  collectingSink,
  createBackupAiaoRx,
  hasMemoryStorage,
  interceptSql,
  makeNote,
  memoryCaseTitle,
  persistentTargetState,
  PLAIN_ENTITIES,
  readNotes,
  restoreInto,
  rowsOf,
  scratchLocation,
  SEEDED_NOTES,
  seedNotes,
  uniqueDbName,
  withRawClient,
  type BackupAiaoRx,
  type BackupLocation
} from './backup/sqlite-backup-fixture.js';

@Entity({
  name: 'BackupFailureTag',
  properties: [{ name: 'label', type: PropertyType.string }]
})
class BackupFailureTag extends EntityBase {
  label!: string;
}

/**
 * 与夹具的 `BackupAuthor` 逐字同结构，只多一条实体级 CHECK：结构指纹不变、约束指纹不同。
 * 恢复必须在写目标之前凭清单的约束指纹拒绝它，而不是等 `connect()` 报约束漂移。
 */
@Entity({
  name: 'BackupAuthor',
  properties: [{ name: 'name', type: PropertyType.string, unique: true }],
  relations: [{ name: 'notes', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'BackupNote', mappedProperty: 'author' }],
  checks: [
    { name: 'name_not_blank', rule: { combinator: 'and', rules: [{ field: 'name', operator: '!=', value: '' }] } }
  ]
})
class CheckedBackupAuthor extends EntityBase {
  name!: string;
}

/** 随 `testing` 入口发布：import 时不构造编码器，与库代码同一条规矩（抖音 iOS 没有原生编码器）。 */
let encoder: TextEncoder | undefined;

/** `text` 在字节里第一次出现的位置。 */
const indexOfBytes = (haystack: Uint8Array, text: string): number => {
  const needle = (encoder ??= new TextEncoder()).encode(text);
  for (let index = haystack.indexOf(needle[0]); index !== -1; index = haystack.indexOf(needle[0], index + 1)) {
    if (needle.every((byte, offset) => haystack[index + offset] === byte)) return index;
  }
  return -1;
};

async function withArchiveAdapter(archive: Uint8Array, name: string): Promise<Uint8Array> {
  const source = new AiaoRxBackupArchiveReader(chunkedSource(archive).stream.getReader());
  const manifest = await source.readManifest();
  const sink = collectingSink();
  const writer = new AiaoRxBackupArchiveWriter(sink.sink.getWriter());
  await writer.writeManifest({ ...manifest, adapter: { ...manifest.adapter, name } });
  for (let item = await source.next(); item.type !== 'end'; item = await source.next()) {
    if (item.type === 'entry') await writer.beginEntry(item.header);
    else await writer.writeData(item.bytes);
  }
  await writer.finish();
  return sink.bytes();
}

/** 只让第一条满足条件的语句失败一次；之后照常执行。 */
const failOnce = (matches: (sql: string) => boolean, error: Error) => {
  let armed = true;
  return (sql: string): Error | undefined => {
    if (!armed || !matches(sql)) return undefined;
    armed = false;
    return error;
  };
};

/** 错误本身与整条 `cause` 链上能被日志 / 上报拿到的全部文字。 */
const errorTexts = (error: unknown): string[] => {
  const texts: string[] = [];
  for (let current = error; current !== undefined; current = current instanceof Error ? current.cause : undefined) {
    texts.push(String(current), current instanceof Error ? (current.stack ?? '') : '', JSON.stringify(current) ?? '');
  }
  return texts;
};

/**
 * 失败语义。
 *
 * @param harness - 后端
 */
export const backupFailureSuite = (harness: SqliteBackupHarness): void => {
  const engine = harness.engineObjects;
  const memory = hasMemoryStorage(harness);
  const scratch = scratchLocation(harness);
  const { unsupportedConfiguration } = harness;
  const unsupported = 'createAdapter' in unsupportedConfiguration ? unsupportedConfiguration : undefined;
  const unsupportedTitle =
    'createAdapter' in unsupportedConfiguration ?
      `rejects ${unsupportedConfiguration.field} configurations outside the matrix (AC#8)`
    : `rejects configurations outside the matrix (AC#8) — not applicable: ${unsupportedConfiguration.none}`;
  const shadowTablesRejected = typeof harness.fts5 === 'object' ? harness.fts5.shadowTablesRejected : undefined;
  const shadowTablesTitle =
    shadowTablesRejected === undefined ?
      'rejects databases with shadow tables it cannot write (AC#8) — not applicable: the backend writes shadow tables'
    : `rejects databases with shadow tables it cannot write (AC#8): ${shadowTablesRejected}`;
  describe(`${harness.adapterName} backup / restore failures`, () => {
    const opened: BackupAiaoRx[] = [];

    afterEach(async () => {
      await Promise.all(opened.splice(0).map(db => db.close()));
    });

    const open = (
      location: BackupLocation,
      dbName = uniqueDbName('backup-fail-dst'),
      entities = PLAIN_ENTITIES
    ): BackupAiaoRx => {
      const db = createBackupAiaoRx(harness, dbName, entities, location);
      opened.push(db);
      return db;
    };

    /** 已连接、已播种的源库；整组共用一份，失败用例不能改动它。 */
    let seededSource:
      Promise<{ source: BackupAiaoRx; adapter: AiaoRxAdapterSqliteBase; archive: Uint8Array }> | undefined;

    const sharedSource = () => {
      seededSource ??= (async () => {
        const source = createBackupAiaoRx(harness, uniqueDbName('backup-fail-src'), PLAIN_ENTITIES, scratch);
        const adapter = await source.connect();
        await seedNotes(source.entities);
        const out = collectingSink();
        await adapter.backup(out.sink);
        return { source, adapter, archive: out.bytes() };
      })();
      return seededSource;
    };

    afterAll(async () => {
      const shared = await seededSource;
      await shared?.source.close();
    });

    const expectClean = async (dbName: string): Promise<void> => {
      expect(await persistentTargetState(harness, dbName)).toEqual(CLEAN_TARGET);
    };

    /** 在持久化目标上恢复，`prepare` 可在恢复前给目标 adapter 注入故障。 */
    const restorePersistent = async (
      stream: ReadableStream<Uint8Array>,
      options: Parameters<AiaoRxAdapterSqliteBase['restore']>[1] = {},
      prepare?: (adapter: AiaoRxAdapterSqliteBase) => void
    ) => {
      const dbName = uniqueDbName('backup-fail-dst');
      const target = open('persistent', dbName);
      const adapter = await target.adapter();
      prepare?.(adapter);
      const code = await backupErrorCode(adapter.restore(stream, options));
      return { dbName, target, adapter, code };
    };

    describe('rejects incompatible archives before writing (AC#5)', () => {
      it('rejects a different entity schema', async () => {
        const { archive } = await sharedSource();
        const dbName = uniqueDbName('backup-fail-dst');
        const target = open('persistent', dbName, [...PLAIN_ENTITIES, BackupFailureTag]);
        expect(await backupErrorCode(restoreInto(target, chunkedSource(archive).stream))).toBe('incompatible_archive');
        await expectClean(dbName);
      });

      it('rejects an archive whose entity-level CHECK differs (same columns)', async () => {
        const { archive } = await sharedSource();
        const dbName = uniqueDbName('backup-fail-dst');
        const [, note] = PLAIN_ENTITIES;
        const target = open('persistent', dbName, [CheckedBackupAuthor, note]);
        const error = await restoreInto(target, chunkedSource(archive).stream).then(
          () => undefined,
          (reason: unknown) => reason
        );
        expect(isAiaoRxBackupError(error) && error.code).toBe('incompatible_archive');
        expect(isAiaoRxBackupError(error) && error.details.field).toBe('constraintFingerprint');
        await expectClean(dbName);
      });

      it('rejects an archive from another adapter', async () => {
        const { archive } = await sharedSource();
        const forged = archive.slice();
        const at = indexOfBytes(forged, `"name":"${harness.adapterName}"`);
        expect(at).toBeGreaterThan(-1);
        // 改 adapter 名的最后一个字符：manifest 仍能解析，只是指向另一个 adapter。
        const last = at + `"name":"${harness.adapterName}`.length - 1;
        forged[last] ^= 0x01;
        const { code, dbName } = await restorePersistent(chunkedSource(forged, 512).stream);
        expect(code).toBe('incompatible_archive');
        await expectClean(dbName);
      });

      it('restores a known alternate SQLite adapter only when explicitly configured', async () => {
        const original = await sharedSource();
        const alternate = 'backup-migration-test-adapter';
        const archive = await withArchiveAdapter(original.archive, alternate);
        const rejected = await restorePersistent(chunkedSource(archive).stream);
        expect(rejected.code).toBe('incompatible_archive');
        await expectClean(rejected.dbName);
        const target = open('persistent', uniqueDbName('backup-migration-dst'));
        const targetAdapter = await target.adapter();
        const options = { sourceAdapterName: alternate, signal: new AbortController().signal };
        const result = await targetAdapter.restore(chunkedSource(archive).stream, options);
        expect(result.manifest.adapter.name).toBe(alternate);
        const restored = await target.connect();
        expect(await readNotes(restored, target.entities)).toEqual(SEEDED_NOTES);
        const wrongSchema = open('persistent', uniqueDbName('backup-migration-dst'), [
          ...PLAIN_ENTITIES,
          BackupFailureTag
        ]);
        const wrongAdapter = await wrongSchema.adapter();
        await expect(wrongAdapter.restore(chunkedSource(archive).stream, options)).rejects.toMatchObject({
          code: 'incompatible_archive',
          details: { field: 'schemaFingerprint' }
        });
      });

      it.skipIf(harness.fts5 !== true)(
        'rejects an archive that needs a virtual-table module the target lacks',
        async () => {
          const source = open(scratch, uniqueDbName('backup-fail-src'));
          const sourceAdapter = await source.connect();
          await sourceAdapter.rawQuery('CREATE VIRTUAL TABLE backup_fts USING fts5(body)');
          const out = collectingSink();
          const { manifest } = await sourceAdapter.backup(out.sink);
          expect(manifest.adapter.extensions).toEqual(['fts5']);

          const { stream, probe } = chunkedSource(out.bytes(), 512);
          const { code, dbName } = await restorePersistent(stream, {}, adapter =>
            interceptSql(adapter, sql =>
              sql.includes('pragma_module_list') ? `${sql} WHERE name <> 'fts5'` : undefined
            )
          );
          expect(code).toBe('incompatible_archive');
          // manifest 在最前面：只读到它就拒绝，远没读到数据。
          expect(probe.pulledBytes).toBeLessThan(out.bytes().byteLength);
          await expectClean(dbName);
        }
      );
    });

    describe.skipIf(shadowTablesRejected === undefined)(shadowTablesTitle, () => {
      /** 已播种、并建了一张 FTS5 虚表的源库；虚表的 `backup_fts_data` 等影子表只有引擎自己能写。 */
      const searchSource = async () => {
        const source = open(scratch, uniqueDbName('backup-fail-src'));
        const adapter = await source.connect();
        await seedNotes(source.entities);
        await adapter.rawQuery('CREATE VIRTUAL TABLE backup_fts USING fts5(body)');
        await adapter.rawQuery(`INSERT INTO backup_fts (body) VALUES ('restorable search row')`);
        return { source, adapter };
      };

      it('refuses the backup before writing any bytes and keeps the source usable', async () => {
        const { source, adapter } = await searchSource();
        const out = collectingSink();
        const error = await adapter.backup(out.sink).catch((caught: unknown) => caught);
        expect(error).toMatchObject({
          code: 'unsupported_combination',
          details: { field: 'adapter.extensions', actual: ['fts5'] }
        });
        expect(out.chunkSizes).toEqual([]);
        expect(out.aborted()).toBe(true);
        // 转储的读事务已回滚：源库照常写
        await makeNote(source.entities, 'after-refused-backup').save();
        expect((await readNotes(adapter, source.entities)).map(note => note.title)).toContain('after-refused-backup');
      });

      it('refuses such an archive before touching the target', async () => {
        const { adapter } = await searchSource();
        // 转储只读影子表，读不受限制：放开源端的检查，造一份含影子表、名义上出自本 adapter 的归档
        adapter['shadowTablesWritable'] = () => true;
        const out = collectingSink();
        const { manifest } = await adapter.backup(out.sink);
        expect(manifest.adapter.extensions).toEqual(['fts5']);

        const { stream, probe } = chunkedSource(out.bytes(), 512);
        const { code, dbName } = await restorePersistent(stream);
        expect(code).toBe('unsupported_combination');
        // 结构条目紧跟在 manifest 之后：读到它就拒绝，远没读到数据
        expect(probe.pulledBytes).toBeLessThan(out.bytes().byteLength);
        await expectClean(dbName);
      });
    });

    describe('rejects an archive bound to another identity (US-040)', () => {
      const alice = { scope: 'https://backup.test', subject: 'alice' };
      const bob = { scope: 'https://backup.test', subject: 'bob' };

      it('refuses before committing, leaves the target empty, and the target still opens as its own identity', async () => {
        const source = createBackupAiaoRx(harness, uniqueDbName('backup-identity-src'), PLAIN_ENTITIES, scratch, alice);
        opened.push(source);
        const sourceAdapter = await source.connect();
        await seedNotes(source.entities);
        const out = collectingSink();
        await sourceAdapter.backup(out.sink);

        const dbName = uniqueDbName('backup-fail-dst');
        const target = createBackupAiaoRx(harness, dbName, PLAIN_ENTITIES, 'persistent', bob);
        opened.push(target);
        const error = await restoreInto(target, chunkedSource(out.bytes()).stream).then(
          () => undefined,
          (reason: unknown) => reason
        );
        expect(isAiaoRxBackupError(error) && error.code).toBe('incompatible_archive');
        expect(isAiaoRxBackupError(error) && error.details.field).toBe('identity');
        await expectClean(dbName);

        const reopened = await target.connect();
        expect(await readNotes(reopened, target.entities)).toEqual([]);
      });
    });

    describe('detects damaged archives and cleans up (AC#6)', () => {
      it('reports a truncated archive', async () => {
        const { archive } = await sharedSource();
        const truncated = archive.slice(0, Math.floor(archive.byteLength / 2));
        const { code, dbName } = await restorePersistent(chunkedSource(truncated).stream);
        expect(code).toBe('truncated_archive');
        await expectClean(dbName);
      });

      it('reports a changed value only after reading to the end, then discards the written rows', async () => {
        const { archive } = await sharedSource();
        const corrupt = archive.slice();
        // 改一行数据里的一个字符：帧与值都还能解析，只有结尾的摘要能发现。
        const at = indexOfBytes(corrupt, SEEDED_NOTES[1].title);
        expect(at).toBeGreaterThan(-1);
        corrupt[at + 2] ^= 0x01;
        const { stream, probe } = chunkedSource(corrupt);
        const { code, dbName } = await restorePersistent(stream);
        expect(code).toBe('corrupt_archive');
        expect(probe.pulledBytes).toBe(corrupt.byteLength);
        await expectClean(dbName);
      });

      it('keeps archived row values out of the error when SQLite rejects a row', async () => {
        const canary = 'leakcanary7f3a';
        const source = open(scratch, uniqueDbName('backup-fail-src'));
        const sourceAdapter = await source.connect();
        await makeNote(source.entities, canary).save();
        const out = collectingSink();
        await sourceAdapter.backup(out.sink);

        // 让驱动真的拒绝这条行插入：客户端包装会把整条 SQL（含行字面量）写进错误信息，
        // 驱动自己的「near "<token>"」也会复述行里的内容。
        let fired = false;
        const dbName = uniqueDbName('backup-fail-dst');
        const adapter = await open('persistent', dbName).adapter();
        interceptSql(adapter, sql => {
          if (!sql.startsWith('INSERT INTO') || !sql.includes(`'${canary}'`)) return undefined;
          fired = true;
          return sql.replace(`'${canary}'`, `'${canary}' ${canary}`);
        });
        const error: unknown = await adapter.restore(chunkedSource(out.bytes()).stream).then(
          () => undefined,
          (failure: unknown) => failure
        );
        expect(fired).toBe(true);
        expect(await backupErrorCode(Promise.reject(error))).toBe('corrupt_archive');
        for (const text of errorTexts(error)) expect(text).not.toContain(canary);
        await expectClean(dbName);
      });

      it.skipIf(!memory)(
        memoryCaseTitle(harness, 'reports a damaged frame for a memory target without handing out a database'),
        async () => {
          const { archive } = await sharedSource();
          const target = open('memory');
          const corrupt = archive.slice();
          corrupt[corrupt.byteLength - 64] ^= 0xff;
          expect(await backupErrorCode(restoreInto(target, chunkedSource(corrupt).stream))).toBe('corrupt_archive');
          // 失败的恢复不留下可被接管的连接：之后连接得到的是一个新的空库。
          expect(await readNotes(await target.connect(), target.entities)).toEqual([]);
        }
      );
    });

    describe('only writes into empty, idle targets (AC#7)', () => {
      it('refuses a target that already holds a database and leaves it intact', async () => {
        const { archive } = await sharedSource();
        const dbName = uniqueDbName('backup-fail-dst');
        const existing = open('persistent', dbName);
        await existing.connect();
        await seedNotes(existing.entities);
        await existing.close();

        const target = open('persistent', dbName);
        expect(await backupErrorCode(restoreInto(target, chunkedSource(archive).stream))).toBe('target_not_empty');
        expect(await readNotes(await target.connect(), target.entities)).toEqual(SEEDED_NOTES);
      });

      it('refuses a target that only holds AiaoRX system tables', async () => {
        const { archive } = await sharedSource();
        const dbName = uniqueDbName('backup-fail-dst');
        await open('persistent', dbName, []).connect();
        await opened.pop()?.close();
        const before = await persistentTargetState(harness, dbName);
        expect(before.objects.length).toBeGreaterThan(0);

        const target = open('persistent', dbName);
        expect(await backupErrorCode(restoreInto(target, chunkedSource(archive).stream))).toBe('target_not_empty');
        expect(await persistentTargetState(harness, dbName)).toEqual(before);
      });

      // 引擎自建的表里有了用户数据就不再是空库：恢复会把它们换成归档里的那份
      it.skipIf(!engine)('refuses a target whose engine-created tables hold user data', async () => {
        const { write, read } = engine as SqliteBackupEngineObjects;
        const { archive } = await sharedSource();
        const dbName = uniqueDbName('backup-fail-dst');
        const written = await withRawClient(harness, dbName, async client => {
          await client.execute(write);
          return rowsOf(await client.execute(read));
        });
        expect(written.length).toBeGreaterThan(0);

        const target = open('persistent', dbName);
        expect(await backupErrorCode(restoreInto(target, chunkedSource(archive).stream))).toBe('target_not_empty');
        expect(await withRawClient(harness, dbName, async client => rowsOf(await client.execute(read)))).toEqual(
          written
        );
      });

      for (const kind of harness.storageKinds) {
        it(`refuses a connected ${kind} adapter`, async () => {
          const { archive } = await sharedSource();
          const target = open(kind);
          await target.connect();
          const { stream, probe } = chunkedSource(archive);
          expect(await backupErrorCode(restoreInto(target, stream))).toBe('target_busy');
          expect(probe.pulledBytes).toBe(0);
          expect(probe.cancelled).toBe(true);
        });
      }

      it('refuses storage that another instance has open', async () => {
        const { archive } = await sharedSource();
        const dbName = uniqueDbName('backup-fail-dst');
        await open('persistent', dbName).connect();
        const { stream, probe } = chunkedSource(archive);
        expect(await backupErrorCode(restoreInto(open('persistent', dbName), stream))).toBe('target_busy');
        expect(probe.pulledBytes).toBe(0);
      });
    });

    describe.skipIf(!unsupported)(unsupportedTitle, () => {
      const configuration = unsupported as SqliteBackupUnsupportedConfiguration;
      const unsupportedAdapter = () => {
        const rx = new AiaoRx({
          dbName: uniqueDbName('backup-unsupported'),
          context: { userId: 'backup-user' },
          entities: [],
          sync: { local: { adapter: harness.adapterName }, type: SyncType.None }
        });
        return { rx, adapter: configuration.createAdapter(rx) };
      };

      it('does not touch the sink when backing up', async () => {
        const { rx, adapter } = unsupportedAdapter();
        const out = collectingSink();
        const error = await adapter.backup(out.sink).catch((caught: unknown) => caught);
        expect(error).toMatchObject({
          code: 'unsupported_combination',
          details: { field: configuration.field }
        });
        expect(out.sink.locked).toBe(false);
        expect(out.aborted()).toBe(false);
        await adapter.disconnect();
        await harness.release?.(rx);
      });

      it('does not read the source when restoring or cleaning up', async () => {
        const { archive } = await sharedSource();
        const { rx, adapter } = unsupportedAdapter();
        const { stream, probe } = chunkedSource(archive);
        expect(await backupErrorCode(adapter.restore(stream))).toBe('unsupported_combination');
        expect(probe.pulledBytes).toBe(0);
        expect(probe.cancelled).toBe(true);
        expect(await backupErrorCode(adapter.cleanupIncompleteRestore())).toBe('unsupported_combination');
        await adapter.disconnect();
        await harness.release?.(rx);
      });
    });

    describe('backup cancellation and output failures (AC#10)', () => {
      it('rejects an already aborted signal without touching the sink', async () => {
        const { adapter } = await sharedSource();
        const out = collectingSink();
        const signal = AbortSignal.abort(new Error('user cancelled'));
        expect(await backupErrorCode(adapter.backup(out.sink, { signal }))).toBe('aborted');
        expect(out.sink.locked).toBe(false);
        expect(out.chunkSizes).toEqual([]);
      });

      it('aborts mid-write, aborts the sink and keeps the source usable', async () => {
        const { source, adapter } = await sharedSource();
        const controller = new AbortController();
        const out = collectingSink((_chunk, index) => {
          if (index === 1) controller.abort(new Error('user cancelled'));
        });
        expect(await backupErrorCode(adapter.backup(out.sink, { signal: controller.signal }))).toBe('aborted');
        expect(out.aborted()).toBe(true);
        expect(out.closed()).toBe(false);
        expect(await readNotes(adapter, source.entities)).toEqual(SEEDED_NOTES);
      });

      it('reports a full destination as storage_full', async () => {
        const { source, adapter } = await sharedSource();
        const out = collectingSink((_chunk, index) => {
          if (index === 1) throw new DOMException('disk is full', 'QuotaExceededError');
        });
        expect(await backupErrorCode(adapter.backup(out.sink))).toBe('storage_full');
        expect(await readNotes(adapter, source.entities)).toEqual(SEEDED_NOTES);
      });

      it('reports other destination failures as io_error', async () => {
        const { adapter } = await sharedSource();
        const out = collectingSink((_chunk, index) => {
          if (index === 1) throw new Error('network share went away');
        });
        expect(await backupErrorCode(adapter.backup(out.sink))).toBe('io_error');
      });

      it('gives up with lock_timeout while a transaction holds the database, and never runs later', async () => {
        const { source, adapter } = await sharedSource();
        const out = collectingSink();
        const code = await adapter.transaction(() => backupErrorCode(adapter.backup(out.sink, { lockTimeoutMs: 50 })));
        expect(code).toBe('lock_timeout');
        // 超时后排队中的任务被跳过：事务结束后再做一次读，确认输出流始终没被写。
        expect(await readNotes(adapter, source.entities)).toEqual(SEEDED_NOTES);
        expect(out.chunkSizes).toEqual([]);
      });
    });

    describe('restore cancellation and input failures (AC#10)', () => {
      it('aborts mid-stream and cleans up a persistent target', async () => {
        const { archive } = await sharedSource();
        const controller = new AbortController();
        const { stream, probe } = chunkedSource(archive, 1024, pulled => {
          if (pulled > archive.byteLength / 2) controller.abort(new Error('user cancelled'));
        });
        const { code, dbName } = await restorePersistent(stream, { signal: controller.signal });
        expect(code).toBe('aborted');
        expect(probe.cancelled).toBe(true);
        await expectClean(dbName);
      });

      const stages: readonly SqliteRestoreStage[] = ['marker-written', 'rows-written', 'verified'];
      for (const stage of stages) {
        it(`aborts at "${stage}", before the commit point`, async () => {
          const { archive } = await sharedSource();
          const controller = new AbortController();
          const onStage = (current: SqliteRestoreStage) => {
            if (current === stage) controller.abort(new Error('user cancelled'));
          };
          const { code, dbName } = await restorePersistent(chunkedSource(archive).stream, {
            signal: controller.signal,
            onStage
          });
          expect(code).toBe('aborted');
          await expectClean(dbName);
        });
      }

      it.skipIf(!memory)(memoryCaseTitle(harness, 'aborts a memory target mid-stream'), async () => {
        const { archive } = await sharedSource();
        const target = open('memory');
        const controller = new AbortController();
        const { stream } = chunkedSource(archive, 1024, pulled => {
          if (pulled > archive.byteLength / 2) controller.abort(new Error('user cancelled'));
        });
        expect(await backupErrorCode(restoreInto(target, stream, { signal: controller.signal }))).toBe('aborted');
      });

      it('reports a failing source as io_error', async () => {
        const { archive } = await sharedSource();
        const { stream } = chunkedSource(archive, 1024, pulled => {
          if (pulled > archive.byteLength / 2) throw new Error('file was removed');
        });
        const { code, dbName } = await restorePersistent(stream);
        expect(code).toBe('io_error');
        await expectClean(dbName);
      });

      it('reports a full disk during the commit as storage_full and cleans up', async () => {
        const { archive } = await sharedSource();
        // 验证通过之后才提交：此时让磁盘写满，覆盖的正是唯一的落盘段。
        let verified = false;
        const fault = failOnce(
          sql => verified && sql === 'COMMIT;',
          new Error('SQLITE_FULL: database or disk is full')
        );
        const { code, dbName } = await restorePersistent(
          chunkedSource(archive).stream,
          {
            onStage: stage => {
              verified ||= stage === 'verified';
            }
          },
          adapter => interceptSql(adapter, fault)
        );
        expect(code).toBe('storage_full');
        await expectClean(dbName);
      });

      it('reports cleanup_pending when the partial data cannot be removed, and recovers after cleanup', async () => {
        const { archive } = await sharedSource();
        const fault = failOnce(sql => sql === 'PRAGMA foreign_keys = OFF;', new Error('SQLITE_IOERR: disk I/O error'));
        const onStage = (stage: SqliteRestoreStage) => {
          if (stage === 'rows-written') throw new Error('simulated failure after writing rows');
        };
        const { code, dbName, adapter } = await restorePersistent(chunkedSource(archive).stream, { onStage }, target =>
          interceptSql(target, fault)
        );
        expect(code).toBe('cleanup_pending');
        expect((await persistentTargetState(harness, dbName)).marker).toBe(true);
        expect(await backupErrorCode(adapter.restore(chunkedSource(archive).stream))).toBe('restore_incomplete');

        expect(await adapter.cleanupIncompleteRestore()).toBe(true);
        await expectClean(dbName);
        expect(await adapter.cleanupIncompleteRestore()).toBe(false);

        await adapter.restore(chunkedSource(archive).stream);
        const target = open('persistent', dbName);
        expect(await readNotes(await target.connect(), target.entities)).toEqual(SEEDED_NOTES);
      });
    });
  });
};
