import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { packageFiles } from './package-files.js';

/** 一个迁移文件：文件名（决定执行顺序）与全部 SQL，每个文件自带事务且可重复执行。 */
export interface Migration {
  name: string;
  sql: string;
}

/**
 * 示例业务（商品目录、订单与商城）的迁移：装进别的应用时不装（`install.ts` 的宿主模式）。它们把分区函数与变更历史的编辑判定换成示例业务的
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

/** 按文件名顺序在数据库上执行迁移（`skip` 里的除外）并返回已执行的文件名；每个迁移幂等，可重复执行。 */
export async function applyMigrations(
  database: { query: (sql: string) => Promise<unknown> },
  directory?: string,
  skip: readonly string[] = []
): Promise<string[]> {
  const migrations = (await readMigrations(directory)).filter(migration => !skip.includes(migration.name));
  for (const migration of migrations) await database.query(migration.sql);
  return migrations.map(migration => migration.name);
}
