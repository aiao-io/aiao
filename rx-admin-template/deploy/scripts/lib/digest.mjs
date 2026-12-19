/**
 * 整库备份与恢复演练（ADMIN-US-270 AC#11，`backup-drill.mjs`）的纯逻辑：数据摘要的 psql 脚本、摘要输出的解析与比对、
 * pg_restore 日志的解析与允许清单、演练结论与命令行参数。这里不碰任何栈，单测（`backup-drill.spec.mjs`）直接覆盖。
 *
 * 摘要怎么算：比对范围（{@link digestScope}）里的每张表各取行数与内容摘要——整行文本（`ROW(r.*)::text`）按 `"C"` 排序规则
 * 排序后以换行连接再取 md5。按整行文本排序而不是按主键：与 migration-check 的 `dataDigest` 同一做法，不依赖主键（没有主键的表也可比），
 * 固定 `"C"` 排序规则后恢复库的默认排序规则即使与源库不同，顺序也相同。行的文本输出受会话设置影响（时区、日期与间隔格式、浮点位数、
 * bytea 格式、search_path 决定 regclass 一类的写法），恢复库又没有源库的库级设置（`pg_dump` 不带 `--create` 时不恢复
 * `ALTER DATABASE … SET`），所以摘要会话把这些设置显式固定（{@link sessionSettings}）。
 * 分区表只算父表（父表的行包含全部分区），属于扩展的表（`pg_depend.deptype = 'e'`）不算——`pg_dump` 不导出它们的数据。
 * 序列另取当前值（`pg_sequence_last_value`，从未取过值时为 null），恢复后的下一次插入才不会撞主键。
 */

/**
 * 比对范围：产品与平台的 schema（`public`、`admin_private`，与团队 SQL 的 `rx_team`：ADMIN-US-290 阶段 A 起团队与成员的镜像在那里）
 * 里的全部表，加上 Auth 的用户与身份表（登录要靠它们）。
 */
export const digestScope = Object.freeze({
  schemas: Object.freeze(['public', 'admin_private', 'rx_team']),
  tables: Object.freeze(['auth.users', 'auth.identities'])
});

/**
 * 恢复到同一服务器上的新库时允许失败的扩展（且只允许这些）：它们只能装在、或只服务于一个库。
 * 允许的错误只有两种：建扩展时报「只能建在某个库」，以及之后引用这个扩展或它的 schema 下的对象时报「不存在」
 * （扩展没建成，作业表的数据、序列值、授权与注释都会跟着失败）。其余任何错误都让演练失败。
 * 两个 schema 都不在比对范围里，恢复库里缺它们不影响数据比对；恢复到新项目之后按手册重新启用与排程。
 */
export const singleDatabaseExtensions = Object.freeze([
  Object.freeze({
    extension: 'pg_cron',
    schema: 'cron',
    reason:
      'pg_cron 只能建在 cron.database_name 指定的库（postgres）里，恢复库里建扩展报 can only create extension in database；作业定义随之不恢复'
  }),
  Object.freeze({
    extension: 'pg_net',
    schema: 'net',
    reason:
      'pg_net 的后台进程只服务 pg_net.database_name 指定的库（postgres）；恢复库里没建成时，net 下的请求队列与响应表随之不恢复'
  })
]);

/** 摘要会话的固定设置：行的文本输出与它们有关，两个库必须一致；导出快照的会话在 pg_dump 期间空闲在事务里，不能被超时断开。 */
export const sessionSettings = Object.freeze([
  "SET LOCAL TIME ZONE 'UTC';",
  "SET LOCAL datestyle = 'ISO, YMD';",
  "SET LOCAL intervalstyle = 'postgres';",
  'SET LOCAL extra_float_digits = 1;',
  "SET LOCAL bytea_output = 'hex';",
  "SET LOCAL search_path = '';",
  'SET LOCAL statement_timeout = 0;',
  'SET LOCAL idle_in_transaction_session_timeout = 0;'
]);

/** SQL 字面量（单引号加倍）。 */
const literal = value => `'${String(value).replaceAll("'", "''")}'`;
/** `<schema>.<表>` 形式的表名：两段都是小写标识符。 */
const qualifiedName = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;

/**
 * 校验比对范围：至少一个 schema，额外的表都写成 `<schema>.<表>`。
 * @param {{ schemas: readonly string[], tables: readonly string[] }} scope
 */
function assertScope(scope) {
  if (!scope.schemas.length) throw new Error('比对范围至少要有一个 schema');
  const invalid = scope.tables.filter(name => !qualifiedName.test(name));
  if (invalid.length) throw new Error(`比对范围里的表要写成 <schema>.<表>：${invalid.join('、')}`);
}

/** 不属于任何扩展（`pg_dump` 只导出不属于扩展的表的数据）。 */
const notExtensionMember =
  "NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_class'::pg_catalog.regclass AND d.objid = c.oid AND d.deptype = 'e')";

/**
 * 逐表摘要的 psql 片段：先查出范围内的表，再以 `\gexec` 对每张表执行一条摘要语句，每张表输出一行
 * `{"part":"table","name":"<schema>.<表>","rows":<行数>,"md5":<摘要或 null>}`。在调用方的事务里执行，看到的是同一个快照。
 * @param {{ schemas: readonly string[], tables: readonly string[] }} [scope]
 * @returns {string}
 */
export function tableDigestSql(scope = digestScope) {
  assertScope(scope);
  const tables =
    scope.tables.length ? ` OR n.nspname || '.' || c.relname IN (${scope.tables.map(literal).join(', ')})` : '';
  return [
    'SELECT pg_catalog.format(',
    "  'SELECT pg_catalog.json_build_object(''part'', ''table'', ''name'', %L, ''rows'', pg_catalog.count(*), " +
      "''md5'', pg_catalog.md5(pg_catalog.string_agg(ROW(r.*)::text, pg_catalog.chr(10) ORDER BY ROW(r.*)::text COLLATE \"C\"))) " +
      "FROM %I.%I AS r',",
    "  n.nspname || '.' || c.relname, n.nspname, c.relname)",
    'FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace',
    "WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition",
    `  AND (n.nspname IN (${scope.schemas.map(literal).join(', ')})${tables})`,
    `  AND ${notExtensionMember}`,
    'ORDER BY n.nspname, c.relname',
    '\\gexec'
  ].join('\n');
}

/**
 * 序列当前值的查询：范围内 schema 的每个序列输出一行 `{"part":"sequence","name":"<schema>.<序列>","lastValue":"<值>"|null}`。
 * @param {{ schemas: readonly string[], tables: readonly string[] }} [scope]
 * @returns {string}
 */
export function sequenceDigestSql(scope = digestScope) {
  assertScope(scope);
  return [
    "SELECT pg_catalog.json_build_object('part', 'sequence', 'name', n.nspname || '.' || c.relname,",
    "  'lastValue', pg_catalog.pg_sequence_last_value(c.oid)::text)",
    'FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace',
    `WHERE c.relkind = 'S' AND n.nspname IN (${scope.schemas.map(literal).join(', ')})`,
    `  AND ${notExtensionMember}`,
    'ORDER BY n.nspname, c.relname;'
  ].join('\n');
}

/** 一个时间点：`{"part":"mark","name":<名称>,"at":<秒>}`，用数据库的时钟。 */
const mark = name =>
  `SELECT pg_catalog.json_build_object('part', 'mark', 'name', ${literal(name)}, 'at', pg_catalog.date_part('epoch', pg_catalog.clock_timestamp()));`;

/**
 * 只读事务里算一次摘要（恢复库用）的 psql 脚本：可重复读、只读、固定会话设置，逐表摘要加序列当前值。
 * @param {{ schemas: readonly string[], tables: readonly string[] }} [scope]
 * @returns {string}
 */
export function digestScript(scope = digestScope) {
  return [
    '\\set ON_ERROR_STOP on',
    'BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;',
    ...sessionSettings,
    tableDigestSql(scope),
    sequenceDigestSql(scope),
    'COMMIT;',
    ''
  ].join('\n');
}

/** 容器里的备份文件：`/tmp/` 下的绝对路径，只含安全字符（它会原样进 shell 命令）。 */
const dumpFilePattern = /^\/tmp\/[A-Za-z0-9._-]+\.dump$/;
/** 库名与角色名：小写标识符（会原样进 shell 命令与 SQL）。 */
const identifierPattern = /^[a-z_][a-z0-9_]*$/;

/**
 * 备份的 psql 脚本：在一个可重复读的只读事务里先导出快照（`pg_export_snapshot`），以 `\!` 在同一个容器里让 `pg_dump --snapshot`
 * 用这个快照导出整库（custom 格式），导出期间本事务保持打开（快照才有效）；导出成功后在同一事务里算摘要。摘要与备份因此看到
 * 同一时刻的数据：备份期间即使有登录（改写 `auth.users` 的 `last_sign_in_at`）或别的写入，两边也一致，不需要停写、
 * 也不需要从摘要里排除易变的列。序列不受快照约束，在导出结束后立即读取。`pg_dump` 失败时（`SHELL_ERROR`）抛错，psql 以非零退出。
 * 输出：快照 ID、导出起止与摘要结束三个时间点、逐表摘要与序列值（每行一个 JSON）。
 * @param {{ dumpFile: string, database: string, user: string, scope?: { schemas: readonly string[], tables: readonly string[] } }} options
 * @returns {string}
 */
export function backupScript({ dumpFile, database, user, scope = digestScope }) {
  if (!dumpFilePattern.test(dumpFile)) throw new Error(`备份文件要是 /tmp/ 下的 .dump 文件名：${dumpFile}`);
  for (const name of [database, user]) if (!identifierPattern.test(name)) throw new Error(`不是合法的标识符：${name}`);
  return [
    '\\set ON_ERROR_STOP on',
    'BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;',
    ...sessionSettings,
    'SELECT pg_catalog.pg_export_snapshot() AS snapshot \\gset',
    '\\setenv ADMIN_BACKUP_SNAPSHOT :snapshot',
    "SELECT pg_catalog.json_build_object('part', 'snapshot', 'id', :'snapshot');",
    mark('dumpStarted'),
    `\\! pg_dump -U ${user} -d ${database} --format=custom --snapshot="$ADMIN_BACKUP_SNAPSHOT" --file=${dumpFile}`,
    '\\if :SHELL_ERROR',
    '\\warn pg_dump 失败，退出码 :SHELL_EXIT_CODE',
    "DO $$ BEGIN RAISE EXCEPTION 'pg_dump 失败'; END $$;",
    '\\endif',
    mark('dumpFinished'),
    tableDigestSql(scope),
    sequenceDigestSql(scope),
    mark('digestFinished'),
    'COMMIT;',
    ''
  ].join('\n');
}

/** pg_restore 结束时打印的退出码标记（{@link restoreCommand} 写，{@link parseRestoreLog} 读）。 */
const exitMarker = 'pg_restore-exit:';

/**
 * 容器里执行恢复的 shell 命令：pg_restore 的标准错误并进标准输出，最后打印退出码标记；命令本身总以 0 退出，由调用方按日志判断。
 * 不加 `--no-owner`：恢复到同一服务器，角色都在，按原所有者恢复才与备份一致。不加 `--exit-on-error`：错误要全部收集再按允许清单裁决。
 * @param {{ dumpFile: string, database: string, user: string }} options
 * @returns {string}
 */
export function restoreCommand({ dumpFile, database, user }) {
  if (!dumpFilePattern.test(dumpFile)) throw new Error(`备份文件要是 /tmp/ 下的 .dump 文件名：${dumpFile}`);
  for (const name of [database, user]) if (!identifierPattern.test(name)) throw new Error(`不是合法的标识符：${name}`);
  return `pg_restore -U ${user} -d ${database} ${dumpFile} 2>&1; printf '${exitMarker} %s\\n' "$?"`;
}

/**
 * 恢复库的建与删（在源库的连接上执行）：`create` 先删掉上次中断留下的同名库，再从 template0 建一个干净的库
 * （template1 可能带着本服务器装过的对象，恢复会与之冲突）；`drop` 删库（`WITH (FORCE)` 断开残留连接）后输出 `t` 表示库已不在。
 * @param {string} database 恢复库名，不能是 postgres 或模板库
 * @returns {{ create: string, drop: string }}
 */
export function restoreDatabaseScripts(database) {
  if (!identifierPattern.test(database) || ['postgres', 'template0', 'template1'].includes(database))
    throw new Error(`不能用作恢复库：${database}`);
  const drop = `DROP DATABASE IF EXISTS ${database} WITH (FORCE);`;
  return {
    create: ['\\set ON_ERROR_STOP on', drop, `CREATE DATABASE ${database} TEMPLATE template0;`, ''].join('\n'),
    drop: [
      '\\set ON_ERROR_STOP on',
      drop,
      `SELECT NOT EXISTS (SELECT 1 FROM pg_catalog.pg_database WHERE datname = ${literal(database)});`,
      ''
    ].join('\n')
  };
}

/**
 * `pg_restore --list` 输出里的目录项数（以 `<编号>;` 开头的行，`;` 开头的是注释）：备份文件能被读出目录、且不是空的。
 * @param {string} list
 * @returns {number}
 */
export function tocEntryCount(list) {
  return list.split('\n').filter(line => /^\d+;/.test(line)).length;
}

/**
 * 解析摘要脚本的输出（psql `-A -t -q`，每行一个 JSON）：快照 ID、时间点、逐表摘要与序列值。任何认不出的一行都报错——
 * 少解析一行就可能漏比一张表。
 * @param {string} stdout
 * @returns {{ snapshot: string | null, marks: Record<string, number>, tables: Record<string, { rows: number, md5: string | null }>, sequences: Record<string, string | null> }}
 */
export function parseDigestOutput(stdout) {
  const parsed = { snapshot: null, marks: {}, tables: {}, sequences: {} };
  const handlers = {
    snapshot: item => (parsed.snapshot = item.id),
    mark: item => (parsed.marks[item.name] = item.at),
    table: item => (parsed.tables[item.name] = { rows: item.rows, md5: item.md5 }),
    sequence: item => (parsed.sequences[item.name] = item.lastValue)
  };
  for (const line of stdout.split('\n').map(text => text.trim())) {
    if (!line) continue;
    if (!line.startsWith('{')) throw new Error(`摘要输出里有认不出的一行：${line.slice(0, 120)}`);
    const item = JSON.parse(line);
    const handle = handlers[item.part];
    if (!handle) throw new Error(`摘要输出里有未知的部分：${item.part}`);
    handle(item);
  }
  return parsed;
}

/**
 * 逐项比对备份时与恢复后的摘要（表或序列）：两边都有、内容相同才算一致；只在一边出现的也列为不一致。
 * @template T
 * @param {Record<string, T>} backup
 * @param {Record<string, T>} restored
 * @returns {{ entries: Record<string, { backup: T | null, restored: T | null, restoredMatchesBackup: boolean }>, mismatched: string[], matches: boolean }}
 */
export function compareDigests(backup, restored) {
  const names = [...new Set([...Object.keys(backup), ...Object.keys(restored)])].sort();
  const entries = {};
  for (const name of names) {
    const before = Object.hasOwn(backup, name) ? backup[name] : null;
    const after = Object.hasOwn(restored, name) ? restored[name] : null;
    const both = Object.hasOwn(backup, name) && Object.hasOwn(restored, name);
    entries[name] = {
      backup: before,
      restored: after,
      restoredMatchesBackup: both && JSON.stringify(before) === JSON.stringify(after)
    };
  }
  const mismatched = names.filter(name => !entries[name].restoredMatchesBackup);
  return { entries, mismatched, matches: mismatched.length === 0 };
}

/**
 * pg_restore 日志里的一个错误（或一条服务端通知）：所在的目录项、首行消息、DETAIL / HINT / CONTEXT 各行与出错的命令
 * （通知没有命令）。
 */
const newError = (entry, message) => ({ entry, message, details: [], command: null });

/**
 * 把一行不带 `pg_restore:` 前缀的续行归到当前错误或通知：`Command was:` 之后的都是命令（可能多行），之前的是 DETAIL 等说明。
 * @returns {boolean} 是否归到了某个错误或通知
 */
function appendContinuation(current, line) {
  if (!current) return false;
  if (current.command !== null) current.command += `\n${line}`;
  else if (line.startsWith('Command was: ')) current.command = line.slice('Command was: '.length);
  else if (line.trim()) current.details.push(line);
  return true;
}

/**
 * 解析 {@link restoreCommand} 的输出：每个 `pg_restore: error:` 是一个错误（前面最近的 `from TOC entry` 是它的目录项），
 * `errors ignored on restore: N` 是 pg_restore 自己数的错误数，退出码来自标记行；pg_restore 经 libpq 转印的服务端通知
 * （`pg_restore: NOTICE:  …`，可能带 DETAIL / HINT 续行）记在 `notices`，续行归到它名下；其余 `pg_restore:` 行是说明或警告，
 * 认不出的非空行记在 `unparsed`（演练把它当作失败）。通知不是错误：错误一律以 `pg_restore: error:` 开头，且总数另与
 * pg_restore 自己数的核对，续行归给通知不会藏起任何错误。
 * @param {string} log
 * @returns {{ exitCode: number | null, ignoredReported: number, errors: Array<{ entry: string | null, message: string, details: string[], command: string | null }>, notices: Array<{ entry: string | null, message: string, details: string[], command: string | null }>, warnings: string[], unparsed: string[] }}
 */
export function parseRestoreLog(log) {
  const parsed = { exitCode: null, ignoredReported: 0, errors: [], notices: [], warnings: [], unparsed: [] };
  const collected = { error: parsed.errors, notice: parsed.notices };
  let entry = null;
  let current = null;
  for (const line of log.split('\n')) {
    const { kind, match } = restoreLine(line);
    if (kind === 'text') {
      if (!appendContinuation(current, line) && line.trim()) parsed.unparsed.push(line);
      continue;
    }
    current = collected[kind] ? newError(entry, match[1]) : null;
    if (current) collected[kind].push(current);
    else if (kind === 'exit') parsed.exitCode = Number(match[1]);
    else if (kind === 'toc') entry = `${match[1]}; ${match[2].trim()}`;
    else if (kind === 'ignored') parsed.ignoredReported = Number(match[1]);
    else if (kind === 'warning') parsed.warnings.push(match[1]);
  }
  for (const item of parsed.errors) if (item.command !== null) item.command = item.command.trim();
  return parsed;
}

/** pg_restore 日志里能认出的几种行；先匹配的优先（`errors ignored` 也是一条 warning）。 */
const restoreLinePatterns = [
  ['exit', new RegExp(`^${exitMarker} (\\d+)$`)],
  ['toc', /^pg_restore: from TOC entry (\d+); \d+ \d+ (.*)$/],
  ['ignored', /^pg_restore: warning: errors ignored on restore: (\d+)$/],
  ['error', /^pg_restore: error: (.*)$/],
  ['warning', /^pg_restore: warning: (.*)$/],
  // libpq 的通知处理器把服务端的 NOTICE / WARNING 等原样交给 pg_restore 的 info 日志（级别大写，与 pg_restore 自己的 warning: 不同）
  ['notice', /^pg_restore: ((?:NOTICE|WARNING|INFO|LOG|DEBUG\d?):\s.*)$/]
];

/** 一行日志的种类：上面的几种，其余带 `pg_restore:` 前缀的是说明（`info`，如 `while PROCESSING TOC:`），不带的是续行（`text`）。 */
function restoreLine(line) {
  for (const [kind, pattern] of restoreLinePatterns) {
    const match = line.match(pattern);
    if (match) return { kind, match };
  }
  return { kind: line.startsWith('pg_restore: ') ? 'info' : 'text', match: null };
}

/** 「不存在」错误里的对象名：`relation "cron.job"`、`schema "cron"`、`extension "pg_cron"`、`function cron.schedule(...)`。 */
const missingObject =
  /^ERROR:\s+(?:relation|schema|extension|function|sequence|table|view|type) "?([^"(\s]+)"?.* does not exist$/;

/**
 * 一个恢复错误是否落在允许清单里；是则返回对应的扩展名，否则 null。判断只看首行消息里的错误与对象名，不看命令正文：
 * 命令正文里提到某个扩展（例如 Supabase 的授权函数体里写着 pg_cron）不代表错误与它有关。
 * @param {{ message: string, command: string | null }} error
 * @param {ReadonlyArray<{ extension: string, schema: string }>} [rules]
 * @returns {string | null}
 */
export function allowedRestoreFailure(error, rules = singleDatabaseExtensions) {
  const reason = error.message.match(/^could not execute query: (ERROR:.*)$/)?.[1];
  if (!reason) return null;
  const missing = reason.match(missingObject)?.[1];
  for (const { extension, schema } of rules) {
    const creates = new RegExp(`^CREATE EXTENSION (?:IF NOT EXISTS )?"?${extension}"?(?:\\s|;|$)`).test(
      error.command ?? ''
    );
    if (/^ERROR:\s+can only create extension in database \S+$/.test(reason) && creates) return extension;
    if (missing === extension || missing === schema || missing?.startsWith(`${schema}.`)) return extension;
  }
  return null;
}

/**
 * 按允许清单把恢复错误分成允许的与意外的。
 * @param {Array<{ entry: string | null, message: string, details: string[], command: string | null }>} errors
 * @param {ReadonlyArray<{ extension: string, schema: string }>} [rules]
 */
export function classifyRestoreErrors(errors, rules = singleDatabaseExtensions) {
  const allowed = [];
  const unexpected = [];
  for (const error of errors) {
    const extension = allowedRestoreFailure(error, rules);
    if (extension) allowed.push({ ...error, extension });
    else unexpected.push(error);
  }
  return { allowed, unexpected };
}

/**
 * 恢复的结论：退出码标记在；没有意外的错误、没有认不出的输出；退出码 0 时一个错误都没有，非 0 时 pg_restore 自己数的错误数
 * 与解析出的相同（解析没有漏掉任何一个错误）且都在允许清单里。
 * @param {ReturnType<typeof parseRestoreLog>} parsed
 * @param {ReturnType<typeof classifyRestoreErrors>} classified
 * @returns {boolean}
 */
export function restoreErrorsAllowed(parsed, classified) {
  if (parsed.exitCode === null || parsed.unparsed.length || classified.unexpected.length) return false;
  if (parsed.exitCode === 0) return parsed.errors.length === 0;
  return parsed.errors.length > 0 && parsed.ignoredReported === parsed.errors.length;
}

/**
 * 摘要是否覆盖了比对范围：每个 schema 至少有一张表，每张额外的表都在。防止摘要查询悄悄返回空集、比对变成两边都空。
 * @param {Record<string, unknown>} tables
 * @param {{ schemas: readonly string[], tables: readonly string[] }} [scope]
 * @returns {boolean}
 */
export function digestCoversScope(tables, scope = digestScope) {
  const names = Object.keys(tables);
  return (
    scope.schemas.every(schema => names.some(name => name.startsWith(`${schema}.`))) &&
    scope.tables.every(name => names.includes(name))
  );
}

/**
 * 备份里有真的数据：至少一张表有行，且有 Auth 用户（预演栈发布后至少有初始管理员）。否则比对的是两个空库。
 * @param {Record<string, { rows: number }>} tables
 * @returns {boolean}
 */
export function backupHasData(tables) {
  return Object.values(tables).some(table => table.rows > 0) && (tables['auth.users']?.rows ?? 0) > 0;
}

/** 截短一段文本（错误里的命令可能是整个函数体），只留开头。 */
export const truncate = (text, limit = 200) =>
  text === null || text.length <= limit ? text : `${text.slice(0, limit)}…（共 ${text.length} 个字符）`;

const usage = '用法：backup-drill.mjs [--keep-dump]';

/**
 * 解析命令行参数（不含 node 与脚本路径）：`--keep-dump` 把备份文件复制到 `.state/backup/` 留着（默认演练结束即删）。
 * 未知参数直接报错，不悄悄忽略。
 * @param {string[]} argv
 * @returns {{ keepDump: boolean }}
 */
export function parseBackupDrillArgs(argv) {
  let keepDump = false;
  for (const arg of argv) {
    if (arg === '--keep-dump') keepDump = true;
    else throw new Error(`未知参数：${arg}。${usage}`);
  }
  return { keepDump };
}
