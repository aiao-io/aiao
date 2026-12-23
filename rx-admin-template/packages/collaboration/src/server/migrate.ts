import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { packageFiles } from './package-files.js';

/** 一个迁移文件：文件名（决定执行顺序）与全部 SQL，每个文件自带事务且可重复执行。 */
export interface Migration {
  name: string;
  sql: string;
}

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

/** 按文件名顺序在数据库上执行全部迁移并返回已执行的文件名；每个迁移幂等，可重复执行。 */
export async function applyMigrations(
  database: { query: (sql: string) => Promise<unknown> },
  directory?: string
): Promise<string[]> {
  const migrations = await readMigrations(directory);
  for (const migration of migrations) await database.query(migration.sql);
  return migrations.map(migration => migration.name);
}
