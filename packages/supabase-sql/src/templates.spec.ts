import { auditArchiveCronSql, auditArchiveSql } from './audit-archive.js';
import { callerGrantsSql } from './caller-grants.js';
import { invitationsSql } from './invitations.js';
import { quotaSql } from './quota.js';
import { SqlTemplateError } from './template.js';

const members = { table: 'team_private.members', partition: ['team_id'] };
const auditColumns = [
  { name: 'actor_id', type: 'text' },
  { name: 'action', type: 'text' },
  { name: 'details', type: 'jsonb' },
  { name: 'created_at', type: 'timestamptz' },
  { name: 'seq', type: 'bigint' }
];

describe('callerGrantsSql', () => {
  it('默认输出成员表、授权函数与按权限取作用域的函数，包在一个事务里', () => {
    const sql = callerGrantsSql({ members, scope: 'team:{team_id}' });
    expect(sql).toContain('BEGIN;');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS team_private.members (');
    expect(sql).toContain("CONSTRAINT members_permissions_known CHECK (permissions <@ ARRAY['read', 'edit', 'comment'");
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.rx_caller_grants()');
    expect(sql).toContain("SELECT 'team:' || m.team_id AS scope, m.permissions");
    expect(sql).toContain('u.email_confirmed_at IS NOT NULL');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.rx_caller_grants() TO authenticated;');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.rx_caller_scopes(p_permission text)');
    expect(sql).toContain('COMMIT;');
    expect(sql).not.toContain('{{');
  });

  it('只要授权函数：个人分区、不核邮箱、换函数名与执行角色', () => {
    const sql = callerGrantsSql({
      members,
      scope: 'team:{team_id}',
      parts: ['grants'],
      verifiedEmail: false,
      personalScope: { prefix: 'user:', permissions: ['read', 'edit'] },
      grantsFunction: 'app.caller_grants',
      executors: ['authenticated', 'service_role'],
      transaction: false
    });
    expect(sql).not.toContain('CREATE TABLE');
    expect(sql).not.toContain('rx_caller_scopes');
    expect(sql).not.toContain('BEGIN;');
    expect(sql).toContain('IF auth.uid() IS NULL THEN');
    expect(sql).not.toContain('u.email_confirmed_at IS NOT NULL');
    expect(sql).toContain("SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]");
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION app.caller_grants() TO authenticated, service_role;');
  });

  it('参数不合规时报错', () => {
    expect(() =>
      callerGrantsSql({ members: { table: 'members', partition: ['team_id'] }, scope: '{team_id}' })
    ).toThrow(SqlTemplateError);
    expect(() => callerGrantsSql({ members: { table: 'a.members', partition: [] }, scope: 'x' })).toThrow(
      /at least one column/
    );
    expect(() => callerGrantsSql({ members, scope: '{team_id}', executors: [] })).toThrow(/at least one role/);
  });
});

describe('auditArchiveSql', () => {
  const base = {
    hotTable: 'public.audit_events',
    partition: { table: 'public.tenants', columns: ['tenant_id'] },
    columns: auditColumns,
    projection: { view: 'public.audit_all', scope: 'tenant:{tenant_id}' }
  };

  it('默认输出热表（只给写入角色 INSERT）、归档表与归档函数、合并只读投影', () => {
    const sql = auditArchiveSql({ ...base, writerRoles: ['audit_writer'] });
    expect(sql).toContain('  seq bigint GENERATED ALWAYS AS IDENTITY,');
    expect(sql).toContain('  created_at timestamptz NOT NULL DEFAULT now(),');
    expect(sql).toContain('GRANT INSERT ON public.audit_events TO audit_writer;');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.audit_events_archive (');
    expect(sql).toContain('  seq bigint NOT NULL,');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.archive_audit(');
    expect(sql).toContain('FOR UPDATE OF a SKIP LOCKED');
    expect(sql).toContain("WHERE 'tenant:' || h.tenant_id = ANY ((SELECT public.rx_caller_scopes('read'))::text[])");
    expect(sql).not.toContain('{{');
  });

  it('只要归档：部分索引、拒绝的角色与默认批量都按参数', () => {
    const sql = auditArchiveSql({
      ...base,
      parts: ['archive'],
      indexes: [{ name: 'audit_events_archive_pr', column: 'pr_id' }],
      deniedRoles: ['PUBLIC', 'anon', 'authenticated', 'app_service'],
      defaultBatch: 100
    });
    expect(sql).not.toContain('CREATE OR REPLACE VIEW');
    expect(sql).not.toContain('GENERATED ALWAYS AS IDENTITY');
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS audit_events_archive_pr ON public.audit_events_archive (tenant_id, pr_id, seq)\n  WHERE pr_id IS NOT NULL;'
    );
    expect(sql).toContain('p_batch integer DEFAULT 100');
    expect(sql).toContain('FROM PUBLIC, anon, authenticated, app_service;');
  });

  it('列里缺序号列或时间列、要投影却没给投影参数时报错', () => {
    expect(() => auditArchiveSql({ ...base, columns: auditColumns.slice(0, 4) })).toThrow(/seq column/);
    expect(() => auditArchiveSql({ ...base, projection: undefined })).toThrow(/needs projection/);
    expect(() => auditArchiveSql({ ...base, columns: [...auditColumns, { name: 'x', type: 'text; drop' }] })).toThrow(
      /unsupported type/
    );
  });
});

describe('auditArchiveCronSql', () => {
  it('每次调度调用一次归档函数，作业名覆盖同名作业', () => {
    const sql = auditArchiveCronSql({
      archiveFunction: 'public.archive_audit',
      jobName: 'archive-audit',
      schedule: '*/10 * * * *',
      olderThan: '90 days',
      keepLatest: 1000,
      batch: 500
    });
    expect(sql).toContain('CREATE EXTENSION IF NOT EXISTS pg_cron;');
    expect(sql).toContain(
      "SELECT cron.schedule('archive-audit', '*/10 * * * *', 'SELECT public.archive_audit(interval ''90 days'', 1000, 500)');"
    );
  });

  it('两项策略都没给、表达式或时长不合规时报错', () => {
    const base = { archiveFunction: 'public.archive_audit', jobName: 'job', schedule: '0 * * * *' };
    expect(() => auditArchiveCronSql(base)).toThrow(/olderThan, keepLatest/);
    expect(() => auditArchiveCronSql({ ...base, olderThan: "1 day'; drop" })).toThrow(/olderThan/);
    expect(() => auditArchiveCronSql({ ...base, keepLatest: 1, schedule: 'now; drop' })).toThrow(/cron/);
    expect(() => auditArchiveCronSql({ ...base, keepLatest: -1 })).toThrow(/keepLatest/);
    expect(() => auditArchiveCronSql({ ...base, keepLatest: 1, jobName: 'Job!' })).toThrow(/jobName/);
  });
});

describe('invitationsSql', () => {
  const base = {
    members,
    invitationsTable: 'team_private.invitations',
    partitionTable: { table: 'team_private.teams', titleColumn: 'name', titleKey: 'team' }
  };

  it('默认收原始令牌：摘要在函数里算，命令与预览都在', () => {
    const sql = invitationsSql(base);
    expect(sql).toContain(
      "CONSTRAINT invitations_state_check CHECK (state IN ('pending', 'revoked', 'accepted', 'declined'))"
    );
    expect(sql).toContain(
      'CREATE OR REPLACE FUNCTION public.rx_invitation_preview(\n  p_team_id text, p_invitation_id text, p_token text)'
    );
    expect(sql).toContain("i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')");
    expect(sql).toContain("RETURN jsonb_build_object('status', 'joinable', 'team', v_team,");
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.rx_invitation_accept(');
    expect(sql).toContain("jsonb_build_object('teamId', p_team_id, 'userId', auth.uid()::text)");
    expect(sql).not.toContain('{{');
  });

  it('只要状态约束与预览、调用方传摘要、换函数名', () => {
    const sql = invitationsSql({
      ...base,
      parts: ['states', 'preview'],
      tokenArgument: 'hash',
      functions: { preview: 'app.invitation_preview' }
    });
    expect(sql).not.toContain('CREATE TABLE');
    expect(sql).not.toContain('rx_invitation_accept');
    expect(sql).toContain('p_token_hash text)');
    expect(sql).toContain('i.token_hash = p_token_hash');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION app.invitation_preview(text, text, text) TO authenticated;');
  });

  it('有效期上限不合规时报错', () => {
    expect(() => invitationsSql({ ...base, maxLifetimeMs: 0 })).toThrow(/maxLifetimeMs/);
  });
});

describe('quotaSql', () => {
  const base = {
    limitsTable: 'public.quota_limits',
    usageTable: 'public.quota_usage',
    partition: ['tenant_id'],
    metrics: [
      { usage: 'storage_bytes', limit: 'quota_storage', member: 'member_bytes' },
      { usage: 'versions', limit: 'quota_versions' }
    ],
    memberUsageTable: 'public.members'
  };

  it('默认输出两张表、限额与用量列、成员份额列与计量函数', () => {
    const sql = quotaSql({ ...base, serviceRoles: ['app_service'], meterRoles: ['app_service'] });
    expect(sql).toContain('ALTER TABLE public.quota_limits ADD COLUMN IF NOT EXISTS quota_storage bigint;');
    expect(sql).toContain(
      '(quota_storage IS NULL OR quota_storage > 0) AND (quota_versions IS NULL OR quota_versions > 0)'
    );
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS storage_bytes bigint NOT NULL DEFAULT 0;');
    expect(sql).toContain(
      'ALTER TABLE public.members ADD COLUMN IF NOT EXISTS member_bytes bigint NOT NULL DEFAULT 0;'
    );
    expect(sql).toContain('GRANT UPDATE (storage_bytes, versions) ON public.quota_usage TO app_service;');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.consume_quota(');
    expect(sql).toContain('storage_bytes = u.storage_bytes + p_storage_bytes, versions = u.versions + p_versions');
    expect(sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.consume_quota(text, bigint, bigint, bigint, bigint) TO app_service;'
    );
    expect(sql).not.toContain('{{');
  });

  it('只要列：不建表、不建计量函数、不授权', () => {
    const sql = quotaSql({ ...base, parts: ['columns'], notify: false });
    expect(sql).not.toContain('CREATE TABLE');
    expect(sql).not.toContain('consume_quota');
    expect(sql).not.toContain('GRANT');
    expect(sql).not.toContain('NOTIFY');
  });

  it('没有计量项、成员份额没给表时报错', () => {
    expect(() => quotaSql({ ...base, metrics: [] })).toThrow(/at least one metric/);
    expect(() => quotaSql({ ...base, memberUsageTable: undefined })).toThrow(/memberUsageTable/);
  });
});
