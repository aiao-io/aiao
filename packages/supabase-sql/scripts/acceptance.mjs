/**
 * 在干净的 Supabase 兼容 PostgreSQL 上验收五套模板（US-915 AC#1～#5，成员命令模板随 US-239），Nx 目标 `supabase-sql:test-postgres`。
 *
 * 每组参数起一个一次性 `supabase/postgres` 容器（与 Supabase 项目同一个镜像：authenticated / anon 角色、auth.uid()、pg_cron），
 * 前置脚本只补 GoTrue 才会建的 auth.users.email_confirmed_at 一列，然后以迁移所有者（postgres）装本包渲染出的五套模板，
 * 按 AC 逐条断言。两组参数：默认（一个分区列、函数用平台名字）与全部改名（两个分区列、另一个 schema、表名 / 函数名 / 作用域键 /
 * 列名 / 令牌入参都换掉，成员命令锁的分区表键列另起名、改权限不核邮箱）——AC#5 的「参数替换后用例仍通过」就是第二组跑同一套用例。
 * 容器跑完无论成败都删掉。失败时退出码非 0。
 */
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import {
  auditArchiveCronSql,
  auditArchiveSql,
  callerGrantsSql,
  invitationsSql,
  membersSql,
  quotaSql
} from '../dist/index.js';

const run = promisify(execFile);
const image = 'supabase/postgres:17.6.1.136';
const docker = (...args) => run('docker', args, { maxBuffer: 16 * 1024 * 1024 });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const checks = [];

/** 两组参数：默认与全部改名。`partition` 是分区列，`keys(n)` 给出第 n 个分区的取值。 */
const parameterSets = [
  {
    label: '默认参数',
    schema: 'team_private',
    partition: ['team_id'],
    keys: n => [`t${n}`],
    scope: 'team:{team_id}',
    scopeOf: keys => `team:${keys[0]}`,
    teams: 'team_private.teams',
    members: 'team_private.members',
    grantsFunction: 'public.rx_caller_grants',
    scopesFunction: 'public.rx_caller_scopes',
    personal: undefined,
    audit: {
      hot: 'public.team_audit',
      archive: undefined,
      archiveFunction: undefined,
      key: 'id',
      seq: 'seq',
      created: 'created_at',
      projection: 'public.team_audit_events'
    },
    invitations: { table: 'team_private.invitations', functions: undefined, token: 'token', titleKey: 'team' },
    memberCommands: { functions: undefined, lock: undefined, verifiedEmail: true },
    quota: {
      limits: 'team_private.quota_limits',
      usage: 'team_private.quota_usage',
      metrics: [
        { usage: 'storage_bytes', limit: 'quota_storage', member: 'member_bytes' },
        { usage: 'versions', limit: 'quota_versions' }
      ],
      meter: 'team_private.consume_quota'
    }
  },
  {
    label: '全部改名',
    schema: 'org_core',
    partition: ['org_id', 'unit_id'],
    keys: n => [`o${n}`, `u${n}`],
    scope: 'org:{org_id}/unit:{unit_id}',
    scopeOf: keys => `org:${keys[0]}/unit:${keys[1]}`,
    teams: 'org_core.units',
    members: 'org_core.org_people',
    grantsFunction: 'org_core.caller_grants',
    scopesFunction: 'org_core.caller_scopes',
    personal: { prefix: 'me:', permissions: ['read', 'edit'] },
    audit: {
      hot: 'org_core.activity_log',
      archive: 'org_core.activity_cold',
      archiveFunction: 'org_core.move_activity',
      key: 'event_id',
      seq: 'position',
      created: 'logged_at',
      projection: 'org_core.activity_all'
    },
    invitations: {
      table: 'org_core.org_invites',
      functions: {
        preview: 'org_core.peek_invite',
        invite: 'org_core.send_invite',
        revoke: 'org_core.cancel_invite',
        accept: 'org_core.take_invite',
        decline: 'org_core.refuse_invite'
      },
      token: 'hash',
      titleKey: 'unit'
    },
    memberCommands: {
      functions: {
        list: 'org_core.list_people',
        setPermissions: 'org_core.set_person_permissions',
        leave: 'org_core.leave_unit'
      },
      lock: { table: 'org_core.unit_keys', columns: ['org_key', 'unit_key'] },
      verifiedEmail: false
    },
    quota: {
      limits: 'org_core.org_limits',
      usage: 'org_core.org_usage',
      metrics: [
        { usage: 'bytes_used', limit: 'bytes_cap', member: 'person_bytes' },
        { usage: 'rows_used', limit: 'rows_cap' }
      ],
      meter: 'org_core.charge'
    }
  }
];

function check(set, label, pass, detail = '') {
  checks.push({ label: `[${set.label}] ${label}`, pass });
  console.info(`${pass ? '✓' : '✗'} [${set.label}] ${label}${detail ? `（${detail}）` : ''}`);
}

/** 起一个容器，等它经 TCP 可连，返回连接参数。 */
async function startDatabase(name) {
  const password = randomUUID();
  await docker(
    'run',
    '-d',
    '--rm',
    '--name',
    name,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-p',
    '127.0.0.1::5432',
    image
  );
  const { stdout } = await docker('port', name, '5432/tcp');
  const connection = {
    host: '127.0.0.1',
    port: Number(stdout.trim().split('\n')[0].split(':').at(-1)),
    password,
    database: 'postgres'
  };
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const client = new pg.Client({ ...connection, user: 'supabase_admin' });
    const ready = await client.connect().then(
      () => client.query('select 1').then(() => true),
      () => false
    );
    await client.end().catch(() => undefined);
    if (ready) return connection;
    await sleep(1000);
  }
  throw new Error(`${name} 在 90 秒内没有就绪`);
}

const pool = (connection, user, max = 4) => {
  const created = new pg.Pool({ ...connection, user, max });
  created.on('error', () => undefined);
  return created;
};

/** 以某个登录用户（`uid` 为 null 即未登录的 anon）执行一段工作：一个事务，切到 authenticated / anon 并设 JWT 声明。 */
async function asUser(database, uid, work) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${uid ? 'authenticated' : 'anon'}`);
    await client.query(
      `SELECT set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
      [uid ?? '', JSON.stringify(uid ? { sub: uid, role: 'authenticated' } : { role: 'anon' })]
    );
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
/** 期望抛错：返回 PostgreSQL 的错误码与消息；没抛错返回 null。 */
const failure = promise =>
  promise.then(
    () => null,
    error => ({ code: error.code, message: error.message, detail: error.detail })
  );
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');
const columns = set => set.partition;
const placeholders = (count, from = 1) => Array.from({ length: count }, (_, index) => `$${index + from}`).join(', ');

/** 前置脚本：GoTrue 维护的邮箱验证列（裸镜像没有）。 */
async function prelude(admin) {
  await admin.query('ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz');
}

const users = {
  alice: { id: randomUUID(), email: 'alice@example.test', verified: true },
  bob: { id: randomUUID(), email: 'bob@example.test', verified: true },
  carol: { id: randomUUID(), email: 'carol@example.test', verified: false },
  dave: { id: randomUUID(), email: 'dave@example.test', verified: true },
  xavier: { id: randomUUID(), email: 'x@a.test', verified: true },
  yvonne: { id: randomUUID(), email: 'y@a.test', verified: true },
  zoe: { id: randomUUID(), email: 'zoe@a.test', verified: true },
  una: { id: randomUUID(), email: 'una@a.test', verified: false }
};

async function registerUsers(admin) {
  for (const user of Object.values(users))
    await admin.query(
      `INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END)
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, email_confirmed_at = EXCLUDED.email_confirmed_at`,
      [user.id, user.email, user.verified]
    );
}

/** 迁移所有者建分区表（团队）与三个分区，并装四套模板。 */
async function install(owner, set) {
  const cols = columns(set);
  await owner.query(`CREATE SCHEMA IF NOT EXISTS ${set.schema}`);
  await owner.query(
    `CREATE TABLE IF NOT EXISTS ${set.teams} (${cols.map(column => `${column} text NOT NULL`).join(', ')}, name text NOT NULL,
       PRIMARY KEY (${cols.join(', ')}))`
  );
  const lock = set.memberCommands.lock;
  if (lock)
    await owner.query(
      `CREATE TABLE IF NOT EXISTS ${lock.table} (${lock.columns.map(column => `${column} text NOT NULL`).join(', ')},
         PRIMARY KEY (${lock.columns.join(', ')}))`
    );
  for (const n of [1, 2, 3, 4, 5]) {
    await owner.query(
      `INSERT INTO ${set.teams} (${cols.join(', ')}, name) VALUES (${placeholders(cols.length)}, $${cols.length + 1})`,
      [...set.keys(n), `团队 ${n}`]
    );
    if (lock)
      await owner.query(
        `INSERT INTO ${lock.table} (${lock.columns.join(', ')}) VALUES (${placeholders(lock.columns.length)})`,
        set.keys(n)
      );
  }
  await owner.query('DO $$ BEGIN CREATE ROLE audit_writer NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$');
  await owner.query('DO $$ BEGIN CREATE ROLE quota_service NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$');
  // 用例以迁移所有者的连接切到这两个角色；schema 的使用权归使用方（模板只管表与函数上的权限）
  await owner.query('GRANT audit_writer, quota_service TO postgres');
  await owner.query(`GRANT USAGE ON SCHEMA ${set.schema} TO authenticated, audit_writer, quota_service`);
  const members = { table: set.members, partition: cols };
  const sql = [
    callerGrantsSql({
      members,
      scope: set.scope,
      grantsFunction: set.grantsFunction,
      scopesFunction: set.scopesFunction,
      personalScope: set.personal
    }),
    membersSql({
      members,
      partitionTable: set.memberCommands.lock ?? { table: set.teams },
      scope: set.scope,
      scopesFunction: set.scopesFunction,
      functions: set.memberCommands.functions,
      verifiedEmail: set.memberCommands.verifiedEmail
    }),
    auditArchiveSql({
      hotTable: set.audit.hot,
      archiveTable: set.audit.archive,
      archiveFunction: set.audit.archiveFunction,
      partition: { table: set.teams, columns: cols },
      key: [set.audit.key],
      columns: [
        { name: 'actor_id', type: 'text' },
        { name: 'action', type: 'text' },
        { name: 'details', type: 'jsonb' },
        { name: set.audit.created, type: 'timestamptz' },
        { name: set.audit.seq, type: 'bigint' },
        { name: 'pr_id', type: 'text', notNull: false }
      ],
      seqColumn: set.audit.seq,
      createdColumn: set.audit.created,
      indexes: [{ name: `${set.audit.hot.split('.')[1]}_archive_pr`, column: 'pr_id' }],
      writerRoles: ['audit_writer'],
      projection: { view: set.audit.projection, scope: set.scope, scopesFunction: set.scopesFunction }
    }),
    invitationsSql({
      members,
      invitationsTable: set.invitations.table,
      partitionTable: { table: set.teams, titleColumn: 'name', titleKey: set.invitations.titleKey },
      tokenArgument: set.invitations.token,
      functions: set.invitations.functions
    }),
    quotaSql({
      limitsTable: set.quota.limits,
      usageTable: set.quota.usage,
      partition: cols,
      metrics: set.quota.metrics,
      memberUsageTable: set.members,
      serviceRoles: ['quota_service'],
      meterFunction: set.quota.meter,
      meterRoles: ['quota_service']
    })
  ];
  // 每套模板重复执行一次：全部语句幂等
  for (const statement of [...sql, ...sql]) await owner.query(statement);
}

async function addMember(owner, set, n, user, permissions, active = true) {
  const cols = columns(set);
  await owner.query(
    `INSERT INTO ${set.members} (${cols.join(', ')}, user_id, email, permissions, generation, active)
     VALUES (${placeholders(cols.length)}, $${cols.length + 1}, $${cols.length + 2}, $${cols.length + 3}, 1, $${cols.length + 4})
     ON CONFLICT (${cols.join(', ')}, user_id) DO UPDATE SET permissions = EXCLUDED.permissions, active = EXCLUDED.active`,
    [...set.keys(n), user.id, user.email, permissions, active]
  );
}

/** AC#1：授权快照。 */
async function callerGrants(set, owner, client) {
  const cols = columns(set);
  await addMember(owner, set, 1, users.alice, ['read', 'edit']);
  await addMember(owner, set, 2, users.alice, ['read']);
  await addMember(owner, set, 1, users.bob, ['read', 'manage']);
  await addMember(owner, set, 1, users.carol, ['read', 'edit']);
  await addMember(owner, set, 2, users.dave, ['read', 'edit'], false);
  const grantsOf = uid =>
    asUser(client, uid, db => db.query(`SELECT scope, permissions FROM ${set.grantsFunction}()`)).then(r => r.rows);
  const personal = uid =>
    set.personal ? [{ scope: `${set.personal.prefix}${uid}`, permissions: set.personal.permissions }] : [];
  const sortScopes = rows => [...rows].sort((a, b) => (a.scope < b.scope ? -1 : 1));
  const alice = await grantsOf(users.alice.id);
  const expected = sortScopes([
    { scope: set.scopeOf(set.keys(1)), permissions: ['read', 'edit'] },
    { scope: set.scopeOf(set.keys(2)), permissions: ['read'] },
    ...personal(users.alice.id)
  ]);
  check(
    set,
    'AC#1 一个作用域一行，权限原样交出成员行上的权限',
    JSON.stringify(alice) === JSON.stringify(expected),
    JSON.stringify(alice)
  );
  check(set, 'AC#1 作用域不重复', new Set(alice.map(row => row.scope)).size === alice.length);
  const { rows: privileges } = await owner.query(
    `SELECT has_function_privilege('authenticated', $1, 'EXECUTE') AS authenticated,
            has_function_privilege('anon', $1, 'EXECUTE') AS anon, has_function_privilege('public', $1, 'EXECUTE') AS public`,
    [`${set.grantsFunction}()`]
  );
  check(
    set,
    'AC#1 authenticated 执行，anon 与 PUBLIC 没有执行权',
    privileges[0].authenticated && !privileges[0].anon && !privileges[0].public
  );
  const anon = await failure(asUser(client, null, db => db.query(`SELECT * FROM ${set.grantsFunction}()`)));
  check(set, 'AC#1 匿名调用被拒', anon?.code === '42501', anon?.message);
  check(set, 'AC#1 邮箱未验证的账号什么都拿不到', (await grantsOf(users.carol.id)).length === 0);
  const dave = await grantsOf(users.dave.id);
  check(
    set,
    'AC#1 停用成员的分区不交出',
    !dave.some(row => row.scope === set.scopeOf(set.keys(2))),
    JSON.stringify(dave)
  );

  // 快照与 RLS 的实际裁决一致：业务表的读写策略经按权限取作用域的函数判定
  const notes = `${set.schema}.notes`;
  const scopeSql = set.scope
    .split(/(\{\w+\})/)
    .filter(Boolean)
    .map(part => (part.startsWith('{') ? part.slice(1, -1) : `'${part}'`))
    .join(' || ');
  await owner.query(`CREATE TABLE IF NOT EXISTS ${notes} (${cols.map(c => `${c} text NOT NULL`).join(', ')}, id text NOT NULL, body text,
    PRIMARY KEY (${cols.join(', ')}, id))`);
  await owner.query(`ALTER TABLE ${notes} ENABLE ROW LEVEL SECURITY`);
  await owner.query(`GRANT SELECT, INSERT ON ${notes} TO authenticated`);
  await owner.query(`GRANT USAGE ON SCHEMA ${set.schema} TO authenticated`);
  await owner.query(`DROP POLICY IF EXISTS notes_read ON ${notes}`);
  await owner.query(`CREATE POLICY notes_read ON ${notes} FOR SELECT TO authenticated
    USING ((${scopeSql}) = ANY ((SELECT ${set.scopesFunction}('read'))::text[]))`);
  await owner.query(`DROP POLICY IF EXISTS notes_write ON ${notes}`);
  await owner.query(`CREATE POLICY notes_write ON ${notes} FOR INSERT TO authenticated
    WITH CHECK ((${scopeSql}) = ANY ((SELECT ${set.scopesFunction}('edit'))::text[]))`);
  for (const n of [1, 2, 3])
    await owner.query(
      `INSERT INTO ${notes} VALUES (${placeholders(cols.length)}, 'seed', 'seed') ON CONFLICT DO NOTHING`,
      set.keys(n)
    );
  const mismatches = [];
  for (const user of [users.alice, users.bob, users.carol, users.dave]) {
    const grants = await grantsOf(user.id);
    for (const n of [1, 2, 3]) {
      const scope = set.scopeOf(set.keys(n));
      const grant = grants.find(row => row.scope === scope);
      const canEdit = !!grant?.permissions.includes('edit');
      const canRead = !!grant?.permissions.includes('read');
      const wrote =
        (await failure(
          asUser(client, user.id, db =>
            db.query(`INSERT INTO ${notes} VALUES (${placeholders(cols.length)}, $${cols.length + 1}, 'x')`, [
              ...set.keys(n),
              randomUUID()
            ])
          )
        )) === null;
      const visible = await asUser(client, user.id, db =>
        db.query(
          `SELECT count(*)::int AS n FROM ${notes} WHERE ${cols.map((c, i) => `${c} = $${i + 1}`).join(' AND ')}`,
          set.keys(n)
        )
      );
      if (wrote !== canEdit || visible.rows[0].n > 0 !== canRead)
        mismatches.push(`${user.email}@${scope}: edit ${canEdit}/${wrote} read ${canRead}/${visible.rows[0].n}`);
    }
  }
  check(
    set,
    'AC#1 快照与 RLS 实际裁决一致（读与写，四个账号 × 三个分区）',
    mismatches.length === 0,
    mismatches.join('; ')
  );

  // 撤权即时生效：同一个会话里，成员行改完（另一个连接提交）下一条语句就是新结果
  const session = await client.connect();
  try {
    await session.query('BEGIN');
    await session.query('SET LOCAL ROLE authenticated');
    await session.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [users.alice.id]);
    const before = (await session.query(`SELECT ${set.scopesFunction}('edit') AS s`)).rows[0].s;
    await owner.query(
      `UPDATE ${set.members} SET permissions = ARRAY['read'], generation = generation + 1
       WHERE ${cols.map((c, i) => `${c} = $${i + 1}`).join(' AND ')} AND user_id = $${cols.length + 1}`,
      [...set.keys(1), users.alice.id]
    );
    const after = (await session.query(`SELECT ${set.scopesFunction}('edit') AS s`)).rows[0].s;
    await session.query('SAVEPOINT w');
    const denied = await failure(
      session.query(`INSERT INTO ${notes} VALUES (${placeholders(cols.length)}, 'after-revoke', 'x')`, set.keys(1))
    );
    await session.query('ROLLBACK');
    const scope = set.scopeOf(set.keys(1));
    check(
      set,
      'AC#1 撤权即时生效：同一会话下一条语句的快照不再含该作用域的 edit，写入被 RLS 拒绝',
      before.includes(scope) && !after.includes(scope) && denied?.code === '42501',
      `${before} → ${after}`
    );
  } finally {
    session.release();
  }
}

/** AC#2：审计归档。 */
async function auditArchive(set, owner, client, connection) {
  const cols = columns(set);
  const { hot, key, seq, created, projection } = set.audit;
  const archive = set.audit.archive ?? `${hot}_archive`;
  const archiveFunction = set.audit.archiveFunction ?? `${hot.split('.')[0]}.archive_audit`;
  const writer = pool(connection, 'postgres', 1);
  const insertEvents = async (n, count, age) => {
    await owner.query(
      `INSERT INTO ${hot} (${cols.join(', ')}, ${key}, actor_id, action, details, ${created})
       SELECT ${placeholders(cols.length)}, gen_random_uuid()::text, 'actor', 'act', jsonb_build_object('i', g), now() - $${cols.length + 1}::interval - g * interval '1 second'
       FROM generate_series(1, $${cols.length + 2}) g`,
      [...set.keys(n), age, count]
    );
  };
  // 热表只插不删：写入角色只有 INSERT
  const asWriter = async sql => {
    const c = await writer.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL ROLE audit_writer');
      await c.query(sql);
      await c.query('COMMIT');
      return null;
    } catch (error) {
      await c.query('ROLLBACK');
      return error.code;
    } finally {
      c.release();
    }
  };
  const keys1 = set
    .keys(1)
    .map(value => `'${value}'`)
    .join(', ');
  const insertByWriter = await asWriter(
    `INSERT INTO ${hot} (${cols.join(', ')}, ${key}, actor_id, action, details) VALUES (${keys1}, 'w1', 'a', 'x', '{}')`
  );
  const updateByWriter = await asWriter(`UPDATE ${hot} SET action = 'y'`);
  const deleteByWriter = await asWriter(`DELETE FROM ${hot}`);
  const truncateByWriter = await asWriter(`TRUNCATE ${hot}`);
  const clientWrite = await failure(
    asUser(client, users.alice.id, db =>
      db.query(
        `INSERT INTO ${hot} (${cols.join(', ')}, ${key}, actor_id, action, details) VALUES (${keys1}, 'c1', 'a', 'x', '{}')`
      )
    )
  );
  check(
    set,
    'AC#2 热表只插不删：写入角色能插入、不能改写 / 删除 / 清空；登录用户不能写',
    insertByWriter === null &&
      updateByWriter === '42501' &&
      deleteByWriter === '42501' &&
      truncateByWriter === '42501' &&
      clientWrite?.code === '42501',
    `${insertByWriter}/${updateByWriter}/${deleteByWriter}/${truncateByWriter}/${clientWrite?.code}`
  );
  await writer.end();

  await insertEvents(1, 40, '100 days');
  await insertEvents(1, 15, '1 hour');
  await insertEvents(2, 25, '100 days');
  await insertEvents(3, 12, '1 hour');
  const count = async table => Number((await owner.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
  const total = (await count(hot)) + (await count(archive));
  const snapshot = (await owner.query(`SELECT ${key}, ${seq}, ${created}, details FROM ${hot} ORDER BY ${key}`)).rows;
  // 按天数分批：每批 7 行，重复调用直到返回值小于批量
  const batches = [];
  for (let moved = 7; moved === 7;) {
    moved = (await owner.query(`SELECT ${archiveFunction}(interval '30 days', NULL, 7) AS n`)).rows[0].n;
    batches.push(moved);
  }
  const old = Number(
    (await owner.query(`SELECT count(*) AS n FROM ${hot} WHERE ${created} < now() - interval '30 days'`)).rows[0].n
  );
  check(
    set,
    'AC#2 按天数分批移入归档：每批至多 p_batch 行，旧事件全部移走',
    old === 0 && batches.every(n => n <= 7) && batches.length > 1,
    batches.join(',')
  );
  const archived = (await owner.query(`SELECT ${key}, ${seq}, ${created}, details FROM ${archive}`)).rows;
  const original = new Map(snapshot.map(row => [row[key], JSON.stringify(row)]));
  check(
    set,
    'AC#2 归档只是搬家：原序号、时间与内容原样保留',
    archived.length === 65 && archived.every(row => original.get(row[key]) === JSON.stringify(row)),
    `${archived.length} 行`
  );
  // 按保留条数：每个分区热表里只留最新 5 条
  await owner.query(`SELECT ${archiveFunction}(NULL, 5, 1000)`);
  const kept = (
    await owner.query(`SELECT ${cols.join(', ')}, count(*)::int AS n FROM ${hot} GROUP BY ${cols.join(', ')}`)
  ).rows;
  // 分区 2 的事件都早于 30 天、上一步已全部归档；分区 1、3 各留最新 5 条
  check(
    set,
    'AC#2 按保留条数：每个分区热表里只留最新的 p_keep_latest 条',
    kept.length === 2 && kept.every(row => row.n === 5 && row[cols[0]] !== set.keys(2)[0]),
    JSON.stringify(kept)
  );
  const invalid = await failure(owner.query(`SELECT ${archiveFunction}(NULL, NULL)`));
  const negative = await failure(owner.query(`SELECT ${archiveFunction}(interval '-1 day', NULL)`));
  check(set, 'AC#2 策略参数不合法时报错、什么都不移', invalid?.code === '22023' && negative?.code === '22023');
  // 重复与重叠执行：四个连接同时反复归档 2000 条旧事件
  await insertEvents(2, 2000, '200 days');
  const before = (await count(hot)) + (await count(archive));
  const parallel = pool(connection, 'postgres', 4);
  const moves = await Promise.all(
    [0, 1, 2, 3].map(async () => {
      let sum = 0;
      for (let moved = 1; moved > 0;) {
        moved = (await parallel.query(`SELECT ${archiveFunction}(interval '30 days', NULL, 50) AS n`)).rows[0].n;
        sum += moved;
      }
      return sum;
    })
  );
  await parallel.end();
  const after = (await count(hot)) + (await count(archive));
  const distinct = Number(
    (await owner.query(`SELECT count(DISTINCT (${cols.join(', ')}, ${key})) AS n FROM ${archive}`)).rows[0].n
  );
  const again = (await owner.query(`SELECT ${archiveFunction}(interval '30 days', NULL, 50) AS n`)).rows[0].n;
  check(
    set,
    'AC#2 四个连接同时反复归档：总数不变、没有重复事件，重跑移动 0 行',
    after === before &&
      before === total + 2000 &&
      distinct === (await count(archive)) &&
      moves.reduce((a, b) => a + b, 0) === 2000 &&
      again === 0,
    `各连接移动 ${moves.join('+')}`
  );
  // 合并只读投影：成员读得到自己分区的热表与归档事件，读不到别的分区
  await addMember(owner, set, 2, users.zoe, ['read']);
  const visible = await asUser(client, users.zoe.id, db =>
    db.query(`SELECT ${cols.join(', ')}, count(*)::int AS n FROM ${projection} GROUP BY ${cols.join(', ')}`)
  );
  const expectedTwo = Number(
    (
      await owner.query(
        `SELECT (SELECT count(*) FROM ${hot} WHERE ${cols.map((c, i) => `${c} = $${i + 1}`).join(' AND ')})
            + (SELECT count(*) FROM ${archive} WHERE ${cols.map((c, i) => `${c} = $${i + 1}`).join(' AND ')}) AS n`,
        set.keys(2)
      )
    ).rows[0].n
  );
  check(
    set,
    'AC#2 合并只读投影可查归档事件，只含调用者可读的分区',
    visible.rows.length === 1 &&
      visible.rows[0][cols[0]] === set.keys(2)[0] &&
      visible.rows[0].n === expectedTwo &&
      expectedTwo > 2000,
    JSON.stringify(visible.rows)
  );
  // 调用方的筛选不能先于作用域判定求值：分区 1 的热表与归档表各放一条带邮箱的事件，zoe 看不到；以反斜杠结尾的 LIKE 模式只在前缀对上时
  // 报 22025，条件先求值的话，命中与没命中就分得出来
  const secret = `${keys1}, 'actor', 'act', '{"email": "secret@v.example"}'`;
  const eventColumns = `${cols.join(', ')}, actor_id, action, details, ${key}`;
  await owner.query(`INSERT INTO ${hot} (${eventColumns}) VALUES (${secret}, 'secret-hot')`);
  await owner.query(
    `INSERT INTO ${archive} (${eventColumns}, ${created}, ${seq}) VALUES (${secret}, 'secret-cold', now(), 1000000)`
  );
  const probe = (uid, pattern) =>
    asUser(client, uid, db =>
      db.query(`SELECT ${key} FROM ${projection} WHERE details->>'email' LIKE $1 ORDER BY ${key}`, [pattern])
    ).then(
      result => result.rows.map(row => row[key]).join(),
      error => error.code
    );
  const hit = await probe(users.zoe.id, 'secret@v\\');
  const miss = await probe(users.zoe.id, 'secret@x\\');
  const own = await probe(users.alice.id, 'secret@v%');
  check(
    set,
    'AC#2 合并只读投影：看不到的行不能用会报错的筛选条件探测，命中与没命中都是零行；有权限的读者照常筛选',
    hit === '' && miss === '' && own === 'secret-cold,secret-hot',
    `${hit || '零行'}/${miss || '零行'}/${own}`
  );
  const direct = await failure(asUser(client, users.zoe.id, db => db.query(`SELECT count(*) FROM ${archive}`)));
  check(set, 'AC#2 客户端不能直接读归档表', direct?.code === '42501');
  // pg_cron 调度脚本：可安装，重复安装只留一个作业
  const cron = auditArchiveCronSql({
    archiveFunction,
    jobName: `${set.schema}-archive`,
    schedule: '*/10 * * * *',
    olderThan: '90 days',
    keepLatest: 1000,
    batch: 500
  });
  await owner.query(cron);
  await owner.query(cron);
  const jobs = (await owner.query(`SELECT command FROM cron.job WHERE jobname = $1`, [`${set.schema}-archive`])).rows;
  check(
    set,
    'AC#2 pg_cron 调度脚本可安装，重复安装只留一个作业，命令调用归档函数',
    jobs.length === 1 && jobs[0].command === `SELECT ${archiveFunction}(interval '90 days', 1000, 500)`,
    jobs[0]?.command
  );
  const ran = await failure(owner.query(jobs[0]?.command ?? 'SELECT 1/0'));
  check(set, 'AC#2 调度的命令本身可执行', ran === null, ran?.message);
}

/** AC#3：邀请。 */
async function invitations(set, owner, client) {
  const cols = columns(set);
  const fns = {
    preview: set.invitations.functions?.preview ?? 'public.rx_invitation_preview',
    invite: set.invitations.functions?.invite ?? 'public.rx_invitation_invite',
    revoke: set.invitations.functions?.revoke ?? 'public.rx_invitation_revoke',
    accept: set.invitations.functions?.accept ?? 'public.rx_invitation_accept',
    decline: set.invitations.functions?.decline ?? 'public.rx_invitation_decline'
  };
  const n = 3;
  const keys = set.keys(n);
  const token = value => (set.invitations.token === 'hash' ? sha256(value) : value);
  await addMember(owner, set, n, users.bob, ['read', 'edit', 'manage']);
  const now = Date.now();
  const call = (uid, fn, args) =>
    asUser(client, uid, db =>
      db.query(`SELECT ${fn}(${placeholders(cols.length + args.length)}) AS r`, [...keys, ...args])
    ).then(result => result.rows[0].r);
  const invite = (id, email, permissions, version = 0, by = users.bob.id) =>
    call(by, fns.invite, [id, email, permissions, now + 86_400_000, version]);
  const preview = (uid, id, value) => call(uid, fns.preview, [id, token(value)]);
  const accept = (uid, id, value) => call(uid, fns.accept, [id, token(value)]);
  const decline = (uid, id, value) => call(uid, fns.decline, [id, token(value)]);

  const beyond = await failure(invite('too-much', 'x@a.test', ['read', 'merge']));
  check(set, 'AC#3 邀请的权限不能超出邀请人自己的权限', beyond?.message === 'forbidden', beyond?.message);
  const notManager = await failure(invite('nm', 'x@a.test', ['read'], 0, users.alice.id));
  check(set, 'AC#3 只有成员管理者能邀请', notManager?.message === 'forbidden');
  const first = await invite('inv-x', ' X@A.test ', ['read', 'edit']);
  const stored = (await owner.query(`SELECT * FROM ${set.invitations.table} WHERE id = 'inv-x'`)).rows[0];
  const columnNames = (
    await owner.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
      set.invitations.table.split('.')
    )
  ).rows.map(row => row.column_name);
  check(
    set,
    'AC#3 令牌只存摘要：表里是 SHA-256 摘要、没有令牌列，邮箱存小写',
    stored.token_hash === sha256(first.token) &&
      !columnNames.includes('token') &&
      stored.email === 'x@a.test' &&
      first.token.length >= 32,
    columnNames.join(',')
  );
  const joinable = await preview(users.xavier.id, 'inv-x', first.token);
  check(
    set,
    'AC#3 预览：受邀人看到名称、邀请人、权限与有效期',
    joinable?.status === 'joinable' &&
      joinable[set.invitations.titleKey] === `团队 ${n}` &&
      joinable.inviter === users.bob.email &&
      joinable.permissions.join() === 'read,edit',
    JSON.stringify(joinable)
  );
  check(
    set,
    'AC#3 预览：别的账号、错误令牌一律返回空',
    (await preview(users.yvonne.id, 'inv-x', first.token)) === null &&
      (await preview(users.xavier.id, 'inv-x', 'wrong')) === null
  );
  const wrongUser = await failure(accept(users.yvonne.id, 'inv-x', first.token));
  await owner.query(`UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1`, [users.xavier.id]);
  const unverified = await failure(accept(users.xavier.id, 'inv-x', first.token));
  await owner.query(`UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1`, [users.xavier.id]);
  const untouched = (await owner.query(`SELECT state FROM ${set.invitations.table} WHERE id = 'inv-x'`)).rows[0].state;
  check(
    set,
    'AC#3 邮箱不一致或未验证：拒绝且不消耗邀请',
    wrongUser?.message === 'forbidden' && unverified?.message === 'forbidden' && untouched === 'pending',
    `${wrongUser?.message}/${unverified?.message}/${untouched}`
  );
  const accepted = await accept(users.xavier.id, 'inv-x', first.token);
  const member = (
    await owner.query(`SELECT permissions, active, generation FROM ${set.members} WHERE user_id = $1`, [
      users.xavier.id
    ])
  ).rows;
  const replay = await accept(users.xavier.id, 'inv-x', first.token);
  check(
    set,
    'AC#3 已验证的目标邮箱接受后成为成员，重复接受返回原结果',
    member.length === 1 &&
      member[0].active &&
      member[0].permissions.join() === 'read,edit' &&
      JSON.stringify(replay) === JSON.stringify(accepted) &&
      accepted.userId === users.xavier.id,
    JSON.stringify(accepted)
  );
  const reuse = await failure(accept(users.yvonne.id, 'inv-x', first.token));
  check(set, 'AC#3 用过的邀请别人再用被拒', reuse !== null);
  // 原子消费：同一份邀请五个并发接受，只入会一次
  const zoeInvite = await invite('inv-z', users.zoe.email, ['read']);
  const results = await Promise.all([0, 1, 2, 3, 4].map(() => failure(accept(users.zoe.id, 'inv-z', zoeInvite.token))));
  const zoeRows = (
    await owner.query(
      `SELECT generation FROM ${set.members} WHERE ${cols.map((c, i) => `${c} = $${i + 1}`).join(' AND ')} AND user_id = $${cols.length + 1}`,
      [...keys, users.zoe.id]
    )
  ).rows;
  check(
    set,
    'AC#3 原子消费：并发接受都返回同一结果，只入会一次',
    results.every(result => result === null) && zoeRows.length === 1 && zoeRows[0].generation === 1
  );
  // 重发：换令牌，旧链接失效
  const original = await invite('inv-y', users.yvonne.email, ['read']);
  const stale = await failure(invite('inv-y', users.yvonne.email, ['read'], 0));
  const resent = await invite('inv-y', users.yvonne.email, ['read'], 1);
  const oldLink = await failure(accept(users.yvonne.id, 'inv-y', original.token));
  const newLink = await accept(users.yvonne.id, 'inv-y', resent.token);
  check(
    set,
    'AC#3 重发：带过期版本号被拒；重发后旧链接被拒，新链接可用',
    stale?.message === 'conflict' &&
      resent.version === 2 &&
      oldLink?.message === 'forbidden' &&
      newLink.userId === users.yvonne.id,
    `${stale?.message}/${oldLink?.message}`
  );
  // 撤回：预览与接受都给 voided；预期版本为 NULL 时以 invalid 拒绝、点名参数（不悄悄跳过版本的比较交换）
  await addMember(owner, set, n, users.alice, ['read'], false);
  const revokeMe = await invite('inv-a', users.alice.email, ['read']);
  const nullRevoke = await failure(call(users.bob.id, fns.revoke, ['inv-a', null]));
  const nullInvite = await failure(invite('inv-a', users.alice.email, ['read'], null));
  check(
    set,
    'AC#3 撤回与重发的预期版本为 NULL：以 invalid（22023）拒绝，细节点名 p_expected_version，邀请不变',
    [nullRevoke, nullInvite].every(
      result =>
        result?.message === 'invalid' &&
        result.code === '22023' &&
        result.detail === 'p_expected_version must not be null'
    ),
    `${nullRevoke?.message}/${nullRevoke?.detail} ${nullInvite?.message}/${nullInvite?.detail}`
  );
  await call(users.bob.id, fns.revoke, ['inv-a', 1]);
  const revokedPreview = await preview(users.alice.id, 'inv-a', revokeMe.token);
  const revokedAccept = await failure(accept(users.alice.id, 'inv-a', revokeMe.token));
  check(
    set,
    'AC#3 撤回：预览为 voided，接受被拒',
    revokedPreview?.status === 'voided' && revokedAccept?.message === 'voided'
  );
  // 拒绝：预览与接受都给 declined，再拒绝一次返回原结果
  const declineMe = await invite('inv-d', users.dave.email, ['read']);
  const declined = await decline(users.dave.id, 'inv-d', declineMe.token);
  const declinedAgain = await decline(users.dave.id, 'inv-d', declineMe.token);
  const declinedPreview = await preview(users.dave.id, 'inv-d', declineMe.token);
  const declinedAccept = await failure(accept(users.dave.id, 'inv-d', declineMe.token));
  check(
    set,
    'AC#3 拒绝：预览为 declined，接受被拒，再拒绝一次返回原结果',
    declinedPreview?.status === 'declined' &&
      declinedAccept?.message === 'declined' &&
      JSON.stringify(declined) === JSON.stringify(declinedAgain)
  );
  // 过期与邀请人失权
  const expireMe = await invite('inv-e', users.carol.email, ['read']);
  await owner.query(`UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1`, [users.carol.id]);
  await owner.query(`UPDATE ${set.invitations.table} SET expires_at = 1 WHERE id = 'inv-e'`);
  const expiredPreview = await preview(users.carol.id, 'inv-e', expireMe.token);
  const expiredAccept = await failure(accept(users.carol.id, 'inv-e', expireMe.token));
  await owner.query(`UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1`, [users.carol.id]);
  const unaInvite = await invite('inv-u', users.una.email, ['read', 'edit']);
  await owner.query(`UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1`, [users.una.id]);
  await addMember(owner, set, n, users.bob, ['read', 'manage']);
  const lostPreview = await preview(users.una.id, 'inv-u', unaInvite.token);
  const lostAccept = await failure(accept(users.una.id, 'inv-u', unaInvite.token));
  await owner.query(`UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1`, [users.una.id]);
  check(
    set,
    'AC#3 过期给 expired；邀请人失去邀请里的权限后给 voided（不透露原因）',
    expiredPreview?.status === 'expired' &&
      expiredAccept?.message === 'expired' &&
      lostPreview?.status === 'voided' &&
      lostAccept?.message === 'voided',
    `${expiredPreview?.status}/${lostPreview?.status}`
  );
  const { rows: privileges } = await owner.query(
    `SELECT has_function_privilege('anon', $1, 'EXECUTE') AS anon, has_function_privilege('authenticated', $1, 'EXECUTE') AS authenticated`,
    [`${fns.accept}(${cols.map(() => 'text').join(', ')}, text, text)`]
  );
  check(set, 'AC#3 命令只授给 authenticated', !privileges[0].anon && privileges[0].authenticated);
}

/** AC#4：配额。 */
async function quota(set, owner, connection) {
  const cols = columns(set);
  const [first, second] = set.quota.metrics;
  const keys = set.keys(1);
  const where = cols.map((c, i) => `${c} = $${i + 1}`).join(' AND ');
  await owner.query(
    `INSERT INTO ${set.quota.limits} (${cols.join(', ')}) VALUES (${placeholders(cols.length)}) ON CONFLICT DO NOTHING`,
    keys
  );
  await owner.query(
    `INSERT INTO ${set.quota.usage} (${cols.join(', ')}) VALUES (${placeholders(cols.length)}) ON CONFLICT DO NOTHING`,
    keys
  );
  await owner.query(`UPDATE ${set.quota.limits} SET ${first.limit} = 1000 WHERE ${where}`, keys);
  const service = pool(connection, 'postgres', 20);
  const charge = async (amount, rows = 0, defaults = [null, null]) => {
    const c = await service.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL ROLE quota_service');
      const { rows: result } = await c.query(`SELECT ${set.quota.meter}(${placeholders(cols.length + 4)}) AS ok`, [
        ...keys,
        amount,
        rows,
        ...defaults
      ]);
      await c.query('COMMIT');
      return result[0].ok;
    } finally {
      c.release();
    }
  };
  const usage = async () =>
    (
      await owner.query(
        `SELECT ${first.usage}::int AS a, ${second.usage}::int AS b FROM ${set.quota.usage} WHERE ${where}`,
        keys
      )
    ).rows[0];
  const sequence = [await charge(400), await charge(400), await charge(400)];
  check(
    set,
    'AC#4 用量与限额计量生效：第三次超出限额被拒，用量停在 800',
    sequence.join() === 'true,true,false' && (await usage()).a === 800,
    sequence.join()
  );
  const released = await charge(-300);
  check(set, 'AC#4 归还（负数）不受限额约束', released && (await usage()).a === 500);
  const byDefault = [await charge(0, 3, [null, 5]), await charge(0, 3, [null, 5])];
  check(
    set,
    'AC#4 没有覆盖值时取部署级默认值',
    byDefault.join() === 'true,false' && (await usage()).b === 3,
    byDefault.join()
  );
  await owner.query(`UPDATE ${set.quota.usage} SET ${first.usage} = 0 WHERE ${where}`, keys);
  const outcomes = await Promise.all(Array.from({ length: 60 }, () => charge(100)));
  const granted = outcomes.filter(Boolean).length;
  check(
    set,
    'AC#4 60 个并发计量：恰好 10 个成功，用量恰好等于限额，不可超额',
    granted === 10 && (await usage()).a === 1000,
    `${granted} 个成功`
  );
  await service.end();
  const denied = await failure(
    owner.query(
      `SET ROLE authenticated; SELECT ${set.quota.meter}(${keys.map(k => `'${k}'`).join(', ')}, 1, 1); RESET ROLE`
    )
  );
  await owner.query('RESET ROLE');
  check(set, 'AC#4 登录用户不能直接调用计量函数', denied?.code === '42501');
  const memberColumn = (
    await owner.query(
      `SELECT column_default FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = $3`,
      [...set.members.split('.'), first.member]
    )
  ).rows[0];
  check(set, 'AC#4 成员份额列存在，从 0 起计', memberColumn?.column_default === '0');
}

/** 成员命令（US-239）：授予不超出授予者、不能调整权限更多的成员、代次、有效成员必须有 read、至少留一名 manage、列成员与退出。 */
async function memberCommands(set, owner, client) {
  const cols = columns(set);
  const fns = {
    list: set.memberCommands.functions?.list ?? 'public.rx_member_list',
    setPermissions: set.memberCommands.functions?.setPermissions ?? 'public.rx_member_set_permissions',
    leave: set.memberCommands.functions?.leave ?? 'public.rx_member_leave'
  };
  const call = (uid, n, fn, args, select = `${fn}(${placeholders(cols.length + args.length)}) AS r`) =>
    asUser(client, uid, db => db.query(`SELECT ${select}`, [...set.keys(n), ...args])).then(result => result.rows);
  const where = `${cols.map((c, i) => `${c} = $${i + 1}`).join(' AND ')} AND user_id = $${cols.length + 1}`;
  const memberRow = async (n, user) =>
    (
      await owner.query(`SELECT permissions, generation, active FROM ${set.members} WHERE ${where}`, [
        ...set.keys(n),
        user.id
      ])
    ).rows[0];
  const setPermissions = async (n, by, user, permissions, generation) => {
    const expected = generation ?? (await memberRow(n, user)).generation;
    return call(by.id, n, fns.setPermissions, [user.id, permissions, expected]).then(rows => rows[0].r);
  };
  const leave = (n, user) => call(user.id, n, fns.leave, []).then(rows => rows[0].r);
  const list = (n, user) =>
    call(user.id, n, fns.list, [], `* FROM ${fns.list}(${placeholders(cols.length)})`).then(rows =>
      rows.map(row => row.user_id)
    );

  // 分区 4：bob 有 read + manage（没有 edit），alice 六项俱全，dave 只有 read，carol 邮箱未验证但有 read + manage
  const n = 4;
  await addMember(owner, set, n, users.bob, ['read', 'manage']);
  await addMember(owner, set, n, users.alice, ['read', 'edit', 'comment', 'review', 'merge', 'manage']);
  await addMember(owner, set, n, users.dave, ['read']);
  await addMember(owner, set, n, users.carol, ['read', 'manage']);
  await addMember(owner, set, n, users.zoe, ['read']);
  const beyond = await failure(setPermissions(n, users.bob, users.dave, ['read', 'edit']));
  check(set, '成员命令：授予不能超出授予者自己的权限', beyond?.message === 'forbidden', beyond?.message);
  const above = await failure(setPermissions(n, users.bob, users.alice, ['read']));
  check(set, '成员命令：不能调整权限比自己多的成员', above?.message === 'forbidden', above?.message);
  const before = await memberRow(n, users.dave);
  const granted = await setPermissions(n, users.alice, users.dave, ['edit', 'read']);
  const after = await memberRow(n, users.dave);
  check(
    set,
    '成员命令：持有该权限的管理员可以授予，权限按词表排序存下，代次加一，结果带改动前的权限',
    granted.generation === before.generation + 1 &&
      after.permissions.join() === 'read,edit' &&
      granted.previousPermissions.join() === 'read' &&
      granted.userId === users.dave.id,
    JSON.stringify(granted)
  );
  const stale = await failure(setPermissions(n, users.alice, users.dave, ['read'], before.generation));
  check(set, '成员命令：带过期代次报 conflict（P0001）', stale?.message === 'conflict' && stale?.code === 'P0001');
  const nullGeneration = await failure(call(users.alice.id, n, fns.setPermissions, [users.dave.id, ['read'], null]));
  const untouched = await memberRow(n, users.dave);
  check(
    set,
    '成员命令：预期代次为 NULL 时以 invalid（22023）拒绝，细节点名 p_expected_generation，权限与代次不变',
    nullGeneration?.message === 'invalid' &&
      nullGeneration.code === '22023' &&
      nullGeneration.detail === 'p_expected_generation must not be null' &&
      untouched.generation === after.generation &&
      untouched.permissions.join() === after.permissions.join(),
    `${nullGeneration?.message}/${nullGeneration?.detail}`
  );
  const noRead = await failure(setPermissions(n, users.alice, users.dave, ['edit']));
  const unknown = await failure(setPermissions(n, users.alice, users.dave, ['read', 'owner']));
  check(
    set,
    '成员命令：有效成员必须有 read，词表以外的权限被拒',
    noRead?.message === 'invalid' && unknown?.message === 'invalid'
  );
  const unverified = await failure(setPermissions(n, users.carol, users.zoe, ['read', 'manage']));
  check(
    set,
    set.memberCommands.verifiedEmail ?
      '成员命令：邮箱未验证的管理员不能改权限'
    : '成员命令：不核邮箱时邮箱未验证的管理员也能改权限',
    set.memberCommands.verifiedEmail ? unverified?.message === 'forbidden' : unverified === null,
    unverified?.message
  );
  const members = await list(n, users.dave);
  check(
    set,
    '成员命令：分区的可读成员按加入顺序列出全部有效成员，非成员得到空结果',
    members.join() === [users.bob, users.alice, users.dave, users.carol, users.zoe].map(user => user.id).join() &&
      (await list(n, users.yvonne)).length === 0,
    `${members.length}`
  );

  // 分区 5：bob 是唯一的管理员
  const last = 5;
  await addMember(owner, set, last, users.bob, ['read', 'manage']);
  await addMember(owner, set, last, users.dave, ['read']);
  const demote = await failure(setPermissions(last, users.bob, users.bob, ['read']));
  const remove = await failure(setPermissions(last, users.bob, users.bob, []));
  const quit = await failure(leave(last, users.bob));
  check(
    set,
    '成员命令：撤掉最后一名 manage、移出他、他自己退出都报 state，成员行不变',
    [demote, remove, quit].every(error => error?.message === 'state') &&
      (await memberRow(last, users.bob)).permissions.join() === 'read,manage'
  );
  const left = await leave(last, users.dave);
  const gone = await memberRow(last, users.dave);
  const again = await failure(leave(last, users.dave));
  check(
    set,
    '成员命令：成员退出即停用、清空权限、代次加一，再退出报 forbidden；列成员不再含他',
    left.userId === users.dave.id &&
      !gone.active &&
      gone.permissions.length === 0 &&
      again?.message === 'forbidden' &&
      !(await list(last, users.bob)).includes(users.dave.id),
    JSON.stringify(gone)
  );
  await setPermissions(last, users.bob, users.dave, ['read']);
  await setPermissions(last, users.bob, users.dave, []);
  const removed = await memberRow(last, users.dave);
  check(
    set,
    '成员命令：管理员能把停用的成员重新加回，权限给空即移出',
    !removed.active && removed.permissions.length === 0 && removed.generation === gone.generation + 2
  );
  const { rows: privileges } = await owner.query(
    `SELECT has_function_privilege('authenticated', $1, 'EXECUTE') AS authenticated,
            has_function_privilege('anon', $1, 'EXECUTE') AS anon, has_function_privilege('public', $1, 'EXECUTE') AS public`,
    [`${fns.setPermissions}(${cols.map(() => 'text').join(', ')}, text, text[], integer)`]
  );
  check(
    set,
    '成员命令：authenticated 执行，anon 与 PUBLIC 没有执行权',
    privileges[0].authenticated && !privileges[0].anon && !privileges[0].public
  );
}

async function runSet(set, index) {
  const name = `aiao-sql-${randomUUID().slice(0, 8)}-${index}`;
  try {
    const connection = await startDatabase(name);
    const admin = new pg.Client({ ...connection, user: 'supabase_admin' });
    await admin.connect();
    await prelude(admin);
    await registerUsers(admin);
    await admin.query('GRANT USAGE ON SCHEMA auth TO postgres');
    await admin.query('GRANT UPDATE (email_confirmed_at) ON auth.users TO postgres');
    await admin.end();
    const owner = new pg.Client({ ...connection, user: 'postgres' });
    await owner.connect();
    await install(owner, set);
    const client = pool(connection, 'postgres', 8);
    try {
      await callerGrants(set, owner, client);
      await auditArchive(set, owner, client, connection);
      await invitations(set, owner, client);
      await quota(set, owner, connection);
      await memberCommands(set, owner, client);
    } finally {
      await client.end();
      await owner.end();
    }
  } catch (error) {
    check(set, `用例执行出错：${error.message}`, false);
  } finally {
    await docker('rm', '-f', '-v', name).catch(() => undefined);
  }
}

await Promise.all(parameterSets.map(runSet));
const failed = checks.filter(item => !item.pass);
console.info(`${checks.length - failed.length}/${checks.length} checks passed`);
if (failed.length) process.exit(1);
