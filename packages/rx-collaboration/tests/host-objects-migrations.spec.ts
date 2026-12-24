import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exampleMigrations } from '../src/server/migrate.js';

const migrations = fileURLToPath(new URL('../../../rx-admin-template/supabase/migrations/', import.meta.url));

/** 全部产品迁移的 SQL：去掉整行注释，按名称排序。 */
async function statements(): Promise<{ name: string; sql: string }[]> {
  const names = (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort();
  return Promise.all(
    names.map(async name => ({
      name,
      sql: (await readFile(path.join(migrations, name), 'utf8')).replace(/^\s*--.*$/gm, '')
    }))
  );
}

describe('产品迁移不碰别人的对象（ADMIN-US-291）', () => {
  it('只删自己建过的：public 里被删的表、视图、函数，名字都由某个产品迁移建出。库可能与别的应用共用，删一个自己不再建的名字，删到的只会是别人的数据', async () => {
    const files = await statements();
    const created = new Set(
      files.flatMap(({ sql }) =>
        [
          ...sql.matchAll(
            /CREATE (?:OR REPLACE )?(?:TABLE|VIEW|MATERIALIZED VIEW|FUNCTION|SEQUENCE|TYPE)(?: IF NOT EXISTS)? public\.(\w+)/g
          )
        ].map(([, object]) => object)
      )
    );
    const foreign = files.flatMap(({ name, sql }) =>
      [
        ...sql.matchAll(
          /(?<!PUBLICATION \w+ )DROP (?:TABLE|VIEW|MATERIALIZED VIEW|FUNCTION|SEQUENCE|TYPE)(?: IF EXISTS)? public\.(\w+)/g
        )
      ]
        .filter(([, object]) => !created.has(object))
        .map(([statement]) => `${name}：${statement}`)
    );
    expect(created.size).toBeGreaterThan(10);
    expect(foreign).toEqual([]);
  });

  it('整个模式一起授权或收权的只有自己的 admin_private：public、realtime 与 rx_team 里有别人的表', async () => {
    const schemas = (await statements()).flatMap(({ name, sql }) =>
      [...sql.matchAll(/\bALL (?:TABLES|SEQUENCES|FUNCTIONS|ROUTINES) IN SCHEMA (\w+)/g)].map(
        ([, schema]) => `${name}：${schema}`
      )
    );
    expect(schemas).toEqual([
      '202611160001_collaboration.sql：admin_private',
      '202611180001_service_role.sql：admin_private'
    ]);
  });
});

/** 迁移里一个没有参数的函数的函数体。 */
function bodyOf(files: readonly { sql: string }[], fn: string): string {
  const bodies = files.flatMap(({ sql }) =>
    sql
      .split(`CREATE OR REPLACE FUNCTION admin_private.${fn}()`)
      .slice(1)
      .map(rest => rest.split('$$')[1])
  );
  expect(bodies, `${fn}() 只定义一处`).toHaveLength(1);
  return bodies[0];
}
/** 一个返回名单的函数写着的全部名字；分成两段写的（`'a' || 'b'`）接起来。 */
const listed = (files: readonly { sql: string }[], fn: string): string[] =>
  [
    ...bodyOf(files, fn)
      .replaceAll("' || '", '')
      .matchAll(/'([^']+)'/g)
  ].map(([, name]) => name);
const sorted = (names: Iterable<string>) => [...new Set(names)].sort();

describe('按名单认自己的对象：宿主的库里还有别人的视图与函数（ADMIN-US-291）', () => {
  it('own_projections() 恰好是全部迁移建出的 public.admin_* 视图：新加的投影漏了名单，就不会挂上拒写触发器', async () => {
    const files = await statements();
    const created = files.flatMap(({ sql }) =>
      [...sql.matchAll(/CREATE (?:OR REPLACE )?VIEW public\.(admin_\w+)/g)].map(([, view]) => view)
    );
    const names = listed(files, 'own_projections');
    expect(names).toEqual(sorted(names));
    expect(names).toEqual(sorted(created));
  });

  it('own_read_paths() 恰好是宿主模式装的迁移建出的函数、其余视图与客户端的行级策略：漏了名单，宿主模式就不核对它', async () => {
    const files = (await statements()).filter(({ name }) => !exampleMigrations.includes(name));
    const named = (kind: string, pattern: RegExp) =>
      files.flatMap(({ sql }) => [...sql.matchAll(pattern)].map(([, name]) => `${kind} ${name}`));
    const created = [
      ...named('function', /CREATE (?:OR REPLACE )?FUNCTION ((?:public|admin_private)\.\w+)/g),
      // public.admin_* 视图已经在 own_projections() 里
      ...named('view', /CREATE (?:OR REPLACE )?VIEW ((?!public\.admin_)\w+\.\w+)/g),
      // admin_collaboration_service 只对命令服务的专用角色生效、条件恒为真，不是客户端的读取路径
      ...files.flatMap(({ sql }) =>
        [...sql.matchAll(/CREATE POLICY (?!admin_collaboration_service)(\w+) ON ((?:public|admin_private)\.\w+)/g)].map(
          ([, policy, table]) => `policy ${table}.${policy}`
        )
      )
    ];
    const names = listed(files, 'own_read_paths');
    expect(names).toEqual(sorted(names));
    expect(names).toEqual(sorted(created));
  });

  it('两份名单的正文里没有上一版的核对要找的文字：装过这一版的库上重跑上一版的迁移，不会把名单函数当成漏了邮箱核对的读取路径', async () => {
    const files = await statements();
    // 上一版（62df91bf）的 unverified_read_paths() 按函数正文认读取路径，只跳过它自己与 caller_verified()，认得的就是这四段
    const searched = ['admin_private.memberships', 'caller_can_read()', 'caller_can_manage()', 'rx_team.'];
    const check = files
      .map(({ sql }) => sql)
      .find(sql => sql.includes('FUNCTION admin_private.unverified_read_paths()'));
    for (const text of searched) {
      expect(check, `现在的核对也找 ${text}`).toContain(`LIKE '%${text}%'`);
      for (const fn of ['own_read_paths', 'own_projections'])
        expect(bodyOf(files, fn), `${fn}() 里的 ${text}`).not.toContain(text);
    }
    expect(listed(files, 'own_read_paths')).toContain('view admin_private.memberships');
  });
});

describe('宿主自己的视图归别人所有（ADMIN-US-279、ADMIN-US-291）', () => {
  it('早先挂上去的拒写触发器摘不掉时，一个都不动就停下，一次列出全部视图、所有者与要执行的语句；所有者照着执行之后重跑通过', async () => {
    const sql = await readFile(path.join(migrations, '202612120279_read_only_projections.sql'), 'utf8');
    const database = new PGlite();
    /** 以安装的角色执行：它不是超级用户，也不是宿主视图的所有者。 */
    const asRole = async (role: string, work: string) => {
      await database.exec(`SET ROLE ${role}`);
      try {
        await database.exec(work);
      } finally {
        await database.exec('ROLLBACK; RESET ROLE');
      }
    };
    const guarded = async () =>
      (
        await database.query<{ name: string }>(
          "SELECT c.relname AS name FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE t.tgname = 'reject_write' ORDER BY 1"
        )
      ).rows.map(row => row.name);
    try {
      await database.exec(`
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE installer; CREATE ROLE host_owner;
        GRANT CREATE ON SCHEMA public TO installer, host_owner;
        CREATE SCHEMA admin_private AUTHORIZATION installer;`);
      await asRole(
        'installer',
        `CREATE FUNCTION admin_private.installed_in_host_mode() RETURNS boolean LANGUAGE sql STABLE AS 'SELECT true';
        CREATE VIEW public.admin_members AS SELECT 1 AS id;
        CREATE VIEW public.admin_mine AS SELECT 1 AS id;`
      );
      await asRole('installer', sql);
      // Supabase 的默认权限把别人建的视图的 TRIGGER 权限也给了安装的角色：挂得上，摘掉却要是所有者
      await asRole(
        'host_owner',
        `CREATE VIEW public.admin_foreign AS SELECT 1 AS id;
        CREATE VIEW public."admin_Odd" AS SELECT 1 AS id;
        GRANT ALL ON public.admin_foreign, public."admin_Odd" TO installer;`
      );
      await asRole(
        'installer',
        ['admin_foreign', '"admin_Odd"', 'admin_mine']
          .map(
            view =>
              `CREATE TRIGGER reject_write INSTEAD OF INSERT OR UPDATE OR DELETE ON public.${view} FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();`
          )
          .join('\n')
      );
      const refused = (await asRole('installer', sql).catch((error: unknown) => error)) as Error & { code: string };
      expect(refused.code).toBe('42501');
      expect(refused.message).toContain('public.admin_foreign (owner host_owner)');
      const statements = refused.message.match(/DROP TRIGGER [^;]+;/g) ?? [];
      expect(statements).toEqual([
        'DROP TRIGGER reject_write ON public."admin_Odd";',
        'DROP TRIGGER reject_write ON public.admin_foreign;'
      ]);
      expect(await guarded()).toEqual(['admin_Odd', 'admin_foreign', 'admin_members', 'admin_mine']);
      await asRole('host_owner', statements.join('\n'));
      await asRole('installer', sql);
      expect(await guarded()).toEqual(['admin_members']);
    } finally {
      await database.close();
    }
  }, 60_000);
});
