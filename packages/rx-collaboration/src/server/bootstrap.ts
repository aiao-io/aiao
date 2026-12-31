#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import pg from 'pg';
import { demand } from '../model.js';
import { parseSchemaManifest } from '../schema.js';
import { applicationBaselineFile, readApplication } from './application.js';
import { archiveAudit, auditArchivePolicy } from './audit-archive.js';
import {
  bootstrapTask,
  changeLogConfirmed,
  initialProtection,
  installApplication,
  installMode,
  memberRole,
  schemaExitCode
} from './bootstrap-task.js';
import { quotaSettings } from './config.js';
import { verifyInstallSet } from './install-check.js';
import { generateApplicationBaseline, installAdmin } from './install.js';
import { CollaborationRepository, confirmedAccount } from './repository.js';
import { servicePasswordStatement } from './service-role.js';

/**
 * 部署期的一次性命令行，以迁移所有者的连接（`ADMIN_OWNER_DATABASE_URL`，Supabase 的 postgres 角色，直连或 session 模式）执行，
 * 不在命令入口里运行：
 * - `--install`：按安装清单安装（ADMIN-US-281）：先判定库的起点，空库首次安装、已装好的库升级（平台 SQL 是旧版的也一样），只装了产品迁移或
 *   平台对象装到一半的库停止并报告；平台的日志同步 SQL 同一个事务，之后全量执行产品迁移，最后做安装集核对，核对不通过时退出状态非零（流水线不发布）；
 *   演练时 `ADMIN_INSTALL_FAIL_AFTER=<平台脚本>` 让安装在执行完那份脚本之后失败（整个平台事务回滚）；
 *   从旧版平台升级时，重做日志碰到要人看过的内容会停下来、逐行列出，库里没有变化；看过之后只在下一次运行里设
 *   `ADMIN_INSTALL_CHANGE_LOG_CONFIRMED=on`（照数据库里现在的样子做）或 `ADMIN_INSTALL_CHANGE_LOG_FILL='<列>'`（把旧日志里的值填回这几列，照
 *   报错的提示写，整段用单引号包）。它确认过、填过、没带进新日志的内容写成提示（`rx:` 开头），照原样打印；
 *   `ADMIN_INSTALL_MODE=host` 装进已有业务的库（宿主模式，见 `install.ts`）：平台的日志同步 SQL 由宿主自己装，这里只装团队 SQL 与通用
 *   迁移，不装示例业务，核对只看协作包自己的对象；
 *   `ADMIN_INSTALL_APPLICATION=<目录>` 把应用自己的迁移与安装基线一起装、一起核对（见 `application.ts`），宿主模式不能给；目录缺文件或写法不对时
 *   在连接数据库之前就报错；
 * - `--verify-install`：只做安装集核对，逐条列出偏差；`note:` 开头的只是提示，不影响退出状态。安装时用了 `ADMIN_INSTALL_MODE=host` 或
 *   `ADMIN_INSTALL_APPLICATION` 的库这里也要给；
 * - `--application-baseline`：在一个空库上装好协作包，再执行 `ADMIN_INSTALL_APPLICATION` 的迁移，把应用自己的那部分安装基线写进这个目录的
 *   `install-baseline.json`。库只为生成用，之后删掉；
 * - `--add-member`：把认证服务里已有的账号直接加为成员，不经邀请：`ADMIN_TEAM_ID`、`ADMIN_MEMBER_USER_ID` 与 `ADMIN_MEMBER_ROLE`
 *   （五个角色预设之一）。邮箱要已确认；已经是这个角色时什么都不做，是别的角色时拒绝（到成员页改）；
 * - `--service-password`：设置协作专用数据库角色的口令并允许它登录（口令取自 `ADMIN_SERVICE_PASSWORD`，只以 SCRAM 校验值发给数据库）；
 * - `--schema-dry-run` / `--schema-register`：部署时演练或登记数据模式（ADMIN-US-246 步骤三）：读 `ADMIN_SCHEMA_FILE` 的清单、
 *   `ADMIN_TEAM_ID`、`ADMIN_APP_ID` 与发布标识 `ADMIN_RELEASE_ID`，执行者是部署身份。报告写到终端（会升级、已是最新或不能升级，不能升级时
 *   列出前 100 条违规与总数）；不能升级、编号相同而内容不同时退出状态非零，流水线停在这一步；
 * - `--archive-audit`：按策略把审计热表里的旧事件分批移入归档表（`ADMIN_AUDIT_ARCHIVE_AFTER_DAYS` / `ADMIN_AUDIT_KEEP_LATEST`，
 *   至少给一个，`ADMIN_AUDIT_ARCHIVE_BATCH` 可选，见 `audit-archive.ts`），可定期执行，重跑幂等；
 * - 不带参数：初始化一个团队工作区（变量见协作包 README）：首名管理员的邮箱与是否已确认读 `auth.users`，不要认证服务的密钥；同一个事务里经
 *   `rx_team.ensure_team()` 建平台的团队、经 `rx_team.set_member_rules()` 写下 Admin 的成员规则（最后一名管理员要持六项权限，邀请只能授予
 *   五个角色预设；已有的工作台重跑时规则不变，ADMIN-US-290 阶段 M）；可选的 `ADMIN_INITIAL_PROTECTION`（`none` 或 `review`）给出初始
 *   主干保护，不给时为需要审核（ADMIN-US-243）。
 * 未知参数或同时给出两个任务旗标时直接报错（见 `bootstrap-task.ts`），在连接数据库之前。
 * 命令入口本身只用专用角色的连接（`ADMIN_DATABASE_URL`），读不到初始化密钥，也不能新建工作区。
 */
const required = (name: string) => {
  const value = process.env[name];
  demand(value, 'configuration', `缺少环境变量 ${name}`);
  return value;
};
const task = bootstrapTask(process.argv.slice(2));
const protection = initialProtection(process.env['ADMIN_INITIAL_PROTECTION']);
const mode = installMode(process.env['ADMIN_INSTALL_MODE']);
const confirmed = changeLogConfirmed(process.env['ADMIN_INSTALL_CHANGE_LOG_CONFIRMED']);
const application = installApplication(process.env['ADMIN_INSTALL_APPLICATION'], mode);
// 安装与核对自己还会再读一次：这里先读，目录缺文件、写法不对时还没有连接数据库
if (application && (task === 'install' || task === 'verify-install')) await readApplication(application);
const pool = new pg.Pool({ connectionString: required('ADMIN_OWNER_DATABASE_URL'), max: 1 });
try {
  if (task === 'install' || task === 'verify-install') {
    const client = await pool.connect();
    try {
      if (task === 'install') {
        // 演练用的注入点（ADMIN-US-281 AC#12）：执行完这份平台脚本之后失败，整个平台事务回滚、不执行产品迁移
        const failAfter = process.env['ADMIN_INSTALL_FAIL_AFTER'] || undefined;
        client.on('notice', ({ message }) => {
          if (message?.startsWith('rx: ')) console.info(message);
        });
        const report = await installAdmin(client, {
          mode,
          application,
          log: line => console.info(line),
          failAfter,
          changeLogConfirmed: confirmed,
          changeLogFill: process.env['ADMIN_INSTALL_CHANGE_LOG_FILL'] || undefined
        });
        console.info(
          `Collaboration install (${report.mode}) applied: ${[...report.migrations, ...report.application].join(', ')}`
        );
      }
      const deviations = await verifyInstallSet(client, { mode, application, log: line => console.info(line) });
      if (deviations.length) {
        console.error(
          `Install set check failed (${deviations.length}):\n${deviations.map(line => `  - ${line}`).join('\n')}`
        );
        process.exitCode = 1;
      } else console.info('Install set check passed');
    } finally {
      client.release();
    }
  } else if (task === 'application-baseline') {
    const directory = application ?? required('ADMIN_INSTALL_APPLICATION');
    const client = await pool.connect();
    try {
      const baseline = await generateApplicationBaseline(client, directory, { log: line => console.info(line) });
      await writeFile(applicationBaselineFile(directory), `${JSON.stringify(baseline, null, 2)}\n`);
      console.info(`Application baseline written to ${applicationBaselineFile(directory)}`);
    } finally {
      client.release();
    }
  } else if (task === 'service-password') {
    await pool.query(await servicePasswordStatement(required('ADMIN_SERVICE_PASSWORD')));
    console.info('Collaboration service role can log in with the new password');
  } else if (task === 'schema-dry-run' || task === 'schema-register') {
    const schema = parseSchemaManifest(JSON.parse(await readFile(required('ADMIN_SCHEMA_FILE'), 'utf8')));
    const report = await new CollaborationRepository(pool).registerSchema({
      teamId: required('ADMIN_TEAM_ID'),
      appId: required('ADMIN_APP_ID'),
      schema,
      releaseId: required('ADMIN_RELEASE_ID'),
      dryRun: task === 'schema-dry-run'
    });
    console.info(JSON.stringify(report, null, 2));
    process.exitCode = schemaExitCode(report);
  } else if (task === 'set-quota') {
    // 设置工作台的配额覆盖值（ADMIN-US-248）：ADMIN_QUOTA_MAIN_VERSIONS、ADMIN_QUOTA_STORAGE_BYTES 给出新值，空串或不给表示取部署级默认值；
    // 执行者是部署身份 deploy:<ADMIN_RELEASE_ID>，单独运行没有发布标识时生成一个并打印
    const runId = process.env['ADMIN_RELEASE_ID'] || `manual-${randomUUID()}`;
    const override = (name: string) => {
      const raw = process.env[name];
      return raw === undefined || raw === '' ? null : Number(raw);
    };
    // 部署级默认值按同一份环境读出：调低配额使某一项越过 80% 时判定要用改前与改后生效的配额
    const result = await new CollaborationRepository(pool, { quota: quotaSettings(process.env) }).setQuota({
      teamId: required('ADMIN_TEAM_ID'),
      appId: required('ADMIN_APP_ID'),
      quota: { versions: override('ADMIN_QUOTA_MAIN_VERSIONS'), storage: override('ADMIN_QUOTA_STORAGE_BYTES') },
      runId
    });
    console.info(JSON.stringify({ runId, ...result }, null, 2));
  } else if (task === 'add-member') {
    // 执行者是部署身份 deploy:<ADMIN_RELEASE_ID>，单独运行没有发布标识时生成一个并打印
    const runId = process.env['ADMIN_RELEASE_ID'] || `manual-${randomUUID()}`;
    const userId = required('ADMIN_MEMBER_USER_ID');
    const role = memberRole(process.env['ADMIN_MEMBER_ROLE']);
    const added = await new CollaborationRepository(pool).addMember({
      teamId: required('ADMIN_TEAM_ID'),
      userId,
      role,
      runId
    });
    console.info(JSON.stringify({ runId, userId, role, added }, null, 2));
  } else if (task === 'archive-audit') {
    const policy = auditArchivePolicy(process.env);
    console.info(`Collaboration audit events archived: ${await archiveAudit(pool, policy)}`, policy);
  } else {
    const admin = await confirmedAccount(pool, required('ADMIN_INITIAL_USER_ID'));
    // 第一个数据模式版本：应用实体定义生成的清单文件（清单由产品自己维护，`ADMIN_SCHEMA_FILE` 给出位置）
    const schema = parseSchemaManifest(JSON.parse(await readFile(required('ADMIN_SCHEMA_FILE'), 'utf8')));
    console.info(
      await new CollaborationRepository(pool).initialize({
        teamId: required('ADMIN_TEAM_ID'),
        appId: required('ADMIN_APP_ID'),
        name: required('ADMIN_TEAM_NAME'),
        bootstrapKey: required('ADMIN_BOOTSTRAP_KEY'),
        admin,
        schema,
        protection
      })
    );
  }
} finally {
  await pool.end();
}
