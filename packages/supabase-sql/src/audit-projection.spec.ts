import { PGlite } from '@electric-sql/pglite';
import { auditArchiveSql } from './audit-archive.js';
import { callerGrantsSql } from './caller-grants.js';

/**
 * 审计归档模板的合并只读投影在真实 PostgreSQL（PGlite）上的可见范围：调用方的筛选条件不能先于作用域判定求值。
 * 会报错的筛选条件是探针——以反斜杠结尾的 LIKE 模式只在前缀对上时报 22025，先于作用域判定求值的话，看不到的行就能被逐段猜出来。
 */
const reader = '00000000-0000-4000-8000-0000000000a1';
const outsider = '00000000-0000-4000-8000-0000000000b2';
const view = 'public.audit_all';
const partition = { table: 'public.teams', columns: ['team_id'] };

const stubs = `
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE TABLE public.teams (team_id text PRIMARY KEY);
INSERT INTO public.teams VALUES ('t1'), ('t2');
`;

const grants = callerGrantsSql({
  members: { table: 'public.members', partition: ['team_id'] },
  scope: 'team:{team_id}',
  verifiedEmail: false
});

const audit = auditArchiveSql({
  hotTable: 'public.audit_events',
  partition,
  columns: [
    { name: 'actor_id', type: 'text' },
    { name: 'details', type: 'jsonb' },
    { name: 'created_at', type: 'timestamptz' },
    { name: 'seq', type: 'bigint' }
  ],
  projection: { view, scope: 'team:{team_id}' }
});

/** 0.0.31 及更早版本生成的投影：顶层是 UNION ALL，规划器把它展平，security_barrier 不起作用。 */
const releasedProjection = `
CREATE OR REPLACE VIEW ${view} WITH (security_barrier = true) AS
  SELECT h.team_id, h.id, h.actor_id, h.details, h.created_at, h.seq FROM public.audit_events h
  WHERE 'team:' || h.team_id = ANY ((SELECT public.rx_caller_scopes('read'))::text[])
  UNION ALL
  SELECT r.team_id, r.id, r.actor_id, r.details, r.created_at, r.seq FROM public.audit_events_archive r
  WHERE 'team:' || r.team_id = ANY ((SELECT public.rx_caller_scopes('read'))::text[]);
REVOKE ALL ON ${view} FROM PUBLIC, anon, authenticated;
GRANT SELECT ON ${view} TO authenticated;
`;

/** 团队 t1 一条热表事件、一条归档事件，两条的邮箱不同；另有足够多的填充行，让规划器有理由走索引。 */
const rows = `
INSERT INTO public.members (team_id, user_id, permissions, active) VALUES
  ('t1', '${reader}', '{read}', true), ('t2', '${outsider}', '{read}', true);
INSERT INTO public.audit_events (team_id, id, actor_id, details) VALUES
  ('t1', 'cold', 'a', '{"email": "secret@cold.example"}');
SELECT public.archive_audit(NULL, 0);
INSERT INTO public.audit_events (team_id, id, actor_id, details) VALUES
  ('t1', 'hot', 'a', '{"email": "secret@hot.example"}');
INSERT INTO public.audit_events (team_id, id, actor_id, details)
  SELECT 't2', 'filler-' || g, 'b', '{}' FROM generate_series(1, 3000) g;
INSERT INTO public.audit_events_archive (team_id, id, actor_id, details, created_at, seq)
  SELECT 't2', 'archived-' || g, 'b', '{}', now(), 10000 + g FROM generate_series(1, 3000) g;
ANALYZE public.audit_events;
ANALYZE public.audit_events_archive;
`;

/** 热表与归档表里各一条看不到的行：命中的前缀、没命中的前缀都以反斜杠结尾。 */
const probes = [
  ['热表，前缀命中', 'secret@h\\'],
  ['归档表，前缀命中', 'secret@c\\'],
  ['前缀没命中', 'secret@x\\']
] as const;

let database: PGlite;
beforeAll(async () => {
  database = new PGlite();
  for (const script of [stubs, grants, audit, rows]) await database.exec(script);
}, 120_000);
afterAll(() => database.close());

/** 以登录用户的身份查一次：一个事务，切到 authenticated 并设 auth.uid()。 */
async function queryAs<T>(uid: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return database.transaction(async tx => {
    await tx.query(`SELECT set_config('test.uid', $1, true)`, [uid]);
    await tx.exec('SET LOCAL ROLE authenticated');
    return (await tx.query<T>(sql, params)).rows;
  });
}

const probe = (uid: string, pattern: string) =>
  queryAs<{ id: string }>(uid, `SELECT id FROM ${view} WHERE details->>'email' LIKE $1`, [pattern]);

const viewColumns = async () =>
  (
    await database.query(
      `SELECT attname, format_type(atttypid, atttypmod) AS type FROM pg_attribute
       WHERE attrelid = $1::regclass AND attnum > 0 ORDER BY attnum`,
      [view]
    )
  ).rows;

const planOf = async (condition: string) =>
  (
    await queryAs<{ 'QUERY PLAN': string }>(
      outsider,
      `EXPLAIN (COSTS OFF) SELECT * FROM ${view} WHERE team_id = 't2' AND ${condition}`
    )
  )
    .map(row => row['QUERY PLAN'])
    .join('\n');

describe('审计归档的合并只读投影（PGlite）', () => {
  it.each(probes)('没有作用域的读者用 LIKE 探测（%s）：零行、不报错', async (_label, pattern) => {
    await expect(probe(outsider, pattern)).resolves.toEqual([]);
  });

  it('有作用域的读者照常读到热表与归档表的事件，也能按详情筛选', async () => {
    const read = (condition: string) =>
      queryAs<{ id: string }>(reader, `SELECT id FROM ${view} WHERE ${condition} ORDER BY seq`);
    expect(await read('true')).toEqual([{ id: 'cold' }, { id: 'hot' }]);
    expect(await read(`details->>'email' LIKE 'secret@h%'`)).toEqual([{ id: 'hot' }]);
  });

  it('按键列与序号列筛选时，热表与归档表都走索引', async () => {
    const byKey = await planOf(`id = 'filler-7'`);
    expect(byKey).toContain('audit_events_pkey');
    expect(byKey).toContain('audit_events_archive_pkey');
    const bySeq = await planOf('seq = 77');
    expect(bySeq).toContain('audit_events_order');
    expect(bySeq).toContain('audit_events_archive_order');
  });

  it('已装旧投影的库重新执行生成的 SQL：直接替换，列名、顺序、类型与授权不变，探测不再报错', async () => {
    await database.exec(releasedProjection);
    const before = await viewColumns();
    await expect(probe(outsider, 'secret@h\\')).rejects.toMatchObject({ code: '22025' });
    await database.exec(audit);
    expect(await viewColumns()).toEqual(before);
    for (const [, pattern] of probes) await expect(probe(outsider, pattern)).resolves.toEqual([]);
    const { rows: privileges } = await database.query(
      `SELECT has_table_privilege('authenticated', $1, 'SELECT') AS reads,
              has_table_privilege('authenticated', $1, 'INSERT, UPDATE, DELETE') AS writes,
              has_table_privilege('anon', $1, 'SELECT') AS anonymous`,
      [view]
    );
    expect(privileges).toEqual([{ reads: true, writes: false, anonymous: false }]);
  });
});
