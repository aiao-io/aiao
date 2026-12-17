/**
 * PGlite 数据目录锁与恢复标记（US-217 阶段 C，AC#11 / AC#12）。
 *
 * @remarks
 * 同一进程内的第二条连接同样撞锁（`locking_mode = EXCLUSIVE`），所以这里在进程内就能模拟
 * 「另一个进程」；进程被强杀后锁随之释放的那一半由 fork 用例（`backup/electron-pglite-backup.spec.ts`）覆盖。
 */

import { AiaoRxAdapterDesktopError } from '@aiao/rx-adapter-sqlite-core/desktop-host';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acquirePgliteDirectoryLock, pgliteLockPathOf } from '../pglite-host/pglite-host-lock.js';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rx-pglite-host-lock-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const desktopCode = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AiaoRxAdapterDesktopError);
    return (error as AiaoRxAdapterDesktopError).code;
  }
  throw new Error('expected the call to throw');
};

describe('pgliteLockPathOf', () => {
  it('锁文件与数据目录同级、以点开头，不会与任何合法库名撞车', () => {
    expect(pgliteLockPathOf(join(root, 'app-pgdata'))).toBe(join(root, '.app-pgdata.rx-lock'));
  });
});

describe('acquirePgliteDirectoryLock', () => {
  it('同一目录同时只能有一个持有者；释放后别人才能拿到', () => {
    const dir = join(root, 'db');
    const first = acquirePgliteDirectoryLock(dir);

    expect(desktopCode(() => acquirePgliteDirectoryLock(dir))).toBe('database_busy');

    first.release();
    const second = acquirePgliteDirectoryLock(dir);
    second.release();
  });

  it('不同目录的锁互不影响', () => {
    const a = acquirePgliteDirectoryLock(join(root, 'a'));
    const b = acquirePgliteDirectoryLock(join(root, 'b'));

    a.release();
    b.release();
  });

  it('恢复标记跨越释放与重新取锁持续存在，清除后消失', () => {
    const dir = join(root, 'db');
    const first = acquirePgliteDirectoryLock(dir);
    expect(first.hasMarker()).toBe(false);
    first.markRestoring();
    first.release();

    const second = acquirePgliteDirectoryLock(dir);
    expect(second.hasMarker()).toBe(true);
    second.clearRestoring();
    expect(second.hasMarker()).toBe(false);
    second.release();

    const third = acquirePgliteDirectoryLock(dir);
    expect(third.hasMarker()).toBe(false);
    third.release();
  });

  it('删除数据目录不影响锁与标记：它们在目录外面', () => {
    const dir = join(root, 'db');
    mkdirSync(dir);
    const lock = acquirePgliteDirectoryLock(dir);
    lock.markRestoring();

    rmSync(dir, { recursive: true });

    expect(lock.hasMarker()).toBe(true);
    expect(existsSync(pgliteLockPathOf(dir))).toBe(true);
    lock.release();
  });

  it('重复释放无副作用', () => {
    const lock = acquirePgliteDirectoryLock(join(root, 'db'));

    lock.release();
    lock.release();
  });

  it('父目录不存在时一并创建', () => {
    const dir = join(root, 'nested', 'deeper', 'db');
    const lock = acquirePgliteDirectoryLock(dir);

    expect(existsSync(pgliteLockPathOf(dir))).toBe(true);
    lock.release();
  });

  it('锁文件不是 SQLite 库：报可判别的错误并且不留下连接', () => {
    const dir = join(root, 'db');
    writeFileSync(pgliteLockPathOf(dir), 'definitely not a sqlite database, just garbage bytes '.repeat(20));

    expect(desktopCode(() => acquirePgliteDirectoryLock(dir))).toBe('open_failed');
    expect(desktopCode(() => acquirePgliteDirectoryLock(dir))).toBe('open_failed');
  });

  it('父路径被普通文件占住：按文件系统错误上报', () => {
    writeFileSync(join(root, 'blocker'), 'x');

    expect(desktopCode(() => acquirePgliteDirectoryLock(join(root, 'blocker', 'db')))).toBe('host_internal_error');
  });

  it('释放后再读写标记：报 host_internal_error', () => {
    const lock = acquirePgliteDirectoryLock(join(root, 'db'));
    lock.release();

    expect(desktopCode(() => lock.hasMarker())).toBe('host_internal_error');
    expect(desktopCode(() => lock.markRestoring())).toBe('host_internal_error');
    expect(desktopCode(() => lock.clearRestoring())).toBe('host_internal_error');
  });
});

/**
 * `@aiao/rxdb` 时代的宿主把锁与恢复标记放在 `.<目录>.rxdb-lock` 里（本节的旧名是故意的：它模拟旧宿主留下的文件）。
 * 窗口期内取锁先认旧锁：旧锁被占着说明旧宿主还开着这个目录；旧锁里的标记带进新锁，之后旧锁文件删掉。
 */
describe('acquirePgliteDirectoryLock with a pre-rename lock file', () => {
  const legacyLockPathOf = (dir: string): string => join(root, `.${dir.slice(root.length + 1)}.rxdb-lock`);

  /** 照旧宿主的取锁脚本建一个旧锁文件；`hold` 为真时连接不关，模拟旧宿主正开着这个目录。 */
  const createLegacyLock = (dir: string, options: { marker: boolean; hold?: boolean }): DatabaseSync => {
    const db = new DatabaseSync(legacyLockPathOf(dir));
    db.exec(`
      PRAGMA locking_mode = EXCLUSIVE;
      PRAGMA journal_mode = DELETE;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS holder (id INTEGER PRIMARY KEY, pid INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS restore_marker (id INTEGER PRIMARY KEY, created_at TEXT NOT NULL);
    `);
    if (options.marker) db.exec(`INSERT INTO restore_marker (id, created_at) VALUES (1, '2026-10-01T00:00:00.000Z')`);
    db.exec('COMMIT');
    if (!options.hold) db.close();
    return db;
  };

  it('旧锁里留着恢复标记：视为未完成恢复；标记带进新锁，旧锁文件删掉，清除后不再出现', () => {
    const dir = join(root, 'db');
    createLegacyLock(dir, { marker: true });

    const lock = acquirePgliteDirectoryLock(dir);
    expect(lock.hasMarker()).toBe(true);
    expect(existsSync(legacyLockPathOf(dir))).toBe(false);
    lock.clearRestoring();
    lock.release();

    const reopened = acquirePgliteDirectoryLock(dir);
    expect(reopened.hasMarker()).toBe(false);
    reopened.release();
  });

  it('旧锁没有标记：取锁后旧锁文件删掉，只剩新锁', () => {
    const dir = join(root, 'db');
    createLegacyLock(dir, { marker: false });

    const lock = acquirePgliteDirectoryLock(dir);
    expect(lock.hasMarker()).toBe(false);
    expect(existsSync(legacyLockPathOf(dir))).toBe(false);
    expect(existsSync(pgliteLockPathOf(dir))).toBe(true);
    lock.release();
  });

  it('旧锁正被旧宿主持有：撞锁（database_busy），不建新锁；旧宿主放手后才能取到', () => {
    const dir = join(root, 'db');
    const oldHost = createLegacyLock(dir, { marker: false, hold: true });

    expect(desktopCode(() => acquirePgliteDirectoryLock(dir))).toBe('database_busy');
    expect(existsSync(pgliteLockPathOf(dir))).toBe(false);

    oldHost.close();
    const lock = acquirePgliteDirectoryLock(dir);
    expect(existsSync(legacyLockPathOf(dir))).toBe(false);
    lock.release();
  });

  it('新锁被占着：旧锁与它的标记原样留着，下一次再迁', () => {
    const dir = join(root, 'db');
    const holder = acquirePgliteDirectoryLock(dir);
    createLegacyLock(dir, { marker: true });

    expect(desktopCode(() => acquirePgliteDirectoryLock(dir))).toBe('database_busy');
    expect(existsSync(legacyLockPathOf(dir))).toBe(true);

    holder.release();
    const lock = acquirePgliteDirectoryLock(dir);
    expect(lock.hasMarker()).toBe(true);
    lock.release();
  });
});
