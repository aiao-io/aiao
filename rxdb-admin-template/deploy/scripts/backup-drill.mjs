/**
 * 整库备份与恢复演练（ADMIN-US-270 AC#11，本地版，D-39），Nx 目标 `rxdb-admin-template:backup-drill`：对本地预演栈的数据库做一次
 * 整库备份，恢复到同一服务器上的一个新库，证明恢复出的数据与备份时一致，并记下每一步的耗时。
 *
 * 1. 前提：已有一个在线的发布（`deploy-local` 成功过），库里有发布与前面各项演练留下的数据；
 * 2. 备份：以超级用户 supabase_admin 在 db 容器里执行（与 migration-check 的 pg_dump 同一条路径：容器内的本地套接字，口令是容器环境的
 *    PGPASSWORD）。在一个可重复读的只读事务里导出快照，`pg_dump --format=custom --snapshot=<快照>` 导出整库，再在同一事务里算数据摘要。
 *    **为什么不用停写**：摘要与备份用同一个快照，看到的是同一时刻的数据；备份期间即使有写入（例如有人登录、Auth 改写
 *    `auth.users.last_sign_in_at`），两边也一致，所以摘要里不排除任何易变的列。序列不受快照约束，导出结束后立即读取；
 * 3. 摘要（`lib/digest.mjs`）：`public` 与 `admin_private` 的每张表（分区表算父表，扩展的表不算）、`auth.users` 与 `auth.identities`，
 *    各取行数与整行文本排序后的 md5；两个 schema 里每个序列的当前值；
 * 4. 恢复：`CREATE DATABASE admin_restore_drill TEMPLATE template0`，`pg_restore` 按原所有者恢复进去。只有只能装在一个库里的扩展
 *    （`singleDatabaseExtensions`：pg_cron、pg_net）允许失败，且只允许「只能建在某个库」与随之而来的「对象不存在」两种错误；
 *    其余任何错误、pg_restore 自己数的错误数与解析出的不一致、认不出的输出，都让演练失败；
 * 5. 在恢复库上算同样的摘要，逐表比对：每张表的 `restoredMatchesBackup` 都要为 true，序列当前值也要相同；
 * 6. 不论成败，最后都 `DROP DATABASE admin_restore_drill` 并删掉容器里的备份文件（`--keep-dump` 时先复制到 `.state/backup/`）。
 * 结果写到 `.state/acceptance/backup-drill-<时刻>.json`：`backupSeconds`（pg_dump 本身，数据库时钟）、`restoreSeconds`（pg_restore，
 * 墙钟，含 docker compose exec 的启动开销）、`dumpBytes`、`tableCount`、`rowCount`、逐表的 `tables.<表>.restoredMatchesBackup`、
 * 每一步的耗时 `steps` 与 `checks`；任一项不通过退出码为 1。只读源库、只建删 admin_restore_drill，不改在线的数据与发布。
 * 与真实环境的差异：这是逻辑备份与同服务器恢复，不是平台的每日物理备份与按时间点恢复（WAL），后者只在托管环境有（手册第 10 节）。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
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
  singleDatabaseExtensions,
  tocEntryCount,
  truncate
} from './lib/digest.mjs';
import { loadEnv } from './lib/env.mjs';
import { siteRoot, stateRoot } from './lib/paths.mjs';
import { compose } from './lib/process.mjs';
import { linkedRelease } from './lib/releases.mjs';

const sourceDatabase = 'postgres';
const restoreDatabase = 'admin_restore_drill';
const superuser = 'supabase_admin';
const databaseScripts = restoreDatabaseScripts(restoreDatabase);
/** 毫秒换成秒，保留三位小数。 */
const seconds = ms => Math.round(ms) / 1000;
/**
 * 写进结果的恢复错误或通知：命令可能是整个函数体，只留开头；说明行（CONTEXT 可能带着 COPY 的整行数据）同样只留开头。
 */
const reportError = error => ({
  ...error,
  details: error.details.map(line => truncate(line)),
  command: truncate(error.command)
});

/**
 * 演练结束的清理：删恢复库（核对它已不在），`--keep-dump` 时把备份文件复制到 `.state/backup/`，再删掉容器里的备份文件。
 * 每一项单独记成败，一项失败不妨碍其余几项。
 */
async function cleanup({ psql, exec, secrets, release, dumpFile, keepDump, stamp }) {
  const outcome = { restoreDatabaseDropped: false, dumpFileRemoved: false, keptDump: null, errors: [] };
  try {
    outcome.restoreDatabaseDropped = (await psql(sourceDatabase, databaseScripts.drop)).trim() === 't';
  } catch (error) {
    outcome.errors.push(`删除恢复库：${error.message}`);
  }
  try {
    if (keepDump) {
      const target = path.join(stateRoot, 'backup', `backup-drill-${stamp}.dump`);
      await mkdir(path.dirname(target), { recursive: true });
      await compose(['cp', `db:${dumpFile}`, target], { secrets, release, quiet: true });
      outcome.keptDump = path.relative(stateRoot, target);
    }
    await exec(['rm', '-f', dumpFile]);
    outcome.dumpFileRemoved = true;
  } catch (error) {
    outcome.errors.push(`处理备份文件：${error.message}`);
  }
  return outcome;
}

async function main() {
  const { keepDump } = parseBackupDrillArgs(process.argv.slice(2));
  const secrets = await loadEnv();
  const release = await linkedRelease(siteRoot, 'current');
  if (!release) throw new Error('还没有在线的发布：先 deploy-local');
  const functions = (await linkedRelease(siteRoot, 'functions')) ?? 'none';
  /** 在 db 容器里执行一条命令，返回标准输出。 */
  const exec = (args, input) =>
    compose(['exec', '-T', 'db', ...args], { secrets, release: functions, capture: true, quiet: true, input });
  /** 以超级用户经容器内的本地套接字对某个库执行一段 psql 脚本（从标准输入读入，不对齐、只输出数据行、安静模式）。 */
  const psql = (database, script) =>
    exec(['psql', '-X', '-q', '-A', '-t', '-U', superuser, '-d', database, '-v', 'ON_ERROR_STOP=1', '-f', '-'], script);

  const at = new Date().toISOString();
  const stamp = at.replace(/[-:.]/g, '').slice(0, 15);
  const dumpFile = `/tmp/admin-backup-drill-${stamp}.dump`;
  const result = {
    kind: 'backup-drill',
    at,
    release,
    source: { database: sourceDatabase, user: superuser, format: 'pg_dump --format=custom（同一快照上算摘要）' },
    restoreDatabase,
    scope: digestScope,
    allowedRestoreFailures: singleDatabaseExtensions,
    steps: []
  };
  /** 执行一步并记下它的墙钟耗时。 */
  const step = async (name, action) => {
    console.info(`▶ ${name}`);
    const started = performance.now();
    const value = await action();
    result.steps.push({ name, seconds: seconds(performance.now() - started) });
    return value;
  };

  let checks = {};
  try {
    const backup = parseDigestOutput(
      await step('备份：导出快照、pg_dump 整库、同一快照上算摘要', () =>
        psql(sourceDatabase, backupScript({ dumpFile, database: sourceDatabase, user: superuser }))
      )
    );
    result.backupSeconds = Math.round((backup.marks.dumpFinished - backup.marks.dumpStarted) * 1000) / 1000;
    result.backup = {
      snapshot: backup.snapshot,
      digestSeconds: Math.round((backup.marks.digestFinished - backup.marks.dumpFinished) * 1000) / 1000
    };
    result.dumpBytes = Number((await exec(['stat', '-c', '%s', dumpFile])).trim());
    result.tocEntries = tocEntryCount(await exec(['pg_restore', '--list', dumpFile]));
    result.tableCount = Object.keys(backup.tables).length;
    result.rowCount = Object.values(backup.tables).reduce((sum, table) => sum + table.rows, 0);
    result.sequenceCount = Object.keys(backup.sequences).length;
    console.info(
      `备份 ${result.backupSeconds} 秒、${result.dumpBytes} 字节（${result.tocEntries} 个目录项）；摘要 ${result.tableCount} 张表 ${result.rowCount} 行、${result.sequenceCount} 个序列`
    );

    await step(`建恢复库 ${restoreDatabase}（template0）`, () => psql(sourceDatabase, databaseScripts.create));
    const log = await step('恢复：pg_restore', () =>
      exec(['sh', '-c', restoreCommand({ dumpFile, database: restoreDatabase, user: superuser })])
    );
    result.restoreSeconds = result.steps.at(-1).seconds;
    const parsed = parseRestoreLog(log);
    const classified = classifyRestoreErrors(parsed.errors);
    result.restore = {
      exitCode: parsed.exitCode,
      ignoredReported: parsed.ignoredReported,
      allowedErrors: classified.allowed.map(reportError),
      unexpectedErrors: classified.unexpected.map(reportError),
      notices: parsed.notices.map(reportError),
      warnings: parsed.warnings,
      unparsed: parsed.unparsed
    };
    for (const error of classified.unexpected) console.error(`  ✖ ${error.entry ?? '（无目录项）'}：${error.message}`);
    for (const line of parsed.unparsed) console.error(`  ✖ 认不出的输出：${line}`);
    console.info(
      `恢复 ${result.restoreSeconds} 秒：允许的错误 ${classified.allowed.length} 个，意外的错误 ${classified.unexpected.length} 个`
    );

    const restored = parseDigestOutput(await step('恢复库上算摘要', () => psql(restoreDatabase, digestScript())));
    const tables = compareDigests(backup.tables, restored.tables);
    const sequences = compareDigests(backup.sequences, restored.sequences);
    result.tables = tables.entries;
    result.sequences = sequences.entries;
    for (const name of tables.mismatched) console.error(`  ✖ 表 ${name} 恢复后与备份时不同`);
    for (const name of sequences.mismatched) console.error(`  ✖ 序列 ${name} 恢复后与备份时不同`);
    checks = {
      backupHasData: backupHasData(backup.tables),
      digestCoversScope: digestCoversScope(backup.tables),
      dumpReadable: result.dumpBytes > 0 && result.tocEntries > 0,
      restoreErrorsAllowed: restoreErrorsAllowed(parsed, classified),
      restoredMatchesBackup: result.tableCount > 0 && tables.matches,
      sequencesMatch: sequences.matches
    };
  } catch (error) {
    result.error = error.message;
    console.error(`演练中断：${error.message}`);
  } finally {
    result.cleanup = await step(`清理：删除 ${restoreDatabase} 与备份文件`, () =>
      cleanup({ psql, exec, secrets, release: functions, dumpFile, keepDump, stamp })
    );
  }
  result.checks = {
    drillCompleted: result.error === undefined,
    ...checks,
    restoreDatabaseDropped: result.cleanup.restoreDatabaseDropped,
    dumpFileRemoved: result.cleanup.dumpFileRemoved
  };

  await mkdir(path.join(stateRoot, 'acceptance'), { recursive: true });
  const file = path.join(stateRoot, 'acceptance', `backup-drill-${stamp}.json`);
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`);
  for (const [name, passed] of Object.entries(result.checks)) console.info(`${passed ? '✅' : '❌'} ${name}`);
  for (const message of result.cleanup.errors) console.error(`  ✖ ${message}`);
  console.info(`结果：${path.relative(process.cwd(), file)}`);
  if (!Object.values(result.checks).every(Boolean)) process.exitCode = 1;
}

await main();
