/**
 * US-217 AC#1 / AC#2 / AC#14 / AC#15 / AC#17：备份 → 恢复 → 目标 AiaoRx 正常连接、读写。
 *
 * @remarks
 * 同步类型为 None 的本地库没有远端可推拉；「适用的同步操作」在这里落到同步所依赖的本地状态：
 * `rx_change` 历史逐行一致、恢复本身不追加历史、恢复后的新写入接着原序列记账。
 */
import { AiaoRxIdentityMismatchError, RX_BACKUP_FORMAT, type AiaoRxIdentity } from '@aiao/rx';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import type { SqliteBackupEngineObjects, SqliteBackupHarness } from '../testing.js';
import {
  chunkedSource,
  collectingSink,
  createBackupAiaoRx,
  hasMemoryStorage,
  makeNote,
  memoryCaseTitle,
  PLAIN_ENTITIES,
  readChanges,
  readNotes,
  readObjects,
  restoreInto,
  rowsOf,
  scratchLocation,
  SEEDED_NOTES,
  seedNotes,
  uniqueDbName,
  type BackupAiaoRx,
  type BackupAuthor,
  type BackupLocation,
  type ChangeRow
} from './backup/sqlite-backup-fixture.js';

/** FTS5 虚表里的全部行；虚表的影子表由引擎维护，恢复后能按词查回才算搜索对象可用。 */
const readSearchHits = async (adapter: AiaoRxAdapterSqliteBase): Promise<unknown[][]> =>
  rowsOf(await adapter.query(`SELECT body FROM backup_fts WHERE backup_fts MATCH 'restorable' ORDER BY rowid`));

/**
 * 备份矩阵：每个后端所支持存储的源与目标两两组合，加上内存目标的实例隔离、源不受影响、
 * 分块无关。
 *
 * @param harness - 后端
 */
export const backupRoundtripSuite = (harness: SqliteBackupHarness): void => {
  const engine = harness.engineObjects;
  // 改不了影子表的后端不在含虚表的矩阵里，往返只验证不含虚表的库
  const fts5 = harness.fts5 === true;
  const kinds = harness.storageKinds;
  const scratch = scratchLocation(harness);
  describe(`${harness.adapterName} backup → restore round-trip`, () => {
    const opened: BackupAiaoRx[] = [];

    afterEach(async () => {
      await Promise.all(opened.splice(0).map(db => db.close()));
    });

    const open = (prefix: string, location: BackupLocation, dbName = uniqueDbName(prefix)): BackupAiaoRx => {
      const db = createBackupAiaoRx(harness, dbName, PLAIN_ENTITIES, location);
      opened.push(db);
      return db;
    };

    /** 从一个已播种的源库拿到归档字节；引擎有 FTS5 时顺带建一张搜索虚表。 */
    const backupSeeded = async (location: BackupLocation) => {
      const source = open('backup-src', location);
      const adapter = await source.connect();
      await seedNotes(source.entities);
      if (fts5) {
        await adapter.rawQuery('CREATE VIRTUAL TABLE backup_fts USING fts5(body)');
        await adapter.rawQuery(`INSERT INTO backup_fts (body) VALUES ('restorable search row'), ('other')`);
      }
      const out = collectingSink();
      const result = await adapter.backup(out.sink);
      return { source, adapter, out, result };
    };

    /** 恢复出来的库可以继续写：唯一约束、外键动作都还在，新变更接着原有历史记账。 */
    const expectWritable = async (
      target: BackupAiaoRx,
      adapter: AiaoRxAdapterSqliteBase,
      before: ChangeRow[]
    ): Promise<void> => {
      const [Author] = target.entities as [typeof BackupAuthor];
      const duplicate = new Author();
      duplicate.name = 'alice';
      await expect(duplicate.save()).rejects.toThrow();

      await makeNote(target.entities, 'd-after-restore').save();
      const after = await readChanges(adapter);
      expect(after.slice(0, before.length)).toEqual(before);
      const appended = after.slice(before.length);
      expect(appended.map(row => [row.type, row.entity])).toEqual([['INSERT', 'BackupNote']]);
      expect(appended[0].id).toBeGreaterThan(before[before.length - 1].id);

      // ON DELETE SET NULL 仍然生效。
      const [alice] = await adapter.getRepository(Author).find({
        where: { combinator: 'and', rules: [{ field: 'name', operator: '=', value: 'alice' }] }
      });
      await alice.remove();
      const notes = await readNotes(adapter, target.entities);
      expect(notes.every(note => note.authorName === null)).toBe(true);
      expect(notes.map(note => note.title)).toContain('d-after-restore');
    };

    for (const sourceKind of kinds) {
      for (const targetKind of kinds) {
        it(`restores a ${sourceKind} backup into an empty ${targetKind} target`, async () => {
          const { source, out, result, adapter: sourceAdapter } = await backupSeeded(sourceKind);
          expect(out.closed()).toBe(true);
          expect(result.manifest.format).toBe(RX_BACKUP_FORMAT);
          expect(result.manifest.adapter.name).toBe(harness.adapterName);
          expect(result.manifest.adapter.storage).toBe(sourceKind === 'memory' ? 'memory' : harness.persistentLabel);
          expect(result.manifest.adapter.extensions).toEqual(fts5 ? ['fts5'] : []);
          // bytes 只数载荷，归档还多出帧头、manifest 与结束标记。
          expect(result.bytes).toBeGreaterThan(0);
          expect(result.bytes).toBeLessThan(out.bytes().byteLength);

          const sourceChanges = await readChanges(sourceAdapter);
          const sourceObjects = await readObjects(sourceAdapter);
          expect(sourceChanges.length).toBeGreaterThan(0);
          expect(sourceObjects.length).toBeGreaterThan(0);
          expect(result.scope).toEqual({ database: 'included', externalFiles: 'excluded' });
          expect(result.manifest.scope).toEqual(result.scope);
          // AC#15：恢复只依赖归档字节，源实例先关掉。
          await source.close();

          const dbName = uniqueDbName('backup-dst');
          const target = open('backup-dst', targetKind, dbName);
          const restored = await restoreInto(target, chunkedSource(out.bytes()).stream);
          expect(restored.sha256).toBe(result.sha256);
          expect(restored.bytes).toBe(result.bytes);
          expect(restored.manifest.scope).toEqual(result.scope);

          const adapter = await target.connect();
          expect(await readNotes(adapter, target.entities)).toEqual(SEEDED_NOTES);
          // 历史逐行一致：恢复与连接都没有追加业务变更。
          expect(await readChanges(adapter)).toEqual(sourceChanges);
          expect(await readObjects(adapter)).toEqual(sourceObjects);
          if (fts5) expect(await readSearchHits(adapter)).toEqual([['restorable search row']]);

          await expectWritable(target, adapter, sourceChanges);
          if (targetKind !== 'persistent') return;
          // 持久化目标「重启」：断开后用新实例重新打开同一位置。
          const changesBeforeRestart = await readChanges(adapter);
          await target.close();
          const reopened = open('backup-dst', 'persistent', dbName);
          const reopenedAdapter = await reopened.connect();
          expect(await readChanges(reopenedAdapter)).toEqual(changesBeforeRestart);
          expect((await readNotes(reopenedAdapter, reopened.entities)).map(item => item.title)).toContain(
            'd-after-restore'
          );
        });
      }
    }

    for (const targetKind of kinds) {
      // 目标一打开就带着引擎自建的表与初始行；它们要被归档里的那份整体取代，用户写进去的行随之回来
      it.skipIf(!engine)(`carries user data in engine-created tables into a ${targetKind} target`, async () => {
        const { write, read } = engine as SqliteBackupEngineObjects;
        const source = open('backup-src', scratch);
        const sourceAdapter = await source.connect();
        await seedNotes(source.entities);
        await sourceAdapter.rawQuery(write);
        const expected = rowsOf(await sourceAdapter.query(read));
        const out = collectingSink();
        await sourceAdapter.backup(out.sink);
        await source.close();

        const target = open('backup-dst', targetKind);
        await restoreInto(target, chunkedSource(out.bytes()).stream);
        const adapter = await target.connect();
        expect(rowsOf(await adapter.query(read))).toEqual(expected);
        expect(await readNotes(adapter, target.entities)).toEqual(SEEDED_NOTES);
      });
    }

    it('restores foreign keys backed by a separate composite unique index without replaying triggers', async () => {
      const source = open('backup-key-src', scratch);
      const adapter = await source.connect();
      await adapter.rawQuery(`
        CREATE TABLE restore_child (
          id INTEGER PRIMARY KEY, scope TEXT NOT NULL, parent_code TEXT NOT NULL,
          FOREIGN KEY (scope, parent_code) REFERENCES restore_parent (scope, code)
        );
        CREATE TABLE restore_parent (scope TEXT NOT NULL, code TEXT NOT NULL);
        CREATE UNIQUE INDEX restore_parent_key ON restore_parent (scope, code);
        CREATE TABLE restore_audit (child_id INTEGER NOT NULL);
        CREATE TRIGGER restore_child_audit AFTER INSERT ON restore_child
          BEGIN INSERT INTO restore_audit (child_id) VALUES (NEW.id); END;
        INSERT INTO restore_parent (scope, code) VALUES ('org-a', 'part-a');
        INSERT INTO restore_child (id, scope, parent_code) VALUES (1, 'org-a', 'part-a');
      `);
      const out = collectingSink();
      await adapter.backup(out.sink);
      await source.close();

      const target = open('backup-key-dst', scratch);
      await restoreInto(target, chunkedSource(out.bytes()).stream);
      const restored = await target.connect();
      expect(rowsOf(await restored.query('PRAGMA foreign_key_check'))).toEqual([]);
      expect(rowsOf(await restored.query('SELECT id, scope, parent_code FROM restore_child'))).toEqual([
        [1, 'org-a', 'part-a']
      ]);
      expect(rowsOf(await restored.query('SELECT child_id FROM restore_audit ORDER BY rowid'))).toEqual([[1]]);
      await expect(
        restored.rawQuery("INSERT INTO restore_parent (scope, code) VALUES ('org-a', 'part-a')")
      ).rejects.toThrow();
      await expect(
        restored.rawQuery("INSERT INTO restore_child (id, scope, parent_code) VALUES (2, 'org-a', 'missing')")
      ).rejects.toThrow();
      await restored.rawQuery("INSERT INTO restore_child (id, scope, parent_code) VALUES (2, 'org-a', 'part-a')");
      expect(rowsOf(await restored.query('SELECT child_id FROM restore_audit ORDER BY rowid'))).toEqual([[1], [2]]);
    });

    it.skipIf(!hasMemoryStorage(harness))(
      memoryCaseTitle(harness, 'restores the same archive into independent memory instances'),
      async () => {
        const { out } = await backupSeeded('memory');
        const first = open('backup-dst', 'memory');
        await restoreInto(first, chunkedSource(out.bytes()).stream);
        const firstAdapter = await first.connect();
        await makeNote(first.entities, 'only-in-first').save();
        await first.close();

        const second = open('backup-dst', 'memory');
        await restoreInto(second, chunkedSource(out.bytes()).stream);
        const secondAdapter = await second.connect();
        expect(await readNotes(secondAdapter, second.entities)).toEqual(SEEDED_NOTES);
        expect(firstAdapter).not.toBe(secondAdapter);
      }
    );

    it('keeps the source usable and unchanged after backing it up', async () => {
      const { source, adapter } = await backupSeeded('persistent');
      expect(await readNotes(adapter, source.entities)).toEqual(SEEDED_NOTES);
      await makeNote(source.entities, 'd-after-backup').save();
      expect((await readNotes(adapter, source.entities)).map(note => note.title)).toContain('d-after-backup');
    });

    it('does not depend on how the source stream is chunked', async () => {
      const { out, result } = await backupSeeded(scratch);
      const target = open('backup-dst', scratch);
      // 奇数块大小让帧头、数据与结束标记都被切在块中间。
      const restored = await restoreInto(target, chunkedSource(out.bytes(), 4093).stream);
      expect(restored.sha256).toBe(result.sha256);
      expect(await readNotes(await target.connect(), target.entities)).toEqual(SEEDED_NOTES);
    });

    describe('identity binding (US-040)', () => {
      const alice: AiaoRxIdentity = { scope: 'https://backup.test', subject: 'alice' };
      const bob: AiaoRxIdentity = { scope: 'https://backup.test', subject: 'bob' };

      /** 以给定身份（不给即不声明身份）打开并播种一个源库，返回它的归档字节。 */
      const backupAs = async (identity?: AiaoRxIdentity): Promise<Uint8Array> => {
        const source = createBackupAiaoRx(
          harness,
          uniqueDbName('backup-identity-src'),
          PLAIN_ENTITIES,
          scratch,
          identity
        );
        opened.push(source);
        const adapter = await source.connect();
        await seedNotes(source.entities);
        const out = collectingSink();
        await adapter.backup(out.sink);
        return out.bytes();
      };

      /** 以给定身份在一个新的持久化目标上恢复并连接。 */
      const restoreAs = async (archive: Uint8Array, identity?: AiaoRxIdentity) => {
        const dbName = uniqueDbName('backup-identity-dst');
        const target = createBackupAiaoRx(harness, dbName, PLAIN_ENTITIES, 'persistent', identity);
        opened.push(target);
        await restoreInto(target, chunkedSource(archive).stream);
        return { target, dbName, adapter: await target.connect() };
      };

      it('restores an archive bound to the same identity', async () => {
        const { target, adapter } = await restoreAs(await backupAs(alice), alice);
        expect(await readNotes(adapter, target.entities)).toEqual(SEEDED_NOTES);
      });

      it('restores an unbound archive into an identity target, which binds to that identity on first connect', async () => {
        const { target, dbName, adapter } = await restoreAs(await backupAs(), bob);
        expect(await readNotes(adapter, target.entities)).toEqual(SEEDED_NOTES);
        await target.close();
        const stranger = createBackupAiaoRx(harness, dbName, PLAIN_ENTITIES, 'persistent', alice);
        opened.push(stranger);
        await expect(stranger.connect()).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
      });

      it('restores a bound archive into a target that declares no identity', async () => {
        const { target, adapter } = await restoreAs(await backupAs(alice));
        expect(await readNotes(adapter, target.entities)).toEqual(SEEDED_NOTES);
      });
    });
  });
};
