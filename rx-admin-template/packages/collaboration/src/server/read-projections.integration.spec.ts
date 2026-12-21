import { pgTeamStore } from '@aiao/rx-plugin-team/server';
import {
  checkCommitExchangeBatch,
  computeCommitExchangeRecordFingerprint,
  parseCommitExchangeRecord,
  serializeCommitExchangeRecord,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listedInStages, reviewExclusion } from '../approval.js';
import { withFingerprint } from '../commit.js';
import { taskCommit, unitsOf } from '../commit.testing.js';
import type { Command, Commit, Identity, Permission, Records, Resolution, Stage } from '../model.js';
import { CollaborationReader, type ExchangeBranch } from '../reader.js';
import { rolePresets } from '../roles.js';
import {
  noticeOf,
  noticeRowOf,
  prOf,
  taskOf,
  taskRowOf,
  type NoticePageRow,
  type NoticeRow,
  type PrRow,
  type SucceededTaskRow,
  type TaskPageRow
} from '../rows.js';
import { namespaceOf } from '../schema.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { pgPlatformReads } from './pg-platform-reads.testing.js';
import { pgReadSource } from './pg-read.js';
import { emptyState, PgWorkspaceWriter } from './pg-workspace.js';
import { noEffects } from './plan.js';
import { RoutedRepository } from './platform-route.testing.js';
import { defaultQuota } from './quota.js';
import { stateChanges } from './state-changes.js';
import { adminBroadcastsOf, teamTopic } from './team-broadcast.testing.js';
import { teamRecordsOf } from './team-keys.js';
import { asMember, inviteLifetime, joinTeam, setTeamMember } from './team-members.testing.js';
import { mergeMessage } from './team-rules.js';
import { teamTables } from './team-tables.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-219 的数据库边界：public 下的只读投影与读取函数按成员资格裁决可见范围（跨团队、跨应用、被撤成员、匿名一律读不到，
 * 通知与回执只读本人的，邀请只对管理者可见），任何写入都被拒绝，敏感列不出现在投影里；团队私有频道（平台的 realtime.messages
 * 策略，ADMIN-US-290 阶段 E1 起 Admin 不再另设频道）只让可读成员接收广播与在线状态、只能上报在线状态；命令事务提交后才有广播，
 * 回滚则没有，载荷只含修订号、类别与标识。
 * 身份按 PostgREST 与 Realtime 的做法注入：`SET LOCAL ROLE` 加 `request.jwt.claims`。
 */
let db: TestDatabase;
let pool: pg.Pool;
let repository: RoutedRepository;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('matrix-admin');
const reviewer = person('matrix-reviewer');
const revoked = person('matrix-revoked');
const outsider = person('matrix-outsider');
const sideApp = person('matrix-side-app');
const teamId = randomUUID();
const own = { teamId, appId: 'assets' };
const otherTeam = { teamId: randomUUID(), appId: 'assets' };
// 成员资格按团队算（ADMIN-US-290 阶段 M）：另一个应用的工作台放在另一个团队里，两边的成员才互不相同
const otherApp = { teamId: randomUUID(), appId: 'other-app' };
// 失效通知与撤权事件在平台的团队私有频道上（ADMIN-US-290 阶段 E1）：频道按团队，三个工作台各在自己的团队里
const topic = (workspace: { teamId: string; appId: string }) => teamTopic(workspace.teamId);
const command = (data: Record<string, unknown>) => ({ operationId: randomUUID(), ...data }) as Command;
const op = (actor: Identity, data: Record<string, unknown>, workspace = own) =>
  repository.operation(actor, workspace.teamId, workspace.appId, command(data));

/**
 * 写下一个双父形状的合并版本（ADMIN-US-275 AC#6 的旧数据形状；ADMIN-US-290 阶段 C 起是平台 `mergeMethod: 'merge'` 写下的形状）：种类
 * merge，第一父是主干头、第二父是分支头，单元是合并结果相对主干头的增量；经平台的存储接口写下（同平台双父合并的写法：提交、主干内容、
 * 主干序号与侧枝归组、共享引用推进）。Admin 的合并命令只写压缩合并版本，所以直接经存储接口写入。
 */
async function legacyMerge(
  workspace: { teamId: string; appId: string },
  input: { head: string; source: string; side: readonly string[]; title: string; before: Records; after: Records }
): Promise<string> {
  const id = randomUUID();
  const changes = diffAssets(input.before, input.after);
  const record = withFingerprint({
    commitId: id,
    parentIds: [input.head, input.source],
    kind: 'merge',
    message: mergeMessage(input.title),
    authorId: admin.id,
    createdAt: new Date().toISOString(),
    units: unitsOf(changes, id)
  });
  const touched = new Set(changes.map(change => change.entityId));
  const upsert = Object.fromEntries(Object.entries(input.after).filter(([recordId]) => touched.has(recordId)));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const store = pgTeamStore(client);
    await store.insertCommits(workspace, [parseCommitExchangeRecord(record)], admin.id);
    await store.writeRecords(workspace, teamRecordsOf(upsert, namespaceOf(assetSchema)), []);
    await store.recordMerge(workspace, id, input.side);
    const trunk = await store.lockRef(workspace, 'shared');
    if (trunk?.head !== input.head) throw new Error('the trunk moved while writing the two-parent merge');
    await store.writeRef(workspace, 'shared', id, trunk, admin.id);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return id;
}

/**
 * 以 PostgREST 的方式在一个只读事务里扮演某个身份：登录用户为 authenticated 角色加 JWT 声明，未登录为 anon。
 * PostgREST v14 与 Realtime 设置 `request.jwt.claims`，Supabase 现行的 `auth.uid()` 读它；裸镜像自带的旧版 `auth.uid()`
 * 只读 `request.jwt.claim.sub`，两个都设上，矩阵就不依赖装的是哪一版。
 */
async function as<T>(who: Identity | 'anon', work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (who === 'anon') await client.query('SET LOCAL ROLE anon');
    else {
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
      );
    }
    return await work(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
/** 单独一个事务里执行一条语句：成功返回 'ok'，失败返回错误消息（失败会中止事务，所以每条单独执行）。 */
const attempt = (who: Identity | 'anon', sql: string, params: unknown[] = []) =>
  as(who, async client => {
    try {
      await client.query(sql, params);
      return 'ok';
    } catch (error) {
      return (error as Error).message;
    }
  });
/** 某个身份能看到的、属于 `workspace` 的行数。 */
const visible = (who: Identity | 'anon', relation: string, workspace = own) =>
  as(who, async client => {
    const result = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.${relation} WHERE team_id = $1 AND app_id = $2`,
      [workspace.teamId, workspace.appId]
    );
    return result.rows[0].count;
  });

/** 客户端读取的全部 public 关系：本故事新增的只读视图，以及此前已有的带 RLS 的公开表。 */
const projections = [
  'admin_workspaces',
  'admin_members',
  'admin_invitations',
  'admin_tasks',
  // Admin 附表的只读投影（ADMIN-US-290 阶段 E2，D-49 第 2 项）：变更请求、候选与审核的平台部分读命令入口的 GET，Admin 的部分读这三个
  'admin_pull_meta',
  'admin_candidate_meta',
  'admin_review_meta',
  'admin_threads',
  'admin_comments',
  'admin_notifications',
  'admin_receipts',
  'admin_schemas',
  // 审计事件（热表与归档表合在一起，ADMIN-US-217 AC#6）：审计分页与最近一窗读它
  'admin_audit_events',
  'admin_audit',
  'admin_changes',
  'admin_workspace_versions'
];
/** 读取函数与调用方式（参数之外的部分由用例补上团队与应用）。 */
const functions: [name: string, args: (head: string) => string][] = [
  // 分支页每行的概览（迁移 202612040253，ADMIN-US-253）
  ['admin_branch_overview', () => `ARRAY['task']`],
  // 审计分页（迁移 202612060259，ADMIN-US-217 AC#6、ADMIN-US-259）：热表与归档表各自带上限地取再合并；按动作、按操作者与两者同时
  // 筛选时，非成员、别的应用与被撤成员同样只拿到 NULL
  ['admin_audit_page', () => 'NULL, 10'],
  ['admin_audit_page', () => `NULL, 10, NULL, NULL, ARRAY['invite', 'accept_invite']`],
  ['admin_audit_page', () => `NULL, 10, NULL, NULL, NULL, '${admin.id}'`],
  ['admin_audit_page', () => `NULL, 10, NULL, NULL, ARRAY['policy'], '${admin.id}'`],
  // 团队页的分支与通知窗口（迁移 202612090248，ADMIN-US-248 AC#1）：先判定成员资格，再按 seq 倒序带上限地走索引（变更请求窗口
  // admin_pr_page 随阶段 E2 删掉，读平台命令入口的 GET pull-page）
  ['admin_task_page', () => `'${admin.id}', NULL, 10`],
  ['admin_notice_page', () => 'NULL, 10']
];
let sharedHead = '';
/** 共享分支的根（初始化时写下的 baseline 提交）。 */
let root = '';
/** 上传的两个任务提交（JSON 形态），用来核对下发接口原样交回。 */
const uploaded: Record<string, Commit> = {};

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-projections' });
  pool = db.pool;
  // 读取判定要求调用者邮箱已验证（ADMIN-US-280）：临时库没有 GoTrue，以之读取的账号都登记为已验证
  await registerUsers(db, [admin, reviewer, revoked, outsider, sideApp]);
  repository = new RoutedRepository(pool);
  const seed = (workspace: { teamId: string; appId: string }, owner: Identity, name: string) =>
    repository.initialize({ ...workspace, name, bootstrapKey: randomUUID(), admin: owner, schema: assetSchema });
  await seed(own, admin, 'Matrix');
  await seed(otherTeam, outsider, 'Other team');
  await seed(otherApp, sideApp, 'Other app');
  await op(admin, { type: 'policy', stages: [], expectedVersion: 1 });
  // 成员与邀请经平台的成员与邀请命令（ADMIN-US-290 阶段 M）
  await joinTeam(pool, teamId, admin, reviewer, ['read', 'comment', 'review']);
  await joinTeam(pool, teamId, admin, revoked, ['read']);
  await asMember(pool, admin, 'rx_team_invite', {
    p_team_id: teamId,
    p_invitation_id: 'pending',
    p_email: person('matrix-pending').email,
    p_permissions: ['read'],
    p_expires_at: Date.now() + inviteLifetime,
    p_expected_version: 0
  });
  const category: Records = { category: { entity: 'AssetCategory', fields: { name: 'Computers' } } };
  root = (
    await pool.query<{ id: string }>(
      `SELECT id FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'`,
      [own.teamId, own.appId]
    )
  ).rows[0].id;
  await op(admin, { type: 'task', id: 'task', name: 'Task', expectedHead: root });
  uploaded['commit-1'] = taskCommit({
    id: 'commit-1',
    parent: root,
    authorId: admin.id,
    message: 'First',
    changes: diffAssets({}, category)
  });
  await op(admin, {
    type: 'upload',
    register: null,
    taskId: 'task',
    expectedHead: root,
    commits: [uploaded['commit-1']]
  });
  await op(admin, { type: 'pr', id: 'pr', taskId: 'task', title: 'First', description: '', target: 'shared' });
  await op(admin, { type: 'pr_state', prId: 'pr', status: 'review', expectedRevision: 0 });
  const first = await op(admin, { type: 'candidate', prId: 'pr', expectedRevision: 1, resolutions: [] });
  const merged = await op(admin, {
    type: 'merge',
    prId: 'pr',
    candidateId: first['candidateId'],
    expectedSource: 'commit-1',
    expectedTarget: root
  });
  sharedHead = String(merged['head']);
  await op(admin, { type: 'task', id: 'task-2', name: 'Second', expectedHead: sharedHead });
  uploaded['commit-2'] = taskCommit({
    id: 'commit-2',
    parent: sharedHead,
    authorId: admin.id,
    message: 'Second',
    changes: diffAssets(category, { category: { entity: 'AssetCategory', fields: { name: 'Laptops' } } })
  });
  await op(admin, {
    type: 'upload',
    register: null,
    taskId: 'task-2',
    expectedHead: sharedHead,
    commits: [uploaded['commit-2']]
  });
  await op(admin, { type: 'pr', id: 'pr-2', taskId: 'task-2', title: 'Second', description: '', target: 'shared' });
  await op(admin, { type: 'pr_state', prId: 'pr-2', status: 'review', expectedRevision: 0 });
  const second = await op(admin, { type: 'candidate', prId: 'pr-2', expectedRevision: 1, resolutions: [] });
  await op(reviewer, {
    type: 'review',
    prId: 'pr-2',
    candidateId: second['candidateId'],
    expectedSource: 'commit-2',
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  // 管理员提及审核者、审核者回复：两人各收到一条通知
  await op(admin, {
    type: 'thread',
    id: 'thread',
    prId: 'pr-2',
    candidateId: null,
    recordId: null,
    field: null,
    body: 'Matrix discussion',
    required: false,
    mentions: [reviewer.id]
  });
  await op(reviewer, { type: 'reply', threadId: 'thread', body: 'Matrix reply', mentions: [] });
  await setTeamMember(pool, teamId, admin, revoked.id, []);
}, 120_000);
afterAll(async () => {
  await db?.stop();
}, 20000);

describe('ADMIN-US-219 public read projections and private channel authorization', () => {
  it('shows every projection to a readable member of the team and application, and nothing to anyone else', async () => {
    for (const relation of projections) {
      expect(await visible(admin, relation), `${relation} for a member`).toBeGreaterThan(0);
      for (const [who, label] of [
        [outsider, 'another team'],
        [sideApp, 'another application'],
        [revoked, 'a revoked member']
      ] as const)
        expect(await visible(who, relation), `${relation} for ${label}`).toBe(0);
      expect(await attempt('anon', `SELECT 1 FROM public.${relation} LIMIT 1`), `${relation} for anon`).toMatch(
        /permission denied/
      );
    }
    // 跨团队、跨应用的身份本身有效：它们看得到自己的工作区
    expect(await visible(outsider, 'admin_workspaces', otherTeam)).toBe(1);
    expect(await visible(sideApp, 'admin_workspaces', otherApp)).toBe(1);
    expect(await visible(admin, 'admin_workspaces', otherTeam)).toBe(0);
    expect(await visible(admin, 'admin_workspaces', otherApp)).toBe(0);
  });

  it('limits notifications and receipts to their owner and invitations to managers', async () => {
    const owners = (who: Identity, relation: string, column: string) =>
      as(who, async client =>
        (
          await client.query<{ owner: string }>(
            `SELECT DISTINCT ${column} AS owner FROM public.${relation} WHERE team_id = $1 AND app_id = $2`,
            [teamId, 'assets']
          )
        ).rows.map(row => row.owner)
      );
    expect(await owners(admin, 'admin_notifications', 'user_id')).toEqual([admin.id]);
    expect(await owners(reviewer, 'admin_notifications', 'user_id')).toEqual([reviewer.id]);
    // 回执投影不含操作者：按操作 ID 与私有表核对，每个人只读到自己发起的操作
    const receipts = async (who: Identity) =>
      as(who, async client =>
        (
          await client.query<{ operation_id: string }>(
            'SELECT operation_id FROM public.admin_receipts WHERE team_id = $1 AND app_id = $2',
            [teamId, 'assets']
          )
        ).rows.map(row => row.operation_id)
      );
    const actors = async (ids: string[]) =>
      (
        await pool.query<{ actor_id: string }>(
          'SELECT DISTINCT actor_id FROM admin_private.operations WHERE team_id = $1 AND operation_id = ANY($2::text[])',
          [teamId, ids]
        )
      ).rows.map(row => row.actor_id);
    expect(await actors(await receipts(admin))).toEqual([admin.id]);
    expect(await actors(await receipts(reviewer))).toEqual([reviewer.id]);
    expect(await visible(admin, 'admin_invitations')).toBe(3);
    expect(await visible(reviewer, 'admin_invitations')).toBe(0);
  });

  it('hides receipts past the retention period, like the server does', async () => {
    const [{ operation_id: id }] = (
      await pool.query<{ operation_id: string }>(
        'SELECT operation_id FROM admin_private.operations WHERE team_id = $1 AND actor_id = $2 LIMIT 1',
        [teamId, reviewer.id]
      )
    ).rows;
    const seen = () =>
      as(
        reviewer,
        async client =>
          (await client.query('SELECT 1 FROM public.admin_receipts WHERE operation_id = $1', [id])).rows.length
      );
    expect(await seen()).toBe(1);
    const at = (
      await pool.query<{ at: string }>('SELECT at FROM admin_private.operations WHERE operation_id = $1', [id])
    ).rows[0].at;
    try {
      await pool.query('UPDATE admin_private.operations SET at = $2 WHERE operation_id = $1', [
        id,
        Date.now() - 30 * 86_400_000 - 60_000
      ]);
      expect(await seen()).toBe(0);
    } finally {
      await pool.query('UPDATE admin_private.operations SET at = $2 WHERE operation_id = $1', [id, at]);
    }
  });

  it('never exposes token hashes, request fingerprints, bootstrap keys or commit fingerprints', async () => {
    const columns = await pool.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [projections]
    );
    const exposed = columns.rows.map(row => `${row.table_name}.${row.column_name}`);
    expect(exposed.length).toBeGreaterThan(projections.length);
    for (const secret of ['token_hash', 'fingerprint', 'content_fingerprint', 'bootstrap_key', 'initial_admin_id'])
      expect(
        exposed.filter(name => name.endsWith(`.${secret}`)),
        secret
      ).toEqual([]);
    // 回执只给本人看，投影里连操作者与请求指纹都没有
    expect(exposed.filter(name => name.startsWith('admin_receipts.')).sort()).toEqual([
      'admin_receipts.app_id',
      'admin_receipts.operation_id',
      'admin_receipts.result',
      'admin_receipts.team_id'
    ]);
    const text = await as(admin, async client => {
      const rows = [];
      for (const relation of projections)
        rows.push(
          ...(
            await client.query(`SELECT * FROM public.${relation} WHERE team_id = $1 AND app_id = $2`, [
              teamId,
              'assets'
            ])
          ).rows
        );
      return JSON.stringify(rows);
    });
    expect(text).not.toContain('token-hash-');
    for (const fingerprint of (
      await pool.query<{ fingerprint: string }>('SELECT fingerprint FROM admin_private.operations WHERE team_id = $1', [
        teamId
      ])
    ).rows)
      expect(text).not.toContain(fingerprint.fingerprint);
    // 提交的内容指纹不在投影里：它只随平台的下载函数（rx_team_commit_page）交出，供导入方复算核对
    for (const commit of Object.values(uploaded)) expect(text).not.toContain(commit.contentFingerprint);
  });

  it('ADMIN-US-259 AC#9 的服务端部分：经命令入口写下的审计按白名单收录——评论类没有正文，邀请与成员只有写入时算出的脱敏邮箱；热表、投影与读取函数三处读到的一样，都没有评论正文、完整邮箱与令牌摘要', async () => {
    type Stored = { id: string; action: string; details: Record<string, unknown> };
    const read = (who: Identity) =>
      as(who, async client => {
        const scope = [teamId, 'assets'];
        const hot = await client.query<{ details: Stored }>(
          'SELECT details FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 ORDER BY seq',
          scope
        );
        const view = await client.query<{ details: Stored }>(
          'SELECT details FROM public.admin_audit_events WHERE team_id = $1 AND app_id = $2 ORDER BY seq',
          scope
        );
        const page = await client.query<{ value: { details: Stored }[] }>(
          'SELECT public.admin_audit_page(p_team_id => $1, p_app_id => $2, p_before => NULL, p_limit => 100) AS value',
          scope
        );
        return {
          hot: hot.rows.map(row => row.details),
          view: view.rows.map(row => row.details),
          page: page.rows[0].value.map(row => row.details).reverse()
        };
      });
    for (const who of [admin, reviewer]) {
      const { hot, view, page } = await read(who);
      expect(hot.length).toBeGreaterThan(10);
      expect(view).toEqual(hot);
      expect(page).toEqual(hot);
      const serialized = JSON.stringify(hot);
      for (const secret of [
        'Matrix discussion',
        'Matrix reply',
        'token-hash-',
        admin.email,
        reviewer.email,
        revoked.email,
        'matrix-pending@example.test',
        '"body"',
        '"email"',
        '"tokenHash"',
        '"commits"'
      ])
        expect(serialized, `${secret} for ${who.email}`).not.toContain(secret);
      const event = (action: string, id: string) =>
        hot.find(item => item.action === action && [item.details['id'], item.details['threadId']].includes(id))!;
      expect(event('thread', 'thread').details).toEqual({
        type: 'thread',
        operationId: expect.any(String),
        id: 'thread',
        prId: 'pr-2',
        required: false,
        mentions: [reviewer.id],
        result: { threadId: 'thread' },
        snapshot: { actor: 'm***@example.test', request: 'Second' }
      });
      expect(event('reply', 'thread').details).toMatchObject({
        threadId: 'thread',
        snapshot: { actor: 'm***@example.test', request: 'Second' }
      });
      expect(event('invite', 'pending').details).toMatchObject({
        permissions: ['read'],
        snapshot: { actor: 'm***@example.test', invitee: 'm***@example.test', role: 'viewer' }
      });
      expect(hot.filter(item => item.action === 'member').at(-1)!.details).toMatchObject({
        userId: revoked.id,
        active: false,
        snapshot: { actor: 'm***@example.test', member: 'm***@example.test' }
      });
    }
  });

  it('denies every write to the projections, even to a manager of the team', async () => {
    for (const relation of projections) {
      for (const privilege of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'])
        expect(
          (
            await pool.query<{ allowed: boolean }>('SELECT has_table_privilege($1, $2, $3) AS allowed', [
              'authenticated',
              `public.${relation}`,
              privilege
            ])
          ).rows[0].allowed,
          `${privilege} on ${relation}`
        ).toBe(false);
      for (const sql of [`DELETE FROM public.${relation}`, `UPDATE public.${relation} SET team_id = team_id`])
        expect(await attempt(admin, sql), sql).toMatch(/permission denied|cannot (delete from|update) view/);
    }
    expect(
      await attempt(
        admin,
        `INSERT INTO public.admin_members(team_id, app_id, user_id, email, permissions, generation)
        VALUES ('${teamId}', 'assets', '${randomUUID()}', 'forged@example.test', '{read,manage}', 1)`
      )
    ).toMatch(/permission denied/);
    expect(
      await attempt(
        admin,
        `INSERT INTO public.admin_receipts(team_id, app_id, operation_id, result)
        VALUES ('${teamId}', 'assets', 'forged', '{}')`
      )
    ).toMatch(/permission denied/);
  });

  it('retires the unbounded whole-chain read function (migration 202612100254): the database no longer has admin_commit_path, so no member can scan a whole version chain in one call', async () => {
    const retired = "to_regprocedure('public.admin_commit_path(text, text, text, text)')";
    expect((await pool.query(`SELECT ${retired} AS fn`)).rows[0]).toEqual({ fn: null });
    const call = `SELECT public.admin_commit_path('${teamId}', 'assets', '${sharedHead}', NULL)`;
    for (const who of [admin, reviewer, outsider])
      expect(await attempt(who, call), who.email).toMatch(/function public\.admin_commit_path\(.*\) does not exist/);
    expect(await attempt('anon', call)).toMatch(/does not exist/);
    // 阶段 E2 起按页读的 admin_commit_path_page 也不在了：版本链按页读平台的 rx_team_commit_history（每页至多 100 个版本，见 ADMIN-US-254 AC#1 的用例）
    expect(
      (
        await pool.query(
          "SELECT to_regprocedure('public.admin_commit_path_page(text, text, text, text, integer)') AS fn"
        )
      ).rows[0]
    ).toEqual({ fn: null });
  });

  it('answers the read functions for members only: NULL for other teams, applications and revoked members, denied to anon', async () => {
    for (const [name, args] of functions) {
      const sql = (workspace: { teamId: string; appId: string }) =>
        `SELECT public.${name}('${workspace.teamId}', '${workspace.appId}', ${args(sharedHead)}) AS value`;
      const value = (who: Identity) =>
        as(who, async client => (await client.query<{ value: unknown }>(sql(own))).rows[0].value);
      expect(await value(admin), `${name} for a member`).not.toBeNull();
      for (const who of [outsider, sideApp, revoked]) expect(await value(who), `${name} for ${who.email}`).toBeNull();
      expect(await attempt('anon', sql(own)), `${name} for anon`).toMatch(/permission denied/);
    }
    // 主干记录连同主干头读平台的 rx_team_records()（阶段 E2 删掉了 Admin 自己的 admin_shared_records）
    const records = await as(
      admin,
      async client =>
        (
          await client.query<{ value: { head: string; more: boolean; records: unknown[] } }>(
            'SELECT public.rx_team_records($1, $2) AS value',
            [teamId, 'assets']
          )
        ).rows[0].value
    );
    expect(records).toEqual({
      head: sharedHead,
      more: false,
      records: [
        { namespace: expect.any(String), entity: 'AssetCategory', entityId: 'category', fields: { name: 'Computers' } }
      ]
    });
  });

  it('downloads exchange records that pass the platform batch rules and fingerprints, in bounded pages, for members only', async () => {
    const entry = { ...own, name: 'Matrix' };
    const download = (who: Identity, branch: ExchangeBranch, known: readonly string[], limit?: number) =>
      new CollaborationReader(() => pgReadSource(pool, who.id), pgPlatformReads(pool, who.id)).exchange(
        entry,
        branch,
        known,
        limit
      );
    /** 一页能原样交给平台导入：批次形状合格（父先于子、最后一个是头、都是头的祖先），每个提交的内容指纹复算一致。 */
    const importable = (commits: readonly CommitExchangeRecord[]) => {
      expect(checkCommitExchangeBatch(commits)).toBeUndefined();
      for (const commit of commits)
        expect(computeCommitExchangeRecordFingerprint(commit), commit.commitId).toBe(commit.contentFingerprint);
      return commits.map(commit => commit.commitId);
    };
    // 共享分支从零下发：根与压缩合并版本（ADMIN-US-275：合并版本单父，分支上的版本不进主干的祖先链，不再随它下发）
    const shared = await download(admin, { branch: 'shared' }, []);
    // 还要下发的版本数（ADMIN-US-239）：含本页
    expect(shared).toMatchObject({ head: sharedHead, more: false, remaining: 2 });
    expect(importable(shared.commits)).toEqual([root, sharedHead]);
    expect(shared.commits.map(commit => commit.kind)).toEqual(['baseline', 'normal']);
    expect(shared.commits[1].parentIds).toEqual([root]);
    // 上传的任务提交按它所在的分支原样交回：时间、作者、单元九列与指纹都是上传时的那一份
    const merged = await download(admin, { taskId: 'task' }, []);
    expect(importable(merged.commits)).toEqual([root, 'commit-1']);
    expect(serializeCommitExchangeRecord(merged.commits[1])).toEqual(uploaded['commit-1']);
    // 已知的提交连同祖先都不再下发；不认识的已知提交忽略（只可能是客户端还没上传的）：平台的下载只认第一父链上的一个已知提交，读取层从后往前试
    expect(importable((await download(admin, { branch: 'shared' }, [root])).commits)).toEqual([sharedHead]);
    expect((await download(admin, { branch: 'shared' }, [sharedHead])).commits).toEqual([]);
    expect(importable((await download(admin, { branch: 'shared' }, ['unknown'])).commits)).toEqual(
      importable(shared.commits)
    );
    expect(importable((await download(admin, { branch: 'shared' }, [root, 'unknown'])).commits)).toEqual([sharedHead]);
    // 任务分支：从共享头之后到任务头；从零下发时带上整条共享历史
    const task = await download(admin, { taskId: 'task-2' }, [sharedHead]);
    expect(task).toMatchObject({ head: 'commit-2', more: false });
    expect(importable(task.commits)).toEqual(['commit-2']);
    expect(serializeCommitExchangeRecord(task.commits[0])).toEqual(uploaded['commit-2']);
    expect(importable((await download(admin, { taskId: 'task-2' }, [])).commits)).toEqual([
      root,
      sharedHead,
      'commit-2'
    ]);
    // 分页：只在第一父链上的版本处断开；压缩合并版本自成一组（升级前合并版本连同侧枝成组，见下一条用例）
    const first = await download(admin, { branch: 'shared' }, [], 1);
    expect(first.more).toBe(true);
    expect(importable(first.commits)).toEqual([root]);
    const rest = await download(admin, { branch: 'shared' }, importable(first.commits), 1);
    expect(rest.more).toBe(false);
    expect(importable(rest.commits)).toEqual([sharedHead]);
    // 页大小越界、不存在的任务、非成员与被撤成员
    for (const limit of [0, 101, 1.5])
      await expect(download(admin, { branch: 'shared' }, [], limit), String(limit)).rejects.toMatchObject({
        code: 'invalid'
      });
    await expect(download(admin, { taskId: 'missing' }, [])).rejects.toMatchObject({ code: 'not_found' });
    for (const who of [outsider, sideApp, revoked])
      await expect(download(who, { branch: 'shared' }, []), who.email).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('pages exchange records by whole merge groups on a chain mixing upgrade-era merges and squash merges: every limit downloads each commit once, parents first', async () => {
    // 独立的工作区：根之后三次合并。前两次是升级前形状的双父合并版本（ADMIN-US-275 AC#6 的旧数据），侧枝分别有 3、2 个任务提交；
    // 第三次是现行的压缩合并，单父、不带侧枝。分组是 [根]、[a1 a2 a3 mA]、[b1 b2 mB]、[mC]：旧合并版本与它的侧枝不拆开，
    // 压缩合并版本自成一组，c 分支上的版本不下发
    const chain = { teamId: randomUUID(), appId: 'assets' };
    await repository.initialize({ ...chain, name: 'Chain', bootstrapKey: randomUUID(), admin, schema: assetSchema });
    await op(admin, { type: 'policy', stages: [], expectedVersion: 1 }, chain);
    const start = (
      await pool.query<{ id: string }>(
        `SELECT id FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'`,
        [chain.teamId, chain.appId]
      )
    ).rows[0].id;
    const groups: string[][] = [[start]];
    let head = start;
    let records: Records = {};
    for (const [task, size] of [
      ['a', 3],
      ['b', 2],
      ['c', 1]
    ] as const) {
      const before = records;
      await op(admin, { type: 'task', id: task, name: task, expectedHead: head }, chain);
      const group: string[] = [];
      let parent = head;
      for (let index = 1; index <= size; index++) {
        const after: Records = {
          ...records,
          [`${task}${index}`]: { entity: 'AssetCategory', fields: { name: `${task} ${index}` } }
        };
        const next = taskCommit({
          id: `${task}${index}`,
          parent,
          authorId: admin.id,
          message: `${task}${index}`,
          changes: diffAssets(records, after)
        });
        await op(admin, { type: 'upload', register: null, taskId: task, expectedHead: parent, commits: [next] }, chain);
        records = after;
        parent = next.commitId;
        group.push(next.commitId);
      }
      await op(admin, { type: 'pr', id: task, taskId: task, title: task, description: '', target: 'shared' }, chain);
      await op(admin, { type: 'pr_state', prId: task, status: 'review', expectedRevision: 0 }, chain);
      const candidate = await op(admin, { type: 'candidate', prId: task, expectedRevision: 1, resolutions: [] }, chain);
      const legacy = task !== 'c';
      const merge = { type: 'merge', prId: task, candidateId: candidate['candidateId'], expectedSource: parent };
      head =
        legacy ?
          await legacyMerge(chain, {
            head,
            source: parent,
            side: group,
            title: task,
            before,
            after: records
          })
        : String((await op(admin, { ...merge, expectedTarget: head }, chain))['head']);
      groups.push(legacy ? [...group, head] : [head]);
    }
    // 压缩合并版本单父，c 分支上的版本不在主干的祖先链里
    expect(
      (
        await pool.query<{ parent_ids: string[] }>(
          `SELECT parent_ids FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND id = $3`,
          [chain.teamId, chain.appId, head]
        )
      ).rows[0].parent_ids
    ).toEqual([groups[2].at(-1)]);
    const entry = { ...chain, name: 'Chain' };
    const reader = new CollaborationReader(() => pgReadSource(pool, admin.id), pgPlatformReads(pool, admin.id));
    const everything = groups.flat();
    const whole = await reader.exchange(entry, { branch: 'shared' }, [], 100);
    expect(whole.more).toBe(false);
    expect(whole.commits.map(commit => commit.commitId)).toEqual(everything);
    expect(checkCommitExchangeBatch(whole.commits)).toBeUndefined();
    /** 预期的分页：整组整组地装，累计不超过上限；第一组本身超过上限时这一页就是这一组。 */
    const expectedPages = (limit: number) => {
      const pages: string[][] = [];
      for (const group of groups) {
        const last = pages.at(-1);
        if (last && last.length + group.length <= limit) last.push(...group);
        else pages.push([...group]);
      }
      return pages;
    };
    for (const limit of [1, 2, 3, 4, 5, 6, 7, 9, 10]) {
      const pages: string[][] = [];
      const known: string[] = [];
      for (let more = true; more;) {
        const page = await reader.exchange(entry, { branch: 'shared' }, known, limit);
        expect(checkCommitExchangeBatch(page.commits), `limit ${limit}`).toBeUndefined();
        // 还要下发的版本数（ADMIN-US-239）：含本页、含旧合并版本带进来的侧枝，与之后各页实际下发的版本数之和一致
        expect(page.remaining, `limit ${limit}`).toBe(everything.length - known.length);
        pages.push(page.commits.map(commit => commit.commitId));
        known.push(...pages.at(-1)!);
        more = page.more;
        expect(pages.length, `limit ${limit}`).toBeLessThanOrEqual(groups.length);
      }
      expect(pages, `limit ${limit}`).toEqual(expectedPages(limit));
      expect(known, `limit ${limit}`).toEqual(everything);
    }
  });

  it('lets only readable members receive broadcasts and presence, and only report presence, on their private channel', async () => {
    const channels = [own, otherTeam, otherApp].map(topic);
    // 与 Realtime 的鉴权方式相同：先以服务端身份写入试探行，再以登录用户身份读；写入则直接以登录用户身份试插
    const readable = (who: Identity | 'anon') =>
      as(who, async client => {
        await client.query('RESET ROLE');
        const inserted = await client.query<{ id: string; topic: string; extension: string }>(
          `INSERT INTO realtime.messages(topic, extension, payload, event, private)
           SELECT t, e, '{}'::jsonb, 'probe', true FROM unnest($1::text[]) t, unnest(ARRAY['broadcast', 'presence']) e
           RETURNING id, topic, extension`,
          [channels]
        );
        await client.query(who === 'anon' ? 'SET LOCAL ROLE anon' : 'SET LOCAL ROLE authenticated');
        const seen = await client.query<{ topic: string; extension: string }>(
          'SELECT topic, extension FROM realtime.messages WHERE id = ANY($1::uuid[]) ORDER BY topic, extension',
          [inserted.rows.map(row => row.id)]
        );
        return seen.rows.map(row => `${row.topic}/${row.extension}`);
      });
    const both = (workspace: { teamId: string; appId: string }) => [
      `${topic(workspace)}/broadcast`,
      `${topic(workspace)}/presence`
    ];
    expect(await readable(admin)).toEqual(both(own));
    expect(await readable(reviewer)).toEqual(both(own));
    expect(await readable(outsider)).toEqual(both(otherTeam));
    expect(await readable(sideApp)).toEqual(both(otherApp));
    expect(await readable(revoked)).toEqual([]);
    expect(await readable('anon')).toEqual([]);
    const report = (who: Identity | 'anon', channel: string, extension: string) =>
      attempt(
        who,
        `INSERT INTO realtime.messages(topic, extension, payload, event, private) VALUES ($1, $2, '{}'::jsonb, 'probe', true)`,
        [channel, extension]
      );
    expect(await report(admin, topic(own), 'presence')).toBe('ok');
    expect(await report(reviewer, topic(own), 'presence')).toBe('ok');
    for (const [who, channel, extension] of [
      [admin, topic(own), 'broadcast'],
      [reviewer, topic(own), 'broadcast'],
      [outsider, topic(own), 'presence'],
      [sideApp, topic(own), 'presence'],
      [revoked, topic(own), 'presence'],
      ['anon', topic(own), 'presence'],
      [admin, topic(otherTeam), 'presence']
    ] as const)
      expect(await report(who, channel, extension), `${channel}/${extension}`).toMatch(/row-level security/);
  });
});

describe('ADMIN-US-219 broadcast invalidation in the command transaction', () => {
  /**
   * 工作台所在团队频道上的全部广播（按写入顺序，含平台自己的成员事件）。每一条都必须是私有消息：公开频道不经 RLS 鉴权，
   * 任何人都能订阅同名频道。
   */
  const messages = async (workspace: { teamId: string; appId: string }) => {
    const { rows } = await pool.query<{ event: string; payload: Record<string, unknown>; private: boolean }>(
      `SELECT event, payload, private FROM realtime.messages
       WHERE topic = $1 AND extension = 'broadcast' AND event <> 'probe' ORDER BY inserted_at, id`,
      [topic(workspace)]
    );
    expect(rows.filter(row => !row.private)).toEqual([]);
    return rows.map(({ event, payload }) => ({ event, payload }));
  };
  const revision = async () =>
    Number(
      (
        await pool.query<{ revision: string }>(
          'SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
          [teamId, 'assets']
        )
      ).rows[0].revision
    );
  /** Admin 的失效通知（团队频道上带 `admin:` 类别的 `changed`，见 `team-signal.ts`），原样载荷。 */
  const adminMessages = async (workspace: { teamId: string; appId: string }) =>
    (await messages(workspace)).filter(
      message => message.event === 'changed' && adminBroadcastsOf([message], workspace.appId).length > 0
    );
  /** 解码回失效通知的形状（修订号、类别、变更请求与通知收件人）。 */
  const decoded = (payload: Record<string, unknown>) =>
    adminBroadcastsOf([{ event: 'changed', payload }], 'assets')[0].payload;
  const allowedKinds = ['members', 'policy', 'schema', 'tasks', 'prs', 'details', 'shared', 'notices', 'audit'].map(
    kind => `admin:${kind}`
  );
  /** 失效通知的白名单：Realtime 自动加的消息 ID，加上修订号、类别与标识（平台的载荷形状），别的什么都没有。 */
  const assertSignal = (payload: Record<string, unknown>) => {
    expect(Object.keys(payload).sort()).toEqual(['id', 'ids', 'kinds', 'revision']);
    expect(Number.isSafeInteger(payload['revision'])).toBe(true);
    expect((payload['kinds'] as string[]).every(kind => allowedKinds.includes(kind))).toBe(true);
    expect((payload['ids'] as unknown[]).every(value => typeof value === 'string')).toBe(true);
  };

  it('sends one invalidation per committed command carrying the new revision, the kinds and the ids only', async () => {
    const before = (await messages(own)).length;
    const elsewhere = await messages(otherTeam);
    await op(admin, {
      type: 'reply',
      threadId: 'thread',
      body: 'A body that must not travel',
      mentions: [reviewer.id]
    });
    const sent = (await messages(own)).slice(before);
    expect(sent.map(message => message.event)).toEqual(['changed']);
    const [{ payload }] = sent;
    assertSignal(payload);
    expect(decoded(payload)).toEqual({
      revision: await revision(),
      kinds: ['details', 'notices', 'audit'],
      prIds: ['pr-2'],
      noticeUserIds: [reviewer.id]
    });
    expect(JSON.stringify(sent)).not.toContain('A body that must not travel');
    // 其他团队的频道上没有多出任何东西（那里只有它自己初始化时平台发的事件）
    expect(await messages(otherTeam)).toEqual(elsewhere);
  });

  it('marks shared, task and member changes with their kinds', async () => {
    const before = (await adminMessages(own)).length;
    await op(admin, { type: 'task', id: 'task-3', name: 'Third', expectedHead: sharedHead });
    await op(admin, { type: 'subscribe', prId: 'pr-2', subscribed: false });
    await op(admin, { type: 'policy', stages: [], expectedVersion: 2 });
    const sent = (await adminMessages(own)).slice(before).map(message => message.payload);
    sent.forEach(assertSignal);
    // 修改主干保护会通知其他成员（ADMIN-US-243 AC#9），这一条带上 notices；订阅不再写审计（ADMIN-US-259），它的广播没有 audit
    expect(sent.map(payload => decoded(payload)['kinds'])).toEqual([
      ['tasks', 'audit'],
      ['prs'],
      ['policy', 'notices', 'audit']
    ]);
    const revisions = sent.map(payload => Number(payload['revision']));
    expect(revisions).toEqual([revisions[0], revisions[0] + 1, revisions[0] + 2]);
  });

  it('broadcasts a revocation event in the same transaction that removes the read permission', async () => {
    const member = person('matrix-short-lived');
    await registerUsers(db, [member]);
    await joinTeam(pool, teamId, admin, member, ['read']);
    const before = (await messages(own)).length;
    // 移出经平台的成员命令（ADMIN-US-290 阶段 M）：平台成员表上的触发器在同一个事务里发撤权与成员变更（带平台的团队修订号），
    // Admin 挂在成员表上的触发器发 Admin 的失效通知（阶段 E1 起 Admin 不再另发撤权）；Realtime 提交后按写入顺序一并广播
    await setTeamMember(pool, teamId, admin, member.id, []);
    const sent = (await messages(own)).slice(before);
    expect(sent.map(message => message.event).sort()).toEqual(['changed', 'changed', 'revoked']);
    const changed = sent.filter(message => message.event === 'changed').map(message => message.payload);
    const adminChanged = changed.filter(payload => adminBroadcastsOf([{ event: 'changed', payload }], 'assets').length);
    expect(adminChanged).toHaveLength(1);
    assertSignal(adminChanged[0]);
    expect(decoded(adminChanged[0])).toMatchObject({ revision: await revision(), kinds: ['members', 'audit'] });
    const { rows } = await pool.query<{ revision: string }>('SELECT revision FROM rx_team.teams WHERE team_id = $1', [
      teamId
    ]);
    expect(sent.find(message => message.event === 'revoked')!.payload).toEqual({
      id: expect.any(String),
      revision: Number(rows[0].revision),
      userIds: [member.id],
      keepsRead: []
    });
  });

  it('sends nothing for a rejected command, a replayed receipt, or a transaction that rolls back', async () => {
    const before = await messages(own);
    const replay = command({ type: 'subscribe', prId: 'pr-2', subscribed: true });
    await repository.operation(admin, teamId, 'assets', replay);
    const once = await messages(own);
    expect(once).toHaveLength(before.length + 1);
    await repository.operation(admin, teamId, 'assets', replay);
    await expect(op(reviewer, { type: 'policy', stages: [], expectedVersion: 3 })).rejects.toMatchObject({
      code: 'forbidden'
    });
    expect(await messages(own)).toHaveLength(once.length);
    // 写回到一半回滚：版本行与广播一起消失
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const state = emptyState(teamId, 'assets');
      const after = structuredClone(state);
      after.revision = 1;
      after.audit.push({
        id: randomUUID(),
        actorId: admin.id,
        action: 'probe',
        operationId: 'probe',
        at: 1,
        details: {}
      });
      await new PgWorkspaceWriter(client, teamId, 'assets', {
        actorId: admin.id,
        operationId: 'probe',
        quota: defaultQuota
      }).save(stateChanges(state, after), noEffects(), Date.now());
      // 另一个连接读不到事务里还没提交的广播
      expect(await messages(own)).toHaveLength(once.length);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    expect(await messages(own)).toHaveLength(once.length);
  });
});

describe('ADMIN-US-218 AC#6 / ADMIN-US-219 AC#1: the team page does not grow with collaboration activity', () => {
  const reader = (who: Identity) =>
    new CollaborationReader(() => pgReadSource(pool, who.id), pgPlatformReads(pool, who.id));
  const window = { prs: 50, tasks: 50, notices: 50, taskIds: [], prIds: [] };
  const entry = { ...own, name: 'Matrix' };
  /** 团队页的字节数：去掉随命令数增长的计数（修订号、审计总数、未读数）之后序列化。 */
  const bytes = async () => {
    const team = await reader(admin).team(entry, admin.id, window);
    return {
      size: Buffer.byteLength(
        JSON.stringify({ ...team, revision: 0, auditCount: 0, notices: { ...team.notices, unread: 0 } })
      ),
      text: JSON.stringify(team),
      team
    };
  };
  const chatter = async (rounds: number) => {
    for (let index = 0; index < rounds; index++) {
      await op(reviewer, {
        type: 'reply',
        threadId: 'thread',
        body: `Chatter ${index} `.repeat(20),
        mentions: [admin.id]
      });
      if (index % 10 === 0)
        await op(reviewer, {
          type: 'review',
          prId: 'pr-2',
          candidateId: null,
          expectedSource: 'commit-2',
          decision: 'request_changes',
          reason: `Round ${index}`,
          expectedRevision: (
            await pool.query<{ revision: number }>(
              `SELECT coalesce(max(revision), 0)::int AS revision FROM ${teamTables.reviews}
               WHERE team_id = $1 AND app_id = $2 AND pr_id = 'pr-2' AND reviewer_id = $3`,
              [teamId, 'assets', reviewer.id]
            )
          ).rows[0].revision
        });
    }
  };

  it('reads only members, policy, refs, the PR and task windows and the notice window, whatever the discussion holds', async () => {
    await chatter(60);
    const before = await bytes();
    await chatter(120);
    const after = await bytes();
    // 讨论、审核与通知的条数又涨了一大截，团队页的体积不变：通知只读最近一窗，讨论与审核不在团队页里
    expect(after.size).toBe(before.size);
    expect(after.team.notices.notices).toHaveLength(50);
    expect(after.team.notices.earlier).toBe(true);
    expect(after.team.notices.unread).toBeGreaterThanOrEqual(after.team.notices.notices.filter(n => !n.read).length);
    expect(after.text).not.toContain('Chatter');
    expect(after.text).not.toContain('Round');
    expect(after.size).toBeLessThan(50_000);
    // PR 详情才带讨论与审核：打开这个 PR 时读，体积随它自己的讨论增长
    const detail = await reader(admin).prDetail(
      entry,
      after.team.prs.find(pr => pr.id === 'pr-2')!,
      after.team
    );
    expect(detail.threads[0].comments.length).toBeGreaterThan(180);
    expect(detail.reviews.filter(review => review.decision === 'request_changes').length).toBeGreaterThan(15);
  }, 120000);
});

describe('ADMIN-US-258 version history reads: records per version, origin branch, every branch, net difference', () => {
  const reader = (who: Identity) =>
    new CollaborationReader(() => pgReadSource(pool, who.id), pgPlatformReads(pool, who.id));
  const entry = { ...own, name: 'Matrix' };

  it('counts the distinct records each version changed for readable members only (read-only members included), nothing across workspaces', async () => {
    // 一个分支版本：同一条记录改了两次、另新增一条，计 2
    await op(admin, { type: 'task', id: 'task-counts', name: 'Counts', expectedHead: sharedHead });
    const twice = taskCommit({
      id: 'commit-counts',
      parent: sharedHead,
      authorId: admin.id,
      message: 'Counts',
      changes: [
        {
          namespace: 'assets',
          entity: 'AssetCategory',
          entityId: 'category',
          operation: 'update',
          patch: { name: 'Desktops' },
          inversePatch: { name: 'Computers' }
        },
        {
          namespace: 'assets',
          entity: 'AssetCategory',
          entityId: 'category',
          operation: 'update',
          patch: { name: 'Workstations' },
          inversePatch: { name: 'Desktops' }
        },
        ...diffAssets({}, { tablets: { entity: 'AssetCategory', fields: { name: 'Tablets' } } })
      ]
    });
    await op(admin, {
      type: 'upload',
      register: null,
      taskId: 'task-counts',
      expectedHead: sharedHead,
      commits: [twice]
    });
    const ids = ['commit-counts', 'commit-1', sharedHead, root, 'missing'];
    const expected = { 'commit-counts': 2, 'commit-1': 1, [sharedHead]: 1 };
    expect(Object.fromEntries(await reader(admin).changeCounts(entry, ids))).toEqual(expected);
    // 只读成员（没有编辑权）照样读得到；被移出的成员、别的团队与别的应用的成员读不到
    expect(Object.fromEntries(await reader(reviewer).changeCounts(entry, ids))).toEqual(expected);
    for (const who of [revoked, outsider, sideApp])
      await expect(reader(who).changeCounts(entry, ids), who.email).rejects.toMatchObject({ code: 'forbidden' });
    // 跨工作区：拿这个工作区的版本标识去问自己的工作区，读到的是空
    expect(await reader(outsider).changeCounts({ ...otherTeam, name: 'Other team' }, ids)).toEqual(new Map());
    // 平台的读取函数一次至多读 100 个标识，更多报 22023（读取层按 100 个一批读）
    expect(
      await attempt(admin, 'SELECT public.rx_team_commit_change_counts($1, $2, $3) AS value', [
        teamId,
        'assets',
        Array.from({ length: 101 }, (_, index) => `filler-${index}`)
      ])
    ).toMatch(/invalid/);
  });

  it('traces a trunk version to its change request and source branch, and lists every branch whoever owns it', async () => {
    const candidate = (
      await pool.query<{ candidate_id: string }>(
        `SELECT candidate_id FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND id = $3`,
        [teamId, 'assets', sharedHead]
      )
    ).rows[0].candidate_id;
    for (const who of [admin, reviewer])
      expect(Object.fromEntries(await reader(who).versionOrigins(entry, [candidate]))).toEqual({
        [candidate]: { candidateId: candidate, prId: 'pr', title: 'First', taskId: 'task', branch: 'Task' }
      });
    // 审核者不是这些分支的所有者，照样列出（位置选择器不按所有者过滤）
    const branches = await reader(reviewer).branches(entry, { limit: 50, ids: [] });
    expect(branches.tasks.map(task => task.id)).toEqual(expect.arrayContaining(['task', 'task-2', 'task-counts']));
    expect(branches.tasks.every(task => task.ownerId === admin.id)).toBe(true);
    await expect(reader(revoked).versionOrigins(entry, [candidate])).resolves.toEqual(new Map());
  });

  it('derives the net difference between two versions of a branch from the real version chain, for read-only members too', async () => {
    const base = sharedHead;
    const diff = await reader(reviewer).compare(
      entry,
      { head: sharedHead, root },
      { older: base, newer: 'commit-counts', base }
    );
    expect(diff).toEqual({
      before: { category: { entity: 'AssetCategory', fields: { name: 'Computers' } } },
      after: {
        category: { entity: 'AssetCategory', fields: { name: 'Workstations' } },
        tablets: { entity: 'AssetCategory', fields: { name: 'Tablets' } }
      },
      changed: 2
    });
    await expect(
      reader(outsider).compare(entry, { head: sharedHead, root }, { older: base, newer: 'commit-counts', base })
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('ADMIN-US-254 AC#1：查看改动按页读分支自己的版本链（平台的 rx_team_commit_history，每页 1～100 个），只读成员给出同一条链与相同的净改动', async () => {
    // 一条三个版本的分支：新增一个分类、改它的名称、再把主干上的分类改名
    const base = sharedHead;
    const start: Records = (await reader(admin).records(entry, sharedHead)).records;
    const states: Records[] = [
      { ...start, paged: { entity: 'AssetCategory', fields: { name: 'Paged 1' } } },
      { ...start, paged: { entity: 'AssetCategory', fields: { name: 'Paged 2' } } }
    ];
    states.push({ ...states[1], category: { entity: 'AssetCategory', fields: { name: 'Paged main' } } });
    await op(admin, { type: 'task', id: 'paged-branch', name: 'Paged', expectedHead: base });
    const commits = states.map((next, index) =>
      taskCommit({
        id: `paged-${index + 1}`,
        parent: index ? `paged-${index}` : base,
        authorId: admin.id,
        message: `Paged ${index + 1}`,
        changes: diffAssets(index ? states[index - 1] : start, next)
      })
    );
    await op(admin, { type: 'upload', register: null, taskId: 'paged-branch', expectedHead: base, commits });
    const head = 'paged-3';
    const pageOf = (who: Identity, from: string, limit: number) =>
      as(who, async client => {
        const { value } = (
          await client.query<{ value: { commits: { commitId: string; parentIds: string[] }[] } | null }>(
            'SELECT public.rx_team_commit_history($1, $2, $3, $4, $5) AS value',
            [teamId, 'assets', from, base, limit]
          )
        ).rows[0];
        return value === null ? null : (
            value.commits.map(commit => ({ id: commit.commitId, parent_id: commit.parentIds[0] }))
          );
      });
    // 分支自己的版本链，按离分支头的远近排序（整段读取的函数已退役，期望的链按构造写死）
    const whole = ['paged-3', 'paged-2', 'paged-1'];
    // 每页一个：逐页接着读得到整条链，按远近排序
    const paged: string[] = [];
    for (let cursor: string | null = head; cursor && cursor !== base;) {
      const page: { id: string; parent_id: string }[] = (await pageOf(reviewer, cursor, 1))!;
      expect(page).toHaveLength(1);
      paged.push(page[0].id);
      cursor = page[0].parent_id;
    }
    expect(paged).toEqual(whole);
    expect((await pageOf(reviewer, head, 100))!.map(link => link.id)).toEqual(whole);
    expect((await pageOf(reviewer, head, 2))!.map(link => link.id)).toEqual(['paged-3', 'paged-2']);
    for (const limit of [0, 101])
      expect(
        await attempt(
          reviewer,
          `SELECT public.rx_team_commit_history('${teamId}', 'assets', '${head}', NULL, ${limit})`
        ),
        `limit ${limit}`
      ).toMatch(/invalid/);
    expect(await pageOf(outsider, head, 10)).toBeNull();
    const expected = await reader(reviewer).compare(
      entry,
      { head: sharedHead, root },
      { older: base, newer: head, base }
    );
    expect(expected).toEqual({
      before: { category: start['category'] },
      after: { category: states[2]['category'], paged: states[2]['paged'] },
      changed: 2
    });
    await expect(reader(reviewer).branchChanges(entry, { head: sharedHead, root }, { base, head })).resolves.toEqual(
      expected
    );
    await expect(
      reader(outsider).branchChanges(entry, { head: sharedHead, root }, { base, head })
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('ADMIN-US-256 branch succession on the branch projection', () => {
  const reader = (who: Identity) =>
    new CollaborationReader(() => pgReadSource(pool, who.id), pgPlatformReads(pool, who.id));
  const entry = { ...own, name: 'Matrix' };
  /** 某个身份经投影读到的、这个工作区里这几条分支的接替三列。 */
  const succession = (who: Identity, workspace: { teamId: string; appId: string }, ids: string[]) =>
    as(
      who,
      async client =>
        (
          await client.query(
            `SELECT id, succeeded_from, origin_base, succeeded_by FROM public.admin_tasks
             WHERE team_id = $1 AND app_id = $2 AND id = ANY($3::text[]) ORDER BY id`,
            [workspace.teamId, workspace.appId, ids]
          )
        ).rows
    );

  it('admin_tasks 的接替列：成员与只读成员可见，被移出成员与其他工作台不可见', async () => {
    await op(admin, { type: 'task', id: 'succession-old', name: 'Succession', expectedHead: sharedHead });
    await op(admin, {
      type: 'succeed',
      id: 'succession-new',
      taskId: 'succession-old',
      expectedHead: sharedHead,
      base: sharedHead,
      commits: []
    });
    // 同一团队的另一个应用里有同名分支也被接替了：「被谁接替」按工作区反查，不会串到这边
    const sideRoot = (
      await pool.query<{ id: string }>(
        `SELECT id FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'`,
        [otherApp.teamId, otherApp.appId]
      )
    ).rows[0].id;
    await op(sideApp, { type: 'task', id: 'succession-old', name: 'Side', expectedHead: sideRoot }, otherApp);
    await op(
      sideApp,
      {
        type: 'succeed',
        id: 'side-new',
        taskId: 'succession-old',
        expectedHead: sideRoot,
        base: sideRoot,
        commits: []
      },
      otherApp
    );
    const ids = ['succession-new', 'succession-old', 'task'];
    const expected = [
      { id: 'succession-new', succeeded_from: 'succession-old', origin_base: sharedHead, succeeded_by: null },
      { id: 'succession-old', succeeded_from: null, origin_base: null, succeeded_by: 'succession-new' },
      { id: 'task', succeeded_from: null, origin_base: null, succeeded_by: null }
    ];
    // 管理员与只读成员（审核者没有编辑权）读到同样的三列，分支列表经同一个投影带出
    for (const who of [admin, reviewer]) {
      expect(await succession(who, own, ids), who.email).toEqual(expected);
      const { tasks } = await reader(who).branches(entry, { limit: 50, ids: [] });
      expect(
        tasks.filter(task => task.id.startsWith('succession-')),
        who.email
      ).toEqual([
        expect.objectContaining({
          id: 'succession-old',
          succeededFrom: null,
          originBase: null,
          succeededBy: 'succession-new'
        }),
        expect.objectContaining({
          id: 'succession-new',
          succeededFrom: 'succession-old',
          originBase: sharedHead,
          succeededBy: null
        })
      ]);
    }
    // 被移出的成员、别的团队与别的应用的成员一行都读不到；匿名角色连投影都读不了
    for (const who of [revoked, outsider, sideApp]) expect(await succession(who, own, ids), who.email).toEqual([]);
    expect(await attempt('anon', 'SELECT succeeded_by FROM public.admin_tasks')).toMatch(/permission denied/);
    // 另一个应用的成员只看到自己那边的接替
    expect(await succession(sideApp, otherApp, ['succession-old', 'side-new'])).toEqual([
      { id: 'side-new', succeeded_from: 'succession-old', origin_base: sideRoot, succeeded_by: null },
      { id: 'succession-old', succeeded_from: null, origin_base: null, succeeded_by: 'side-new' }
    ]);
  });

  it('admin_task_comparisons（ADMIN-US-257 步骤三）：接替比对行对成员与只读成员可见、带全部列，被移出成员与其他工作台读不到，匿名角色读不了，任何人都写不了', async () => {
    /** 某个身份经投影读到的、这个工作区里这几条接替分支的比对行。 */
    const comparisons = (who: Identity, workspace: { teamId: string; appId: string }, ids: string[]) =>
      as(
        who,
        async client =>
          (
            await client.query(
              `SELECT task_id, from_id, pr_id, previous_base, base, overrides, counts, marks, actor_id
               FROM public.admin_task_comparisons
               WHERE team_id = $1 AND app_id = $2 AND task_id = ANY($3::text[]) ORDER BY task_id`,
              [workspace.teamId, workspace.appId, ids]
            )
          ).rows
      );
    // 上一条用例在两个工作区各登记了一次接替（版本链为空、与更新前一致）
    const expected = [
      {
        task_id: 'succession-new',
        from_id: 'succession-old',
        pr_id: null,
        previous_base: sharedHead,
        base: sharedHead,
        overrides: 0,
        counts: { added: 0, missing: 0, changed: 0 },
        marks: [],
        actor_id: admin.id
      }
    ];
    for (const who of [admin, reviewer])
      expect(await comparisons(who, own, ['succession-new', 'side-new']), who.email).toEqual(expected);
    for (const who of [revoked, outsider, sideApp])
      expect(await comparisons(who, own, ['succession-new']), who.email).toEqual([]);
    expect(await comparisons(sideApp, otherApp, ['succession-new', 'side-new'])).toEqual([
      expect.objectContaining({ task_id: 'side-new', from_id: 'succession-old', actor_id: sideApp.id })
    ]);
    expect(await attempt('anon', 'SELECT task_id FROM public.admin_task_comparisons')).toMatch(/permission denied/);
    // 投影只读：管理员对它的插入、修改与删除都被拒，比对行不变
    for (const statement of [
      `INSERT INTO public.admin_task_comparisons (team_id, app_id, task_id, from_id, previous_base, base, overrides, counts, marks, actor_id, at)
       VALUES ('${own.teamId}', '${own.appId}', 'forged', 'x', 'x', 'x', 0, '{}', '[]', '${admin.id}', 0)`,
      `UPDATE public.admin_task_comparisons SET overrides = 9 WHERE task_id = 'succession-new'`,
      `DELETE FROM public.admin_task_comparisons WHERE task_id = 'succession-new'`
    ])
      expect(await attempt(admin, statement), statement).toMatch(/permission denied|cannot (insert|update|delete)/);
    expect(await comparisons(admin, own, ['succession-new', 'forged'])).toEqual(expected);
  });
});

describe('ADMIN-US-253 branch management reads: the per-branch overview and the mutable state on the branch projection', () => {
  const reader = (who: Identity) =>
    new CollaborationReader(() => pgReadSource(pool, who.id), pgPlatformReads(pool, who.id));
  const entry = { ...own, name: 'Matrix' };
  /** 当前的主干头（直接读私有表）。 */
  const trunk = async () =>
    (
      await pool.query<{ head: string }>(
        "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
        [teamId, 'assets']
      )
    ).rows[0].head;
  /** 版本在作者设备上存成的时间（toISOString() 的写法）。 */
  const createdAt = async (id: string) =>
    (
      await pool.query<{ created_at: Date }>(
        `SELECT created_at FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND id = $3`,
        [teamId, 'assets', id]
      )
    ).rows[0].created_at.toISOString();
  /** 从 `head` 沿第一父链走到 `base` 经过的版本数（不含 `base`）：独立于读取函数的数法，用来核对落后数。 */
  async function walk(head: string, base: string) {
    let count = 0;
    for (let at: string | null = head; at !== null && at !== base; count++) {
      const found: pg.QueryResult<{ first_parent: string | null }> = await pool.query(
        `SELECT first_parent FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND id = $3`,
        [teamId, 'assets', at]
      );
      at = found.rows[0].first_parent;
    }
    return count;
  }
  /** 在 `parent` 之后接 `count` 个版本（每个新增一条记录），每批 100 个上传到分支 `taskId`，返回最后一个版本。 */
  async function chain(taskId: string, parent: string, count: number) {
    const commits: Commit[] = [];
    let content: Records = {};
    for (let index = 0; index < count; index++) {
      const after: Records = {
        ...content,
        [`${taskId}-${index}`]: { entity: 'AssetCategory', fields: { name: `${taskId} ${index}` } }
      };
      commits.push(
        taskCommit({
          id: `${taskId}-${index}`,
          parent: commits.at(-1)?.commitId ?? parent,
          authorId: admin.id,
          message: `${taskId} ${index}`,
          changes: diffAssets(content, after)
        })
      );
      content = after;
    }
    let head = parent;
    for (let offset = 0; offset < commits.length; offset += 100) {
      const batch = commits.slice(offset, offset + 100);
      await op(admin, { type: 'upload', register: null, taskId, expectedHead: head, commits: batch });
      head = batch[batch.length - 1].commitId;
    }
    return head;
  }

  it('分支概览（admin_branch_overview）：成员与只读成员读到领先、落后、最近推送与最近一条变更请求，领先数封顶 101；被移出成员与其他工作台读到 NULL（读取层报 forbidden），别的工作区与不认识的标识不在结果里；一次只看前 50 个标识，读取层按每批 50 个分批', async () => {
    const start = await trunk();
    await op(admin, { type: 'task', id: 'overview-new', name: 'Overview new', expectedHead: start });
    await op(admin, { type: 'task', id: 'overview-long', name: 'Overview long', expectedHead: start });
    const long = await chain('overview-long', start, 102);
    const ids = ['task', 'overview-new', 'overview-long', 'missing'];
    const expected = {
      // 已合并的分支：领先 1（commit-1），落后数是主干从现在的头走回根的版本数，最近一条变更请求是已合并的 pr
      task: {
        ahead: 1,
        behind: await walk(start, root),
        pushedAt: await createdAt('commit-1'),
        request: { id: 'pr', title: 'First', status: 'merged' }
      },
      // 刚建、还没推送：分支头等于起点，领先与落后都是 0，最近推送为 null
      'overview-new': { ahead: 0, behind: 0, pushedAt: null, request: null },
      // 102 个版本：领先数数到 101 为止（界面显示「100+」）
      'overview-long': { ahead: 101, behind: 0, pushedAt: await createdAt(long), request: null }
    };
    for (const who of [admin, reviewer])
      expect(Object.fromEntries(await reader(who).branchOverview(entry, ids)), who.email).toEqual(expected);
    for (const who of [revoked, outsider, sideApp])
      await expect(reader(who).branchOverview(entry, ids), who.email).rejects.toMatchObject({ code: 'forbidden' });
    // 跨工作区：拿这个工作区的分支标识去问自己的工作区（同团队的另一个应用、另一个团队），读到的是空
    expect(await reader(sideApp).branchOverview({ ...otherApp, name: 'Other app' }, ids)).toEqual(new Map());
    expect(await reader(outsider).branchOverview({ ...otherTeam, name: 'Other team' }, ids)).toEqual(new Map());
    // 读取函数一次只看前 50 个标识；读取层把 51 个标识分成两批，第 51 个照样读到
    const fillers = Array.from({ length: 50 }, (_, index) => `filler-${index}`);
    const direct = await as(
      admin,
      async client =>
        (
          await client.query<{ value: Record<string, unknown> }>(
            'SELECT public.admin_branch_overview($1, $2, $3) AS value',
            [teamId, 'assets', [...fillers, 'overview-new']]
          )
        ).rows[0].value
    );
    expect(direct).toEqual({});
    expect(Object.fromEntries(await reader(admin).branchOverview(entry, [...fillers, 'overview-new']))).toEqual({
      'overview-new': expected['overview-new']
    });
  }, 60000);

  it('admin_tasks 的可变状态列：成员与只读成员读到当前名称、归档与删除时间、状态修订号与最后变更，已删除的行照常返回（阶段 E2 起投影没有 in_archive：名下有已合并的变更请求读平台）；被移出成员与其他工作台不可见', async () => {
    const start = await trunk();
    for (const id of ['state-renamed', 'state-archived', 'state-deleted', 'state-old'])
      await op(admin, { type: 'task', id, name: id, expectedHead: start });
    const owning = (await reader(admin).ownedWork(entry, admin.id)).branches;
    await op(admin, { type: 'rename_task', taskId: 'state-renamed', name: '新名称', expectedRevision: 0 });
    await op(admin, { type: 'archive_task', taskId: 'state-archived', expectedRevision: 0 });
    await op(admin, { type: 'delete_task', taskId: 'state-deleted', expectedRevision: 0 });
    await op(admin, {
      type: 'succeed',
      id: 'state-new',
      taskId: 'state-old',
      expectedHead: start,
      base: start,
      commits: []
    });
    const ids = ['state-archived', 'state-deleted', 'state-new', 'state-old', 'state-renamed', 'task'];
    const rows = (who: Identity, workspace: { teamId: string; appId: string } = own) =>
      as(
        who,
        async client =>
          (
            await client.query(
              `SELECT id, name, archived_at IS NOT NULL AS archived, deleted_at IS NOT NULL AS deleted_time, deleted,
                 state_revision, state_changed_at IS NOT NULL AS changed, state_changed_by
               FROM public.admin_tasks WHERE team_id = $1 AND app_id = $2 AND id = ANY($3::text[]) ORDER BY id`,
              [workspace.teamId, workspace.appId, ids]
            )
          ).rows
      );
    const initial = { archived: false, deleted_time: false, deleted: false, state_revision: 0, changed: false };
    const changed = { state_revision: 1, changed: true, state_changed_by: admin.id };
    const expected = [
      { id: 'state-archived', name: 'state-archived', ...initial, archived: true, ...changed },
      // 已删除的行照常返回（历史与审计按标识读名称），列表查询自己按 deleted 过滤
      {
        id: 'state-deleted',
        name: 'state-deleted',
        ...initial,
        deleted_time: true,
        deleted: true,
        ...changed
      },
      { id: 'state-new', name: 'state-old', ...initial, state_changed_by: null },
      // 已被接替的：投影里 succeeded_by 非空（客户端据此放进「已归档」分区）
      { id: 'state-old', name: 'state-old', ...initial, state_changed_by: null },
      { id: 'state-renamed', name: '新名称', ...initial, ...changed },
      // 名下有已合并变更请求的（客户端向平台取变更请求的状态）
      { id: 'task', name: 'Task', ...initial, state_changed_by: null }
    ];
    for (const who of [admin, reviewer]) expect(await rows(who), who.email).toEqual(expected);
    for (const who of [revoked, outsider, sideApp]) expect(await rows(who), who.email).toEqual([]);
    expect(await attempt('anon', 'SELECT id FROM public.admin_tasks')).toMatch(/permission denied/);
    // 读取层的分支投影带出同样的状态（毫秒数）；退出时名下进行中的分支不计已归档、已删除与已被接替的
    const { tasks } = await reader(reviewer).branches(entry, { limit: 50, ids: [] });
    expect(tasks.find(task => task.id === 'state-archived')).toMatchObject({
      archivedAt: expect.any(Number),
      deletedAt: null,
      stateRevision: 1,
      stateChangedAt: expect.any(Number),
      stateChangedBy: admin.id
    });
    // 改名的照计；归档、删除各少一条；被接替的不计、接替分支计入，相抵（C09 的数量口径，与服务端退出时相同）
    expect((await reader(admin).ownedWork(entry, admin.id)).branches).toBe(owning - 2);
  }, 60000);
});

describe('ADMIN-US-265 待我审核与变更请求分页（读取层读平台命令入口的 GET，ADMIN-US-290 阶段 E2）', () => {
  const inbox = { teamId: randomUUID(), appId: 'assets' };
  const entry = { ...inbox, name: 'Inbox' };
  const people = {
    admin: person('inbox-admin'),
    editor: person('inbox-editor'),
    reviewer: person('inbox-reviewer'),
    second: person('inbox-second'),
    merger: person('inbox-merger'),
    viewer: person('inbox-viewer'),
    stranger: person('inbox-stranger')
  };
  const roles: [Identity, readonly Permission[]][] = [
    [people.editor, rolePresets.editor],
    [people.reviewer, rolePresets.reviewer],
    [people.second, rolePresets.reviewer],
    [people.merger, rolePresets.merger],
    [people.viewer, rolePresets.viewer]
  ];
  const stage = { id: 'stage', name: '审核', minimum: 1, reviewers: [], after: [] };
  const act = (who: Identity, data: Record<string, unknown>) =>
    repository.operation(who, inbox.teamId, inbox.appId, command(data));
  const scoped = [inbox.teamId, inbox.appId];
  const reader = (who: Identity) =>
    new CollaborationReader(() => pgReadSource(pool, who.id), pgPlatformReads(pool, who.id));
  const trunk = async () =>
    (
      await pool.query<{ head: string }>(
        "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
        scoped
      )
    ).rows[0].head;
  const prRow = async (id: string) =>
    (
      await pool.query<{ candidate_id: string; task_id: string }>(
        `SELECT candidate_id, task_id FROM ${teamTables.prs} WHERE team_id = $1 AND app_id = $2 AND id = $3`,
        [...scoped, id]
      )
    ).rows[0];
  const branchHead = async (taskId: string) =>
    (
      await pool.query<{ head: string }>(
        'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
        [...scoped, `tasks/${taskId}`]
      )
    ).rows[0].head;
  const version = (author: Identity, parent: string, title: string) =>
    taskCommit({
      id: randomUUID(),
      parent,
      authorId: author.id,
      message: title,
      changes: diffAssets({}, { [randomUUID()]: { entity: 'AssetCategory', fields: { name: title } } })
    });
  /** 作者在新分支上推送一个版本并送审（一步送审，ADMIN-US-262），返回变更请求标识。 */
  async function submitted(author: Identity, id: string) {
    const parent = await trunk();
    const taskId = `task-${id}`;
    await act(author, { type: 'task', id: taskId, name: id, expectedHead: parent });
    await act(author, {
      type: 'upload',
      register: null,
      taskId,
      expectedHead: parent,
      commits: [version(author, parent, id)]
    });
    await act(author, {
      type: 'submit',
      id,
      taskId,
      title: id,
      description: '',
      expectedSource: await branchHead(taskId)
    });
    return id;
  }
  /** 再推送一个版本（预览随之重算）。 */
  async function pushAgain(author: Identity, id: string) {
    const { task_id: taskId } = await prRow(id);
    const parent = await branchHead(taskId);
    await act(author, {
      type: 'upload',
      register: null,
      taskId,
      expectedHead: parent,
      commits: [version(author, parent, `${id}-again`)]
    });
  }
  /** 对当前预览给结论：批准或退回修改。 */
  async function conclude(who: Identity, id: string, decision: 'approve' | 'request_changes') {
    const pr = await prRow(id);
    await act(who, {
      type: 'review',
      prId: id,
      candidateId: pr.candidate_id,
      expectedSource: await branchHead(pr.task_id),
      decision,
      reason: decision === 'approve' ? '' : 'Please change',
      expectedRevision: 0
    });
  }
  /** 当前预览改写成某人生成、带某种冲突选择（读模型的输入：读取函数只读这几列）。 */
  async function previewBy(id: string, actor: Identity, choice: 'custom' | 'source') {
    const { candidate_id: candidateId } = await prRow(id);
    // 生成者在平台的候选上，Admin 形状的冲突选择在 candidate_meta 上（ADMIN-US-290 阶段 C）
    // 平台的回避名单读平台候选自己的冲突选择（手动填写取值的生成者不能批准），所以平台的候选上也写同一份选择
    await pool.query(
      `UPDATE rx_team.candidates SET created_by = $4, resolutions = $5::jsonb
       WHERE team_id = $1 AND app_id = $2 AND candidate_id = $3`,
      [
        ...scoped,
        candidateId,
        actor.id,
        JSON.stringify([
          { namespace: 'assets', entity: 'AssetCategory', entityId: 'x', field: 'name', choice, value: 'x' }
        ])
      ]
    );
    await pool.query(
      `UPDATE admin_private.candidate_meta SET resolutions = $4::jsonb
       WHERE team_id = $1 AND app_id = $2 AND candidate_id = $3`,
      [...scoped, candidateId, JSON.stringify([{ key: 'AssetCategory/x/name', choice, value: 'x' }])]
    );
  }
  /** 来源分支状态行上的两份名单里加一名成员（读模型的输入）。 */
  async function listOn(id: string, column: 'past_owners' | 'version_authors', who: Identity) {
    const { task_id: taskId } = await prRow(id);
    await pool.query(
      `UPDATE admin_private.task_states SET ${column} = array_append(${column}, $4)
       WHERE team_id = $1 AND app_id = $2 AND task_id = $3`,
      [...scoped, taskId, who.id]
    );
  }

  const everyone = () => Object.values(people);

  beforeAll(async () => {
    await registerUsers(db, everyone());
    await repository.initialize({
      ...inbox,
      name: 'Inbox',
      bootstrapKey: randomUUID(),
      admin: people.admin,
      schema: assetSchema
    });
    for (const [who, permissions] of roles) await joinTeam(pool, inbox.teamId, people.admin, who, permissions);
    // 需要审核：一个阶段，不指定审核人
    await act(people.admin, { type: 'policy', stages: [stage], expectedVersion: 1 });
    // 没有结论
    await submitted(people.editor, 'fresh');
    // 审核者批准了当前预览、之后预览没变
    await submitted(people.editor, 'approved');
    await conclude(people.reviewer, 'approved', 'approve');
    // 审核者批准之后作者又推送：批准针对的不是当前预览
    await submitted(people.editor, 'reapprove');
    await conclude(people.reviewer, 'reapprove', 'approve');
    await pushAgain(people.editor, 'reapprove');
    // 审核者退回修改之后作者又推送：退回针对的不是当前来源版本
    await submitted(people.editor, 'returned-updated');
    await conclude(people.reviewer, 'returned-updated', 'request_changes');
    await pushAgain(people.editor, 'returned-updated');
    // 退回修改之后没有新版本
    await submitted(people.editor, 'returned');
    await conclude(people.reviewer, 'returned', 'request_changes');
    // 管理员自己发起的
    await submitted(people.admin, 'by-admin');
    // 排除名单：历任所有者、版本作者
    await submitted(people.editor, 'past-owner');
    await listOn('past-owner', 'past_owners', people.second);
    await submitted(people.editor, 'version-author');
    await listOn('version-author', 'version_authors', people.second);
    // 第四类：当前预览上手动填写过取值的是审核者；只选了二选一；手动填写的是已被替换的旧预览
    await submitted(people.editor, 'manual');
    await previewBy('manual', people.reviewer, 'custom');
    await submitted(people.editor, 'chosen');
    await previewBy('chosen', people.reviewer, 'source');
    await submitted(people.editor, 'manual-replaced');
    await previewBy('manual-replaced', people.reviewer, 'custom');
    await pushAgain(people.editor, 'manual-replaced');
    // 已批准、等着合并的：合并在对照用例里做（合并让主干前进，其余变更请求的预览随之过期，待我审核照旧列着它们，C07）
    await submitted(people.editor, 'merged');
    await conclude(people.reviewer, 'merged', 'approve');
  }, 120000);
  /** 合并「merged」：主干前进，之后其余变更请求的预览都已过期。 */
  async function mergeIt() {
    const merged = await prRow('merged');
    await act(people.merger, {
      type: 'merge',
      prId: 'merged',
      candidateId: merged.candidate_id,
      expectedSource: await branchHead(merged.task_id),
      expectedTarget: await trunk()
    });
  }

  /**
   * 按 approval.ts 的审核资格与排除名单、C07 的口径算出的待我审核（对照用的另一份实现，ADMIN-US-265；上移的 admin_review_inbox 删掉之后留下的
   * 对照）：以迁移所有者读存储里的变更请求、审核记录、预览、分支状态与成员。有审批阶段：持有 review 的有效成员、不在排除名单上（作者、分支的
   * 当前与历任所有者、版本作者、手动填写取值的预览生成者）、在至少一个阶段合格、最近一次结论不再针对当前内容；无需审核：持有 merge、不是作者。
   * 只算打开着的（review 状态）变更请求，不看预览是否已过期。
   */
  async function expected(who: Identity): Promise<string[]> {
    const read = async <T extends pg.QueryResultRow>(sql: string) => (await pool.query<T>(sql, scoped)).rows;
    const [workbench] = await read<{ stages: Stage[] }>(
      "SELECT policy -> 'stages' AS stages FROM rx_team.workbenches WHERE team_id = $1 AND app_id = $2"
    );
    const policy = { version: 0, stages: workbench.stages };
    const [me] = (
      await pool.query<{ permissions: Permission[] }>(
        'SELECT permissions FROM rx_team.members WHERE team_id = $1 AND user_id = $2 AND active',
        [inbox.teamId, who.id]
      )
    ).rows;
    if (!me) return [];
    const prs = await read<{
      id: string;
      author_id: string;
      task_id: string;
      candidate_id: string | null;
      status: string;
    }>(
      `SELECT id, author_id, task_id, candidate_id, status FROM ${teamTables.prs} p WHERE p.team_id = $1 AND p.app_id = $2 ORDER BY p.seq`
    );
    const reviews = await read<{
      pr_id: string;
      reviewer_id: string;
      decision: string;
      candidate_id: string | null;
      source: string | null;
    }>(
      `SELECT pr_id, reviewer_id, decision, candidate_id, source FROM ${teamTables.reviews} r WHERE r.team_id = $1 AND r.app_id = $2 ORDER BY r.seq`
    );
    const candidates = await read<{ id: string; actor_id: string; resolutions: Resolution[] }>(
      `SELECT id, actor_id, resolutions FROM ${teamTables.candidates} c WHERE c.team_id = $1 AND c.app_id = $2`
    );
    const tasks = await read<{
      id: string;
      owner_id: string;
      past_owners: string[];
      version_authors: string[];
      head: string;
    }>(
      `SELECT t.id, s.owner_id, s.past_owners, s.version_authors, r.head
       FROM admin_private.tasks t
       JOIN admin_private.task_states s ON s.team_id = t.team_id AND s.app_id = t.app_id AND s.task_id = t.id
       JOIN rx_team.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
       WHERE t.team_id = $1 AND t.app_id = $2`
    );
    const pending = (pr: (typeof prs)[number]) => {
      if (pr.status !== 'review' || pr.author_id === who.id) return false;
      if (!policy.stages.length) return me.permissions.includes('merge');
      if (!me.permissions.includes('review') || !listedInStages(policy, who.id)) return false;
      const task = tasks.find(item => item.id === pr.task_id)!;
      const candidate = candidates.find(item => item.id === pr.candidate_id);
      const excluded = reviewExclusion(
        { authorId: pr.author_id },
        candidate ? { actorId: candidate.actor_id, resolutions: candidate.resolutions } : null,
        { ownerId: task.owner_id, pastOwners: task.past_owners, versionAuthors: task.version_authors }
      )(who.id);
      if (excluded !== null) return false;
      const latest = reviews
        .filter(item => item.pr_id === pr.id && item.reviewer_id === who.id && item.decision !== 'dismiss')
        .at(-1);
      if (!latest) return true;
      return latest.decision === 'approve' ? latest.candidate_id !== pr.candidate_id : latest.source !== task.head;
    };
    return prs.filter(pending).map(pr => pr.id);
  }

  /** 现行策略的版本（改策略时的预期版本）。 */
  const policyVersion = async () =>
    (
      await pool.query<{ version: number }>(
        'SELECT policy_revision AS version FROM rx_team.workbenches WHERE team_id = $1 AND app_id = $2',
        scoped
      )
    ).rows[0].version;
  const setStages = async (stages: (typeof stage)[]) =>
    act(people.admin, { type: 'policy', stages, expectedVersion: await policyVersion() });
  /** 逐成员对照：读取层读到的待我审核（平台的收件箱经 Admin 的 reviewInbox 钩子）与 approval.ts 的口径完全相同，返回各成员读到的。 */
  async function comparedInboxes(): Promise<Record<string, string[]>> {
    const results: Record<string, string[]> = {};
    const differences: string[] = [];
    for (const who of everyone()) {
      const name = who.email.split('@')[0];
      const ids = who === people.stranger ? [] : await reader(who).reviewInbox(entry);
      results[name] = ids;
      const reference = await expected(who);
      if (JSON.stringify([...ids].sort()) !== JSON.stringify([...reference].sort()))
        differences.push(`${name}: platform=${JSON.stringify(ids)} approval=${JSON.stringify(reference)}`);
    }
    expect(differences).toEqual([]);
    return results;
  }

  it('待我审核：平台收件箱与 approval.ts 的口径逐成员对照（ADMIN-US-265、C07，D-52 第 1 项：Admin 的 reviewInbox 钩子）；夹具覆盖没有结论、批准仍有效、批准后有新预览、退回后有新版本、退回后没有新版本、作者本人、历任所有者、版本作者与手动填写取值的生成者；主干前进、其余预览过期之后照旧；直接推送的空间看 merge 权限', async () => {
    const results = await comparedInboxes();
    // 对照：读面不是空的——有结论的、作者本人、排除名单与手动填写取值的各有各的结果
    expect(results['inbox-reviewer']).toEqual(
      expect.arrayContaining([
        'fresh',
        'reapprove',
        'returned-updated',
        'by-admin',
        'past-owner',
        'chosen',
        'manual-replaced'
      ])
    );
    expect(results['inbox-reviewer']).not.toContain('approved');
    expect(results['inbox-reviewer']).not.toContain('manual');
    // 要求修改之后来源没有新版本：不再列出（平台自己的口径会留着它，由钩子拿掉）
    expect(results['inbox-reviewer']).not.toContain('returned');
    expect(results['inbox-second']).toEqual(expect.arrayContaining(['approved', 'manual', 'returned']));
    expect(results['inbox-second']).not.toContain('past-owner');
    expect(results['inbox-second']).not.toContain('version-author');
    expect(results['inbox-editor']).toEqual([]);
    expect(results['inbox-admin']).not.toContain('by-admin');
    // 合并 merged：主干前进，其余变更请求的预览都过期，待我审核不变（只是少了已合并的那条）
    await mergeIt();
    const afterMerge = await comparedInboxes();
    for (const [name, ids] of Object.entries(results))
      expect(afterMerge[name], `${name} 主干前进之后`).toEqual(ids.filter(id => id !== 'merged'));
    expect(afterMerge['inbox-reviewer']).toEqual(expect.arrayContaining(['fresh', 'reapprove', 'chosen']));
    // 直接推送（零个阶段）：持有 merge 且不是作者的都看得到；审核者与编辑者没有 merge
    await setStages([]);
    const direct = await comparedInboxes();
    expect(direct['inbox-merger']).toEqual(expect.arrayContaining(['fresh', 'approved', 'manual', 'by-admin']));
    expect(direct['inbox-admin']).not.toContain('by-admin');
    expect(direct['inbox-admin']).toContain('fresh');
    for (const name of ['inbox-reviewer', 'inbox-second', 'inbox-editor', 'inbox-viewer', 'inbox-stranger'])
      expect(direct[name], name).toEqual([]);
    await setStages([stage]);
    expect(await comparedInboxes()).toEqual(afterMerge);
  }, 180000);

  it('变更请求分页（读取层读平台的 pull-page，「我发起的」「全部」）：按作者或不筛、按更新时间从新到旧逐页读完，与平台表里的顺序一致、不漏不重，已合并的照常列出；只读成员读得到，非成员报 forbidden', async () => {
    const ordered = async (author: Identity | null) =>
      (
        await pool.query<{ id: string }>(
          `SELECT pull_id AS id FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 AND ($3::text IS NULL OR author_id = $3)
           ORDER BY updated_at DESC, pull_id COLLATE "C" DESC`,
          [...scoped, author?.id ?? null]
        )
      ).rows.map(row => row.id);
    const walk = async (who: Identity, author: Identity | null) => {
      const ids: string[] = [];
      let before: string | null = null;
      do {
        const page = await reader(who).prPage(entry, { authorId: author?.id ?? null, before, limit: 4 });
        ids.push(...page.prs.map(pr => pr.id));
        before = page.nextBefore;
      } while (before !== null);
      return ids;
    };
    const editors = await walk(people.reviewer, people.editor);
    expect(editors).toEqual(await ordered(people.editor));
    expect(editors).toContain('merged');
    expect(editors).not.toContain('by-admin');
    expect(await walk(people.viewer, null)).toEqual(await ordered(null));
    expect(await walk(people.admin, people.admin)).toEqual(['by-admin']);
    const first = await reader(people.editor).prPage(entry, { authorId: people.editor.id, before: null, limit: 1 });
    expect(first.prs[0]).toMatchObject({ authorId: people.editor.id, status: expect.any(String) });
    await expect(
      reader(people.stranger).prPage(entry, { authorId: null, before: null, limit: 10 })
    ).rejects.toMatchObject({ code: 'forbidden' });
  }, 60000);

  it('读取层的待我审核读平台命令入口的收件箱（ADMIN-US-290 阶段 E2，D-49 第 2 项）：口径是 C07（Admin 的 reviewInbox 钩子，D-52 第 1 项）；有 review 的审核者读到刚送审的，作者、没有 review 的成员读不到，非成员被拒', async () => {
    await submitted(people.editor, 'platform-fresh');
    for (const who of [people.reviewer, people.second]) {
      const ids = await reader(who).reviewInbox(entry);
      expect(ids).toContain('platform-fresh');
      expect([...ids].sort()).toEqual([...(await expected(who))].sort());
    }
    expect(await reader(people.editor).reviewInbox(entry)).toEqual([]);
    expect(await reader(people.viewer).reviewInbox(entry)).toEqual([]);
    await expect(reader(people.stranger).reviewInbox(entry)).rejects.toMatchObject({ code: 'forbidden' });
  }, 60000);

  it('主干前进之后待我审核仍列着全部（review-inbox.spec 的场景）：审核者名下几条审核中的变更请求，另一条被合并、主干前进，它们的预览都过期，收件箱一条不少、仍按创建先后', async () => {
    const names = ['focus-a', 'focus-b', 'focus-c'];
    for (const name of names) await submitted(people.editor, name);
    await submitted(people.editor, 'focus-merge');
    await conclude(people.second, 'focus-merge', 'approve');
    const mine = async () => (await reader(people.reviewer).reviewInbox(entry)).filter(id => id.startsWith('focus-'));
    expect(await mine()).toEqual([...names, 'focus-merge']);
    const merged = await prRow('focus-merge');
    await act(people.merger, {
      type: 'merge',
      prId: 'focus-merge',
      candidateId: merged.candidate_id,
      expectedSource: await branchHead(merged.task_id),
      expectedTarget: await trunk()
    });
    // 三条的预览都不再是当前的（主干前进），平台自己的口径会把它们全拿掉；C07 不拿
    expect(await mine()).toEqual(names);
    expect([...(await reader(people.reviewer).reviewInbox(entry))].sort()).toEqual(
      [...(await expected(people.reviewer))].sort()
    );
  }, 120000);

  it('非成员与被移出的成员读收件箱被拒（forbidden），匿名被拒（unauthenticated，AC#6）', async () => {
    expect(await reader(people.reviewer).reviewInbox(entry)).toEqual(expect.any(Array));
    await expect(reader(people.stranger).reviewInbox(entry)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(reader(outsider).reviewInbox(entry)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      new CollaborationReader(() => pgReadSource(pool, null), pgPlatformReads(pool, null)).reviewInbox(entry)
    ).rejects.toMatchObject({ code: 'unauthenticated' });
    await setTeamMember(pool, inbox.teamId, people.admin, people.viewer.id, []);
    // 读取层读平台命令入口的收件箱：被移出的成员不再是成员，平台拒绝
    await expect(reader(people.viewer).reviewInbox(entry)).rejects.toMatchObject({ code: 'forbidden' });
  }, 60000);
});

describe('ADMIN-US-248 AC#1 团队页窗口的读取函数（admin_task_page、admin_notice_page；变更请求窗口读平台的 pull-page）', () => {
  const args = [own.teamId, own.appId];
  /** 投影的全部列（与读取函数交回的列名相同），按 seq 倒序；比对用，不经读取层。 */
  const viewRows = async <T extends pg.QueryResultRow>(who: Identity, relation: string, extra = '') =>
    as(
      who,
      async client =>
        (
          await client.query<T>(
            `SELECT * FROM public.${relation} WHERE team_id = $1 AND app_id = $2 ${extra} ORDER BY seq DESC`,
            args
          )
        ).rows
    );
  /** 投影行去掉团队、应用与投影另算的列，bigint 统一成数字（驱动把 bigint 读成字符串，读取函数交回 JSON 数字）。 */
  const comparable = (row: object, drop: readonly string[] = []) =>
    Object.fromEntries(
      Object.entries(row)
        .filter(([key]) => !['team_id', 'app_id', ...drop].includes(key))
        .map(([key, value]) => [key, typeof value === 'string' && /^(seq|.*_at|at)$/.test(key) ? Number(value) : value])
    );
  const page = <T>(who: Identity, sql: string, params: unknown[]) =>
    as(who, async client => (await client.query<{ value: T[] | null }>(sql, params)).rows[0].value);

  it('分支：按当前所有者取，移交来的分支（当前所有者不是登记所有者）也在、移交走的不在，与投影按 owner_id 筛的相同；两份名单只有当前所有者时省去', async () => {
    const sql = 'SELECT public.admin_task_page($1, $2, $3, $4, $5) AS value';
    const owned = async (who: Identity, owner: Identity) =>
      (await page<TaskPageRow>(who, sql, [...args, owner.id, null, 500]))!.map(row =>
        comparable(taskRowOf(row, owner.id))
      );
    const expected = async (who: Identity, owner: Identity) =>
      (await viewRows<SucceededTaskRow & { seq: string }>(who, 'admin_tasks', `AND owner_id = '${owner.id}'`)).map(
        row => comparable(row, ['deleted'])
      );
    expect(await owned(reviewer, admin)).toEqual(await expected(reviewer, admin));
    expect((await owned(reviewer, admin)).map(row => row['id'])).toEqual(expect.arrayContaining(['task-2', 'task']));
    const raw = (await page<TaskPageRow>(admin, sql, [...args, admin.id, null, 500]))!;
    const plain = raw.filter(row => row.id === 'task' || row.id === 'task-2');
    expect(plain.every(row => !('owner_id' in row) && !('past_owners' in row) && !('archived_at' in row))).toBe(true);
    // 「task」移交给审核者（与接收移交写下的一样：当前所有者换人、历任所有者并入接收方），在同一个事务里读完即回滚
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE admin_private.task_states SET owner_id = $3,
           past_owners = ARRAY(SELECT DISTINCT unnest(past_owners || ARRAY[$3]) ORDER BY 1)
         WHERE team_id = $1 AND app_id = $2 AND task_id = 'task'`,
        [...args, reviewer.id]
      );
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: admin.id, role: 'authenticated', aud: 'authenticated' }), admin.id]
      );
      const read = async (owner: Identity) =>
        (await client.query<{ value: TaskPageRow[] }>(sql, [...args, owner.id, null, 500])).rows[0].value.map(row =>
          taskRowOf(row, owner.id)
        );
      const view = async (owner: Identity) =>
        (
          await client.query<{ id: string }>(
            'SELECT id FROM public.admin_tasks WHERE team_id = $1 AND app_id = $2 AND owner_id = $3 ORDER BY seq DESC',
            [...args, owner.id]
          )
        ).rows.map(row => row.id);
      const moved = await read(reviewer);
      expect(moved.map(row => row.id)).toEqual(await view(reviewer));
      expect(moved.find(row => row.id === 'task')).toMatchObject({ owner_id: reviewer.id });
      expect([...moved.find(row => row.id === 'task')!.past_owners].sort()).toEqual([admin.id, reviewer.id].sort());
      const kept = (await read(admin)).map(row => row.id);
      expect(kept).toEqual(await view(admin));
      expect(kept).toContain('task-2');
      expect(kept).not.toContain('task');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('通知：只读本人的，与投影相同（按约定还原，收件人取调用者）；详情原样', async () => {
    const sql = 'SELECT public.admin_notice_page($1, $2, $3, $4) AS value';
    for (const who of [admin, reviewer]) {
      const expected = (await viewRows<NoticeRow & { seq: string }>(who, 'admin_notifications')).map(row =>
        comparable(row)
      );
      expect(expected.length).toBeGreaterThan(0);
      const rows = (await page<NoticePageRow>(who, sql, [...args, null, 500]))!;
      expect(rows.map(row => comparable(noticeRowOf(row, who.id)))).toEqual(expected);
      expect(rows.every(row => !('user_id' in row) && 'details' in row)).toBe(true);
    }
  });

  it('入参不合法报 22023（每页 1～500 行、分支要给所有者）；不可读的身份先读到 NULL，入参不合法也一样', async () => {
    for (const [sql, params] of [
      ['SELECT public.admin_notice_page($1, $2, NULL, $3)', [0]],
      ['SELECT public.admin_task_page($1, $2, $3, NULL, $4)', [admin.id, 501]],
      ['SELECT public.admin_task_page($1, $2, $3, NULL, $4)', [null, 10]]
    ] as const) {
      expect(await attempt(admin, sql, [...args, ...params]), sql).toMatch(/reads 1 to 500/);
      expect(await attempt(outsider, sql, [...args, ...params]), sql).toBe('ok');
      expect(await page(outsider, `${sql} AS value`, [...args, ...params]), sql).toBeNull();
    }
  });

  it('团队页经读取层读到的窗口与投影一致：同一份夹具上 team() 的变更请求、本人的分支与通知逐项等于投影行转出的模型', async () => {
    const entry = { ...own, name: 'Matrix' };
    const team = await new CollaborationReader(
      () => pgReadSource(pool, admin.id),
      pgPlatformReads(pool, admin.id)
    ).team(entry, admin.id, {
      prs: 50,
      tasks: 50,
      notices: 50,
      taskIds: [],
      prIds: []
    });
    // 变更请求：平台的 PR × Admin 附表（阶段 E2 之前的 admin_prs 视图的形状），以迁移所有者读、按 seq 倒序
    const prs = (
      await pool.query<PrRow & { seq: string }>(
        `SELECT p.pull_id AS id, substr(p.source_ref, 7) AS task_id, p.author_id, p.title, p.description, 'shared'::text AS target,
           CASE WHEN p.state = 'open' AND p.draft THEN 'draft' WHEN p.state = 'open' THEN 'review' ELSE p.state END AS status,
           m.revision, m.candidate_id, m.subscribers, p.seq, p.auto_merge_by, p.auto_merge_generation, p.auto_merge_source
         FROM rx_team.pulls p
         JOIN admin_private.pull_meta m ON m.team_id = p.team_id AND m.app_id = p.app_id AND m.pull_id = p.pull_id
         WHERE p.team_id = $1 AND p.app_id = $2 ORDER BY p.seq DESC`,
        args
      )
    ).rows;
    const notices = await viewRows<NoticeRow & { seq: string }>(admin, 'admin_notifications');
    const tasks = await viewRows<SucceededTaskRow & { seq: string }>(
      admin,
      'admin_tasks',
      `AND owner_id = '${admin.id}'`
    );
    expect(prs.length).toBeLessThan(50);
    // 变更请求：与投影行转出的模型逐项相同，只有修订号不同——客户端读到的是平台 PR 的修订号（Admin 的编号只在服务端用）
    const platformRevisions = new Map(
      (
        await pool.query<{ pull_id: string; revision: number }>(
          'SELECT pull_id, revision FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2',
          [own.teamId, own.appId]
        )
      ).rows.map(row => [row.pull_id, Number(row.revision)])
    );
    expect(team.prs).toEqual(prs.map(row => ({ ...prOf(row), revision: platformRevisions.get(row.id) })).reverse());
    expect(team.notices.notices).toEqual(notices.slice(0, 50).map(noticeOf).reverse());
    expect(team.tasks).toEqual(expect.arrayContaining(tasks.slice(0, 50).map(taskOf)));
    expect(team.tasks.find(task => task.id === 'task')).toMatchObject({ ownerId: admin.id, pastOwners: [admin.id] });
  });
});
