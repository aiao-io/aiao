import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * ADMIN-US-290 阶段 C 的 AC#12 的静态一半（构建计划 §10.1、S3 的 T13～T15）：存储切到 `rx_team` 之后，迁移目录里不再建、也不再读搬进
 * `rx_team` 的 Admin 表；`installAdmin()` 每次部署重跑全部迁移，所以搬走的表要在同一次改动里从文件中删掉，只加一条「删表」迁移会在下次部署时
 * 被旧文件建回来。每个读 `rx_team` 的只读投影与读取函数只在一个文件里定义一次：新的基线 `202612200290_team_storage.sql`（附表在那里建，
 * 视图要在附表之后）。运行期的同一项核对是安装集核对的 `teamStorageOnly`（`install-check.ts`）与安装集基线。
 */
const directory = new URL('../../../supabase/migrations/', import.meta.url);
const migrations = readdirSync(directory)
  .filter(name => name.endsWith('.sql'))
  .sort()
  .map(name => ({ name, sql: readFileSync(new URL(name, directory), 'utf8') }));
/** 去掉行注释之后的 SQL：注释里可以照旧写历史。 */
const code = (sql: string) =>
  sql
    .split('\n')
    .map(line => line.replace(/--.*$/, ''))
    .join('\n');

/** 搬进 rx_team 的 Admin 表（构建计划 §3.1）。 */
const retired = [
  'admin_private.commits',
  'admin_private.commit_changes',
  'admin_private.refs',
  'admin_private.prs',
  'admin_private.candidates',
  'admin_private.reviews',
  'admin_private.policies',
  'admin_private.schemas',
  'admin_private.record_keys'
];
/** 新的基线：附表、外键、读 rx_team 的只读投影与读取函数。 */
const baseline = '202612200290_team_storage.sql';
/** 留下的读取路径（构建计划 §9，阶段 E2 之后只读 Admin 的表与平台的公开读取）：每个只在新的基线里定义一次。 */
const teamReadPaths = [
  'VIEW public.admin_workspaces',
  'VIEW public.admin_schemas',
  'VIEW public.admin_tasks',
  'VIEW public.admin_pull_meta',
  'VIEW public.admin_candidate_meta',
  'VIEW public.admin_review_meta',
  'FUNCTION public.admin_branch_overview',
  'FUNCTION public.admin_task_page'
];
/** 阶段 E2 收尾（AC#15）删掉的上移视图与函数：新的基线只 `DROP ... IF EXISTS` 它们，没有文件再建、再读。 */
const liftedViews = [
  'admin_shared',
  'admin_prs',
  'admin_candidates',
  'admin_reviews',
  'admin_commits',
  'shared_records'
];
const liftedFunctions = [
  'admin_shared_records',
  'admin_commit_lineage',
  'admin_commit_history',
  'admin_commit_changes',
  'admin_commit_change_counts',
  'admin_commit_exchange',
  'admin_commit_path_page',
  'admin_review_inbox',
  'admin_pr_page'
];

describe('存储切到 rx_team 之后的迁移目录（ADMIN-US-290 阶段 C，AC#12）', () => {
  it('没有哪个文件再建或读搬进 rx_team 的 Admin 表', () => {
    const found = migrations.flatMap(({ name, sql }) =>
      retired
        .filter(table => new RegExp(`${table.replace('.', '\\.')}\\b`).test(code(sql)))
        .map(table => `${name}：${table}`)
    );
    expect(found).toEqual([]);
  });

  it('阶段 E2 收尾删掉的上移视图与函数只在新的基线里 DROP IF EXISTS：没有文件再建它们，也没有代码再引用（注释除外）', () => {
    const lifted = [...liftedViews, ...liftedFunctions];
    const mentions = (object: string) =>
      migrations.filter(({ sql }) => new RegExp(`public\\.${object}\\b`).test(code(sql))).map(({ name }) => name);
    expect(Object.fromEntries(lifted.map(name => [name, mentions(name)]))).toEqual(
      Object.fromEntries(lifted.map(name => [name, [baseline]]))
    );
    const sql = code(migrations.find(({ name }) => name === baseline)?.sql ?? '');
    for (const name of lifted) {
      expect(sql, name).not.toMatch(new RegExp(`CREATE (OR REPLACE )?(VIEW|FUNCTION|TABLE) public\\.${name}\\b`));
    }
    for (const name of liftedViews)
      expect(sql, name).toMatch(new RegExp(`DROP VIEW IF EXISTS[^;]*public\\.${name}\\b`));
    for (const name of liftedFunctions)
      expect(sql, name).toMatch(new RegExp(`DROP FUNCTION IF EXISTS public\\.${name}\\(`));
  });

  it('阶段 M 的成员行锁 lock_members() 随之删掉（Admin 专属命令改按平台的锁顺序只锁用到的成员行，构建计划 C10）', () => {
    expect(
      migrations.filter(({ sql }) => code(sql).includes('admin_private.lock_members')).map(({ name }) => name)
    ).toEqual([]);
  });

  it('每个改读 rx_team 的只读投影与读取函数只在新的基线里定义一次', () => {
    const definitions = teamReadPaths.map(path => {
      const head = new RegExp(`CREATE (OR REPLACE )?${path.replace('.', '\\.')}\\b`, 'g');
      return [path, migrations.flatMap(({ name, sql }) => [...code(sql).matchAll(head)].map(() => name))];
    });
    expect(Object.fromEntries(definitions)).toEqual(Object.fromEntries(teamReadPaths.map(path => [path, [baseline]])));
  });

  it('新的基线排在最后：附表在视图之前，读取路径登记在定义之后（拒写触发器、邮箱验证的核对）', () => {
    expect(migrations.at(-1)?.name).toBe(baseline);
    const sql = code(migrations.at(-1)?.sql ?? '');
    for (const table of ['pull_meta', 'candidate_meta', 'review_meta', 'schema_meta'])
      expect(sql.indexOf(`CREATE TABLE IF NOT EXISTS admin_private.${table}`), table).toBeGreaterThan(0);
    const firstView = sql.indexOf('CREATE OR REPLACE VIEW');
    expect(sql.indexOf('CREATE TABLE IF NOT EXISTS admin_private.review_meta')).toBeLessThan(firstView);
    const lastDefinition = Math.max(
      sql.lastIndexOf('CREATE OR REPLACE VIEW'),
      sql.lastIndexOf('CREATE OR REPLACE FUNCTION')
    );
    expect(sql.indexOf('admin_private.guard_projection(')).toBeGreaterThan(lastDefinition);
    expect(sql.indexOf('admin_private.unverified_read_paths()')).toBeGreaterThan(lastDefinition);
  });

  it('目录商品的唯一性改由 admin_private.catalog_item_ids 守着：撞上时的 23505 在 admin_private，不被平台当成可重试（构建计划 C15）', () => {
    const catalog = code(migrations.find(({ name }) => name === '202612130282_public_catalog.sql')?.sql ?? '');
    expect(catalog).toContain('ON rx_team.records');
    expect(catalog).toContain('admin_private.catalog_item_ids');
    expect(code(migrations.find(({ name }) => name === baseline)?.sql ?? '')).toContain(
      'CREATE TABLE IF NOT EXISTS admin_private.catalog_item_ids'
    );
  });
});
