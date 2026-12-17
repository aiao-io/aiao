import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// docker/sql/production/rx-rename-upgrade.sql 的回归（0.0.30 落盘名改名）：在 PGlite 上造旧名库，按迁移指南的整批顺序
// 真跑升级，断言旧名对象全无、新名对象齐全、数据与权限不变、触发器照常工作、rxdb_bucket 旧列的分区表照常按区拉取，
// 以及整批不全（缺 02 / 04、缺生产权限脚本、覆盖没重载、按旧名重建覆盖）时提交被拒、库停在旧名状态。
// Supabase 托管对象（auth.uid()、角色、realtime.messages）用最小桩代替；依赖 GoTrue / Realtime 服务的部分由
// rx-adapter-supabase 的 SQL 回归 rename-upgrade 在真栈上补验。

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const sqlFile = path => readFile(new URL(`../docker/sql/${path}`, import.meta.url), 'utf8');

/**
 * 改名 codemod 的逆运算：把新名写成的参考 SQL 换回改名之前的旧名，用来造「旧名库」（模拟改名前部署的服务端）。
 * 与 aiao-media 仓库（github.com/aiao-io/aiao-media，已迁出本仓）的 scripts/supabase/legacy-system-names.mjs 同一组规则。
 */
const legacyRules = [
  [/(?<![A-Za-z0-9_$])rx_(?=[a-z])/g, 'rxdb_'],
  [/(?<=[A-Za-z0-9])_rx_(?=[a-z])/g, '_rxdb_'],
  [/(?<![A-Za-z0-9_$])rx\.(?=(?:sync_enabled|captured_deletes|insert_changes|transaction_id|branch_id)\b)/g, 'rxdb.'],
  [/(?<=['"])rx:/g, 'rxdb:'],
  [/(['"])rx\1/g, '$1rxdb$1']
];
const legacy = sql => legacyRules.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), sql);

const renameUpgrade = await sqlFile('production/rx-rename-upgrade.sql');
const syncAccessUpgrade = await sqlFile('production/rx-sync-access-upgrade.sql');
const syncFunctions = await sqlFile('02-rx-sync-functions.sql');
const utilsFunctions = await sqlFile('04-rx-utils-functions.sql');

/** 改名之前的 04 没有协议函数（它随改名一起加进来）：造旧库时去掉这一段，免得旧库里多出一个 rxdb_server_protocol() */
const protocolSection =
  /\n-- 参考 SQL 的协议版本[\s\S]*?GRANT EXECUTE ON FUNCTION public\.rx_server_protocol\(\) TO anon, authenticated;\n/;
assert.match(utilsFunctions, protocolSection, '04 里找不到 rx_server_protocol() 那一段，造旧库的夹具要跟着改');
const legacyUtilsFunctions = utilsFunctions.replace(protocolSection, '\n');
const productionGrants = await sqlFile('production/rx-change-grants.sql');
const identityGrantsOnly = await sqlFile('production/rx-identity-grants-only.sql');
const systemTables = await sqlFile('01-rx-system-tables.sql');

const USER_A = '00000000-0000-4000-8000-0000000000a1';

/** 部署方的分区覆盖（新名）：除了平台默认的两个区，登录用户还能读 team:alpha */
const callerBucketsOverride = `
CREATE OR REPLACE FUNCTION public.rx_caller_buckets()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN auth.uid() IS NULL THEN ARRAY['public']::text[]
        ELSE ARRAY['public', 'team:alpha', 'user:' || auth.uid()::text]::text[]
    END
$$;
`;

/** 只有 Supabase 托管对象的空库：角色、auth.uid() / auth.role()、realtime.messages */
async function supabaseStub() {
  const db = await PGlite.create();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.role', true), '')
    $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.uid(), auth.role() TO anon, authenticated, service_role;
    CREATE SCHEMA realtime;
    CREATE TABLE realtime.messages (topic text, extension text, payload jsonb);
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA realtime TO authenticated;
    GRANT SELECT ON realtime.messages TO authenticated;
  `);
  return db;
}

/**
 * 改名之前的 main 版部署：旧名参考 SQL、两张登记过同步的业务表（一张在别的 schema、带 rxdb_bucket 分区列）、
 * 部署方的分区覆盖、函数体里按旧名查日志与设 GUC 的产品函数、产品自己加在日志表上的策略，以及一些数据
 */
async function legacyMainDatabase() {
  const db = await supabaseStub();
  for (const sql of [systemTables, syncFunctions, legacyUtilsFunctions, productionGrants]) await db.exec(legacy(sql));
  await db.exec(`
    CREATE TABLE public.notes (
      id text PRIMARY KEY,
      title text NOT NULL,
      "updatedAt" timestamptz(3) NOT NULL DEFAULT now()
    );
    SELECT public.rxdb_enable_sync_for_table('notes', 'public', 'Note');
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.notes TO authenticated;

    CREATE SCHEMA app;
    GRANT USAGE ON SCHEMA app TO anon, authenticated;
    CREATE TABLE app.shared_items (
      id text PRIMARY KEY,
      owner_id uuid,
      value text NOT NULL,
      rxdb_bucket text GENERATED ALWAYS AS (
        CASE WHEN owner_id IS NULL THEN 'public' ELSE 'user:' || owner_id::text END
      ) STORED
    );
    ALTER TABLE app.shared_items ENABLE ROW LEVEL SECURITY;
    CREATE POLICY shared_items_read ON app.shared_items
      FOR SELECT USING (rxdb_bucket = ANY((SELECT public.rxdb_caller_buckets())::text[]));
    GRANT SELECT ON app.shared_items TO anon, authenticated;
    SELECT public.rxdb_enable_sync_for_table('shared_items', 'app', 'SharedItem');

    -- 分区表：同步触发器建在父表上，每个分区各有一份克隆，克隆不能单独改名，只能随父表一起改
    CREATE TABLE app.events (
      id text NOT NULL,
      day date NOT NULL,
      title text NOT NULL,
      PRIMARY KEY (id, day)
    ) PARTITION BY RANGE (day);
    CREATE TABLE app.events_2026 PARTITION OF app.events FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
    SELECT public.rxdb_enable_sync_for_table('events', 'app', 'Event');

    CREATE OR REPLACE FUNCTION public.rxdb_caller_buckets()
    RETURNS text[]
    LANGUAGE sql
    STABLE
    SECURITY INVOKER
    SET search_path = pg_catalog, pg_temp
    AS $$
        SELECT CASE
            WHEN auth.uid() IS NULL THEN ARRAY['public']::text[]
            ELSE ARRAY['public', 'team:alpha', 'user:' || auth.uid()::text]::text[]
        END
    $$;

    CREATE FUNCTION app.note_change_count() RETURNS bigint LANGUAGE sql STABLE AS $$
      SELECT pg_catalog.count(*) FROM public.rxdb_change WHERE entity = 'Note'
    $$;
    CREATE FUNCTION app.import_note_quietly(p_id text, p_title text) RETURNS void LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM pg_catalog.set_config('rxdb.sync_enabled', 'false', true);
      INSERT INTO public.notes (id, title) VALUES (p_id, p_title);
      PERFORM pg_catalog.set_config('rxdb.sync_enabled', 'true', true);
    END $$;
    CREATE POLICY app_note_log ON public.rxdb_change FOR SELECT TO authenticated USING (entity = 'Note');

    INSERT INTO public.notes (id, title) VALUES ('n1', 'first'), ('n2', 'second');
    UPDATE public.notes SET title = 'first, edited' WHERE id = 'n1';
    INSERT INTO app.shared_items (id, owner_id, value) VALUES
      ('s1', NULL, 'public value'),
      ('s2', '${USER_A}', 'private value');
    INSERT INTO app.events (id, day, title) VALUES ('e1', '2026-12-13', 'launch');
    INSERT INTO public.rxdb_branch_owner ("branchId", "ownerId") VALUES ('feature', '${USER_A}');
  `);
  return db;
}

const rows = async (db, sql, params) => (await db.query(sql, params)).rows;
const value = async (db, sql, params) => Object.values((await rows(db, sql, params))[0] ?? {})[0];

/** 整批升级：迁移指南的顺序，一个事务 */
const upgradeBatch = ({ overrides = callerBucketsOverride, extra = '' } = {}) =>
  [
    'BEGIN;',
    renameUpgrade,
    syncAccessUpgrade,
    syncFunctions,
    utilsFunctions,
    overrides,
    productionGrants,
    extra,
    'COMMIT;'
  ].join('\n');

/** 执行一段 SQL；失败时丢弃未结束的事务，交回错误 */
async function run(db, sql) {
  try {
    await db.exec(sql);
    return null;
  } catch (error) {
    await db.exec('ROLLBACK').catch(() => undefined);
    return error;
  }
}

/** 系统表与业务表的内容摘要（按表名排序后整行文本的 md5），升级前后按对应名字比对 */
async function contentDigest(db, names) {
  const digest = {};
  for (const [label, relation] of Object.entries(names)) {
    digest[label] = await value(
      db,
      `SELECT pg_catalog.md5(COALESCE(pg_catalog.string_agg(t::text, E'\\n' ORDER BY t::text), '')) FROM ${relation} AS t`
    );
  }
  return digest;
}

const legacyRelations = {
  change: 'public.rxdb_change',
  branch: 'public.rxdb_branch',
  branchOwner: 'public.rxdb_branch_owner',
  syncEntity: 'public.rxdb_sync_entity',
  backend: 'public.rxdb_backend',
  history: 'public.rxdb_change_history',
  notes: 'public.notes',
  sharedItems: 'app.shared_items'
};
const renamedRelations = Object.fromEntries(
  Object.entries(legacyRelations).map(([label, relation]) => [label, relation.replace('rxdb_', 'rx_')])
);

/** 目录快照：AiaoRX 相关对象的名字、ACL、属主、RLS 开关。失败的升级之后要与升级前逐项相同 */
async function catalogSnapshot(db) {
  return {
    relations: await rows(
      db,
      `SELECT c.relname, c.relkind, c.relacl::text AS acl, c.relrowsecurity, c.relforcerowsecurity, c.relowner::regrole::text AS owner
       FROM pg_catalog.pg_class c WHERE c.relnamespace = 'public'::regnamespace
         AND (c.relname LIKE '%rx%' OR c.relname = 'notes') ORDER BY c.relname`
    ),
    functions: await rows(
      db,
      `SELECT p.oid::regprocedure::text AS signature, p.proacl::text AS acl, pg_catalog.md5(p.prosrc) AS body
       FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname IN ('public', 'app') ORDER BY 1`
    ),
    triggers: await rows(
      db,
      `SELECT t.tgrelid::regclass::text AS relation, t.tgname FROM pg_catalog.pg_trigger t WHERE NOT t.tgisinternal ORDER BY 1, 2`
    ),
    policies: await rows(
      db,
      `SELECT polrelid::regclass::text AS relation, polname, pg_catalog.pg_get_expr(polqual, polrelid) AS qual
       FROM pg_catalog.pg_policy ORDER BY 1, 2`
    )
  };
}

/** 以某个身份执行一段只读查询 */
async function asRole(db, role, subject, sql, params) {
  await db.exec(`BEGIN; SET LOCAL ROLE ${role};`);
  await db.query(`SELECT pg_catalog.set_config('request.jwt.claim.sub', $1, true)`, [subject ?? '']);
  await db.query(`SELECT pg_catalog.set_config('request.jwt.claim.role', $1, true)`, [role]);
  try {
    return await rows(db, sql, params);
  } finally {
    await db.exec('ROLLBACK');
  }
}

test('改名之前的 main 版部署：整批升级后旧名全无、新名齐全，数据、权限与覆盖不变，触发器与按区拉取照常工作', async () => {
  const db = await legacyMainDatabase();
  try {
    const before = await contentDigest(db, legacyRelations);
    const sequence = await value(db, `SELECT last_value FROM public.rxdb_change_id_seq`);
    const backendId = await value(db, `SELECT id FROM public.rxdb_backend`);
    const tableAcl = await rows(
      db,
      `SELECT pg_catalog.replace(relname, 'rxdb_', 'rx_') AS name, relacl::text AS acl, relrowsecurity, relforcerowsecurity
       FROM pg_catalog.pg_class WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'rxdb\\_%' AND relkind = 'r'
       ORDER BY 1`
    );
    const functionAcl = await rows(
      db,
      `SELECT 'rx_' || pg_catalog.substr(proname, 6) || '(' || pg_catalog.pg_get_function_identity_arguments(oid) || ')' AS name,
              proacl::text AS acl, prosecdef, proconfig::text AS config
       FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'rxdb\\_%' ORDER BY 1`
    );

    assert.equal(await run(db, upgradeBatch()), null);

    // 旧名对象一个不剩
    assert.deepEqual(
      await rows(
        db,
        `SELECT relname FROM pg_catalog.pg_class WHERE relnamespace = 'public'::regnamespace AND relname LIKE '%rxdb\\_%'`
      ),
      []
    );
    assert.deepEqual(await rows(db, `SELECT proname FROM pg_catalog.pg_proc WHERE proname LIKE 'rxdb\\_%'`), []);
    assert.deepEqual(
      await rows(db, `SELECT tgname FROM pg_catalog.pg_trigger WHERE tgname LIKE '%rxdb\\_%' AND NOT tgisinternal`),
      []
    );
    assert.deepEqual(await rows(db, `SELECT polname FROM pg_catalog.pg_policy WHERE polname LIKE 'rxdb\\_%'`), []);

    // 新名对象齐全：表、序列、派生名、业务表上的触发器、Realtime 接收策略换成新频道
    for (const relation of Object.values(renamedRelations)) {
      assert.notEqual(await value(db, `SELECT pg_catalog.to_regclass($1)::text`, [relation]), null, relation);
    }
    for (const relation of ['rx_change_id_seq', 'rx_change_history_id_seq', 'rx_change_pkey', 'idx_rx_change_entity']) {
      assert.notEqual(
        await value(db, `SELECT pg_catalog.to_regclass($1)::text`, [`public.${relation}`]),
        null,
        relation
      );
    }
    assert.deepEqual(
      (
        await rows(
          db,
          `SELECT tgrelid::regclass::text AS relation, tgname FROM pg_catalog.pg_trigger
         WHERE tgrelid IN (
           'public.notes'::regclass, 'app.shared_items'::regclass, 'app.events'::regclass, 'app.events_2026'::regclass,
           'public.rx_change'::regclass
         ) AND NOT tgisinternal
         ORDER BY 1, 2`
        )
      ).map(({ relation, tgname }) => `${relation}.${tgname}`),
      [
        'app.events.rx_sync_trigger',
        'app.events_2026.rx_sync_trigger',
        'app.shared_items.rx_sync_trigger',
        'notes.rx_sync_trigger',
        'notes.rx_timestamp_trigger',
        'rx_change.rx_change_broadcast',
        'rx_change.rx_change_rotate_backend_id',
        'rx_change.rx_change_serialize_append',
        'rx_change.rx_change_strip_bucket_payload',
        'rx_change.update_rx_change_updated_at'
      ]
    );
    const receive = await value(
      db,
      `SELECT pg_catalog.pg_get_expr(polqual, polrelid) FROM pg_catalog.pg_policy WHERE polname = 'rx_changes_receive'`
    );
    assert.match(receive, /'rx:changes'/);
    assert.doesNotMatch(receive, /rxdb/);

    // 数据、序列当前值、远端身份不变（游标不失效）
    assert.deepEqual(await contentDigest(db, renamedRelations), before);
    assert.equal(await value(db, `SELECT last_value FROM public.rx_change_id_seq`), sequence);
    assert.equal(await value(db, `SELECT id FROM public.rx_backend`), backendId);

    // ACL、RLS 开关与 SECURITY DEFINER / search_path 跟着 OID 走，一项不变
    assert.deepEqual(
      await rows(
        db,
        `SELECT relname AS name, relacl::text AS acl, relrowsecurity, relforcerowsecurity
         FROM pg_catalog.pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1) ORDER BY 1`,
        [tableAcl.map(({ name }) => name)]
      ),
      tableAcl
    );
    const renamedFunctions = await rows(
      db,
      `SELECT proname || '(' || pg_catalog.pg_get_function_identity_arguments(oid) || ')' AS name,
              proacl::text AS acl, prosecdef, proconfig::text AS config
       FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace AND proname || '(' || pg_catalog.pg_get_function_identity_arguments(oid) || ')' = ANY($1)
       ORDER BY 1`,
      [functionAcl.map(({ name }) => name)]
    );
    assert.deepEqual(
      renamedFunctions,
      functionAcl.filter(({ name }) => renamedFunctions.some(item => item.name === name))
    );

    // 部署方的分区覆盖在整批里重载，没被冲回平台默认
    assert.deepEqual(
      (await asRole(db, 'authenticated', USER_A, `SELECT public.rx_caller_buckets() AS buckets`))[0].buckets,
      ['public', 'team:alpha', `user:${USER_A}`]
    );

    // 触发器照常写日志：未分区实体带正文，rxdb_bucket 分区实体按旧列名识别、不带正文
    await db.exec(`
      INSERT INTO public.notes (id, title) VALUES ('n3', 'after upgrade');
      INSERT INTO app.shared_items (id, owner_id, value) VALUES ('s3', NULL, 'public after upgrade');
    `);
    assert.deepEqual(
      await rows(
        db,
        `SELECT entity, bucket, "afterData" IS NOT NULL AS payload FROM public.rx_change
         WHERE "entityId" IN ('n3', 's3') ORDER BY entity`
      ),
      [
        { entity: 'Note', bucket: null, payload: true },
        { entity: 'SharedItem', bucket: 'public', payload: false }
      ]
    );

    // 产品函数的函数体跟上了新名：按新表名计数、按新 GUC 关掉日志
    assert.equal(Number(await value(db, `SELECT app.note_change_count()`)), 4);
    await db.exec(`SELECT app.import_note_quietly('n4', 'quiet import')`);
    assert.equal(await value(db, `SELECT pg_catalog.count(*)::int FROM public.rx_change WHERE "entityId" = 'n4'`), 0);

    // rxdb_bucket 旧列的分区表：登记表记实际列名，anon 照常按区拉快照与增量
    assert.deepEqual(await value(db, `SELECT public.rx_entity_sync_info('app', 'SharedItem')`), {
      namespace: 'app',
      entity: 'SharedItem',
      tableName: 'shared_items',
      bucketed: true,
      bucketColumn: 'rxdb_bucket'
    });
    const snapshot = await asRole(
      db,
      'anon',
      null,
      `SELECT public.rx_pull_bucket_snapshot('app', 'SharedItem', 'public') AS rows`
    );
    assert.deepEqual(
      snapshot[0].rows.map(row => [row.id, row.rxdb_bucket]),
      [
        ['s1', 'public'],
        ['s3', 'public']
      ]
    );
    const changes = await asRole(
      db,
      'anon',
      null,
      `SELECT "entityId", type FROM public.rx_pull_bucket_changes(0, 100, 'app', 'SharedItem', 'public') ORDER BY id`
    );
    assert.deepEqual(
      changes.map(change => change.entityId),
      ['s1', 's3']
    );

    // 产品自己加在日志表上的策略跟着表走
    assert.deepEqual(
      await rows(
        db,
        `SELECT polname FROM pg_catalog.pg_policy WHERE polrelid = 'public.rx_change'::regclass ORDER BY 1`
      ),
      [{ polname: 'app_note_log' }, { polname: 'rx_change_read_by_bucket' }]
    );

    // 已升级的库再跑一遍整批：改名段是空操作，数据不变
    const settled = await contentDigest(db, renamedRelations);
    assert.equal(await run(db, upgradeBatch()), null);
    assert.deepEqual(await contentDigest(db, renamedRelations), settled);
  } finally {
    await db.close();
  }
});

test('整批不全时提交被拒，库原样停在旧名状态', async t => {
  const cases = [
    [
      '只跑改名脚本（没有重放 02 / 04、没有生产权限脚本）',
      ['BEGIN;', renameUpgrade, 'COMMIT;'].join('\n'),
      /policies still use the old rxdb channel[\s\S]*rx_server_protocol\(\) is missing/
    ],
    [
      '改名之后按旧名建了函数：函数体还查 public.rxdb_change',
      [
        'BEGIN;',
        renameUpgrade,
        syncAccessUpgrade,
        syncFunctions,
        utilsFunctions,
        callerBucketsOverride,
        `CREATE FUNCTION app.legacy_count() RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RETURN (SELECT pg_catalog.count(*) FROM public.rxdb_change); END $$;`,
        productionGrants,
        'COMMIT;'
      ].join('\n'),
      /function bodies still use the old rxdb names[^\n]*app\.legacy_count\(\)/
    ],
    [
      '缺生产权限脚本：Realtime 接收策略还在旧频道',
      [
        'BEGIN;',
        renameUpgrade,
        syncAccessUpgrade,
        syncFunctions,
        utilsFunctions,
        callerBucketsOverride,
        'COMMIT;'
      ].join('\n'),
      /policies still use the old rxdb channel/
    ],
    [
      '没在 04 之后重载分区覆盖：被冲回平台默认',
      upgradeBatch({ overrides: '' }),
      /public\.rx_caller_buckets\(\) changed during the upgrade[\s\S]*team:alpha/
    ],
    [
      '覆盖文件还是旧名：又建出一个 rxdb_caller_buckets',
      upgradeBatch({ overrides: legacy(callerBucketsOverride) }),
      /old-named functions exist again after the rename/
    ],
    [
      '中途出错：整批回滚',
      upgradeBatch({ extra: `DO $$ BEGIN RAISE EXCEPTION 'injected upgrade failure'; END $$;` }),
      /injected upgrade failure/
    ]
  ];
  for (const [name, batch, expected] of cases) {
    await t.test(name, async () => {
      const db = await legacyMainDatabase();
      try {
        const before = await catalogSnapshot(db);
        const digest = await contentDigest(db, legacyRelations);
        const failure = await run(db, batch);
        assert.ok(failure, 'the batch must be rejected');
        assert.match(`${failure.message}\n${failure.detail ?? ''}`, expected);
        assert.deepEqual(await catalogSnapshot(db), before);
        assert.deepEqual(await contentDigest(db, legacyRelations), digest);
      } finally {
        await db.close();
      }
    });
  }
});

test('扩展点确实只是较早的平台默认：显式接受新默认后提交', async () => {
  const db = await legacyMainDatabase();
  try {
    const failure = await run(
      db,
      upgradeBatch({ overrides: '', extra: `SET LOCAL rx.rename_upgrade_accept = 'rx_caller_buckets';` })
    );
    assert.equal(failure, null);
    assert.deepEqual(
      (await asRole(db, 'authenticated', USER_A, `SELECT public.rx_caller_buckets() AS buckets`))[0].buckets,
      ['public', `user:${USER_A}`]
    );
  } finally {
    await db.close();
  }
});

test('旧名与新名并存（旧库上误跑了新版 01）：拒绝改名，不择一、不动任何对象', async () => {
  const db = await legacyMainDatabase();
  try {
    await db.exec(systemTables);
    const before = await catalogSnapshot(db);
    const failure = await run(db, upgradeBatch());
    assert.ok(failure);
    assert.match(failure.message, /old rxdb_\* objects and their new rx_\* names exist side by side/);
    assert.match(failure.detail, /table public\.rx_change/);
    assert.deepEqual(await catalogSnapshot(db), before);
  } finally {
    await db.close();
  }
});

test('新装库与已升级的库：改名脚本是空操作', async () => {
  const db = await supabaseStub();
  try {
    for (const sql of [systemTables, syncFunctions, utilsFunctions, productionGrants]) await db.exec(sql);
    const before = await catalogSnapshot(db);
    assert.equal(await run(db, upgradeBatch({ overrides: '' })), null);
    const after = await catalogSnapshot(db);
    assert.deepEqual(after.relations, before.relations);
    assert.deepEqual(after.triggers, before.triggers);
    assert.deepEqual(after.policies, before.policies);
  } finally {
    await db.close();
  }
});

test('只装最小安装集（授权函数）的库：改名后业务表策略按 OID 照常调用新名函数', async () => {
  const db = await supabaseStub();
  try {
    await db.exec(legacy(identityGrantsOnly));
    await db.exec(`
      CREATE TABLE public.team_notes (id text PRIMARY KEY, scope text NOT NULL);
      ALTER TABLE public.team_notes ENABLE ROW LEVEL SECURITY;
      CREATE POLICY team_notes_write ON public.team_notes FOR INSERT TO authenticated
        WITH CHECK (scope = ANY((SELECT public.rxdb_caller_scopes('edit'))::text[]));
      GRANT INSERT, SELECT ON public.team_notes TO authenticated;
    `);
    const failure = await run(db, ['BEGIN;', renameUpgrade, identityGrantsOnly, 'COMMIT;'].join('\n'));
    assert.equal(failure, null);
    assert.deepEqual(
      await rows(
        db,
        `SELECT proname FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'rx%' ORDER BY 1`
      ),
      [{ proname: 'rx_caller_grants' }, { proname: 'rx_caller_scopes' }]
    );
    await db.exec(`BEGIN; SET LOCAL ROLE authenticated;`);
    await db.query(`SELECT pg_catalog.set_config('request.jwt.claim.sub', $1, true)`, [USER_A]);
    await db.query(`INSERT INTO public.team_notes VALUES ('t1', $1)`, [`user:${USER_A}`]);
    await db.exec('COMMIT;');
    assert.equal(await value(db, `SELECT pg_catalog.count(*)::int FROM public.team_notes`), 1);
  } finally {
    await db.close();
  }
});

/** v0.0.28 发布的参考 SQL；拿不到发布标签（浅克隆）时为 null */
async function v0028Sources() {
  const show = async path =>
    (await execFileAsync('git', ['show', `v0.0.28:docker/sql/${path}`], { cwd: repoRoot })).stdout;
  try {
    return await Promise.all(
      [
        '01-rxdb-system-tables.sql',
        '02-rxdb-sync-functions.sql',
        '04-rxdb-utils-functions.sql',
        'production/rxdb-change-grants.sql'
      ].map(show)
    );
  } catch {
    return null;
  }
}

test('0.0.28 发布的参考 SQL：整批升级到新名并补齐之后新增的系统对象', async t => {
  const sources = await v0028Sources();
  if (!sources) {
    t.skip('git 里没有 v0.0.28 标签（浅克隆），0.0.28 基线只在带标签的检出上跑');
    return;
  }
  const db = await supabaseStub();
  try {
    for (const sql of sources) await db.exec(sql);
    await db.exec(`
      CREATE TABLE public.notes (id text PRIMARY KEY, title text NOT NULL, "updatedAt" timestamptz(3) NOT NULL DEFAULT now());
      SELECT public.rxdb_enable_sync_for_table('notes', 'public', 'Note');
      INSERT INTO public.notes (id, title) VALUES ('n1', 'first'), ('n2', 'second');
    `);
    const changes = await value(db, `SELECT pg_catalog.count(*)::int FROM public.rxdb_change`);
    const sequence = await value(db, `SELECT last_value FROM public.rxdb_change_id_seq`);

    assert.equal(await run(db, upgradeBatch({ overrides: '' })), null);

    assert.deepEqual(await rows(db, `SELECT proname FROM pg_catalog.pg_proc WHERE proname LIKE 'rxdb\\_%'`), []);
    assert.equal(await value(db, `SELECT pg_catalog.count(*)::int FROM public.rx_change`), changes);
    assert.equal(await value(db, `SELECT last_value FROM public.rx_change_id_seq`), sequence);
    for (const relation of ['rx_branch_owner', 'rx_sync_entity', 'rx_backend', 'rx_change_history']) {
      assert.notEqual(
        await value(db, `SELECT pg_catalog.to_regclass($1)::text`, [`public.${relation}`]),
        null,
        relation
      );
    }
    await db.exec(`UPDATE public.notes SET title = 'edited' WHERE id = 'n1'`);
    assert.equal(await value(db, `SELECT pg_catalog.count(*)::int FROM public.rx_change`), changes + 1);
    assert.deepEqual(await value(db, `SELECT public.rx_server_protocol()`), {
      protocol: 1,
      release: '0.0.30',
      bucketExchange: 1,
      pushBackendCheck: 1,
      mutationsReconcile: 1
    });
  } finally {
    await db.close();
  }
});
