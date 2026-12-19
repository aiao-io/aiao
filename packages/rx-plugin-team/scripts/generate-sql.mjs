/**
 * 写出参考 SQL 里由 `@aiao/supabase-sql` 模板渲染的几份（US-239、US-335）：参数与内容见 `team-sql.mjs`。
 * Nx 目标 `rx-plugin-team:generate-sql`；`--check` 只核对、不写，文件与按参数渲染的结果不同时退出码非 0。
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { generatedFiles } from './team-sql.mjs';

const directory = path.join(import.meta.dirname, '..', 'sql');
const check = process.argv.includes('--check');
const stale = [];
for (const [name, sql] of Object.entries(generatedFiles)) {
  const file = path.join(directory, name);
  if (!check) {
    await writeFile(file, sql);
    console.info(`generated sql/${name}`);
    continue;
  }
  const current = await readFile(file, 'utf8').catch(() => '');
  if (current !== sql) stale.push(name);
}
if (stale.length) {
  console.error(`out of date (run pnpm nx run rx-plugin-team:generate-sql): ${stale.join(', ')}`);
  process.exitCode = 1;
}
