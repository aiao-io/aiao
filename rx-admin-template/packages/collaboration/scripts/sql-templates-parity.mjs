/**
 * US-915 AC#6 的语义比对：产品迁移改由 `@aiao/supabase-sql` 模板（与角色预设）生成之后，装出来的库与原手写迁移装出来的逐项相同。
 * Nx 目标 `admin-collaboration:sql-templates-parity`。
 *
 * 起两个一次性 `supabase/postgres` 容器（与集成用例同一个镜像，补上 Realtime 的消息表与 GoTrue 的邮箱验证列），都经安装清单
 * `installAdmin()` 安装（平台日志同步 SQL 在前、团队 SQL 居中、产品迁移在后）：
 * - 原版：当前迁移目录，生成物里登记了手写原文的（`sql-templates.ts` 的 `original: 'base'`，ADMIN-US-290 阶段 C 起只剩审计归档）换回
 *   `--base`（默认 `main`）里的手写原文；没有适用原文的（`original: 'none'`：ADMIN-US-290 阶段 M 新生成的 `role_of()`，以及改读平台成员
 *   与邀请表的邀请预览、成员份额改在 `admin_private.member_usage` 的配额——原文读写的表在阶段 M 已经不在）两边都装生成物，拆出去的 Admin
 *   独有迁移两边也都装。授权快照阶段 C 起只有手写的一份（`202611290001_team_grants.sql`），不再是生成物；
 * - 模板版：当前迁移目录原样。
 * 再按同一口径读两边的目录（`public`、`admin_private` 与 Realtime 消息表上的频道策略）逐项比对，有差异逐条列出并以非零退出：
 * - 函数：签名、语言、易变性、安全上下文（定义者与否）、`search_path` 等配置、返回类型、各角色的执行权、函数体（去掉注释与空白差异之后）；
 * - 表、视图与序列：类型、行级安全开关、列（顺序、类型、非空、默认值、生成与自增）、约束、索引、各角色的表权限与列权限、视图定义；
 * - 触发器（调用的函数、时机、是否生效）与行级策略（命令、角色、条件）。
 * 注释与空白不算差异：生成物的注释来自模板，与原文不同；语句与权限必须相同。容器跑完无论成败都删掉。
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { installAdmin } from '../dist/server/server/install.js';
import { migrationsDirectory } from '../dist/server/server/migrate.js';
import { installRealtime } from '../dist/server/server/realtime-fixture.js';
import { generatedMigrations } from '../dist/server/server/sql-templates.js';

const run = promisify(execFile);
const image = 'supabase/postgres:17.6.1.136';
const base = process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : 'main';
const roles = ['anon', 'authenticated', 'service_role', 'admin_collaboration'];
const schemas = ['public', 'admin_private'];

async function startDatabase(name) {
  const password = randomUUID();
  await run('docker', [
    'run',
    '--rm',
    '-d',
    '--name',
    name,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-p',
    '127.0.0.1::5432',
    image
  ]);
  const { stdout } = await run('docker', ['port', name, '5432']);
  const connection = {
    host: '127.0.0.1',
    port: Number(stdout.trim().split('\n')[0].split(':').at(-1)),
    password,
    database: 'postgres'
  };
  const deadline = Date.now() + 90_000;
  for (;;) {
    const client = new pg.Client({ ...connection, user: 'supabase_admin' });
    try {
      await client.connect();
      await client.query('SELECT 1');
      await installRealtime(client);
      await client.query('ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz');
      return connection;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000));
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}

/** 函数体去掉注释与空白差异：`--` 到行尾的注释删掉，连续空白压成一个空格。 */
const normalizeBody = body =>
  body
    .split('\n')
    .map(line => line.replace(/--.*$/, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

/** 读一边的目录快照：键是对象，值是可比较的描述。 */
async function capture(client) {
  const facts = new Map();
  const put = (key, value) => facts.set(key, JSON.stringify(value));
  const schemaList = schemas.map(schema => `'${schema}'`).join(', ');
  const functions = await client.query(`
    SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS signature,
      l.lanname AS language, p.provolatile AS volatility, p.prosecdef AS definer, p.proconfig AS config,
      pg_get_function_result(p.oid) AS result, pg_get_function_arguments(p.oid) AS arguments, p.prosrc AS body,
      ${roles.map(role => `has_function_privilege('${role}', p.oid, 'EXECUTE') AS "${role}"`).join(', ')},
      EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS "public"
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
    WHERE n.nspname IN (${schemaList})
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')`);
  for (const row of functions.rows)
    put(`function ${row.signature}`, {
      language: row.language,
      volatility: row.volatility,
      definer: row.definer,
      config: row.config,
      result: row.result,
      arguments: row.arguments,
      body: normalizeBody(row.body),
      execute: [...roles, 'public'].filter(role => row[role])
    });
  const relations = await client.query(`
    SELECT c.oid, n.nspname || '.' || c.relname AS name, c.relkind::text AS kind, c.relrowsecurity AS rls,
      c.relforcerowsecurity AS force, CASE WHEN c.relkind = 'v' THEN pg_get_viewdef(c.oid) END AS view
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN (${schemaList}) AND c.relkind IN ('r', 'v', 'p', 'm', 'S', 'f')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`);
  for (const relation of relations.rows) {
    const sequence = relation.kind === 'S';
    const privileges =
      sequence ?
        ['USAGE', 'SELECT', 'UPDATE']
      : ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
    const check = sequence ? 'has_sequence_privilege' : 'has_table_privilege';
    const granted = {};
    for (const role of roles) {
      const { rows } = await client.query(
        `SELECT ${privileges.map(name => `${check}('${role}', ${relation.oid}::oid, '${name}') AS "${name}"`).join(', ')}`
      );
      granted[role] = privileges.filter(name => rows[0][name]);
    }
    const columns = await client.query(`
      SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS notnull,
        pg_get_expr(d.adbin, d.adrelid) AS default, a.attgenerated AS generated, a.attidentity AS identity,
        ${roles
          .map(
            role => `ARRAY(SELECT p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p
          WHERE has_column_privilege('${role}', a.attrelid, a.attnum, p)) AS "${role}"`
          )
          .join(', ')}
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = ${relation.oid} AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY a.attnum`);
    const constraints = await client.query(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = ${relation.oid} ORDER BY 1`
    );
    const indexes = await client.query(
      `SELECT c.relname AS name, pg_get_indexdef(i.indexrelid) AS definition FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = ${relation.oid} ORDER BY 1`
    );
    put(`relation ${relation.name}`, {
      kind: relation.kind,
      rls: relation.rls,
      force: relation.force,
      view: relation.view === null ? null : normalizeBody(relation.view),
      privileges: granted,
      columns: columns.rows,
      constraints: constraints.rows,
      indexes: indexes.rows
    });
  }
  const triggers = await client.query(`
    SELECT n.nspname || '.' || c.relname || '.' || t.tgname AS key, t.tgfoid::regprocedure::text AS function,
      t.tgtype AS type, t.tgenabled AS enabled
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN (${schemaList}) AND NOT t.tgisinternal`);
  for (const row of triggers.rows)
    put(`trigger ${row.key}`, { function: row.function, type: row.type, enabled: row.enabled });
  const policies = await client.query(`
    SELECT schemaname || '.' || tablename || ':' || policyname AS key, permissive, cmd, roles::text[] AS roles, qual, with_check
    FROM pg_policies WHERE schemaname IN (${schemaList}) OR (schemaname = 'realtime' AND tablename = 'messages')`);
  for (const row of policies.rows)
    put(`policy ${row.key}`, {
      permissive: row.permissive,
      cmd: row.cmd,
      roles: [...row.roles].sort(),
      qual: row.qual,
      check: row.with_check
    });
  return facts;
}

/** 原版的迁移目录：当前目录的副本，登记了手写原文的生成物换回原文。 */
async function originalDirectory(current) {
  const directory = await mkdtemp(path.join(tmpdir(), 'admin-original-migrations-'));
  await cp(current, directory, { recursive: true });
  for (const { file } of generatedMigrations.filter(migration => migration.original === 'base')) {
    const { stdout } = await run('git', ['show', `${base}:rx-admin-template/supabase/migrations/${file}`], {
      maxBuffer: 16 * 1024 * 1024
    });
    await writeFile(path.join(directory, file), stdout);
  }
  return directory;
}

async function installAndCapture(label, migrations) {
  const name = `admin-sql-parity-${label}-${randomUUID().slice(0, 8)}`;
  try {
    const connection = await startDatabase(name);
    const client = new pg.Client({ ...connection, user: 'postgres' });
    await client.connect();
    try {
      const report = await installAdmin(client, { migrations });
      return { facts: await capture(client), migrations: report.migrations.length };
    } finally {
      await client.end();
    }
  } finally {
    await run('docker', ['rm', '-f', '-v', name]).catch(() => undefined);
  }
}

const current = await migrationsDirectory();
const original = await originalDirectory(current);
try {
  const [before, after] = await Promise.all([
    installAndCapture('original', original),
    installAndCapture('generated', current)
  ]);
  const keys = [...new Set([...before.facts.keys(), ...after.facts.keys()])].sort();
  const differences = keys.filter(key => before.facts.get(key) !== after.facts.get(key));
  for (const key of differences)
    console.info(
      `✗ ${key}\n    原版：${before.facts.get(key) ?? '（没有）'}\n    模板：${after.facts.get(key) ?? '（没有）'}`
    );
  const kinds = prefix => keys.filter(key => key.startsWith(prefix)).length;
  console.info(
    `原版 ${before.migrations} 个迁移文件（${generatedMigrations.filter(migration => migration.original === 'base').length} 份手写原文取自 ${base}），模板版 ${after.migrations} 个；比对 ${kinds('function')} 个函数、` +
      `${kinds('relation')} 张表 / 视图 / 序列、${kinds('trigger')} 个触发器、${kinds('policy')} 条策略：` +
      (differences.length ? `${differences.length} 处不同` : '逐项相同')
  );
  if (differences.length) process.exitCode = 1;
} finally {
  await rm(original, { recursive: true, force: true });
}
