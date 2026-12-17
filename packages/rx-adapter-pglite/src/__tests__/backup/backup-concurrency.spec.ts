/**
 * US-217 AC#3 / AC#12：快照落在一个已提交事务边界上；同一目标上的竞争访问明确拒绝。
 *
 * @remarks
 * 「其他标签页 / 窗口」的竞争在这里以同页面的第二个 AiaoRx 实例代表：独占靠的是 Web Locks 与持久标记，
 * 两者都按 origin 生效，与请求来自哪个标签页无关。
 */
import type { AiaoRx } from '@aiao/rx';
import { afterEach, describe, expect, it } from 'vitest';
import { pgliteStorageLockName, writeRestoreMarker } from '../../backup/pglite-restore-lock.js';
import { cleanupIncompletePGliteRestore, restorePGliteDatabase } from '../../backup/restore-pglite-database.js';
import {
  backupErrorCode,
  chunkedSource,
  collectingSink,
  createBackupAiaoRx,
  idbStorageOf,
  idbTargetState,
  makeNote,
  PLAIN_ENTITIES,
  readNotes,
  SEEDED_NOTES,
  seedNotes,
  uniqueDbName,
  type BackupAiaoRx,
  type BackupNote
} from './backup-test-fixture.js';

const opened: AiaoRx[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map(rx => rx.disconnectAll()));
});

const track = (target: BackupAiaoRx): BackupAiaoRx => {
  opened.push(target.rx);
  return target;
};

const seededArchive = async (): Promise<Uint8Array> => {
  const source = track(createBackupAiaoRx(uniqueDbName('backup-cc-src'), PLAIN_ENTITIES, { store: 'memory' }));
  const adapter = await source.connect();
  await seedNotes(source.entities);
  const out = collectingSink();
  await adapter.backup(out.sink);
  return out.bytes();
};

const titlesOf = async (target: BackupAiaoRx, database?: Parameters<BackupAiaoRx['connect']>[0]): Promise<string[]> => {
  const adapter = await track(target).connect(database);
  return (await readNotes(adapter, target.entities)).map(note => note.title);
};

describe('PGlite backup captures a committed transaction boundary (AC#3)', () => {
  it('contains every earlier commit, a commit-order prefix of concurrent ones, and no rolled-back work', async () => {
    const source = track(createBackupAiaoRx(uniqueDbName('backup-cc-src'), PLAIN_ENTITIES, { store: 'memory' }));
    const adapter = await source.connect();
    const Note = source.entities[1] as typeof BackupNote;
    for (const title of ['before-0', 'before-1', 'before-2']) await makeNote(source.entities, title).save();

    // 回调按队列完成顺序触发：这就是已知的提交顺序。
    const committed: string[] = [];
    const commit = (titles: string[], write: Promise<unknown>) => write.then(() => committed.push(...titles));
    const writes: Promise<unknown>[] = [
      commit(
        ['pair-a', 'pair-b'],
        adapter.transaction(async executor => {
          const repository = executor.getRepository(Note);
          await repository.create(makeNote(source.entities, 'pair-a'));
          await repository.create(makeNote(source.entities, 'pair-b'));
        })
      ),
      adapter
        .transaction(async executor => {
          await executor.getRepository(Note).create(makeNote(source.entities, 'rolled-back'));
          throw new Error('roll this back');
        })
        .catch(() => undefined)
    ];
    for (let index = 0; index < 6; index++) {
      writes.push(commit([`during-${index}`], makeNote(source.entities, `during-${index}`).save()));
    }
    const out = collectingSink();
    const backup = adapter.backup(out.sink);
    for (let index = 0; index < 6; index++) {
      writes.push(commit([`after-${index}`], makeNote(source.entities, `after-${index}`).save()));
    }
    await Promise.all([backup, ...writes]);

    const target = createBackupAiaoRx(uniqueDbName('backup-cc-dst'), PLAIN_ENTITIES, { store: 'memory' });
    const { database } = await restorePGliteDatabase(chunkedSource(out.bytes()).stream, target);
    const restored = new Set(await titlesOf(target, database));

    expect([...restored].filter(title => title.startsWith('before-')).sort()).toEqual([
      'before-0',
      'before-1',
      'before-2'
    ]);
    expect(restored.has('rolled-back')).toBe(false);
    expect(restored.has('pair-a')).toBe(restored.has('pair-b'));
    const concurrent = [...restored].filter(title => !title.startsWith('before-'));
    expect(new Set(concurrent)).toEqual(new Set(committed.slice(0, concurrent.length)));
  });
});

describe('PGlite backup refuses an IndexedDB source that other connections share (AC#3)', () => {
  /** 备份应被拒绝，且输出流一个字节都没收到。 */
  const expectRefused = async (adapter: Awaited<ReturnType<BackupAiaoRx['connect']>>) => {
    const out = collectingSink();
    expect(await backupErrorCode(adapter.backup(out.sink))).toBe('target_busy');
    expect(out.bytes().byteLength).toBe(0);
  };

  it('rejects while another instance holds the storage, whose commits this runtime cannot see', async () => {
    const dbName = uniqueDbName('backup-cc-shared');
    const source = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    const adapter = await source.connect();
    await makeNote(source.entities, 'from-source').save();
    // 每个实例有自己的内存文件系统：对端的提交同步进了 IndexedDB，却不在本运行时的视图里。
    const peer = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    await peer.connect();
    await makeNote(peer.entities, 'from-peer').save();
    await expectRefused(adapter);
    await peer.rx.disconnectAll();
  });

  it('rejects while another tab or worker holds the storage lock', async () => {
    const dbName = uniqueDbName('backup-cc-shared');
    const source = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    const adapter = await source.connect();
    // 别的标签页 / Worker 里的连接在本 realm 里只以一把共享锁的形式可见。
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      void navigator.locks.request(pgliteStorageLockName(idbStorageOf(source).storageKey), { mode: 'shared' }, () => {
        resolve();
        return new Promise<void>(done => (release = done));
      });
    });
    await held;
    try {
      await expectRefused(adapter);
    } finally {
      release();
    }
  });

  it('rejects a long-lived connection after a later peer committed and closed, until it reconnects', async () => {
    const dbName = uniqueDbName('backup-cc-shared');
    const source = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    const adapter = await source.connect();
    await makeNote(source.entities, 'from-source').save();
    // 对端晚于本连接打开、提交后正常关闭：锁已释放、登记表已清空，但本运行时的视图停在打开那一刻。
    const peer = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    await peer.connect();
    await makeNote(peer.entities, 'from-peer').save();
    await peer.rx.disconnectAll();
    await expectRefused(adapter);
    await source.rx.disconnectAll();

    // 重连后视图重新从 IndexedDB 读入，备份与存储此刻的已提交状态一致（多连接同写一份 IdbFs 时
    // 最后关闭的一方会覆盖对端的文件，这是 PGlite 的限制，与备份无关）。
    const reopened = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    const reopenedAdapter = await reopened.connect();
    const persisted = (await readNotes(reopenedAdapter, reopened.entities)).map(note => note.title);
    const out = collectingSink();
    await reopenedAdapter.backup(out.sink);
    const target = createBackupAiaoRx(uniqueDbName('backup-cc-dst'), PLAIN_ENTITIES, { store: 'memory' });
    const { database } = await restorePGliteDatabase(chunkedSource(out.bytes()).stream, target);
    expect(await titlesOf(target, database)).toEqual(persisted);
  });

  it('rejects a connection that opened while a peer still held the storage, even after the peer closed', async () => {
    const dbName = uniqueDbName('backup-cc-shared');
    const peer = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    await peer.connect();
    const source = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    const adapter = await source.connect();
    await makeNote(peer.entities, 'from-peer').save();
    await peer.rx.disconnectAll();
    await expectRefused(adapter);
  });

  it('keeps backing up a sole long-lived connection across its own commits', async () => {
    const dbName = uniqueDbName('backup-cc-shared');
    const source = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    const adapter = await source.connect();
    await makeNote(source.entities, 'first').save();
    await adapter.backup(collectingSink().sink);
    await makeNote(source.entities, 'second').save();
    const out = collectingSink();
    await adapter.backup(out.sink);
    const target = createBackupAiaoRx(uniqueDbName('backup-cc-dst'), PLAIN_ENTITIES, { store: 'memory' });
    const { database } = await restorePGliteDatabase(chunkedSource(out.bytes()).stream, target);
    expect(await titlesOf(target, database)).toEqual(['first', 'second']);
  });

  it('rejects with unsupported_combination when Web Locks cannot list the holders', async () => {
    const source = track(createBackupAiaoRx(uniqueDbName('backup-cc-shared'), PLAIN_ENTITIES, { store: 'idb' }));
    const adapter = await source.connect();
    // 数不出其他标签页 / Worker 的持有者时不能当成没有：那正是备份静默漏掉对端提交的场景。
    Object.defineProperty(navigator.locks, 'query', { value: undefined, configurable: true });
    try {
      const out = collectingSink();
      expect(await backupErrorCode(adapter.backup(out.sink))).toBe('unsupported_combination');
      expect(out.bytes().byteLength).toBe(0);
    } finally {
      Reflect.deleteProperty(navigator.locks, 'query');
    }
  });

  it("includes every connection's commits once a single holder backs the storage up", async () => {
    const dbName = uniqueDbName('backup-cc-shared');
    const writers = [createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' })];
    await writers[0].connect();
    await makeNote(writers[0].entities, 'from-first').save();
    await writers[0].rx.disconnectAll();
    writers.push(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    await writers[1].connect();
    await makeNote(writers[1].entities, 'from-second').save();
    await writers[1].rx.disconnectAll();

    const source = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    const out = collectingSink();
    await (await source.connect()).backup(out.sink);
    const target = createBackupAiaoRx(uniqueDbName('backup-cc-dst'), PLAIN_ENTITIES, { store: 'memory' });
    const { database } = await restorePGliteDatabase(chunkedSource(out.bytes()).stream, target);
    expect(await titlesOf(target, database)).toEqual(['from-first', 'from-second']);
  });
});

describe('PGlite restore owns its target exclusively (AC#12)', () => {
  it('lets exactly one of two concurrent restores into the same target win', async () => {
    const archive = await seededArchive();
    const dbName = uniqueDbName('backup-cc-dst');
    const first = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    const second = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    const outcomes = await Promise.all([
      backupErrorCode(restorePGliteDatabase(chunkedSource(archive).stream, first)),
      backupErrorCode(restorePGliteDatabase(chunkedSource(archive).stream, second))
    ]);
    const losers = outcomes.filter(outcome => typeof outcome === 'string');
    expect(losers).toEqual(['target_busy']);

    const reader = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    expect(await titlesOf(reader)).toEqual(SEEDED_NOTES.map(note => note.title));
  });

  for (const stage of ['marker-written', 'files-written', 'verified', 'persisted'] as const) {
    it(`rejects a connection attempted at "${stage}" with restore_in_progress`, async () => {
      const archive = await seededArchive();
      const dbName = uniqueDbName('backup-cc-dst');
      const target = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
      const intruder = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
      let intrusion: unknown;
      const onStage = async (current: string) => {
        if (current === stage) intrusion = await backupErrorCode(intruder.connect());
      };
      await restorePGliteDatabase(chunkedSource(archive).stream, target, { onStage });
      expect(intrusion).toBe('restore_in_progress');

      const reader = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
      expect(await titlesOf(reader)).toEqual(SEEDED_NOTES.map(note => note.title));
    });
  }

  it('refuses to open a target whose restore never finished, until it is cleaned up', async () => {
    const dbName = uniqueDbName('backup-cc-dst');
    const target = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    await writeRestoreMarker(idbStorageOf(target).storageKey);

    const blocked = track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }));
    expect(await backupErrorCode(blocked.connect())).toBe('restore_incomplete');
    // 被拒的连接不能顺手初始化出一个空库来掩盖半恢复状态。
    expect(await idbTargetState(target)).toEqual({ empty: true, marker: true });

    expect(await cleanupIncompletePGliteRestore(target)).toBe(true);
    expect(await titlesOf(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' }))).toEqual([]);
  });

  it('refuses cleanup while the target is connected', async () => {
    const dbName = uniqueDbName('backup-cc-dst');
    await track(createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' })).connect();
    const target = createBackupAiaoRx(dbName, PLAIN_ENTITIES, { store: 'idb' });
    expect(await backupErrorCode(cleanupIncompletePGliteRestore(target))).toBe('target_busy');
  });
});
