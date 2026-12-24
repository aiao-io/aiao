import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

// 变更日志两条读取策略的回归（docker/sql/production/rx-change-grants.sql 的 rx_change_read_by_bucket 与
// rx_changes_receive）：读取权限每条语句只判一次，不随行数增长；可见的行与逐行判定的旧写法完全相同。
// 在 PGlite 上装真实的参考 SQL，Supabase 托管对象（角色、auth.*、realtime.messages）用最小桩代替。

const sqlFile = path => readFile(new URL(`../docker/sql/${path}`, import.meta.url), 'utf8');
const productionGrants = await sqlFile('production/rx-change-grants.sql');

const USER_A = '00000000-0000-4000-8000-0000000000a1';
const ROWS_PER_BUCKET = 100;
const BUCKETS = [null, 'public', 'team:alpha', `user:${USER_A}`];

/** 改动之前的两条策略，逐字保留：既是「已部署的库」的起点，也是可见行的对照 */
const perRowPolicies = `
  ALTER POLICY rx_change_read_by_bucket ON public.rx_change
    TO anon, authenticated
    USING (
      (auth.role() = 'authenticated' AND bucket IS NULL)
      OR (bucket IS NOT NULL AND bucket = ANY(public.rx_caller_buckets()))
    );
  ALTER POLICY rx_changes_receive ON realtime.messages TO authenticated USING (
    extension = 'broadcast'
    AND (
      topic = 'rx:changes'
      OR (
        topic LIKE 'rx:changes:bucket:%'
          AND pg_catalog.substr(topic, pg_catalog.char_length('rx:changes:bucket:') + 1)
            = ANY(public.rx_caller_buckets())
      )
    )
  );
`;

/** @type {PGlite} */
let db;

before(async () => {
  db = await PGlite.create();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE SEQUENCE auth.role_calls;
    CREATE SEQUENCE auth.bucket_calls;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    -- 与 Supabase 的 auth.role() 同一个结果，另记调用次数（plpgsql 不会被内联，每次调用都数得到）
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
    BEGIN
      PERFORM pg_catalog.nextval('auth.role_calls');
      RETURN nullif(current_setting('request.jwt.claim.role', true), '');
    END $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    CREATE SCHEMA realtime;
    CREATE TABLE realtime.messages (id serial PRIMARY KEY, topic text, extension text, payload jsonb);
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA realtime TO authenticated;
    GRANT SELECT ON realtime.messages TO authenticated;
  `);
  for (const path of ['01-rx-system-tables.sql', '02-rx-sync-functions.sql', '04-rx-utils-functions.sql']) {
    await db.exec(await sqlFile(path));
  }
  await db.exec(productionGrants);
  await db.exec(`
    CREATE TABLE public.shared_notes (id text PRIMARY KEY, title text NOT NULL, rx_bucket text NOT NULL);
    GRANT SELECT ON public.shared_notes TO anon, authenticated;
    SELECT public.rx_enable_sync_for_table('shared_notes', 'public', 'SharedNote');
    INSERT INTO public.shared_notes
      SELECT 'team-' || n, 'note', 'team:alpha' FROM pg_catalog.generate_series(1, ${ROWS_PER_BUCKET}) AS n;
  `);
  for (const bucket of BUCKETS) {
    await db.query(
      `INSERT INTO public.rx_change (namespace, entity, "entityId", type, "branchId", bucket)
       SELECT 'public', 'LogRow', COALESCE($1, 'none') || ':' || n, 'INSERT', 'main', $1
       FROM pg_catalog.generate_series(1, ${ROWS_PER_BUCKET}) AS n`,
      [bucket]
    );
  }
  await db.query(
    `INSERT INTO realtime.messages (topic, extension)
     SELECT topic, extension FROM pg_catalog.unnest($1::text[]) AS topic,
       pg_catalog.unnest(ARRAY['broadcast', 'presence']) AS extension,
       pg_catalog.generate_series(1, ${ROWS_PER_BUCKET})`,
    [['rx:changes', ...BUCKETS.map(bucket => `rx:changes:bucket:${bucket ?? ''}`), 'rx:changes:other', 'other']]
  );
  // 统计信息定下来，执行计划不随后台收集漂移
  await db.exec('ANALYZE public.rx_change; ANALYZE realtime.messages;');
});

after(() => db.close());

/** 让 rx_caller_buckets() 固定返回给定的值（`null` 即返回 NULL），并记下每次调用 */
const answerBuckets = buckets =>
  db.exec(`
    CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    BEGIN
      PERFORM pg_catalog.nextval('auth.bucket_calls');
      RETURN ${buckets === null ? 'NULL' : `ARRAY[${buckets.map(bucket => (bucket === null ? 'NULL' : `'${bucket}'`)).join(', ')}]::text[]`};
    END $$;
  `);

/** 以某个身份执行一段只读查询，交回结果与两个判定函数各被调用的次数；`claim` 为 null 即没有 JWT */
async function readAs(role, sql, { params = [], claim = role } = {}) {
  await db.exec(`
    SELECT pg_catalog.setval('auth.role_calls', 1, false), pg_catalog.setval('auth.bucket_calls', 1, false);
    BEGIN;
    SET LOCAL ROLE ${role};
  `);
  await db.query(`SELECT pg_catalog.set_config('request.jwt.claim.role', $1, true)`, [claim ?? '']);
  await db.query(`SELECT pg_catalog.set_config('request.jwt.claim.sub', $1, true)`, [
    claim === 'authenticated' ? USER_A : ''
  ]);
  let rows;
  try {
    ({ rows } = await db.query(sql, params));
  } finally {
    await db.exec('ROLLBACK');
  }
  const calls = async name => {
    const { rows: state } = await db.query(
      `SELECT CASE WHEN is_called THEN last_value ELSE 0 END::int AS n FROM auth.${name}`
    );
    return state[0].n;
  };
  return { rows, bucketCalls: await calls('bucket_calls'), roleCalls: await calls('role_calls') };
}

const readLog = `SELECT id, bucket FROM public.rx_change WHERE entity = 'LogRow' ORDER BY id`;
const readChannels = `SELECT id, topic FROM realtime.messages ORDER BY id`;

/** 每个分区（频道）看到几行 */
const countBy = (rows, key) =>
  Object.fromEntries(
    Map.groupBy(rows, row => String(row[key]))
      .entries()
      .map(([name, group]) => [name, group.length])
  );

for (const [role, visible] of [
  ['authenticated', { null: ROWS_PER_BUCKET, public: ROWS_PER_BUCKET, 'team:alpha': ROWS_PER_BUCKET }],
  ['anon', { public: ROWS_PER_BUCKET, 'team:alpha': ROWS_PER_BUCKET }]
]) {
  test(`${role} 读很多行日志：读取权限每条语句只判一次`, async () => {
    await db.exec(productionGrants);
    await answerBuckets(['public', 'team:alpha']);

    const { rows, bucketCalls, roleCalls } = await readAs(role, readLog);

    assert.deepEqual(countBy(rows, 'bucket'), visible);
    assert.equal(bucketCalls, 1, 'rx_caller_buckets() 每条语句只调一次');
    assert.equal(roleCalls, 1, 'auth.role() 每条语句只调一次');
  });
}

test('按区拉取：函数自己核对一次分区、策略判一次，调用次数不随行数增长', async () => {
  await db.exec(productionGrants);
  await answerBuckets(['public', 'team:alpha']);
  const pull = limit =>
    readAs(
      'authenticated',
      `SELECT id FROM public.rx_pull_bucket_changes(0, $1, 'public', 'SharedNote', 'team:alpha')`,
      {
        params: [limit]
      }
    );

  const page = await pull(ROWS_PER_BUCKET);

  assert.equal(page.rows.length, ROWS_PER_BUCKET);
  assert.equal(page.bucketCalls, 2);
  assert.ok(page.roleCalls <= 1, `auth.role() 调了 ${page.roleCalls} 次`);
  assert.equal((await pull(10)).bucketCalls, 2);
});

test('Realtime 频道：读取权限每条语句只判一次', async () => {
  await db.exec(productionGrants);
  await answerBuckets(['public', 'team:alpha']);

  const { rows, bucketCalls } = await readAs('authenticated', readChannels);

  assert.deepEqual(countBy(rows, 'topic'), {
    'rx:changes': ROWS_PER_BUCKET,
    'rx:changes:bucket:public': ROWS_PER_BUCKET,
    'rx:changes:bucket:team:alpha': ROWS_PER_BUCKET
  });
  assert.equal(bucketCalls, 1, 'rx_caller_buckets() 每条语句只调一次');
});

test('可见的行与逐行判定的旧策略完全相同', async t => {
  const answers = {
    多个分区: ['public', 'team:alpha', `user:${USER_A}`],
    一个分区: ['public'],
    没有匹配的分区: ['team:none'],
    空数组: [],
    '返回 NULL': null,
    '数组里有 NULL': [null, 'public']
  };
  /** JWT 里没有角色（直接以数据库角色连接）时 auth.role() 是 NULL，未分区日志读不到 */
  const callers = [
    ['authenticated', 'authenticated'],
    ['anon', 'anon'],
    ['authenticated', null]
  ];
  const visibleRows = async () => {
    const seen = [];
    for (const [role, claim] of callers) {
      seen.push((await readAs(role, readLog, { claim })).rows);
      if (role === 'authenticated') seen.push((await readAs(role, readChannels, { claim })).rows);
    }
    return seen;
  };

  /** 每种返回值下三类调用者看到的行 */
  const visibleUnderEachAnswer = async () => {
    const seen = {};
    for (const [name, buckets] of Object.entries(answers)) {
      await answerBuckets(buckets);
      seen[name] = await visibleRows();
    }
    return seen;
  };

  await db.exec(perRowPolicies);
  const expected = await visibleUnderEachAnswer();
  await db.exec(productionGrants);
  const actual = await visibleUnderEachAnswer();

  for (const [name, buckets] of Object.entries(answers)) {
    await t.test(name, () => {
      assert.deepEqual(actual[name], expected[name]);
      // 对照本身要有意义：登录用户总能读未分区日志与 rx:changes，读到的分区恰好是返回的那些
      const [log, channels] = expected[name];
      const readable = BUCKETS.filter(bucket => bucket !== null && (buckets ?? []).includes(bucket));
      assert.deepEqual(Object.keys(countBy(log, 'bucket')).sort(), ['null', ...readable].sort());
      assert.deepEqual(
        Object.keys(countBy(channels, 'topic')).sort(),
        ['rx:changes', ...readable.map(bucket => `rx:changes:bucket:${bucket}`)].sort()
      );
    });
  }
});

test('已部署的库重跑生产权限脚本就换成新策略，再跑一遍不变', async () => {
  const policies = async () =>
    (
      await db.query(
        `SELECT polname, polrelid::regclass::text AS relation, polcmd, polroles::regrole[]::text[] AS roles,
                pg_catalog.pg_get_expr(polqual, polrelid) AS condition
         FROM pg_catalog.pg_policy WHERE polname IN ('rx_change_read_by_bucket', 'rx_changes_receive') ORDER BY 1`
      )
    ).rows;
  await db.exec('DROP POLICY rx_change_read_by_bucket ON public.rx_change');
  await db.exec('DROP POLICY rx_changes_receive ON realtime.messages');
  await db.exec(productionGrants);
  const created = await policies();
  assert.equal(created.length, 2);

  await db.exec(perRowPolicies);
  assert.notDeepEqual(await policies(), created);
  await db.exec(productionGrants);
  assert.deepEqual(await policies(), created, '新建与改写两个分支的条件必须一致');
  await db.exec(productionGrants);
  assert.deepEqual(await policies(), created);
});
