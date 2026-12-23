/**
 * US-335 AC#3 的目录比较（`pnpm nx run rx-plugin-team:test-stack` 的第一组，库里还没装任何团队 SQL）：在两个回滚的事务里分别装
 * 「拆分之前」的一套（01、拆分之前的 02-grants.sql、03～07）与现在的 `teamMigrationFiles`（各装两遍，验幂等），按同一口径读目录逐项比较：
 * - 函数（`rx_team` 与 `public`）：种类、语言、易变性、定义者与否、严格、并行、配置（`search_path`）、参数与返回、函数体、所有者、执行权；
 * - 表、视图与序列：种类、行级安全开关、选项（`security_barrier`）、所有者、权限、视图定义，列（类型、非空、默认、生成、自增、列权限），
 *   约束、索引与触发器；
 * - 行级策略（`rx_team`、`public` 与 Realtime 消息表上的频道策略）、`rx_team` 开头的角色与成员关系、schema 的所有者与权限、默认权限。
 *
 * 拆分之前的 02 由 `scripts/stack.mjs` 按生成参数渲染（`scripts/team-sql.mjs` 的 `preSplitGrantsSql()`，逐字节同拆分前的生成物），
 * 路径经 `TEAM_STACK_PRE_SPLIT_GRANTS` 给出。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { teamMigrationFiles } from '../../../server.js';
import { container, script, sql, url } from '../stack-env.js';

const packageRoot = path.join(import.meta.dirname, '..', '..', '..', '..');
const preSplitGrants = process.env['TEAM_STACK_PRE_SPLIT_GRANTS'] ?? '';
const shipped = (name: string) => path.join(packageRoot, 'sql', name);
/** 拆分之前的清单（US-239～US-322）：02 一个文件里建成员表、rx_caller_grants() 与 rx_caller_scopes()。 */
const preSplit = [
  shipped('01-teams.sql'),
  preSplitGrants,
  ...['03-invitations.sql', '04-members.sql', '05-realtime.sql', '06-commits.sql', '07-pulls.sql'].map(shipped)
];

/** 权限列表的可比较写法：`被授予者:权限[*]@授予者`，排序；PUBLIC 记作 PUBLIC。只活在比较用的回滚事务里。 */
const aclFunction = `
CREATE FUNCTION pg_temp.acl_list(p_acl aclitem[]) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(x.item ORDER BY x.item), '[]'::jsonb)
  FROM (
    SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END || ':' || a.privilege_type
      || CASE WHEN a.is_grantable THEN '*' ELSE '' END || '@' || pg_catalog.pg_get_userbyid(a.grantor) AS item
    FROM pg_catalog.aclexplode(p_acl) a
  ) x
$$;`;

const extensionMember = (catalog: string, alias: string) =>
  `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${catalog}'::regclass AND d.objid = ${alias}.oid AND d.deptype = 'e')`;

/** 目录快照：一个对象一项，键是对象，值是可比较的描述。 */
const catalogQuery = `
SELECT jsonb_object_agg(c.k, c.v) FROM (
  SELECT 'function ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS k,
    jsonb_build_object('kind', p.prokind, 'language', l.lanname, 'volatility', p.provolatile, 'definer', p.prosecdef,
      'strict', p.proisstrict, 'parallel', p.proparallel, 'config', p.proconfig,
      'arguments', pg_get_function_arguments(p.oid), 'result', pg_get_function_result(p.oid), 'body', p.prosrc,
      'owner', pg_get_userbyid(p.proowner), 'acl', pg_temp.acl_list(coalesce(p.proacl, acldefault('f', p.proowner)))) AS v
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
  WHERE n.nspname IN ('rx_team', 'public') AND ${extensionMember('pg_proc', 'p')}
  UNION ALL
  SELECT 'relation ' || n.nspname || '.' || r.relname,
    jsonb_build_object('kind', r.relkind, 'rls', r.relrowsecurity, 'force', r.relforcerowsecurity, 'options', r.reloptions,
      'owner', pg_get_userbyid(r.relowner),
      'acl', pg_temp.acl_list(coalesce(r.relacl, acldefault((CASE WHEN r.relkind = 'S' THEN 's' ELSE 'r' END)::"char", r.relowner))),
      'view', CASE WHEN r.relkind IN ('v', 'm') THEN pg_get_viewdef(r.oid) END,
      'columns', (SELECT jsonb_agg(jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
          'notnull', a.attnotnull, 'default', pg_get_expr(d.adbin, d.adrelid), 'generated', a.attgenerated,
          'identity', a.attidentity, 'acl', pg_temp.acl_list(a.attacl)) ORDER BY a.attnum)
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped),
      'constraints', (SELECT jsonb_object_agg(x.conname, pg_get_constraintdef(x.oid)) FROM pg_constraint x WHERE x.conrelid = r.oid),
      'indexes', (SELECT jsonb_object_agg(i.relname, pg_get_indexdef(i.oid))
        FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid WHERE x.indrelid = r.oid),
      'triggers', (SELECT jsonb_object_agg(t.tgname, jsonb_build_array(pg_get_triggerdef(t.oid), t.tgenabled))
        FROM pg_trigger t WHERE t.tgrelid = r.oid AND NOT t.tgisinternal))
  FROM pg_class r JOIN pg_namespace n ON n.oid = r.relnamespace
  WHERE n.nspname IN ('rx_team', 'public') AND r.relkind IN ('r', 'p', 'v', 'm', 'S', 'f') AND ${extensionMember('pg_class', 'r')}
  UNION ALL
  SELECT 'policy ' || s.schemaname || '.' || s.tablename || ' ' || s.policyname,
    jsonb_build_object('permissive', s.permissive, 'roles', s.roles, 'command', s.cmd, 'using', s.qual, 'check', s.with_check)
  FROM pg_policies s WHERE s.schemaname IN ('rx_team', 'public', 'realtime')
  UNION ALL
  SELECT 'role ' || g.rolname,
    jsonb_build_object('login', g.rolcanlogin, 'inherit', g.rolinherit, 'super', g.rolsuper, 'bypassrls', g.rolbypassrls,
      'memberOf', (SELECT coalesce(jsonb_agg(pg_get_userbyid(m.roleid) ORDER BY pg_get_userbyid(m.roleid)), '[]'::jsonb)
        FROM pg_auth_members m WHERE m.member = g.oid),
      'members', (SELECT coalesce(jsonb_agg(pg_get_userbyid(m.member) ORDER BY pg_get_userbyid(m.member)), '[]'::jsonb)
        FROM pg_auth_members m WHERE m.roleid = g.oid))
  FROM pg_roles g WHERE g.rolname LIKE 'rx\\_team%'
  UNION ALL
  SELECT 'schema ' || n.nspname,
    jsonb_build_object('owner', pg_get_userbyid(n.nspowner), 'acl', pg_temp.acl_list(coalesce(n.nspacl, acldefault('n', n.nspowner))))
  FROM pg_namespace n WHERE n.nspname IN ('rx_team', 'public')
  UNION ALL
  SELECT 'default acl ' || pg_get_userbyid(x.defaclrole) || ' ' || coalesce(n.nspname, '*') || ' ' || x.defaclobjtype::text,
    pg_temp.acl_list(x.defaclacl)
  FROM pg_default_acl x LEFT JOIN pg_namespace n ON n.oid = x.defaclnamespace
) c`;

/**
 * 去掉文件自带的那一对 `BEGIN;` / `COMMIT;`（各独占一行、各一次），好放进外面回滚的事务；文件之后复位 `check_function_bodies`：
 * 平时每个文件各自一个事务，一个文件里的 `SET LOCAL` 到不了下一个文件。
 */
function unwrapped(text: string, file: string): string {
  const lines = text.split('\n');
  const count = (line: string) => lines.filter(current => current === line).length;
  if (count('BEGIN;') !== 1 || count('COMMIT;') !== 1)
    throw new Error(`${file} should carry exactly one BEGIN; and one COMMIT; line`);
  return [...lines.filter(line => line !== 'BEGIN;' && line !== 'COMMIT;'), 'RESET check_function_bodies;'].join('\n');
}

/** 在一个回滚的事务里按顺序把一套文件装两遍，交出装完那一刻的目录快照。 */
async function catalogAfter(files: readonly string[]): Promise<Record<string, unknown>> {
  const bodies = await Promise.all(files.map(async file => unwrapped(await readFile(file, 'utf8'), file)));
  const output = await script(
    [
      'SET client_min_messages = warning;',
      'BEGIN;',
      ...bodies,
      ...bodies,
      aclFunction,
      `SELECT 'catalog:' || (${catalogQuery})::text;`,
      'ROLLBACK;',
      ''
    ].join('\n')
  );
  const line = output.split('\n').find(text => text.startsWith('catalog:'));
  if (line === undefined) throw new Error(`no catalog in the output:\n${output}`);
  return JSON.parse(line.slice('catalog:'.length)) as Record<string, unknown>;
}

describe.skipIf(!url || !container || !preSplitGrants)(
  'US-335 团队授权快照拆成两部分：目录与拆分之前相同（一次性 Supabase 栈）',
  () => {
    it('AC#3 全部文件照装与拆分之前装出来的目录逐项相同：表、函数、授权、策略、角色与 schema', async () => {
      // 前置：库里还没有团队 SQL；比较在回滚的事务里装，装完不留痕
      expect(await sql(`SELECT to_regnamespace('rx_team') IS NULL`)).toBe('t');
      const before = await catalogAfter(preSplit);
      const after = await catalogAfter(teamMigrationFiles.map(file => path.join(packageRoot, file)));
      expect(await sql(`SELECT to_regnamespace('rx_team') IS NULL`)).toBe('t');
      // 比较的范围里确实有团队 SQL 建的对象
      expect(Object.keys(after)).toEqual(
        expect.arrayContaining([
          'schema rx_team',
          'relation rx_team.members',
          'function public.rx_caller_grants()',
          'function public.rx_caller_scopes(p_permission text)',
          'relation public.rx_team_refs',
          'function public.rx_team_commit_page(p_team_id text, p_app_id text, p_ref text, p_after text, p_limit integer)',
          'function public.rx_team_members(p_team_id text)',
          'policy realtime.messages rx_team_receive',
          'role rx_team_commands'
        ])
      );
      expect(after).toEqual(before);
    });
  }
);
