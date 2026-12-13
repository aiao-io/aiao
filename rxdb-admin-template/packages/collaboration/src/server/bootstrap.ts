import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { demand } from '../model.js';
import { parseSchemaManifest } from '../schema.js';
import { archiveAudit, auditArchivePolicy } from './audit-archive.js';
import { bootstrapTask, initialProtection, schemaExitCode } from './bootstrap-task.js';
import { quotaSettings } from './config.js';
import { applyMigrations } from './migrate.js';
import { CollaborationRepository } from './repository.js';
import { servicePasswordStatement } from './service-role.js';

/**
 * 部署期的一次性命令行，以迁移所有者的连接（`ADMIN_OWNER_DATABASE_URL`，Supabase 的 postgres 角色，直连或 session 模式）执行，
 * 不在命令入口里运行：
 * - `--migrate`：按文件名顺序执行全部迁移；
 * - `--service-password`：设置协作专用数据库角色的口令并允许它登录（口令取自 `ADMIN_SERVICE_PASSWORD`，只以 SCRAM 校验值发给数据库）；
 * - `--schema-dry-run` / `--schema-register`：部署时演练或登记数据模式（ADMIN-US-246 步骤三）：读 `ADMIN_SCHEMA_FILE` 的清单、
 *   `ADMIN_TEAM_ID`、`ADMIN_APP_ID` 与发布标识 `ADMIN_RELEASE_ID`，执行者是部署身份。报告写到终端（会升级、已是最新或不能升级，不能升级时
 *   列出前 100 条违规与总数）；不能升级、编号相同而内容不同时退出状态非零，流水线停在这一步；
 * - `--archive-audit`：按策略把审计热表里的旧事件分批移入归档表（`ADMIN_AUDIT_ARCHIVE_AFTER_DAYS` / `ADMIN_AUDIT_KEEP_LATEST`，
 *   至少给一个，`ADMIN_AUDIT_ARCHIVE_BATCH` 可选，见 `audit-archive.ts`），可定期执行，重跑幂等；
 * - 不带参数：初始化一个团队工作区（还需要 `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY` 等，见协作包 README）；可选的
 *   `ADMIN_INITIAL_PROTECTION`（`none` 或 `review`）给出初始主干保护，不给时为需要审核（ADMIN-US-243）。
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
const pool = new pg.Pool({ connectionString: required('ADMIN_OWNER_DATABASE_URL'), max: 1 });
try {
  if (task === 'migrate') {
    console.info('Collaboration migrations applied:', (await applyMigrations(pool)).join(', '));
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
  } else if (task === 'archive-audit') {
    const policy = auditArchivePolicy(process.env);
    console.info(`Collaboration audit events archived: ${await archiveAudit(pool, policy)}`, policy);
  } else {
    const auth = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data, error } = await auth.auth.admin.getUserById(required('ADMIN_INITIAL_USER_ID'));
    // Auth 不可达、密钥不对或用户不存在都原样抛出认证服务的错误，不冒充成「用户未验证」
    if (error) throw error;
    demand(data.user.email && data.user.email_confirmed_at, 'forbidden', '初始管理员必须是认证提供方确认的已验证用户');
    // 第一个数据模式版本：应用实体定义生成的清单文件（产品的清单在 rxdb-admin-template/schema/collaboration-schema.json）
    const schema = parseSchemaManifest(JSON.parse(await readFile(required('ADMIN_SCHEMA_FILE'), 'utf8')));
    console.info(
      await new CollaborationRepository(pool).initialize({
        teamId: required('ADMIN_TEAM_ID'),
        appId: required('ADMIN_APP_ID'),
        name: required('ADMIN_TEAM_NAME'),
        bootstrapKey: required('ADMIN_BOOTSTRAP_KEY'),
        admin: { id: data.user.id, email: data.user.email, verified: true },
        schema,
        protection
      })
    );
  }
} finally {
  await pool.end();
}
