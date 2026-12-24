import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exampleMigrations } from '../src/server/migrate.js';

const migrations = fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url));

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

/** 迁移里一个返回名单的函数写着的全部名字。 */
function listed(files: readonly { sql: string }[], fn: string): string[] {
  const bodies = files.flatMap(({ sql }) =>
    sql
      .split(`CREATE OR REPLACE FUNCTION admin_private.${fn}()`)
      .slice(1)
      .map(rest => rest.split('$$')[1])
  );
  expect(bodies, `${fn}() 只定义一处`).toHaveLength(1);
  return [...bodies[0].matchAll(/'([^']+)'/g)].map(([, name]) => name);
}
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
});
