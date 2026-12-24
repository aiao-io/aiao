import { auditArchiveCronSql, auditArchiveSql } from './audit-archive.js';
import { callerGrantsSql } from './caller-grants.js';
import { invitationsSql } from './invitations.js';
import { membersSql } from './members.js';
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

/** 渲染结果里一个函数的定义（从 CREATE 到 `$$;`），用来核对函数体里的语句顺序。 */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  return sql.slice(start, sql.indexOf('\n$$;', start));
}
/**
 * 比较交换的预期值（版本、代次）为 NULL 时以 invalid 拒绝、细节点名参数，排在任何比较之前；比较用 IS DISTINCT FROM，不让 NULL 悄悄
 * 跳过核对（`x <> NULL` 是 NULL，IF 不成立）。
 */
function expectNullExpectedRejected(body: string, parameter: string): void {
  const check = `  IF ${parameter} IS NULL THEN\n    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = '${parameter} must not be null';`;
  expect(body, parameter).toContain(check);
  expect(body.indexOf(check)).toBeLessThan(body.indexOf(`IS DISTINCT FROM ${parameter}`));
  expect(body).not.toMatch(new RegExp(`<> (coalesce\\()?${parameter}`));
}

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
    // 授权函数在同一个文件里、先于作用域函数建：作用域函数照常在建时校验函数体
    expect(sql).not.toContain('check_function_bodies');
  });

  it('US-335 只要成员表与作用域：不建、不授权授权函数；作用域函数的函数体推迟到调用时解析，授权函数可以晚于本文件装', () => {
    const sql = callerGrantsSql({ members, scope: 'team:{team_id}', parts: ['members-table', 'scopes'] });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS team_private.members (');
    expect(sql).not.toMatch(/FUNCTION public\.rx_caller_grants\(/);
    const scopes = sql.indexOf('CREATE OR REPLACE FUNCTION public.rx_caller_scopes(p_permission text)');
    const deferred = sql.indexOf('SET LOCAL check_function_bodies = off;');
    expect(scopes).toBeGreaterThan(0);
    // 只在本事务里生效（SET LOCAL），放在成员表之后、作用域函数之前：成员表的语句照常校验
    expect(deferred).toBeGreaterThan(sql.indexOf('REVOKE ALL ON team_private.members'));
    expect(deferred).toBeLessThan(scopes);
    expect(sql.indexOf('BEGIN;')).toBeLessThan(deferred);
    expect(sql).toContain('FROM public.rx_caller_grants() AS caller');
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
    expect(sql).not.toContain('check_function_bodies');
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

describe('membersSql', () => {
  const base = { members, partitionTable: { table: 'team_private.teams' }, scope: 'team:{team_id}' };

  it('默认输出列成员、改权限与退出三个定义者函数，先锁分区行，改权限的调用者要邮箱已验证', () => {
    const sql = membersSql(base);
    expect(sql).toContain('BEGIN;');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.rx_member_list(p_team_id text)');
    expect(sql).toContain("AND ('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))");
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.rx_member_set_permissions(');
    expect(sql).toContain('  p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer)');
    expect(sql).toContain('PERFORM 1 FROM team_private.teams w WHERE w.team_id = p_team_id FOR NO KEY UPDATE;');
    expect(sql).not.toMatch(/FROM team_private\.teams w WHERE [^;]* FOR UPDATE;/);
    expect(sql).toContain('v_actor team_private.members%ROWTYPE;');
    expect(sql).toContain(
      "  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions)\n" +
        '    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL);'
    );
    expect(sql).toContain(
      "v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[];"
    );
    expect(sql).toContain("RAISE EXCEPTION 'state' USING ERRCODE = '22023'");
    expect(sql).toContain("RETURN jsonb_build_object('teamId', p_team_id, 'userId', p_user_id,");
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.rx_member_leave(p_team_id text)');
    expect(sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.rx_member_set_permissions(text, text, text[], integer) TO authenticated;'
    );
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
    expect(sql).toContain('COMMIT;');
    expect(sql).not.toContain('{{');
  });

  it('改权限的预期代次为 NULL 时以 invalid 拒绝、点名参数，不跳过代次的比较交换', () => {
    expectNullExpectedRejected(
      functionBody(membersSql(base), 'public.rx_member_set_permissions'),
      'p_expected_generation'
    );
  });

  it('作用域前缀跟着 scope 走：tenant: 前缀、分区表的键列另起名、不核邮箱、函数放进私有 schema', () => {
    const sql = membersSql({
      members: { table: 'public.demo_tenant_members', partition: ['tenant_id'] },
      partitionTable: { table: 'public.demo_tenants', columns: ['id'] },
      scope: 'tenant:{tenant_id}',
      verifiedEmail: false,
      functions: {
        list: 'demo_private.tenant_member_list',
        setPermissions: 'demo_private.tenant_set_permissions',
        leave: 'demo_private.tenant_leave'
      },
      transaction: false
    });
    expect(sql).not.toContain('BEGIN;');
    expect(sql).not.toContain('COMMIT;');
    expect(sql).not.toContain('team');
    expect(sql).not.toContain('email_confirmed_at');
    expect(sql).toContain("AND ('tenant:' || p_tenant_id) = ANY (public.rx_caller_scopes('read'))");
    expect(sql).toContain('PERFORM 1 FROM public.demo_tenants w WHERE w.id = p_tenant_id FOR NO KEY UPDATE;');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION demo_private.tenant_set_permissions(');
    expect(sql).toContain("RETURN jsonb_build_object('tenantId', p_tenant_id, 'userId', p_user_id,");
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION demo_private.tenant_leave(text) TO authenticated;');
  });

  it('两个分区列：入参与作用域键按分区列拼出；只要改权限一部分', () => {
    const sql = membersSql({
      members: { table: 'org_core.people', partition: ['org_id', 'unit_id'] },
      partitionTable: { table: 'org_core.units' },
      scope: 'org:{org_id}/unit:{unit_id}',
      scopesFunction: 'org_core.caller_scopes',
      parts: ['permissions'],
      executors: ['authenticated', 'service_role']
    });
    expect(sql).not.toContain('rx_member_list');
    expect(sql).not.toContain('rx_member_leave');
    expect(sql).toContain(
      '  p_org_id text, p_unit_id text, p_user_id text, p_permissions text[], p_expected_generation integer)'
    );
    expect(sql).toContain(
      'PERFORM 1 FROM org_core.units w WHERE w.org_id = p_org_id AND w.unit_id = p_unit_id FOR NO KEY UPDATE;'
    );
    expect(sql).toContain("RETURN jsonb_build_object('orgId', p_org_id, 'unitId', p_unit_id, 'userId', p_user_id,");
    expect(sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.rx_member_set_permissions(text, text, text, text[], integer) TO authenticated, service_role;'
    );
  });

  it('列成员按作用域键模式判读权限，模式里每个分区列都换成入参', () => {
    const sql = membersSql({
      members: { table: 'org_core.people', partition: ['org_id', 'unit_id'] },
      partitionTable: { table: 'org_core.units' },
      scope: 'org:{org_id}/unit:{unit_id}',
      scopesFunction: 'org_core.caller_scopes',
      parts: ['list']
    });
    expect(sql).toContain("AND ('org:' || p_org_id || '/unit:' || p_unit_id) = ANY (org_core.caller_scopes('read'))");
  });

  it('参数不合规时报错', () => {
    expect(() => membersSql({ ...base, scope: 'team:{tenant_id}' })).toThrow(SqlTemplateError);
    expect(() => membersSql({ ...base, partitionTable: { table: 'team_private.teams', columns: [] } })).toThrow(
      /partitionTable.columns/
    );
    expect(() => membersSql({ ...base, vocabulary: ['read', 'edit'] })).toThrow(/manage/);
    expect(() => membersSql({ ...base, vocabulary: ['edit', 'manage'] })).toThrow(/read/);
    expect(() => membersSql({ ...base, executors: [] })).toThrow(/at least one role/);
    expect(() => membersSql({ ...base, functions: { leave: 'rx_member_leave' } })).toThrow(/schema-qualified/);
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
    expect(sql).not.toContain('{{');
  });

  it('投影的 UNION ALL 在子查询里，作用域只在外层判定一次：放在视图顶层会被展平，security_barrier 不起作用', () => {
    const sql = auditArchiveSql({ ...base, parts: ['projection'], transaction: false });
    expect(sql).toContain(
      [
        'CREATE OR REPLACE VIEW public.audit_all WITH (security_barrier = true) AS',
        '  SELECT u.tenant_id, u.id, u.actor_id, u.action, u.details, u.created_at, u.seq FROM (',
        '    SELECT h.tenant_id, h.id, h.actor_id, h.action, h.details, h.created_at, h.seq FROM public.audit_events h',
        '    UNION ALL',
        '    SELECT r.tenant_id, r.id, r.actor_id, r.action, r.details, r.created_at, r.seq FROM public.audit_events_archive r',
        '  ) u',
        "  WHERE 'tenant:' || u.tenant_id = ANY ((SELECT public.rx_caller_scopes('read'))::text[]);",
        'REVOKE ALL ON public.audit_all FROM PUBLIC, anon, authenticated;',
        'GRANT SELECT ON public.audit_all TO authenticated;'
      ].join('\n')
    );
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

  it('四条命令都以 FOR NO KEY UPDATE 锁分区行：邀请表等外键引用它时取的 KEY SHARE 不与它冲突', () => {
    const sql = invitationsSql(base);
    const lock = 'PERFORM 1 FROM team_private.teams w WHERE w.team_id = p_team_id FOR NO KEY UPDATE;';
    expect(sql.split(lock)).toHaveLength(5);
    expect(sql).not.toMatch(/FROM team_private\.teams w WHERE [^;]* FOR UPDATE;/);
  });

  it('邀请与撤销的预期版本为 NULL 时以 invalid 拒绝、点名参数，不跳过版本的比较交换（邀请不传时仍按默认的 0）', () => {
    const sql = invitationsSql(base);
    const invite = functionBody(sql, 'public.rx_invitation_invite');
    expect(invite).toContain('  p_expected_version integer DEFAULT 0)');
    expectNullExpectedRejected(invite, 'p_expected_version');
    expect(invite).toContain('IF coalesce(v_previous.version, 0) IS DISTINCT FROM p_expected_version THEN');
    const revoke = functionBody(sql, 'public.rx_invitation_revoke');
    expectNullExpectedRejected(revoke, 'p_expected_version');
    expect(revoke).toContain('IF v_invitation.version IS DISTINCT FROM p_expected_version THEN');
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

  it('预览的准入函数：和「已登录」一起先问，按顺序收分区列，答 true 才往下；不给时不出现，名字不合规时报错', () => {
    const preview = functionBody(
      invitationsSql({ ...base, previewGate: 'app_private.caller_admitted' }),
      'public.rx_invitation_preview'
    );
    expect(preview).toContain(
      'IF auth.uid() IS NULL OR app_private.caller_admitted(p_team_id) IS NOT TRUE THEN\n    RETURN NULL;\n  END IF;'
    );
    const partitioned = functionBody(
      invitationsSql({
        ...base,
        members: { table: 'org.people', partition: ['org_id', 'unit_id'] },
        previewGate: 'app_private.caller_admitted'
      }),
      'public.rx_invitation_preview'
    );
    expect(partitioned).toContain('OR app_private.caller_admitted(p_org_id, p_unit_id) IS NOT TRUE THEN');
    expect(functionBody(invitationsSql(base), 'public.rx_invitation_preview')).toContain(
      'IF auth.uid() IS NULL THEN\n'
    );
    expect(() => invitationsSql({ ...base, previewGate: 'gate(); DROP TABLE x' })).toThrow(/previewGate/);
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
