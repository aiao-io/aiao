/**
 * 重新生成四份生成的产品迁移（US-915、ADMIN-US-290 阶段 M 与阶段 C：三份由 `@aiao/supabase-sql` 模板按 Admin 参数渲染，`role_of()` 由角色预设生成），Nx 目标 `admin-collaboration:generate-sql`。
 * 参数在 `src/server/sql-templates.ts`；生成物与参数是否一致由 `src/server/sql-templates.spec.ts` 核对。
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { migrationsDirectory } from '../dist/server/server/migrate.js';
import { generatedMigrations } from '../dist/server/server/sql-templates.js';

const directory = await migrationsDirectory();
for (const migration of generatedMigrations) {
  await writeFile(path.join(directory, migration.file), migration.render());
  console.info(`generated ${migration.file}`);
}
