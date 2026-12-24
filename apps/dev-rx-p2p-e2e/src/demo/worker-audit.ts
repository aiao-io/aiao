/**
 * 读 Worker 的落盘与日志（POOL-US-102 AC#9）：限流 Durable Object 的 SQLite 文件，与 `wrangler dev` 的全部输出。
 *
 * @remarks
 * 位置由 `P2P_E2E_AUDIT_DIR` 给出（playwright.demo.limits.chrome.mts 建目录，apps/dev-rx-p2p/scripts/e2e-serve.sh 写进去）。
 * Durable Object 正开着这些文件，所以先连同 WAL 抄出来，再打开抄出来的那一份。
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Haystack } from './leak-scan.ts';

const auditDirectory = (): string => {
  const directory = process.env['P2P_E2E_AUDIT_DIR'];
  if (!directory) throw new Error('P2P_E2E_AUDIT_DIR is not set: run with playwright.demo.limits.chrome.mts');
  return directory;
};

/** Worker 到目前为止的全部日志。 */
export const workerLog = (): string => readFileSync(join(auditDirectory(), 'worker.log'), 'utf8');

/** 全部 Durable Object 落盘的文件（含 WAL），逐个文件的原始字节。 */
export const durableObjectFiles = (): Haystack[] => {
  const root = join(auditDirectory(), 'state/v3/do');
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))
    .map(path => ({ name: path.slice(root.length + 1), bytes: readFileSync(path) }));
};

/**
 * 限流 Durable Object 的内容：每张表的列与全部行。
 *
 * 不含运行环境自己建的表：workerd 的 `_cf_*`，与 `wrangler dev` 记对象名用的 `__miniflare_*`（线上没有）。
 * 它们的字节仍在 {@link durableObjectFiles} 里，照样被扫描。
 */
export interface LimiterStorage {
  readonly columns: Readonly<Record<string, readonly string[]>>;
  readonly rows: readonly Readonly<Record<string, unknown>>[];
}

const readDatabase = (path: string): LimiterStorage => {
  const database = new DatabaseSync(path);
  try {
    const tables = database
      .prepare(
        `SELECT name FROM sqlite_schema
         WHERE type = 'table' AND name NOT GLOB '_cf_*' AND name NOT GLOB '__miniflare_*' ORDER BY name`
      )
      .all()
      .map(row => String(row['name']));
    const read = (table: string) => database.prepare(`SELECT * FROM "${table}"`);
    return {
      columns: Object.fromEntries(
        tables.map(table => [
          table,
          read(table)
            .columns()
            .map(column => column.name)
        ])
      ),
      rows: tables.flatMap(table => read(table).all())
    };
  } finally {
    database.close();
  }
};

/** 读出限流 Durable Object 现在存着什么。 */
export const limiterStorage = (): LimiterStorage => {
  const root = join(auditDirectory(), 'state/v3/do');
  const namespace = readdirSync(root).find(name => name.endsWith('-PoolLimiter'));
  if (!namespace) throw new Error(`no PoolLimiter storage under ${root}`);
  const copy = mkdtempSync(join(tmpdir(), 'p2p-limiter-'));
  try {
    // `-shm` 是正开着文件的进程之间的共享内存，抄过来没有意义，SQLite 会按 WAL 重建
    cpSync(join(root, namespace), copy, { recursive: true, filter: source => !source.endsWith('-shm') });
    const databases = readdirSync(copy).filter(name => name.endsWith('.sqlite') && name !== 'metadata.sqlite');
    const [only, ...rest] = databases;
    if (!only || rest.length > 0) throw new Error(`expected one limiter object, found ${databases.length}`);
    return readDatabase(join(copy, only));
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
};
