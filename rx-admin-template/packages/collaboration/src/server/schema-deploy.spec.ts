/**
 * 部署登记数据模式与广播差异（ADMIN-US-290 阶段 E2，构建计划 X23）：部署登记在调用方开好的事务里、经同一条连接写平台的工作台与 Admin 的
 * `schema_meta`（协作专用角色只有 SELECT，部署连接才写得了）。连接按 SQL 片段应答；真实读写见 `repository.integration.spec.ts`。
 */
import type { PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import { CollaborationError, type Command, type Identity, type SchemaManifest, type Workspace } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { emptyState } from './pg-workspace.js';
import { deploySchema, signalOf } from './schema-deploy.js';
import { stateChanges } from './state-changes.js';
import { teamSchemaOf } from './team-schema.js';

const deployer: Identity = { id: 'deploy:release-1', email: '', verified: true, deploy: 'release-1' };
const next: SchemaManifest = { ...assetSchema, schemaVersion: assetSchema.schemaVersion + 1 };
const command = (schema: SchemaManifest = next) =>
  ({
    type: 'schema',
    schema,
    expectedVersion: assetSchema.schemaVersion,
    operationId: 'deploy-schema:release-1'
  }) as Extract<Command, { type: 'schema' }>;

interface Statement {
  readonly sql: string;
  readonly params: readonly unknown[];
}
/** 部署连接：按 SQL 片段应答，工作台的版本与各版本的清单随写入变化；`workspace` 为 false 时没有这个工作台，`records` 是主干上的记录。 */
function connection({ workspace = true, records = [] as unknown[] } = {}) {
  const statements: Statement[] = [];
  let workbench = {
    trunk: 'shared',
    schema: teamSchemaOf(assetSchema) as unknown,
    policy: { stages: [], keepApprovals: false, mergeMethod: 'squash' },
    policy_revision: 1
  };
  const manifests = new Map<unknown, unknown>([[assetSchema.schemaVersion, assetSchema]]);
  const answers: [fragment: string, answer: (params: readonly unknown[]) => unknown[]][] = [
    ['JOIN public.admin_workspace_versions v', () => [{ root: 'c0', mainline_versions: 1, storage_bytes: 10 }]],
    [
      'FROM admin_private.workspaces w',
      () => (workspace ? [{ name: 'Team', initial_admin_id: 'admin', member_usage: [] }] : [])
    ],
    ['FROM rx_team.workbenches', () => [workbench]],
    [
      'INSERT INTO rx_team.workbenches',
      params => {
        workbench = { ...workbench, schema: JSON.parse(String(params[3])) as unknown };
        return [];
      }
    ],
    [
      'FROM admin_private.schema_meta',
      params => (manifests.has(params[2]) ? [{ manifest: manifests.get(params[2]) }] : [])
    ],
    [
      'INSERT INTO admin_private.schema_meta',
      params => {
        manifests.set(params[2], JSON.parse(String(params[3])));
        return [];
      }
    ],
    ['FROM rx_team.refs', () => [{ head: 'c1', revision: 1, squashed_by: null }]],
    ['rx_team.pull_lock', () => [{ ok: true }]],
    ['FROM rx_team.records', () => records],
    ['admin_private.broadcast', () => [{ broadcast: null }]]
  ];
  const client = {
    query: async (sql: string, params: readonly unknown[] = []) => {
      statements.push({ sql, params });
      const rows = answers.find(([fragment]) => sql.includes(fragment))?.[1](params) ?? [];
      return { rows, rowCount: rows.length };
    }
  } as unknown as PoolClient;
  return { client, statements };
}
const deploy = (client: PoolClient, user = deployer, schema = next) =>
  deploySchema({ client, user, teamId: 'team', appId: 'app', options: {} }, command(schema));
const writesOf = (statements: readonly Statement[]) =>
  statements.filter(({ sql }) => /\b(INSERT|UPDATE|DELETE)\b/.test(sql));

describe('部署登记数据模式（ADMIN-US-246，ADMIN-US-290 X23）', () => {
  it('新版本：平台的工作台在保存点里升级，再由同一条连接给 schema_meta 插入这一版的清单，留审计与回执并广播 schema 与 audit', async () => {
    const { client, statements } = connection();
    expect(await deploy(client)).toEqual({ schemaVersion: next.schemaVersion });
    const at = (fragment: string) => statements.findIndex(({ sql }) => sql.includes(fragment));
    const meta = at('INSERT INTO admin_private.schema_meta');
    expect(statements[meta].params).toEqual(['team', 'app', next.schemaVersion, JSON.stringify(next)]);
    expect(statements.filter(({ sql }) => sql.includes('INSERT INTO admin_private.schema_meta'))).toHaveLength(1);
    expect(at('SAVEPOINT')).toBeLessThan(at('INSERT INTO rx_team.workbenches'));
    expect(at('INSERT INTO rx_team.workbenches')).toBeLessThan(at('RELEASE SAVEPOINT'));
    expect(at('RELEASE SAVEPOINT')).toBeLessThan(meta);
    expect(at('INSERT INTO public.admin_audit')).toBeGreaterThan(meta);
    expect(at('INSERT INTO admin_private.operations')).toBeGreaterThan(meta);
    const broadcast = statements[statements.length - 1];
    expect(broadcast.sql).toContain('admin_private.broadcast');
    expect(JSON.parse(String(broadcast.params[3]))).toEqual({
      kinds: ['schema', 'audit'],
      prIds: [],
      noticeUserIds: []
    });
  });

  it('不是部署身份、版本没有递增：按 Admin 的守卫拒绝，什么都不写', async () => {
    const member: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
    const denied = connection();
    await expect(deploy(denied.client, member)).rejects.toMatchObject({ code: 'forbidden' });
    expect(writesOf(denied.statements)).toEqual([]);
    const stale = connection();
    await expect(deploy(stale.client, deployer, assetSchema)).rejects.toMatchObject({
      code: 'invalid',
      message: '数据模式版本必须递增'
    });
    expect(writesOf(stale.statements)).toEqual([]);
  });

  it('主干的记录带着系统字段（本机数据库写下的创建与修改时间、创建人与修改人）：照常登记；清单里没有的字段照样逐个报出', async () => {
    const at = '2026-12-23T00:00:00.000Z';
    const row = (fields: Record<string, unknown>) => ({
      record_id: 'c1',
      entity_id: 'c1',
      namespace: 'assets',
      entity: 'AssetCategory',
      fields: { name: '电脑', createdAt: at, updatedAt: at, createdBy: 'u1', updatedBy: null, ...fields }
    });
    const { client } = connection({ records: [row({})] });
    expect(await deploy(client)).toEqual({ schemaVersion: next.schemaVersion });
    const unknown = connection({ records: [row({ retired: 1 })] });
    await expect(deploy(unknown.client)).rejects.toMatchObject({
      code: 'checks',
      details: { total: 1, checks: [{ recordId: 'c1', field: 'retired', message: '字段不受支持' }] }
    });
    expect(writesOf(unknown.statements)).toEqual([]);
  });

  it('主干有记录不满足新清单：checks 列出违规与总数，什么都不写', async () => {
    const records = [{ record_id: 'c1', entity: 'AssetCategory', fields: {} }];
    const { client, statements } = connection({ records });
    const error: unknown = await deploy(client).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'checks', details: { total: 1 } });
    expect((error as CollaborationError).details['checks']).toEqual([
      expect.objectContaining({ recordId: 'c1', field: 'name', message: '必填文本不能为空' })
    ]);
    expect(writesOf(statements)).toEqual([]);
  });

  it('Admin 的检查放行、平台拒绝：照样以 checks 拒绝，记录与总数取平台给的明细，不是内部错误（ADMIN-US-292 AC#7）', async () => {
    // Admin 按实体名认记录，平台连命名空间一起认：命名空间与清单不同的记录只有平台报
    const records = ['c1', 'c2'].map(id => ({
      record_id: id,
      entity_id: id,
      namespace: 'moved',
      entity: 'AssetCategory',
      fields: { name: id }
    }));
    const { client, statements } = connection({ records });
    const error: unknown = await deploy(client).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error).toMatchObject({ code: 'checks', message: '主干数据不符合新的数据模式' });
    expect((error as CollaborationError).details).toEqual({
      checks: ['c1', 'c2'].map(recordId => ({ recordId, field: '$record', message: '实体不受支持' })),
      total: 2
    });
    expect(writesOf(statements)).toEqual([]);
  });

  it('工作台不存在：not_found 写明工作台，不取任何锁', async () => {
    const { client, statements } = connection({ workspace: false });
    const error: unknown = await deploy(client).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error).toMatchObject({ code: 'not_found', details: { workspace: 'team/app' } });
    expect(statements).toHaveLength(1);
  });
});

describe('广播按哪份差异算（ADMIN-US-290 C19）', () => {
  const task = (head: string) => ({ id: 't', head }) as Workspace['tasks'][string];
  const pull = (id: string, revision: number) =>
    ({ id, revision, subscribers: [] }) as unknown as Workspace['prs'][string];
  const before = () => {
    const state = emptyState('team', 'app');
    state.head = 'm0';
    state.tasks = { t: task('c0') };
    state.prs = { p1: pull('p1', 1), p2: pull('p2', 1) };
    return state;
  };
  const none = stateChanges(emptyState('team', 'app'), emptyState('team', 'app'));

  it('平台那一步没有改到行：只有 Admin 自己写的行', () => {
    const state = before();
    expect(signalOf(state, structuredClone(state), none)).toEqual({ ...none, prs: { created: [], updated: [] } });
  });

  it('平台那一步改到的行都算上：新建与改了的变更请求、新的候选与审核、分支头与新登记的分支、主干头、策略与数据模式', () => {
    const state = before();
    const after = structuredClone(state);
    after.head = 'm1';
    after.policy = { version: 2, stages: [] };
    after.schemaVersion = next.schemaVersion;
    after.schema = next;
    after.tasks = { t: task('c1'), u: { ...task('d0'), id: 'u' } };
    after.prs = { ...after.prs, p1: pull('p1', 2), p3: pull('p3', 0) };
    after.candidates = { k: { id: 'k', prId: 'p1' } as Workspace['candidates'][string] };
    after.reviews = [{ id: 'r', prId: 'p1' } as Workspace['reviews'][number]];
    const signal = signalOf(state, after, none);
    expect(signal.shared).toEqual({ from: 'm0', to: 'm1' });
    expect(signal.policy).toEqual({ version: 2, stages: [] });
    expect(signal.schema).toBe(next);
    expect(signal.heads).toEqual({ t: { from: 'c0', to: 'c1' } });
    expect(signal.tasks.map(item => item.id)).toEqual(['u']);
    expect(signal.prs.created.map(item => item.id)).toEqual(['p3']);
    expect(signal.prs.updated.map(item => item.id)).toEqual(['p1']);
    expect(signal.candidates.map(item => item.id)).toEqual(['k']);
    expect(signal.reviews.map(item => item.id)).toEqual(['r']);
  });

  it('Admin 改到的变更请求（例如只加了订阅者）并进来，两边都改的只算一次', () => {
    const state = before();
    const after = structuredClone(state);
    after.prs = { ...after.prs, p1: pull('p1', 2) };
    const admin = { ...none, prs: { created: [], updated: [after.prs['p1'], after.prs['p2']] } };
    expect(signalOf(state, after, admin).prs.updated.map(item => item.id)).toEqual(['p1', 'p2']);
  });
});
