import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  allowedRestoreFailure,
  backupHasData,
  backupScript,
  classifyRestoreErrors,
  compareDigests,
  digestCoversScope,
  digestScope,
  digestScript,
  parseBackupDrillArgs,
  parseDigestOutput,
  parseRestoreLog,
  restoreCommand,
  restoreDatabaseScripts,
  restoreErrorsAllowed,
  sequenceDigestSql,
  sessionSettings,
  tableDigestSql,
  tocEntryCount,
  truncate
} from './lib/digest.mjs';

/**
 * 整库备份与恢复演练（ADMIN-US-270 AC#11）的纯逻辑：演练本身只在 CI 的全新预演栈上跑，这里把摘要脚本、输出解析、
 * pg_restore 日志的允许清单与演练结论逐项钉住。
 */
const options = {
  dumpFile: '/tmp/admin-backup-drill-20261213T130000.dump',
  database: 'postgres',
  user: 'supabase_admin'
};
/** 脚本里某一行的行号（找不到时报错，免得 indexOf 的 -1 让顺序断言误过）。 */
const lineOf = (script, predicate) => {
  const index = script.split('\n').findIndex(predicate);
  assert.notEqual(index, -1, '脚本里缺少要找的那一行');
  return index;
};

describe('摘要 SQL', () => {
  it('逐表摘要覆盖三个 schema（含团队 SQL 的 rx_team，ADMIN-US-290）与 Auth 的两张表，只算父表与非扩展的表，整行文本按 "C" 排序后取 md5，用 \\gexec 逐表执行', () => {
    const sql = tableDigestSql();
    assert.match(sql, /n\.nspname IN \('public', 'admin_private', 'rx_team'\)/);
    assert.match(sql, /IN \('auth\.users', 'auth\.identities'\)/);
    assert.match(sql, /c\.relkind IN \('r', 'p'\) AND NOT c\.relispartition/);
    assert.match(sql, /d\.deptype = 'e'/);
    assert.match(sql, /ORDER BY ROW\(r\.\*\)::text COLLATE "C"/);
    assert.match(sql, /pg_catalog\.count\(\*\)/);
    assert.match(sql, /FROM %I\.%I AS r/);
    assert.equal(sql.split('\n').at(-1), '\\gexec');
  });
  it('范围里的名字按 SQL 字面量引用；额外的表必须写成 <schema>.<表>，schema 不能为空', () => {
    assert.match(tableDigestSql({ schemas: ["o'brien"], tables: [] }), /IN \('o''brien'\)\)/);
    assert.doesNotMatch(tableDigestSql({ schemas: ['public'], tables: [] }), / OR n\.nspname/);
    assert.throws(() => tableDigestSql({ schemas: ['public'], tables: ['users'] }), /<schema>\.<表>/);
    assert.throws(() => tableDigestSql({ schemas: ['public'], tables: ["auth.users') OR (true"] }), /<schema>\.<表>/);
    assert.throws(() => sequenceDigestSql({ schemas: [], tables: [] }), /至少要有一个 schema/);
  });
  it('序列取三个 schema 里非扩展序列的当前值（转成文本，大数不丢精度）', () => {
    const sql = sequenceDigestSql();
    assert.match(sql, /c\.relkind = 'S' AND n\.nspname IN \('public', 'admin_private', 'rx_team'\)/);
    assert.match(sql, /pg_sequence_last_value\(c\.oid\)::text/);
    assert.match(sql, /d\.deptype = 'e'/);
  });
  it('会话设置固定了影响行文本输出的每一项，并关掉导出期间会断开空闲事务的超时', () => {
    for (const setting of [
      'TIME ZONE',
      'datestyle',
      'intervalstyle',
      'extra_float_digits',
      'bytea_output',
      'search_path',
      'statement_timeout',
      'idle_in_transaction_session_timeout'
    ])
      assert.ok(
        sessionSettings.some(line => line.startsWith(`SET LOCAL ${setting}`)),
        `缺少 ${setting}`
      );
  });
  it('恢复库的摘要脚本：可重复读的只读事务里固定设置、逐表摘要、序列，不导出也不调 pg_dump', () => {
    const script = digestScript();
    assert.ok(script.startsWith('\\set ON_ERROR_STOP on\nBEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;'));
    assert.ok(script.includes(tableDigestSql()) && script.includes(sequenceDigestSql()));
    assert.ok(script.trimEnd().endsWith('COMMIT;'));
    assert.doesNotMatch(script, /pg_dump|pg_export_snapshot/);
  });
});

describe('备份脚本', () => {
  it('先在只读事务里导出快照并交给 pg_dump，导出失败就抛错，之后才在同一事务里算摘要', () => {
    const script = backupScript(options);
    const begin = lineOf(script, line => line === 'BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;');
    const exported = lineOf(script, line => line.includes('pg_export_snapshot() AS snapshot \\gset'));
    const env = lineOf(script, line => line === '\\setenv ADMIN_BACKUP_SNAPSHOT :snapshot');
    const dump = lineOf(script, line => line.startsWith('\\! pg_dump '));
    const guard = lineOf(script, line => line === '\\if :SHELL_ERROR');
    const raise = lineOf(script, line => line.includes('RAISE EXCEPTION'));
    const digest = lineOf(script, line => line === 'SELECT pg_catalog.format(');
    const commit = lineOf(script, line => line === 'COMMIT;');
    assert.ok(begin < exported && exported < env && env < dump && dump < guard && guard < raise && raise < digest);
    assert.ok(digest < commit);
    assert.equal(
      guard + 3,
      lineOf(script, line => line === '\\endif')
    );
    assert.equal(
      script.split('\n')[dump],
      '\\! pg_dump -U supabase_admin -d postgres --format=custom --snapshot="$ADMIN_BACKUP_SNAPSHOT" --file=/tmp/admin-backup-drill-20261213T130000.dump'
    );
    for (const name of ['dumpStarted', 'dumpFinished', 'digestFinished']) assert.ok(script.includes(`'${name}'`));
    assert.ok(script.startsWith('\\set ON_ERROR_STOP on'));
  });
  it('备份文件、库名与角色名会原样进 shell：不合规的一律拒绝', () => {
    for (const dumpFile of [
      '/var/backup.dump',
      '/tmp/a b.dump',
      '/tmp/x.dump; rm -rf /',
      '/tmp/../etc/x.dump',
      '/tmp/x.sql'
    ])
      assert.throws(() => backupScript({ ...options, dumpFile }), /备份文件/);
    assert.throws(() => backupScript({ ...options, database: 'postgres; drop' }), /标识符/);
    assert.throws(() => backupScript({ ...options, user: 'Supabase' }), /标识符/);
    assert.throws(() => restoreCommand({ ...options, dumpFile: '/tmp/$(id).dump' }), /备份文件/);
  });
  it('恢复命令：不带 --no-owner、不带 --exit-on-error，标准错误并进输出，最后打印退出码标记', () => {
    assert.equal(
      restoreCommand({ ...options, database: 'admin_restore_drill' }),
      `pg_restore -U supabase_admin -d admin_restore_drill /tmp/admin-backup-drill-20261213T130000.dump 2>&1; printf 'pg_restore-exit: %s\\n' "$?"`
    );
  });
  it('恢复库从 template0 建、先删掉上次中断留下的同名库；删库后核对它已不在；不能拿 postgres 或模板库当恢复库', () => {
    const scripts = restoreDatabaseScripts('admin_restore_drill');
    assert.match(
      scripts.create,
      /DROP DATABASE IF EXISTS admin_restore_drill WITH \(FORCE\);\nCREATE DATABASE admin_restore_drill TEMPLATE template0;/
    );
    assert.match(scripts.drop, /DROP DATABASE IF EXISTS admin_restore_drill WITH \(FORCE\);/);
    assert.match(
      scripts.drop,
      /SELECT NOT EXISTS \(SELECT 1 FROM pg_catalog\.pg_database WHERE datname = 'admin_restore_drill'\);/
    );
    for (const name of ['postgres', 'template0', 'template1', 'Admin', 'a;b'])
      assert.throws(() => restoreDatabaseScripts(name));
  });
});

describe('摘要输出的解析与比对', () => {
  const output = [
    '{"part" : "snapshot", "id" : "00000003-0000001B-1"}',
    '{"part" : "mark", "name" : "dumpStarted", "at" : 1765630800.25}',
    '{"part" : "mark", "name" : "dumpFinished", "at" : 1765630803.5}',
    '{"part" : "table", "name" : "admin_private.teams", "rows" : 2, "md5" : "aaa"}',
    '{"part" : "table", "name" : "public.shared_records", "rows" : 0, "md5" : null}',
    '{"part" : "table", "name" : "auth.users", "rows" : 3, "md5" : "bbb"}',
    '{"part" : "sequence", "name" : "public.rx_change_id_seq", "lastValue" : "9007199254740993"}',
    '{"part" : "sequence", "name" : "public.unused_seq", "lastValue" : null}',
    ''
  ].join('\n');
  it('按部分归类：快照、时间点、逐表摘要（空表的 md5 为 null）、序列值（文本，不丢精度）', () => {
    const parsed = parseDigestOutput(output);
    assert.equal(parsed.snapshot, '00000003-0000001B-1');
    assert.deepEqual(parsed.marks, { dumpStarted: 1765630800.25, dumpFinished: 1765630803.5 });
    assert.deepEqual(parsed.tables['public.shared_records'], { rows: 0, md5: null });
    assert.deepEqual(Object.keys(parsed.tables), ['admin_private.teams', 'public.shared_records', 'auth.users']);
    assert.deepEqual(parsed.sequences, { 'public.rx_change_id_seq': '9007199254740993', 'public.unused_seq': null });
  });
  it('认不出的行与未知的部分都报错：少解析一行就可能漏比一张表', () => {
    assert.throws(() => parseDigestOutput(`${output}\nBEGIN`), /认不出的一行/);
    assert.throws(() => parseDigestOutput('{"part" : "other"}'), /未知的部分/);
  });
  it('两边一致时每张表都 restoredMatchesBackup', () => {
    const tables = parseDigestOutput(output).tables;
    const result = compareDigests(tables, structuredClone(tables));
    assert.equal(result.matches, true);
    assert.deepEqual(result.mismatched, []);
    assert.deepEqual(result.entries['auth.users'], {
      backup: { rows: 3, md5: 'bbb' },
      restored: { rows: 3, md5: 'bbb' },
      restoredMatchesBackup: true
    });
  });
  it('行数或摘要不同、恢复库缺表或多出表，都逐项列为不一致', () => {
    const backup = { 'a.x': { rows: 1, md5: 'm' }, 'a.y': { rows: 1, md5: 'n' }, 'a.z': { rows: 0, md5: null } };
    const restored = {
      'a.x': { rows: 1, md5: 'other' },
      'a.y': { rows: 2, md5: 'n' },
      'a.extra': { rows: 0, md5: null }
    };
    const result = compareDigests(backup, restored);
    assert.equal(result.matches, false);
    assert.deepEqual(result.mismatched, ['a.extra', 'a.x', 'a.y', 'a.z']);
    assert.deepEqual(result.entries['a.z'], {
      backup: { rows: 0, md5: null },
      restored: null,
      restoredMatchesBackup: false
    });
    assert.deepEqual(result.entries['a.extra'].backup, null);
  });
  it('序列值同样逐项比对：null 与 null 一致，null 与有值不一致', () => {
    assert.equal(compareDigests({ 's.a': null }, { 's.a': null }).matches, true);
    assert.deepEqual(compareDigests({ 's.a': '5' }, { 's.a': null }).mismatched, ['s.a']);
    assert.equal(compareDigests({}, {}).matches, true);
  });
  it('摘要要覆盖每个 schema 与每张额外的表，备份里要有数据与 Auth 用户', () => {
    const tables = parseDigestOutput(output).tables;
    assert.equal(digestCoversScope(tables), false, '缺 auth.identities');
    // ADMIN-US-290 阶段 A：团队 SQL 的 rx_team 模式（团队与成员的镜像）同在比对范围里
    const team = { 'rx_team.members': { rows: 2, md5: 'd' } };
    assert.equal(digestCoversScope({ ...tables, 'auth.identities': { rows: 3, md5: 'c' } }), false, '缺 rx_team');
    assert.equal(digestCoversScope({ ...tables, ...team, 'auth.identities': { rows: 3, md5: 'c' } }), true);
    assert.equal(
      digestCoversScope({ 'public.a': {}, 'auth.users': {}, 'auth.identities': {} }),
      false,
      '缺 admin_private'
    );
    assert.deepEqual(digestScope.schemas, ['public', 'admin_private', 'rx_team']);
    assert.equal(backupHasData(tables), true);
    assert.equal(backupHasData({ ...tables, 'auth.users': { rows: 0, md5: null } }), false);
    assert.equal(backupHasData({ 'public.a': { rows: 0, md5: null } }), false);
  });
});

/** PostgreSQL 17 的 pg_restore 在恢复库里建不了 pg_cron 时的日志（目录项编号与对象按 Supabase 的库示意）。 */
const cronLog = [
  'pg_restore: while PROCESSING TOC:',
  'pg_restore: from TOC entry 6; 3079 16420 EXTENSION pg_cron (no owner)',
  'pg_restore: error: could not execute query: ERROR:  can only create extension in database postgres',
  'DETAIL:  Jobs must be scheduled from the database configured in cron.database_name, since the pg_cron background worker reads job descriptions from this database.',
  "HINT:  Add cron.database_name = 'admin_restore_drill' in postgresql.conf to use the current database.",
  'CONTEXT:  PL/pgSQL function inline_code_block line 4 at RAISE',
  'Command was: CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;',
  '',
  '',
  'pg_restore: from TOC entry 5120; 0 0 COMMENT EXTENSION pg_cron ',
  'pg_restore: error: could not execute query: ERROR:  extension "pg_cron" does not exist',
  "Command was: COMMENT ON EXTENSION pg_cron IS 'Job scheduler for PostgreSQL';",
  '',
  'pg_restore: from TOC entry 5300; 0 16432 TABLE DATA job supabase_admin',
  'pg_restore: error: could not execute query: ERROR:  relation "cron.job" does not exist',
  'Command was: COPY cron.job (jobid, schedule, command, nodename, nodeport, database, username, active, jobname) FROM stdin;',
  'pg_restore: from TOC entry 5400; 0 0 ACL SCHEMA cron supabase_admin',
  'pg_restore: error: could not execute query: ERROR:  schema "cron" does not exist',
  'Command was: GRANT USAGE ON SCHEMA cron TO postgres WITH GRANT OPTION;',
  'pg_restore: from TOC entry 5401; 0 0 ACL FUNCTION alter_job(job_id bigint, schedule text) supabase_admin',
  'pg_restore: error: could not execute query: ERROR:  function cron.alter_job(bigint, text) does not exist',
  'Command was: GRANT ALL ON FUNCTION cron.alter_job(job_id bigint, schedule text) TO postgres WITH GRANT OPTION;',
  'pg_restore: from TOC entry 5402; 0 0 SEQUENCE SET jobid_seq supabase_admin',
  'pg_restore: error: could not execute query: ERROR:  relation "cron.jobid_seq" does not exist',
  "LINE 1: SELECT pg_catalog.setval('cron.jobid_seq', 1, false);",
  '                                 ^',
  "Command was: SELECT pg_catalog.setval('cron.jobid_seq', 1, false);",
  '',
  'pg_restore: warning: errors ignored on restore: 6',
  'pg_restore-exit: 1',
  ''
].join('\n');

describe('pg_restore 日志', () => {
  it('每个 error 是一个错误：目录项取前面最近的 from TOC entry，说明行与（可能多行的）命令归到它名下', () => {
    const parsed = parseRestoreLog(cronLog);
    assert.equal(parsed.exitCode, 1);
    assert.equal(parsed.ignoredReported, 6);
    assert.equal(parsed.errors.length, 6);
    assert.deepEqual(parsed.warnings, []);
    assert.deepEqual(parsed.unparsed, []);
    assert.deepEqual(parsed.errors[0], {
      entry: '6; EXTENSION pg_cron (no owner)',
      message: 'could not execute query: ERROR:  can only create extension in database postgres',
      details: [
        'DETAIL:  Jobs must be scheduled from the database configured in cron.database_name, since the pg_cron background worker reads job descriptions from this database.',
        "HINT:  Add cron.database_name = 'admin_restore_drill' in postgresql.conf to use the current database.",
        'CONTEXT:  PL/pgSQL function inline_code_block line 4 at RAISE'
      ],
      command: 'CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;'
    });
    assert.equal(parsed.errors[1].entry, '5120; COMMENT EXTENSION pg_cron');
    assert.equal(parsed.errors[2].entry, '5300; TABLE DATA job supabase_admin');
    assert.equal(parsed.errors[5].details.length, 2);
  });
  it('同一目录项下的第二个错误沿用它；多行命令保留全部；没有目录项的错误（如连不上库）entry 为 null', () => {
    const parsed = parseRestoreLog(
      [
        'pg_restore: error: connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: FATAL:  database "admin_restore_drill" does not exist',
        'pg_restore: from TOC entry 900; 1255 17000 FUNCTION f() postgres',
        'pg_restore: error: could not execute query: ERROR:  first',
        'Command was: CREATE FUNCTION public.f() RETURNS int',
        '    LANGUAGE sql',
        '    AS $$ SELECT 1 $$;',
        '',
        'pg_restore: error: could not execute query: ERROR:  second',
        'Command was: ALTER FUNCTION public.f() OWNER TO postgres;',
        'pg_restore-exit: 1'
      ].join('\n')
    );
    assert.equal(parsed.errors[0].entry, null);
    assert.equal(
      parsed.errors[1].command,
      'CREATE FUNCTION public.f() RETURNS int\n    LANGUAGE sql\n    AS $$ SELECT 1 $$;'
    );
    assert.equal(parsed.errors[2].entry, '900; FUNCTION f() postgres');
  });
  it('认不出的输出记进 unparsed，警告单独记下，errors ignored 不算普通警告', () => {
    const parsed = parseRestoreLog('something odd\npg_restore: warning: unexpected thing\npg_restore-exit: 0\n');
    assert.deepEqual(parsed.unparsed, ['something odd']);
    assert.deepEqual(parsed.warnings, ['unexpected thing']);
    assert.equal(parsed.exitCode, 0);
    assert.equal(parseRestoreLog('').exitCode, null);
  });
  it('libpq 转印的服务端通知（NOTICE / WARNING）连同 DETAIL 续行记进 notices，不算错误也不算认不出的输出', () => {
    const parsed = parseRestoreLog(
      [
        'pg_restore: NOTICE:  extension "pg_net" already exists, skipping',
        'pg_restore: from TOC entry 7; 3079 16500 EXTENSION pg_net (no owner)',
        'pg_restore: WARNING:  something about pg_net',
        'DETAIL:  more about it',
        'HINT:  and a hint',
        'pg_restore: error: could not execute query: ERROR:  boom',
        'Command was: SELECT 1;',
        'stray line',
        'pg_restore: while PROCESSING TOC:',
        'after info',
        'pg_restore: warning: errors ignored on restore: 1',
        'pg_restore-exit: 1'
      ].join('\n')
    );
    assert.deepEqual(parsed.notices, [
      { entry: null, message: 'NOTICE:  extension "pg_net" already exists, skipping', details: [], command: null },
      {
        entry: '7; EXTENSION pg_net (no owner)',
        message: 'WARNING:  something about pg_net',
        details: ['DETAIL:  more about it', 'HINT:  and a hint'],
        command: null
      }
    ]);
    // 错误照常解析，命令后面的行仍归给命令；说明行（while PROCESSING TOC）之后的续行仍是认不出的输出
    assert.equal(parsed.errors.length, 1);
    assert.equal(parsed.errors[0].command, 'SELECT 1;\nstray line');
    assert.deepEqual(parsed.unparsed, ['after info']);
    assert.deepEqual(parsed.warnings, []);
    // pg_restore 自己的小写 warning: 仍是警告，不是通知
    assert.deepEqual(parseRestoreLog('pg_restore: warning: odd\npg_restore-exit: 0').notices, []);
  });
});

describe('允许清单', () => {
  const error = (message, command = 'SELECT 1;') => ({
    entry: null,
    message: `could not execute query: ${message}`,
    details: [],
    command
  });
  it('pg_cron 的建扩展失败与它带来的「不存在」全部允许', () => {
    const { allowed, unexpected } = classifyRestoreErrors(parseRestoreLog(cronLog).errors);
    assert.equal(unexpected.length, 0);
    assert.deepEqual(
      allowed.map(item => item.extension),
      ['pg_cron', 'pg_cron', 'pg_cron', 'pg_cron', 'pg_cron', 'pg_cron']
    );
  });
  it('pg_net 同样：建扩展失败与 net 下对象不存在', () => {
    assert.equal(
      allowedRestoreFailure(
        error(
          'ERROR:  can only create extension in database postgres',
          'CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;'
        )
      ),
      'pg_net'
    );
    assert.equal(allowedRestoreFailure(error('ERROR:  relation "net.http_request_queue" does not exist')), 'pg_net');
    assert.equal(allowedRestoreFailure(error('ERROR:  schema "net" does not exist')), 'pg_net');
  });
  it('其余一律不允许：别的扩展、别的 schema、命令正文里提到 pg_cron 但缺的是别的对象、权限与连接错误', () => {
    const rejected = [
      error('ERROR:  can only create extension in database postgres', 'CREATE EXTENSION IF NOT EXISTS pg_cron_extra;'),
      error('ERROR:  can only create extension in database postgres', 'CREATE EXTENSION IF NOT EXISTS pgsodium;'),
      error('ERROR:  can only create extension in database postgres', 'COMMENT ON EXTENSION pg_cron IS x;'),
      error(
        'ERROR:  schema "extensions" does not exist',
        "CREATE FUNCTION extensions.grant_pg_cron_access() ... WHERE extname = 'pg_cron' ... grant usage on schema cron to postgres"
      ),
      error('ERROR:  relation "cronjob.x" does not exist'),
      error('ERROR:  relation "network.x" does not exist'),
      error('ERROR:  relation "public.admin_teams" does not exist'),
      error('ERROR:  permission denied for schema cron'),
      error('ERROR:  duplicate key value violates unique constraint "users_pkey"', 'COPY auth.users FROM stdin;'),
      {
        entry: null,
        message: 'connection to server failed: FATAL:  database "x" does not exist',
        details: [],
        command: null
      }
    ];
    const { allowed, unexpected } = classifyRestoreErrors(rejected);
    assert.equal(allowed.length, 0);
    assert.equal(unexpected.length, rejected.length);
  });
  it('恢复的结论：没有错误且退出码 0；或错误全部允许、pg_restore 自己数的错误数与解析出的相同', () => {
    const clean = parseRestoreLog('pg_restore-exit: 0\n');
    assert.equal(restoreErrorsAllowed(clean, classifyRestoreErrors(clean.errors)), true);
    const cron = parseRestoreLog(cronLog);
    assert.equal(restoreErrorsAllowed(cron, classifyRestoreErrors(cron.errors)), true);
  });
  it('解析漏了错误、退出码标记缺失、退出码 0 却有错误、非 0 却没有错误、有认不出的输出，都不通过', () => {
    const verdict = log => {
      const parsed = parseRestoreLog(log);
      return restoreErrorsAllowed(parsed, classifyRestoreErrors(parsed.errors));
    };
    assert.equal(verdict(cronLog.replace('errors ignored on restore: 6', 'errors ignored on restore: 7')), false);
    assert.equal(verdict(cronLog.replace('pg_restore-exit: 1', '')), false);
    assert.equal(verdict(cronLog.replace('pg_restore-exit: 1', 'pg_restore-exit: 0')), false);
    assert.equal(verdict('pg_restore-exit: 1\n'), false);
    assert.equal(verdict(`stray line\n${cronLog}`), false);
    const unexpected = `pg_restore: error: could not execute query: ERROR:  relation "public.x" does not exist\nCommand was: COPY public.x FROM stdin;\n${cronLog.replace('restore: 6', 'restore: 7')}`;
    assert.equal(verdict(unexpected), false);
  });
});

describe('其余小工具', () => {
  it('目录项数只数以编号开头的行', () => {
    const list = [
      ';',
      '; Archive created at 2026-12-13 13:00:00 UTC',
      ';     dbname: postgres',
      '6; 3079 16420 EXTENSION - pg_cron ',
      '5300; 0 16432 TABLE DATA cron job supabase_admin',
      ''
    ].join('\n');
    assert.equal(tocEntryCount(list), 2);
    assert.equal(tocEntryCount(''), 0);
  });
  it('命令截短只留开头，null 与短文本原样返回', () => {
    assert.equal(truncate(null), null);
    assert.equal(truncate('short'), 'short');
    assert.equal(truncate('x'.repeat(250)), `${'x'.repeat(200)}…（共 250 个字符）`);
  });
  it('命令行参数：只认 --keep-dump，其余一律报错', () => {
    assert.deepEqual(parseBackupDrillArgs([]), { keepDump: false });
    assert.deepEqual(parseBackupDrillArgs(['--keep-dump']), { keepDump: true });
    for (const argv of [['--keep'], ['--keep-dump=1'], ['extra']])
      assert.throws(() => parseBackupDrillArgs(argv), /未知参数.*用法：/);
  });
});
