import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { packageFiles } from './package-files.js';

/** 一个迁移文件：文件名（决定执行顺序）与全部 SQL，每个文件自带事务且可重复执行。 */
export interface Migration {
  name: string;
  sql: string;
}

/**
 * 示例业务（商品目录、订单与商城）的迁移：装进别的应用时不装（`install.ts` 的宿主模式），应用带着自己的迁移来时也不装。它们把分区函数与变更历史的编辑判定换成示例业务的
 * 版本、只放行购物车的推送，会让宿主自己的数据推不上来。其余迁移不建也不读它们的表。
 */
export const exampleMigrations: readonly string[] = Object.freeze([
  '202612130281_caller_buckets.sql',
  '202612130282_public_catalog.sql',
  '202612130284_orders.sql',
  '202612130285_storefront_cart.sql',
  '202612130286_storefront_checkout.sql',
  '202612140288_order_emails.sql'
]);

/** 迁移目录 `supabase/migrations`，只在协作包自己的文件里找（{@link packageFiles}）。 */
export async function migrationsDirectory(from?: string): Promise<string> {
  return path.join((await packageFiles(from)).supabase, 'migrations');
}

/** 按文件名顺序读取迁移目录下的全部 `.sql` 文件；新增迁移只要文件名排在已有文件之后，所有调用方自动执行。 */
export async function readMigrations(directory?: string): Promise<Migration[]> {
  const root = directory ?? (await migrationsDirectory());
  const names = (await readdir(root)).filter(name => name.endsWith('.sql')).sort();
  return Promise.all(names.map(async name => ({ name, sql: await readFile(path.join(root, name), 'utf8') })));
}

/** 执行迁移用的连接。 */
interface MigrationConnection {
  query: (sql: string) => Promise<unknown>;
}

/** 一直被当成死锁退掉时，一个文件最多执行几遍。 */
const maxRuns = 10;

/**
 * 执行一个自成一个事务、可以重复执行的文件。库里有人在用时，它可能与别的请求互相等着对方的锁，被数据库当成死锁退掉（`40P01`）：这个文件
 * 什么都没改，停一下再执行一遍就好，不用让整次安装从头再来。连着 {@link maxRuns} 遍都这样，或是别的错误，照原样抛出。
 *
 * @param connection - 执行它的那个连接
 * @param file - 文件名，写进 `log`
 * @param run - 执行一遍
 * @param log - 每重来一次写一行
 */
export async function repeatOnDeadlock(
  connection: MigrationConnection,
  file: string,
  run: () => Promise<unknown>,
  log: (line: string) => void = () => undefined
): Promise<void> {
  for (let runs = 1; ; runs++) {
    try {
      await run();
      return;
    } catch (error) {
      const deadlock = error instanceof Error && 'code' in error && error.code === '40P01';
      if (!deadlock || runs === maxRuns) throw error;
    }
    log(`${file}: deadlock with other sessions, nothing in this file was applied; running it again`);
    // 文件自带 BEGIN，报错之后事务还开着；停一下，让刚才互相等着的请求先走完
    await connection.query('ROLLBACK; SELECT pg_catalog.pg_sleep(0.2)');
  }
}

/**
 * 按文件名顺序在数据库上执行迁移（`skip` 里的除外）并返回已执行的文件名；每个迁移幂等，可重复执行，被当成死锁退掉的再执行一遍
 * （{@link repeatOnDeadlock}）。
 *
 * @param database - 执行它们的那个连接
 * @param source - 迁移目录，默认协作包自己的；应用的迁移传读好、核对过写法的那一份
 * @param skip - 不执行的文件名
 * @param log - 死锁之后重来时写一行
 */
export async function applyMigrations(
  database: MigrationConnection,
  source?: string | readonly Migration[],
  skip: readonly string[] = [],
  log?: (line: string) => void
): Promise<string[]> {
  const files = source === undefined || typeof source === 'string' ? await readMigrations(source) : source;
  const migrations = files.filter(migration => !skip.includes(migration.name));
  for (const { name, sql } of migrations) await repeatOnDeadlock(database, name, () => database.query(sql), log);
  return migrations.map(migration => migration.name);
}
