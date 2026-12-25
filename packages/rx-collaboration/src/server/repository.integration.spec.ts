import { computeCommitExchangeRecordFingerprint } from '@aiao/rx-plugin-working-tree/exchange';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffRecords } from '../changes.js';
import { uuidv7 } from '../commit.js';
import { taskCommit, testCreatedAt, unitsOf } from '../commit.testing.js';
import {
  permissions as allPermissions,
  receiptRetentionMs,
  type Command,
  type Commit,
  type Identity,
  type Permission,
  type Records,
  type SchemaManifest
} from '../model.js';
import { planningNamespaces, planningSchema } from '../planning.testing.js';
import { roleIds, rolePresets } from '../roles.js';
import { namespaceOf, parseSchemaManifest } from '../schema.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { schemaExitCode } from './bootstrap-task.js';
import { rootMessage } from './engine.js';
import { entryCommands } from './entry-commands.testing.js';
import { historyAdmin, replayHistory, type HistoryDriver } from './history.testing.js';
import { retiredAdminTables } from './install-check.js';
import type { CommandExecutor } from './local-commands.js';
import { readMigrations } from './migrate.js';
import { PgCommitStore } from './pg-store.js';
import { receiptSweepLimit } from './pg-workspace.js';
import { pgReads } from './reads.testing.js';
import { CollaborationRepository } from './repository.js';
import { asMember, inviteLifetime, joinTeam, memberGeneration, setTeamMember } from './team-members.testing.js';
import { teamTables } from './team-tables.testing.js';
import {
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase
} from './test-database.testing.js';
const { workspaceTables } = (await import(new URL('../../scripts/e2e-fixtures.mjs', import.meta.url).href)) as {
  workspaceTables: string[];
};
const admin: Identity = { id: randomUUID(), email: 'admin@example.test', verified: true };
let db: TestDatabase;
let pool: pg.Pool;
let repository: CollaborationRepository;
let commands: CommandExecutor;
/** 读取经浏览器同一条路径：public 下的只读投影与读取函数，以 authenticated 角色加 JWT 声明读取（见 reads.testing.ts）。 */
let projected: ReturnType<typeof pgReads>;
const input = {
  teamId: randomUUID(),
  appId: 'assets',
  name: 'Isolation test',
  bootstrapKey: randomUUID(),
  admin,
  schema: assetSchema
};
/**
 * admin_private 下的全部表：普通登录用户一律不能读写。ADMIN-US-290 阶段 C 起提交、引用、PR、候选、审核、策略、数据模式与键索引搬进平台的
 * rx_team，Admin 留下附表（`pull_meta`、`candidate_meta`、`review_meta`、`schema_meta`、`catalog_item_ids`）。
 */
const privateTables = [
  'workspaces',
  // 成员的兼容视图（ADMIN-US-290 阶段 M）与成员份额表
  'memberships',
  'member_usage',
  'tasks',
  // 分支的可变状态（ADMIN-US-253，202612050253）
  'task_states',
  // 接替比对（ADMIN-US-257，202612070257）
  'task_comparisons',
  'threads',
  'comments',
  'notifications',
  'operations',
  'pull_meta',
  'candidate_meta',
  'review_meta',
  'schema_meta',
  'catalog_item_ids'
];
const command = (data: Record<string, unknown>) => ({ operationId: randomUUID(), ...data }) as Command;
/** 一个新成员：邮箱带上标识的前缀（认证服务的邮箱唯一），在认证服务里登记为邮箱已验证。 */
const newcomer = (name: string): Identity => {
  const id = randomUUID();
  return { id, email: `${name}-${id.slice(0, 8)}@example.test`, verified: true };
};
/** 经平台的成员与邀请命令让 `who` 加入工作台所在的团队（ADMIN-US-290 阶段 M），先在认证服务里登记他。 */
async function joinWorkbench(seed: { teamId: string }, who: Identity, permissions: readonly Permission[]) {
  await registerUsers(db, [who]);
  return joinTeam(pool, seed.teamId, admin, who, permissions);
}
/** 时限内的结果：成功、失败或仍在等待；用于断言某个调用是否被行锁挡住。 */
const outcomeWithin = (pending: Promise<unknown>, ms: number) =>
  Promise.race([
    pending.then(
      () => 'resolved' as const,
      () => 'rejected' as const
    ),
    new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), ms))
  ]);
/** 相对 `before` 的内容形成一个任务提交：唯一的父是 `parent`，字段级变更加上平台算的内容指纹。 */
const signed = (id: string, parent: string, before: Records, after: Records, message = id): Commit =>
  taskCommit({ id, parent, authorId: admin.id, message, changes: diffAssets(before, after) });
/** 工作区共享分支的根（初始化时写下的 baseline 提交，ADMIN-US-290 阶段 C 起在平台的 rx_team.commits）：新任务从它起步。 */
async function rootOf(workspace: { teamId: string; appId: string }): Promise<string> {
  const found = await pool.query<{ id: string }>(
    'SELECT commit_id AS id FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND cardinality(parent_ids) = 0',
    [workspace.teamId, workspace.appId]
  );
  return found.rows[0].id;
}
/** 删除测试自建的工作区及其全部行（与全栈夹具同一份清理顺序；删工作区行时 team_cleanup() 一并删这个分区的附表与平台存储）。 */
async function removeWorkspace(workspace: { teamId: string; appId: string }) {
  for (const table of workspaceTables) {
    await pool.query(`DELETE FROM ${table} WHERE team_id = $1 AND app_id = $2`, [workspace.teamId, workspace.appId]);
  }
}
describe('PostgreSQL transaction and RLS boundary', () => {
  beforeAll(async () => {
    db = await startTestDatabase({ name: 'admin-collaboration', poolSize: 5 });
    pool = db.pool;
    // 读取判定要求调用者邮箱已验证（ADMIN-US-280）：临时库没有 GoTrue，以之读取的管理员登记为已验证
    await registerUsers(db, [admin, historyAdmin]);
    repository = new CollaborationRepository(pool);
    commands = entryCommands(pool);
    projected = pgReads(pool);
    await repository.initialize(input);
  }, 120_000);
  afterAll(async () => {
    await db?.stop();
  }, 20000);
  it('initializes once without resetting permissions, and rejects mismatched seed ownership', async () => {
    const root = await rootOf(input);
    await expect(repository.initialize(input)).resolves.toMatchObject({ teamId: input.teamId });
    await expect(repository.initialize({ ...input, bootstrapKey: 'wrong' })).rejects.toThrow(/初始化/);
    // 重复初始化不再写根：仍是第一次初始化写下的那一个 baseline 提交
    const roots = await pool.query(
      "SELECT commit_id AS id FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'",
      [input.teamId, input.appId]
    );
    expect(roots.rows).toEqual([{ id: root }]);
  });
  it('初始化把 Admin 的成员规则写进平台的团队（ADMIN-US-290 阶段 M，M2）：团队行与初始管理员经 rx_team.ensure_team() 建出，最后一名管理员要持有六项权限、邀请只能授予五个角色预设；再次初始化不改团队行；成员只在平台的成员表里', async () => {
    const team = async () =>
      (
        await pool.query<{ name: string; last: string[]; sets: string[][]; xmin: string }>(
          `SELECT name, last_admin_permissions AS last, invitation_permission_sets AS sets, xmin::text
           FROM rx_team.teams WHERE team_id = $1`,
          [input.teamId]
        )
      ).rows;
    const first = await team();
    expect(first).toEqual([
      {
        name: input.name,
        last: [...rolePresets.admin],
        sets: roleIds.map(id => [...rolePresets[id]]),
        xmin: expect.any(String)
      }
    ]);
    const members = await pool.query(
      'SELECT user_id, email, permissions, active FROM rx_team.members WHERE team_id = $1',
      [input.teamId]
    );
    expect(members.rows).toEqual([
      { user_id: admin.id, email: admin.email, permissions: [...rolePresets.admin], active: true }
    ]);
    await repository.initialize(input);
    expect(await team()).toEqual(first);
    const relkind = await pool.query(
      "SELECT relkind::text FROM pg_class WHERE oid = 'admin_private.memberships'::regclass"
    );
    expect(relkind.rows).toEqual([{ relkind: 'v' }]);
  });
  it('writes the shared branch root at initialization: one baseline commit without parents, author or units', async () => {
    const root = await rootOf(input);
    const stored = await pool.query(
      `SELECT c.commit_id AS id, c.parent_ids, c.kind, c.author_id, c.message, t.candidate_id, c.content_fingerprint,
         (SELECT count(*)::int FROM rx_team.commit_changes x
           WHERE x.team_id = c.team_id AND x.app_id = c.app_id AND x.commit_id = c.commit_id) AS units
       FROM rx_team.commits c
       LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
       WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = $3`,
      [input.teamId, input.appId, root]
    );
    const record = { kind: 'baseline', parentIds: [], message: rootMessage, authorId: null, units: [] } as const;
    expect(stored.rows).toEqual([
      {
        id: root,
        parent_ids: [],
        kind: 'baseline',
        author_id: null,
        message: rootMessage,
        candidate_id: null,
        content_fingerprint: computeCommitExchangeRecordFingerprint(record),
        units: 0
      }
    ]);
    // 共享头的初值就是根；工作区行带上根，界面据此显示「空分支」
    await expect(projected.branch(admin, input.teamId, input.appId)).resolves.toEqual({ head: root, root });
    await expect(projected.readRecords(admin, input.teamId, input.appId)).resolves.toEqual({ head: root, records: {} });
    // 一个工作区只有一个根：再写一个 baseline 提交被平台的部分唯一索引拒绝
    await expect(
      pool.query(
        `INSERT INTO rx_team.commits(team_id, app_id, commit_id, parent_ids, kind, author_id, message, created_at,
           content_fingerprint, uploaded_by)
         VALUES ($1, $2, 'second-root', '{}', 'baseline', NULL, 'Second root', now(), repeat('a', 64), 'deploy:test')`,
        [input.teamId, input.appId]
      )
    ).rejects.toThrow(/commits_root/);
  });
  it('denies ordinary authenticated admins direct writes and cross-team reads', async () => {
    const client = await pool.connect();
    try {
      await client.query('SET ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [admin.id]);
      // 主干头的投影是平台的 rx_team_refs（阶段 E2 删掉 Admin 的兼容视图）：只读得到自己团队的主干引用
      const trunkHeads = async () =>
        (await client.query("SELECT * FROM public.rx_team_refs WHERE ref = 'shared'")).rows;
      expect(await trunkHeads()).toHaveLength(1);
      expect((await client.query('SELECT * FROM public.admin_workspace_versions')).rows).toHaveLength(1);
      await expect(client.query('UPDATE public.admin_workspace_versions SET revision = 999')).rejects.toThrow(
        /permission denied/
      );
      await expect(client.query("UPDATE public.rx_team_refs SET head = 'forged'")).rejects.toThrow(/permission denied/);
      // 主干记录在平台的 rx_team.records（ADMIN-US-290 阶段 C）：登录账号连读都不行
      await expect(client.query("UPDATE rx_team.records SET fields = '{}'::jsonb")).rejects.toThrow(
        /permission denied/
      );
      await expect(client.query('DELETE FROM rx_team.records')).rejects.toThrow(/permission denied/);
      await expect(client.query('DELETE FROM public.admin_audit')).rejects.toThrow(/permission denied/);
      // ADMIN-US-203 验收 5：绕过 PR 直接插入共享数据、共享头、合并审计、变更日志与版本同样被拒（在线状态已不写库）。
      // 用不带 ON CONFLICT 的纯 INSERT：只要 INSERT 授权被放开，错误就不再是 permission denied（RLS 拒绝或主键冲突），用例随即变红。
      const own = [input.teamId, input.appId];
      const forgedInserts: [table: string, sql: string, params: string[]][] = [
        [
          'rx_team_refs',
          `INSERT INTO public.rx_team_refs(team_id, app_id, ref, head) VALUES ($1, $2, 'shared', 'forged')`,
          own
        ],
        [
          'rx_team.records',
          `INSERT INTO rx_team.records(team_id, app_id, namespace, entity, entity_id, fields)
           VALUES ($1, $2, 'assets', 'AssetCategory', 'forged', '{}'::jsonb)`,
          own
        ],
        [
          'admin_audit',
          `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at)
           VALUES ($1, $2, 'forged-merge', $3, 'merge', '{}'::jsonb, now())`,
          [...own, admin.id]
        ],
        [
          'admin_changes',
          `INSERT INTO public.admin_changes(team_id, app_id, merge_id, record_id, before_data, after_data)
           VALUES ($1, $2, 'forged-merge', 'record', NULL, '{}'::jsonb)`,
          own
        ],
        [
          'admin_workspace_versions',
          `INSERT INTO public.admin_workspace_versions(team_id, app_id, revision) VALUES ($1, $2, 999)`,
          own
        ]
      ];
      for (const [table, sql, params] of forgedInserts)
        await expect(client.query(sql, params), `INSERT INTO ${table}`).rejects.toThrow(/permission denied/);
      for (const table of privateTables)
        await expect(client.query(`SELECT * FROM admin_private.${table}`), table).rejects.toThrow(/permission denied/);
      await expect(client.query("UPDATE rx_team.refs SET head = 'forged'"), 'refs').rejects.toThrow(
        /permission denied/
      );
      await expect(
        client.query(`INSERT INTO admin_private.operations(team_id, app_id, operation_id, actor_id, fingerprint, result, at)
          VALUES ('${input.teamId}', '${input.appId}', 'forged', '${admin.id}', 'x', '{}', 0)`),
        'operations'
      ).rejects.toThrow(/permission denied/);
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [randomUUID()]);
      expect(await trunkHeads()).toHaveLength(0);
      expect((await client.query('SELECT * FROM public.admin_workspace_versions')).rows).toHaveLength(0);
    } finally {
      await client.query('RESET ROLE');
      client.release();
    }
  });
  it('serves snapshots and receipts without waiting for an in-flight write lock', async () => {
    const writer = await pool.connect();
    try {
      await writer.query('BEGIN');
      await writer.query('SELECT 1 FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2 FOR UPDATE', [
        input.teamId,
        input.appId
      ]);
      // 写事务持有行锁期间，读取必须基于已提交版本立即返回，不能排队等待写入结束
      await expect(outcomeWithin(projected.read(admin, input.teamId, input.appId), 1000)).resolves.toBe('resolved');
      await expect(
        outcomeWithin(projected.receipt(admin, input.teamId, input.appId, randomUUID()), 1000)
      ).resolves.toBe('resolved');
    } finally {
      await writer.query('ROLLBACK');
      writer.release();
    }
  });
  /** 带一个已合并 PR 的工作区：共享头、提交、候选与审计事件都有内容。 */
  async function mergedWorkspace(appId: string, owner = admin) {
    const seed = { ...input, teamId: randomUUID(), appId, bootstrapKey: randomUUID(), admin: owner };
    await repository.initialize(seed);
    const op = (data: Record<string, unknown>, actor = owner) =>
      commands.operation(actor, seed.teamId, seed.appId, command(data));
    await op({ type: 'policy', stages: [], expectedVersion: 1 });
    const root = await rootOf(seed);
    await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
    await op({
      type: 'upload',
      register: null,
      taskId: 'task',
      expectedHead: root,
      commits: [
        taskCommit({
          id: 'commit-1',
          parent: root,
          authorId: owner.id,
          message: 'First',
          changes: diffAssets({}, { category: { entity: 'AssetCategory', fields: { name: 'Computers' } } })
        })
      ]
    });
    await op({ type: 'pr', id: 'pr', taskId: 'task', title: 'Review', description: '', target: 'shared' });
    await op({ type: 'pr_state', prId: 'pr', status: 'review', expectedRevision: 0 });
    const candidateId = String(
      (await op({ type: 'candidate', prId: 'pr', expectedRevision: 1, resolutions: [] }))['candidateId']
    );
    const merged = await op({
      type: 'merge',
      prId: 'pr',
      candidateId,
      expectedSource: 'commit-1',
      expectedTarget: root
    });
    return { seed, candidateId, root, head: String(merged['head']) };
  }
  it('serves a metadata-only summary and the heavy content through on-demand reads with the same authorization', async () => {
    const { seed, candidateId, root, head } = await mergedWorkspace('on-demand');
    try {
      const summary = await projected.read(admin, seed.teamId, seed.appId);
      expect(summary).not.toHaveProperty('records');
      expect(summary.head).toBe(head);
      expect(summary.auditCount).toBe(summary.audit.length);
      // 提交元数据不在摘要里，按分支分页读取：共享分支只有合并提交，任务分支是上传的提交
      expect(summary).not.toHaveProperty('commits');
      expect(summary.candidates[candidateId]).not.toHaveProperty('records');
      const shared = await projected.readHistory(admin, seed.teamId, seed.appId, { branch: 'shared' });
      // 共享分支的历史走到根为止（不含根）；压缩合并（ADMIN-US-275）：合并版本唯一的父是合并时的主干头，带上它依据的候选
      expect(shared).toEqual({
        commits: [
          {
            id: head,
            parentIds: [root],
            kind: 'normal',
            authorId: admin.id,
            message: 'Merge Review',
            createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
            candidateId
          }
        ],
        nextBefore: null
      });
      const uploaded = {
        id: 'commit-1',
        parentIds: [root],
        kind: 'normal',
        authorId: admin.id,
        message: 'First',
        createdAt: testCreatedAt
      };
      for (const query of [{ taskId: 'task' }, { prId: 'pr' }])
        await expect(projected.readHistory(admin, seed.teamId, seed.appId, query)).resolves.toEqual({
          commits: [uploaded],
          nextBefore: null
        });

      const records: Records = { category: { entity: 'AssetCategory', fields: { name: 'Computers' } } };
      await expect(projected.readRecords(admin, seed.teamId, seed.appId)).resolves.toEqual({ head, records });
      await expect(projected.readCommit(admin, seed.teamId, seed.appId, 'commit-1')).resolves.toEqual({
        ...uploaded,
        changes: unitsOf(diffAssets({}, records), 'commit-1'),
        records
      });
      await expect(projected.readCommit(admin, seed.teamId, seed.appId, head)).resolves.toMatchObject({ records });
      await expect(projected.readCandidate(admin, seed.teamId, seed.appId, candidateId)).resolves.toMatchObject({
        id: candidateId,
        source: 'commit-1',
        records
      });
      const newest = await projected.readAudit(admin, seed.teamId, seed.appId, { limit: 2 });
      expect(newest.events.map(event => event.action)).toEqual(['merge', 'candidate']);
      expect(newest.nextBefore).toBe(newest.events[1].id);
      const rest = await projected.readAudit(admin, seed.teamId, seed.appId, { before: newest.nextBefore! });
      expect(rest.events.length + newest.events.length).toBe(summary.auditCount);
      expect(rest.nextBefore).toBeNull();
      const related = await projected.readAudit(admin, seed.teamId, seed.appId, { prId: 'pr' });
      expect(related.events.map(event => event.action)).toEqual(['merge', 'candidate', 'pr_state', 'pr']);

      await expect(projected.readCommit(admin, seed.teamId, seed.appId, 'missing')).rejects.toMatchObject({
        code: 'not_found'
      });
      await expect(projected.readCandidate(admin, seed.teamId, seed.appId, 'commit-1')).rejects.toMatchObject({
        code: 'not_found'
      });
      const outsider = { id: randomUUID(), email: 'outsider@example.test', verified: true };
      for (const read of [
        () => projected.read(outsider, seed.teamId, seed.appId),
        () => projected.readRecords(outsider, seed.teamId, seed.appId),
        () => projected.readCommit(outsider, seed.teamId, seed.appId, 'commit-1'),
        () => projected.readCandidate(outsider, seed.teamId, seed.appId, candidateId),
        () => projected.readHistory(outsider, seed.teamId, seed.appId, { branch: 'shared' })
      ])
        await expect(read()).rejects.toMatchObject({ code: 'forbidden' });
      // 审计是带 RLS 的公开表：非成员读到的是空页，不是错误（跨团队、跨应用读取返回空）
      await expect(projected.readAudit(outsider, seed.teamId, seed.appId, {})).resolves.toEqual({
        events: [],
        nextBefore: null
      });
      await expect(projected.readAudit(admin, seed.teamId, seed.appId, {})).resolves.toMatchObject({
        events: expect.arrayContaining([expect.objectContaining({ action: 'merge' })])
      });
      await expect(projected.readCommit(admin, randomUUID(), 'other', 'commit-1')).rejects.toMatchObject({
        code: 'forbidden'
      });
    } finally {
      await removeWorkspace(seed);
    }
  });
  it('serves on-demand reads without waiting for an in-flight write lock', async () => {
    const { seed, candidateId } = await mergedWorkspace('on-demand-lock');
    const writer = await pool.connect();
    try {
      await writer.query('BEGIN');
      await writer.query('SELECT 1 FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2 FOR UPDATE', [
        seed.teamId,
        seed.appId
      ]);
      // 写事务持有行锁期间，按需读取同样基于已提交版本立即返回，不能排队等待写入结束
      const reads: Record<string, () => Promise<unknown>> = {
        records: () => projected.readRecords(admin, seed.teamId, seed.appId),
        commit: () => projected.readCommit(admin, seed.teamId, seed.appId, 'commit-1'),
        candidate: () => projected.readCandidate(admin, seed.teamId, seed.appId, candidateId),
        history: () => projected.readHistory(admin, seed.teamId, seed.appId, { branch: 'shared' }),
        audit: () => projected.readAudit(admin, seed.teamId, seed.appId, { limit: 2 })
      };
      for (const [name, read] of Object.entries(reads))
        await expect(outcomeWithin(read(), 1000), name).resolves.toBe('resolved');
    } finally {
      await writer.query('ROLLBACK');
      writer.release();
      await removeWorkspace(seed);
    }
  });
  it('serializes concurrent upload heads and preserves the losing branch locally for recovery', async () => {
    const root = await rootOf(input);
    await commands.operation(
      admin,
      input.teamId,
      input.appId,
      command({ type: 'task', id: 'concurrent', name: 'Concurrent', expectedHead: root })
    );
    const upload = (id: string) =>
      command({
        type: 'upload',
        register: null,
        taskId: 'concurrent',
        expectedHead: root,
        commits: [signed(id, root, {}, { category: { entity: 'AssetCategory', fields: { name: id } } })]
      });
    const uploads = [upload('first'), upload('second')];
    const results = await Promise.allSettled(uploads.map(c => commands.operation(admin, input.teamId, input.appId, c)));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const history = await projected.readHistory(admin, input.teamId, input.appId, { taskId: 'concurrent' });
    expect(history.commits).toHaveLength(1);
    // 负者得到明确的冲突错误（与客户端已有的「任务已分叉」处理一致），并带上胜者推进后的远端头
    const loser = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
    expect(loser.reason).toMatchObject({ code: 'diverged', details: { remoteHead: history.commits[0].id } });
    const winner = uploads[results.findIndex(r => r.status === 'fulfilled')];
    await expect(commands.operation(admin, input.teamId, input.appId, winner)).resolves.toMatchObject({
      taskId: 'concurrent'
    });
  });
  it('rolls back shared records, merge commit, head, PR, receipt and audit when projection fails mid-transaction', async () => {
    await commands.operation(
      admin,
      input.teamId,
      input.appId,
      command({ type: 'policy', stages: [], expectedVersion: 1 })
    );
    await commands.operation(
      admin,
      input.teamId,
      input.appId,
      command({ type: 'pr', id: 'pr', taskId: 'concurrent', title: 'Atomic', description: '', target: 'shared' })
    );
    await commands.operation(
      admin,
      input.teamId,
      input.appId,
      command({ type: 'pr_state', prId: 'pr', status: 'review', expectedRevision: 0 })
    );
    await commands.operation(
      admin,
      input.teamId,
      input.appId,
      command({ type: 'candidate', prId: 'pr', expectedRevision: 1, resolutions: [] })
    );
    const before = await projected.read(admin, input.teamId, input.appId);
    const candidate = before.prs[0].candidateId!;
    const merge = command({
      type: 'merge',
      prId: 'pr',
      candidateId: candidate,
      expectedSource: before.candidates[candidate].source,
      expectedTarget: before.root
    });
    await pool.query(
      `CREATE FUNCTION admin_private.fail_merge() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'merge' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_merge BEFORE INSERT ON public.admin_audit FOR EACH ROW EXECUTE FUNCTION admin_private.fail_merge();`
    );
    await expect(commands.operation(admin, input.teamId, input.appId, merge)).rejects.toThrow(/injected failure/);
    const after = await projected.read(admin, input.teamId, input.appId);
    expect(after).toEqual(before);
    expect(
      (await pool.query("SELECT head FROM rx_team.refs WHERE team_id = $1 AND ref = 'shared'", [input.teamId])).rows
    ).toEqual([{ head: before.root }]);
    expect(
      (await pool.query(`SELECT count(*)::int AS count FROM ${teamTables.shared} WHERE team_id = $1`, [input.teamId]))
        .rows[0].count
    ).toBe(0);
    // 合并版本靠合并预览标识认出（压缩合并版本的种类是 normal，ADMIN-US-275）
    expect(
      (await pool.query(`SELECT count(*)::int AS count FROM ${teamTables.commits} WHERE candidate_id IS NOT NULL`))
        .rows[0].count
    ).toBe(0);
    await expect(projected.receipt(admin, input.teamId, input.appId, merge.operationId)).resolves.toEqual({
      status: 'unknown'
    });
    await pool.query('DROP TRIGGER fail_merge ON public.admin_audit');
    await expect(commands.operation(admin, input.teamId, input.appId, merge)).resolves.toMatchObject({
      candidateId: candidate
    });
  });
  it('rolls back every bootstrap projection after a late initialization failure and retries cleanly', async () => {
    const seed = { ...input, teamId: randomUUID(), bootstrapKey: randomUUID() };
    await pool.query(
      `CREATE FUNCTION admin_private.fail_bootstrap() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'bootstrap' THEN RAISE EXCEPTION 'bootstrap failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_bootstrap BEFORE INSERT ON public.admin_audit FOR EACH ROW EXECUTE FUNCTION admin_private.fail_bootstrap();`
    );
    try {
      await expect(repository.initialize(seed)).rejects.toThrow(/bootstrap failure/);
      for (const table of [
        'admin_private.workspaces',
        'admin_private.memberships',
        // 平台的团队行与初始管理员（ADMIN-US-290 阶段 M：初始化经 rx_team.ensure_team() 建，同一个事务）
        'rx_team.teams',
        'rx_team.members',
        // 平台的工作台、主干的根与引用（ADMIN-US-290 阶段 C：初始化经平台的存储与部署登记写，同一个事务）
        'rx_team.workbenches',
        'rx_team.refs',
        'rx_team.commits',
        'admin_private.schema_meta',
        'public.admin_audit',
        'public.admin_workspace_versions'
      ])
        expect((await pool.query(`SELECT * FROM ${table} WHERE team_id = $1`, [seed.teamId])).rows).toEqual([]);
    } finally {
      await pool.query('DROP TRIGGER fail_bootstrap ON public.admin_audit');
    }
    await repository.initialize(seed);
    const state = await projected.read(admin, seed.teamId, seed.appId);
    // 重试写下恰好一个根，共享头就是它
    expect(state.head).toBe(await rootOf(seed));
    expect(state.root).toBe(state.head);
    await expect(projected.readRecords(admin, seed.teamId, seed.appId)).resolves.toEqual({
      head: state.root,
      records: {}
    });
    expect(state.policy.stages).toMatchObject([{ minimum: 1 }]);
    expect(state.members).toMatchObject([{ id: admin.id, permissions: expect.arrayContaining(['manage']) }]);
  });
  // ADMIN-US-290 阶段 M：接受、撤销与重发是平台的 RPC，按团队行的锁串行
  it('serializes invitation acceptance against revocation and replacement without reviving membership', async () => {
    for (const replacement of [false, true]) {
      const seed = { ...input, teamId: randomUUID(), bootstrapKey: randomUUID() };
      await repository.initialize(seed);
      const user = newcomer('invited');
      await registerUsers(db, [user]);
      const invite = (expectedVersion: number) =>
        asMember<{ token: string }>(pool, admin, 'rx_team_invite', {
          p_team_id: seed.teamId,
          p_invitation_id: 'invite',
          p_email: user.email,
          p_permissions: ['read'],
          p_expires_at: Date.now() + inviteLifetime,
          p_expected_version: expectedVersion
        });
      const { token } = await invite(0);
      const accept = () =>
        asMember(pool, user, 'rx_team_invitation_accept', {
          p_team_id: seed.teamId,
          p_invitation_id: 'invite',
          p_token: token
        });
      const results = await Promise.allSettled([
        accept(),
        replacement ?
          invite(1)
        : asMember(pool, admin, 'rx_team_invitation_revoke', {
            p_team_id: seed.teamId,
            p_invitation_id: 'invite',
            p_expected_version: 1
          })
      ]);
      expect(results.filter(value => value.status === 'fulfilled')).toHaveLength(1);
      const state = await projected.read(admin, seed.teamId, seed.appId);
      expect(state.members.some(member => member.id === user.id && member.active)).toBe(
        results[0].status === 'fulfilled'
      );
      if (results[0].status === 'fulfilled') await setTeamMember(pool, seed.teamId, admin, user.id, []);
      await expect(accept()).rejects.toThrow();
    }
  });
  it('re-declining an already declined invitation is a pure read: no audit, receipt, version bump or broadcast (RV-01a23558153a7b788b7716c64697eb6b)', async () => {
    const seed = { ...input, teamId: randomUUID(), bootstrapKey: randomUUID() };
    await repository.initialize(seed);
    const user = newcomer('declined');
    await registerUsers(db, [user]);
    const { token } = await asMember<{ token: string }>(pool, admin, 'rx_team_invite', {
      p_team_id: seed.teamId,
      p_invitation_id: 'invite',
      p_email: user.email,
      p_permissions: ['read'],
      p_expires_at: Date.now() + inviteLifetime,
      p_expected_version: 0
    });
    const decline = () =>
      asMember(pool, user, 'rx_team_invitation_decline', {
        p_team_id: seed.teamId,
        p_invitation_id: 'invite',
        p_token: token
      });
    const first = await decline();
    const where = [seed.teamId, seed.appId];
    const snapshot = async () => ({
      revision: (
        await pool.query(
          'SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
          where
        )
      ).rows,
      audit: (await pool.query('SELECT id FROM public.admin_audit WHERE team_id = $1 AND app_id = $2', where)).rowCount,
      operations: (
        await pool.query('SELECT operation_id FROM admin_private.operations WHERE team_id = $1 AND app_id = $2', where)
      ).rowCount,
      messages: (await pool.query('SELECT id FROM realtime.messages WHERE topic LIKE $1', [`%${seed.teamId}%`]))
        .rowCount
    });
    const before = await snapshot();
    for (let round = 0; round < 3; round++) expect(await decline()).toEqual(first);
    expect(await snapshot()).toEqual(before);
  });
  it('orders merge races with revocation, change requests, reopened threads, source edits and target merges', async () => {
    for (const race of ['revoke', 'review', 'thread', 'source', 'target']) {
      const seed = { ...input, teamId: randomUUID(), bootstrapKey: randomUUID() };
      await repository.initialize(seed);
      const user = newcomer('reviewer');
      const op = (data: Record<string, unknown>, actor = admin) =>
        commands.operation(actor, seed.teamId, seed.appId, command(data));
      await joinWorkbench(seed, user, ['read', 'comment', 'review']);
      await op({ type: 'policy', stages: [], expectedVersion: 1 });
      // 唯一六项俱全的管理员不能降级自己（ADMIN-US-241）：撤销管理员合并权的是另一名六项俱全的管理员
      if (race === 'revoke') await setTeamMember(pool, seed.teamId, admin, user.id, [...allPermissions]);
      const root = await rootOf(seed);
      const readyPr = async (suffix: string) => {
        await op({ type: 'task', id: suffix, name: suffix, expectedHead: root });
        await op({
          type: 'upload',
          register: null,
          taskId: suffix,
          expectedHead: root,
          commits: [
            signed(
              `commit-${suffix}`,
              root,
              {},
              { category: { entity: 'AssetCategory', fields: { name: suffix } } },
              suffix
            )
          ]
        });
        await op({ type: 'pr', id: suffix, taskId: suffix, title: suffix, description: '', target: 'shared' });
        await op({ type: 'pr_state', prId: suffix, status: 'review', expectedRevision: 0 });
        const result = await op({ type: 'candidate', prId: suffix, expectedRevision: 1, resolutions: [] });
        return {
          type: 'merge',
          prId: suffix,
          candidateId: result['candidateId'],
          expectedSource: `commit-${suffix}`,
          expectedTarget: root
        };
      };
      const merge = await readyPr('main');
      await op(
        {
          type: 'thread',
          id: 'required',
          prId: 'main',
          candidateId: merge.candidateId,
          recordId: 'category',
          field: 'name',
          body: 'Check',
          required: true,
          mentions: []
        },
        user
      );
      await op({ type: 'resolve_thread', threadId: 'required', resolved: true, expectedRevision: 0 }, user);
      const target = await readyPr('target');
      const update = signed(
        'updated',
        'commit-main',
        { category: { entity: 'AssetCategory', fields: { name: 'main' } } },
        {},
        'Update'
      );
      // 撤销管理员的合并权经平台的成员命令（ADMIN-US-290 阶段 M），审计里按动作与被调整的成员认它（操作 ID 由服务端生成）
      const adminGeneration = await memberGeneration(pool, seed.teamId, admin.id);
      const changes: Record<string, Record<string, unknown>> = {
        revoke: {},
        review: {
          type: 'review',
          prId: 'main',
          candidateId: merge.candidateId,
          expectedSource: 'commit-main',
          decision: 'request_changes',
          reason: 'Hold',
          expectedRevision: 0
        },
        thread: { type: 'resolve_thread', threadId: 'required', resolved: false, expectedRevision: 1 },
        source: {
          type: 'upload',
          register: null,
          taskId: 'main',
          expectedHead: 'commit-main',
          commits: [update]
        },
        target
      };
      const blocker = command(changes[race]);
      const merger = command(merge);
      const results = await Promise.allSettled([
        race === 'revoke' ?
          asMember(pool, user, 'rx_team_set_permissions', {
            p_team_id: seed.teamId,
            p_user_id: admin.id,
            p_permissions: ['read', 'edit', 'comment', 'review', 'manage'],
            p_expected_generation: adminGeneration
          })
        : commands.operation(['review', 'thread'].includes(race) ? user : admin, seed.teamId, seed.appId, blocker),
        commands.operation(admin, seed.teamId, seed.appId, merger)
      ]);
      const state = await projected.read(admin, seed.teamId, seed.appId);
      const mergeIndex = state.audit.findIndex(event => event.operationId === merger.operationId);
      const blockerIndex = state.audit.findIndex(event =>
        race === 'revoke' ?
          event.action === 'member' && event.details['userId'] === admin.id
        : event.operationId === blocker.operationId
      );
      expect(mergeIndex >= 0).toBe(results[1].status === 'fulfilled');
      expect(blockerIndex >= 0).toBe(results[0].status === 'fulfilled');
      if (mergeIndex >= 0 && blockerIndex >= 0) expect(mergeIndex).toBeLessThan(blockerIndex);
      if (blockerIndex >= 0 && mergeIndex < 0) expect(state.prs.find(pr => pr.id === 'main')?.status).toBe('review');
      expect(results.some(value => value.status === 'fulfilled')).toBe(true);
    }
  }, 60000);

  /** 数据库里与协作表有关的结构：列、索引、约束、策略、授权与行级安全开关，用来比较迁移前后是否有差异。 */
  async function schemaSignature() {
    const result = await pool.query<{ kind: string; name: string; detail: string }>(
      `WITH tables(schema_name, table_name) AS (
         VALUES ('admin_private','workspaces'),('admin_private','memberships'),('admin_private','tasks'),
           ('admin_private','threads'),('admin_private','comments'),('admin_private','notifications'),
           ('admin_private','member_usage'),('admin_private','operations'),('admin_private','task_states'),
           ('admin_private','task_comparisons'),('admin_private','pull_meta'),('admin_private','candidate_meta'),
           ('admin_private','review_meta'),('admin_private','schema_meta'),('admin_private','catalog_item_ids'),
           ('public','admin_task_comparisons'),
           ('public','rx_team_refs'),('public','admin_audit'),
           ('public','admin_changes'),('public','admin_workspace_versions'),('public','admin_workspaces'),
           ('public','admin_members'),('public','admin_invitations'),('public','admin_tasks'),('public','admin_prs'),
           ('public','admin_candidates'),('public','admin_reviews'),('public','admin_threads'),('public','admin_comments'),
           ('public','admin_notifications'),('public','admin_receipts'),('public','admin_commits'),('public','admin_schemas'),
           ('realtime','messages')
       )
       SELECT 'column' AS kind, c.table_schema || '.' || c.table_name || '.' || c.column_name AS name,
         c.data_type || ':' || c.is_nullable || ':' || coalesce(c.column_default, '') || ':' || c.is_identity AS detail
       FROM information_schema.columns c JOIN tables t ON t.schema_name = c.table_schema AND t.table_name = c.table_name
       UNION ALL SELECT 'index', i.schemaname || '.' || i.indexname, i.indexdef
       FROM pg_indexes i JOIN tables t ON t.schema_name = i.schemaname AND t.table_name = i.tablename
       UNION ALL SELECT 'constraint', k.conrelid::regclass::text || '.' || k.conname, pg_get_constraintdef(k.oid)
       FROM pg_constraint k JOIN pg_class r ON r.oid = k.conrelid JOIN pg_namespace n ON n.oid = r.relnamespace
       JOIN tables t ON t.schema_name = n.nspname AND t.table_name = r.relname
       UNION ALL SELECT 'policy', p.schemaname || '.' || p.tablename || '.' || p.policyname,
         p.cmd || ':' || p.roles::text || ':' || coalesce(p.qual, '')
       FROM pg_policies p JOIN tables t ON t.schema_name = p.schemaname AND t.table_name = p.tablename
       UNION ALL SELECT 'grant', g.table_schema || '.' || g.table_name || '.' || g.grantee, string_agg(g.privilege_type, ',' ORDER BY g.privilege_type)
       FROM information_schema.role_table_grants g JOIN tables t ON t.schema_name = g.table_schema AND t.table_name = g.table_name
       WHERE g.grantee IN ('anon', 'authenticated', 'PUBLIC')
       GROUP BY g.table_schema, g.table_name, g.grantee
       UNION ALL SELECT 'rls', n.nspname || '.' || r.relname, r.relrowsecurity::text
       FROM pg_class r JOIN pg_namespace n ON n.oid = r.relnamespace JOIN tables t ON t.schema_name = n.nspname AND t.table_name = r.relname
       ORDER BY 1, 2`
    );
    return result.rows;
  }
  it('runs every migration file in name order and is unchanged by running them again, in full or one by one', async () => {
    const migrations = await readMigrations();
    expect(migrations.map(migration => migration.name)).toEqual(migrations.map(migration => migration.name).sort());
    // 存储切到 rx_team（ADMIN-US-290 阶段 C）：建搬走的表的迁移已删，读平台存储的投影与读取函数只在新基线里定义一次
    const names = migrations.map(migration => migration.name);
    expect(names).toEqual(
      expect.arrayContaining([
        '202611160001_collaboration.sql',
        '202611170002_workspace_tables.sql',
        '202611170004_supabase_native.sql',
        '202611180001_service_role.sql',
        '202612200290_team_storage.sql'
      ])
    );
    for (const retired of ['202611170001_commit_store.sql', '202611170003_schema_manifests.sql'])
      expect(names, retired).not.toContain(retired);
    const before = await schemaSignature();
    expect(
      before.filter(row => row.kind === 'column' && row.name.startsWith('public.rx_team_refs.')).map(row => row.name)
    ).toEqual(
      ['app_id', 'head', 'ref', 'revision', 'team_id', 'updated_at', 'updated_by'].map(
        column => `public.rx_team_refs.${column}`
      )
    );
    const columns = (table: string) =>
      before
        .filter(row => row.kind === 'column' && row.name.startsWith(`${table}.`))
        .map(row => row.name.slice(table.length + 1))
        .sort();
    // 退役的表一张都不是表（成员的兼容视图照旧是视图）；全量重跑与倒序逐个重跑之后同样
    const retiredTables = async () =>
      (
        await pool.query<{ name: string }>(
          `SELECT name FROM unnest($1::text[]) AS name
           JOIN pg_catalog.pg_class c ON c.oid = pg_catalog.to_regclass(name) WHERE c.relkind = 'r'`,
          [[...retiredAdminTables]]
        )
      ).rows.map(row => row.name);
    expect(await retiredTables()).toEqual([]);
    // 治理行只剩治理字段，整行状态列已删除；成员表按用户有索引，审计按写入顺序、PR 与线程有索引
    expect(
      before
        .filter(row => row.kind === 'column' && row.name.startsWith('admin_private.workspaces.'))
        .map(row => row.name)
    ).toEqual(
      // 配额覆盖值（ADMIN-US-248，202612070248）
      // 数据模式版本与规则版本在平台的工作台行上（ADMIN-US-290 阶段 C）
      ['app_id', 'bootstrap_key', 'initial_admin_id', 'name', 'quota_storage', 'quota_versions', 'team_id'].map(
        column => `admin_private.workspaces.${column}`
      )
    );
    for (const index of [
      'admin_private.member_usage_pkey',
      'admin_private.threads_pr',
      'admin_private.comments_thread',
      'admin_private.notifications_user',
      'admin_private.operations_age',
      'public.admin_audit_order',
      'public.admin_audit_pr',
      'public.admin_audit_thread',
      'admin_private.pull_meta_pkey',
      'admin_private.review_meta_id'
    ])
      expect(before, index).toContainEqual(expect.objectContaining({ kind: 'index', name: index }));
    // 成员的兼容视图（ADMIN-US-290 阶段 M）不是表、没有行级安全开关：它只授给专用角色，以所有者身份读平台的成员表
    for (const table of privateTables.filter(table => table !== 'memberships'))
      expect(before, table).toContainEqual({ kind: 'rls', name: `admin_private.${table}`, detail: 'true' });
    // 接替关系（ADMIN-US-256，202612040256）：两列、两个外键、另存与接替只占其一的检查、每条分支只被接替一次的唯一部分索引，
    // 投影末尾的三列——倒序重跑时 202611170004 不再按最初的样子重建投影，这三列留着
    for (const constraint of ['tasks_succeeded_from_fkey', 'tasks_origin_base_fkey', 'tasks_succession_check'])
      expect(before, constraint).toContainEqual(
        expect.objectContaining({ kind: 'constraint', name: `admin_private.tasks.${constraint}` })
      );
    expect(before).toContainEqual(
      expect.objectContaining({
        kind: 'index',
        name: 'admin_private.tasks_succeeded_once',
        detail: expect.stringMatching(
          /UNIQUE INDEX .*\(team_id, app_id, succeeded_from\) WHERE \(succeeded_from IS NOT NULL\)/
        )
      })
    );
    expect(columns('public.admin_tasks')).toEqual(
      expect.arrayContaining(['succeeded_from', 'origin_base', 'succeeded_by'])
    );
    // 分支的可变状态（ADMIN-US-253，202612050253）：按分支一行的状态表（主键、指向分支的外键、两个检查、按所有者的索引），
    // 投影已有列的名字与顺序不变、末尾追加七列；分支表的插入后触发器只有一个——重跑与倒序重跑都不把追加的列删掉、不多建触发器。
    // 分支移交（ADMIN-US-254，202612060254）在状态行上加两份名单与待接收移交的三列（同空同不空的检查），投影末尾再追加这五列，状态行的
    // 插入前触发器同样只有一个
    expect(columns('admin_private.task_states')).toEqual([
      'app_id',
      'archived_at',
      'changed_at',
      'changed_by',
      'deleted_at',
      'name',
      'owner_id',
      'past_owners',
      'revision',
      'task_id',
      'team_id',
      'transfer_at',
      'transfer_by',
      'transfer_to',
      'version_authors'
    ]);
    for (const constraint of [
      'task_states_pkey',
      'task_states_team_id_app_id_task_id_fkey',
      'task_states_revision',
      'task_states_changed',
      'task_states_transfer'
    ])
      expect(before, constraint).toContainEqual(
        expect.objectContaining({ kind: 'constraint', name: `admin_private.task_states.${constraint}` })
      );
    expect(before).toContainEqual(expect.objectContaining({ kind: 'index', name: 'admin_private.task_states_owner' }));
    const projection = async () =>
      (
        await pool.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'admin_tasks'
           ORDER BY ordinal_position`
        )
      ).rows.map(row => row.column_name);
    const triggers = async () =>
      (
        await pool.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM pg_trigger
           WHERE tgrelid = 'admin_private.tasks'::regclass AND tgname = 'task_state_on_insert'`
        )
      ).rows[0].count;
    const projected253 = [
      'team_id',
      'app_id',
      'id',
      'name',
      'owner_id',
      'base',
      'origin_task_id',
      'head',
      'seq',
      'succeeded_from',
      'origin_base',
      'succeeded_by',
      'archived_at',
      'deleted_at',
      'state_revision',
      'state_changed_at',
      'state_changed_by',
      'deleted',
      'in_archive',
      'past_owners',
      'version_authors',
      'transfer_to',
      'transfer_by',
      'transfer_at'
    ];
    const pastOwnerTriggers = async () =>
      (
        await pool.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM pg_trigger
           WHERE tgrelid = 'admin_private.task_states'::regclass AND tgname = 'task_state_past_owner'`
        )
      ).rows[0].count;
    expect(await projection()).toEqual(projected253);
    expect(await triggers()).toBe(1);
    expect(await pastOwnerTriggers()).toBe(1);
    expect(await rerunProductMigrationsOn(pool)).toEqual(migrations.map(migration => migration.name));
    expect(await schemaSignature()).toEqual(before);
    expect(await projection()).toEqual(projected253);
    expect(await triggers()).toBe(1);
    for (const migration of [...migrations].reverse()) await pool.query(migration.sql);
    expect(await schemaSignature()).toEqual(before);
    expect(await projection()).toEqual(projected253);
    expect(await triggers()).toBe(1);
    expect(await pastOwnerTriggers()).toBe(1);
    expect(
      (await pool.query('SELECT count(*)::int AS count FROM admin_private.workspaces')).rows[0].count
    ).toBeGreaterThan(0);
    expect(await retiredTables()).toEqual([]);
  });
  it('lets readable members read the materialized shared records, nobody else, and nobody write them', async () => {
    const mine = await mergedWorkspace('records-rls');
    const other = { id: randomUUID(), email: 'other-admin@example.test', verified: true };
    // 平台按认证服务的邮箱验证判定有效成员（ADMIN-US-290：13 种命令经平台引擎），初始管理员也要先登记账号
    await registerUsers(db, [other]);
    const theirs = await mergedWorkspace('records-rls-other', other);
    const client = await pool.connect();
    // ADMIN-US-290 阶段 C 起主干记录在平台的 rx_team.records，成员经读取函数 admin_shared_records() 读（不是成员得到 NULL）
    const readRows = async (team: string, app: string) => {
      const { rows } = await client.query<{ value: { records: Record<string, unknown>[] } | null }>(
        'SELECT public.admin_shared_records($1, $2, NULL) AS value',
        [team, app]
      );
      return rows[0].value === null ? [] : rows[0].value.records;
    };
    try {
      await client.query('SET ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [admin.id]);
      expect(await readRows(mine.seed.teamId, mine.seed.appId)).toEqual([
        { record_id: 'category', entity: 'AssetCategory', fields: { name: 'Computers' } }
      ]);
      expect(await readRows(theirs.seed.teamId, theirs.seed.appId)).toEqual([]);
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [randomUUID()]);
      expect(await readRows(mine.seed.teamId, mine.seed.appId)).toEqual([]);
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [admin.id]);
      for (const sql of [
        'SELECT * FROM rx_team.records',
        `INSERT INTO rx_team.records(team_id, app_id, namespace, entity, entity_id, fields) VALUES ('${mine.seed.teamId}', 'records-rls', 'assets', 'AssetCategory', 'x', '{}')`,
        `UPDATE rx_team.records SET fields = '{}'::jsonb`,
        'DELETE FROM rx_team.records'
      ])
        await expect(client.query(sql), sql).rejects.toThrow(/permission denied/);
      for (const table of privateTables)
        await expect(client.query(`SELECT * FROM admin_private.${table}`), table).rejects.toThrow(/permission denied/);
    } finally {
      await client.query('RESET ROLE');
      client.release();
      await removeWorkspace(mine.seed);
      await removeWorkspace(theirs.seed);
    }
  });
  it('materializes the merged records so that the shared rows, the head and GET records agree, with no commits or records in the workspace row', async () => {
    const { seed, head } = await mergedWorkspace('materialized');
    try {
      const row = async () =>
        (
          await pool.query<Record<string, unknown>>(
            'SELECT * FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2',
            [seed.teamId, seed.appId]
          )
        ).rows[0];
      const rows = async () =>
        Object.fromEntries(
          (
            await pool.query<{ record_id: string; entity: string; fields: unknown }>(
              `SELECT record_id, entity, fields FROM ${teamTables.shared} WHERE team_id = $1 AND app_id = $2`,
              [seed.teamId, seed.appId]
            )
          ).rows.map(item => [item.record_id, { entity: item.entity, fields: item.fields }])
        );
      const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
      const read = await projected.readRecords(admin, seed.teamId, seed.appId);
      expect(read).toEqual({ head, records: await rows() });
      // 共享头在引用表里，治理行只剩治理字段，不含状态、提交与记录
      expect(
        (await pool.query("SELECT head FROM rx_team.refs WHERE team_id = $1 AND ref = 'shared'", [seed.teamId])).rows
      ).toEqual([{ head }]);
      // 配额覆盖值两列（ADMIN-US-248，202612070248）：治理字段之外不存提交与记录；ADMIN-US-290 阶段 C 起数据模式与策略的版本在平台的
      // 工作台行上，这里不再有
      expect(Object.keys(await row()).sort()).toEqual([
        'app_id',
        'bootstrap_key',
        'initial_admin_id',
        'name',
        // 配额覆盖值（ADMIN-US-248，202612070248）
        'quota_storage',
        'quota_versions',
        'team_id'
      ]);

      // 第二次合并只改动一部分记录：共享行随之更新、新增与删除，没有改动的行保持不变
      const first = await projected.readCommit(admin, seed.teamId, seed.appId, head);
      const edited: Records = {
        category: { entity: 'AssetCategory', fields: { name: 'Computers', description: 'Edited' } },
        extra: { entity: 'AssetCategory', fields: { name: 'Extra' } }
      };
      await op({ type: 'task', id: 'edit', name: 'Edit', expectedHead: head });
      await op({
        type: 'upload',
        register: null,
        taskId: 'edit',
        expectedHead: head,
        commits: [signed('edit-1', head, first.records, edited, 'Edit')]
      });
      await op({ type: 'pr', id: 'edit-pr', taskId: 'edit', title: 'Edit', description: '', target: 'shared' });
      await op({ type: 'pr_state', prId: 'edit-pr', status: 'review', expectedRevision: 0 });
      const candidate = await op({ type: 'candidate', prId: 'edit-pr', expectedRevision: 1, resolutions: [] });
      const merged = await op({
        type: 'merge',
        prId: 'edit-pr',
        candidateId: candidate['candidateId'],
        expectedSource: 'edit-1',
        expectedTarget: head
      });
      expect(await rows()).toEqual(edited);
      expect(await projected.readRecords(admin, seed.teamId, seed.appId)).toEqual({
        head: merged['head'],
        records: edited
      });
      expect(
        (await pool.query("SELECT head FROM rx_team.refs WHERE team_id = $1 AND ref = 'shared'", [seed.teamId])).rows
      ).toEqual([{ head: merged['head'] }]);
      // 合并提交的单元相对第一父（合并前的共享头），来源 local；ADMIN-US-290 阶段 C 起由平台写（构建计划 F3、C13）：每个单元各有标识，
      // 多于一个单元时共用一个事务标识
      const stored = await pool.query<Record<string, unknown>>(
        `SELECT sequence, unit_id, transaction_id, operation, patch, inverse_patch, origin FROM rx_team.commit_changes
         WHERE team_id = $1 AND app_id = $2 AND commit_id = $3 ORDER BY sequence`,
        [seed.teamId, seed.appId, merged['head']]
      );
      expect(
        stored.rows.map(({ sequence, operation, patch, inverse_patch, origin }) => ({
          sequence,
          operation,
          patch,
          inverse_patch,
          origin
        }))
      ).toEqual([
        // 平台的修改单元：之前没有的字段在反向补丁里写成 null（Admin 现行的写法不写它）
        {
          sequence: 0,
          origin: 'local',
          operation: 'update',
          patch: { description: 'Edited' },
          inverse_patch: { description: null }
        },
        { sequence: 1, origin: 'local', operation: 'insert', patch: { name: 'Extra' }, inverse_patch: null }
      ]);
      expect(new Set(stored.rows.map(row => row['unit_id'])).size).toBe(2);
      expect(new Set(stored.rows.map(row => row['transaction_id'])).size).toBe(1);
      expect(stored.rows[0]['transaction_id']).not.toBeNull();
      // 第一次合并时的内容由主干倒着撤掉第二次合并推出：平台的反向补丁把之前没有的字段写成 null（ADMIN-US-290 阶段 C）
      expect((await projected.readCommit(admin, seed.teamId, seed.appId, head)).records).toEqual({
        category: { entity: 'AssetCategory', fields: { ...first.records['category'].fields, description: null } }
      });
      // 逐记录变更日志投影照旧：每次合并改动到的记录各一行，带合并前后的整行
      const log = await pool.query<{ merge_id: string; record_id: string; before_data: unknown; after_data: unknown }>(
        `SELECT merge_id, record_id, before_data, after_data FROM public.admin_changes
         WHERE team_id = $1 AND app_id = $2 ORDER BY merge_id, record_id`,
        [seed.teamId, seed.appId]
      );
      expect(log.rows.filter(row => row.merge_id === merged['head'])).toEqual([
        {
          merge_id: merged['head'],
          record_id: 'category',
          before_data: first.records['category'],
          after_data: edited['category']
        },
        { merge_id: merged['head'], record_id: 'extra', before_data: null, after_data: edited['extra'] }
      ]);
      expect(log.rows.filter(row => row.merge_id === head)).toEqual([
        { merge_id: head, record_id: 'category', before_data: null, after_data: first.records['category'] }
      ]);
    } finally {
      await removeWorkspace(seed);
    }
  });
  it('rejects a commit whose fingerprint does not match its content, whatever else is valid', async () => {
    const seed = { ...input, teamId: randomUUID(), appId: 'fingerprint', bootstrapKey: randomUUID() };
    await repository.initialize(seed);
    try {
      const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
      const root = await rootOf(seed);
      await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
      const honest = signed('c1', root, {}, { a: { entity: 'AssetCategory', fields: { name: 'A' } } });
      await expect(
        op({
          type: 'upload',
          register: null,
          taskId: 'task',
          expectedHead: root,
          commits: [{ ...honest, message: 'Tampered' }]
        })
      ).rejects.toMatchObject({ code: 'invalid', message: '版本指纹与内容不一致' });
      const taskCommits = `SELECT count(*)::int AS count FROM ${teamTables.commits} WHERE team_id = $1 AND kind = $2`;
      expect((await pool.query(taskCommits, [seed.teamId, 'normal'])).rows[0].count).toBe(0);
      await op({ type: 'upload', register: null, taskId: 'task', expectedHead: root, commits: [honest] });
      // 存下的是交换记录本身：记录里的时间与平台算的内容指纹原样落库
      const stored = await pool.query(
        `SELECT content_fingerprint, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
         FROM ${teamTables.commits} WHERE team_id = $1 AND kind = 'normal'`,
        [seed.teamId]
      );
      expect(stored.rows).toEqual([
        { content_fingerprint: computeCommitExchangeRecordFingerprint(honest), created_at: honest.createdAt }
      ]);
      expect(honest.contentFingerprint).toBe(computeCommitExchangeRecordFingerprint(honest));
    } finally {
      await removeWorkspace(seed);
    }
  });
  it('uploads one more commit onto a 500-commit chain with the same statements as onto a 3-commit chain; only the task path is walked', async () => {
    const statements: string[] = [];
    const counted = {
      connect: async () => {
        const client = await pool.connect();
        return new Proxy(client, {
          get(target, property) {
            if (property === 'query')
              return (...args: unknown[]) => {
                statements.push(typeof args[0] === 'string' ? args[0] : '');
                return (target.query as (...values: unknown[]) => unknown)(...args);
              };
            const value: unknown = Reflect.get(target, property);
            return typeof value === 'function' ? (value as (...values: unknown[]) => unknown).bind(target) : value;
          }
        });
      },
      query: pool.query.bind(pool)
    } as unknown as pg.Pool;
    const counting = entryCommands(counted, { reads: pool });
    const measure = async (length: number) => {
      const seed = { ...input, teamId: randomUUID(), appId: `chain-${length}`, bootstrapKey: randomUUID() };
      await repository.initialize(seed);
      try {
        const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
        const root = await rootOf(seed);
        await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
        let parent = root;
        let head = root;
        let content: Records = {};
        const next = (index: number) => {
          const after: Records = {
            ...content,
            [`r${index}`]: { entity: 'AssetCategory', fields: { name: `R${index}` } }
          };
          const commit = signed(uuidv7(), parent, content, after, `c${index}`);
          parent = commit.commitId;
          content = after;
          return commit;
        };
        for (let offset = 0; offset < length; offset += 100) {
          const batch: Commit[] = [];
          for (let index = offset; index < Math.min(length, offset + 100); index++) batch.push(next(index));
          await op({ type: 'upload', register: null, taskId: 'task', expectedHead: head, commits: batch });
          head = parent;
        }
        const last = next(length);
        statements.length = 0;
        await counting.operation(
          admin,
          seed.teamId,
          seed.appId,
          command({ type: 'upload', register: null, taskId: 'task', expectedHead: head, commits: [last] })
        );
        return statements.map(sql => sql.replace(/\s+/g, ' ').trim());
      } finally {
        await removeWorkspace(seed);
      }
    };
    const short = await measure(3);
    const long = await measure(500);
    expect(long).toEqual(short);
    // 不再沿祖先链做环检测；为核对父内容只沿任务自己在共同起点之后的提交走一次：平台扩展的 beforeUpload 在引用锁之下判，次数与历史
    // 长度无关
    expect(long.filter(sql => /RECURSIVE/i.test(sql))).toHaveLength(1);
    // 提交与单元都在平台的 rx_team.commits / commit_changes（阶段 C）：语句与 3 个版本的链逐条相同（上面的 toEqual），读写都按主键与
    // 任务路径，不随历史长度变化
    expect(long.filter(sql => /rx_team\.commits\b/.test(sql)).length).toBeGreaterThan(0);
  }, 60000);
  it('keeps the workspace rows free of commit content: uploading a thousand changed records adds only a small audit event and receipt', async () => {
    const seed = { ...input, teamId: randomUUID(), appId: 'row-size', bootstrapKey: randomUUID() };
    await repository.initialize(seed);
    try {
      const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
      /** 治理行、任务引用、本次的审计事件与回执的落盘字节数。 */
      const bytes = async (operationId?: string) =>
        Number(
          (
            await pool.query(
              `SELECT (SELECT pg_column_size(w.*) FROM admin_private.workspaces w WHERE team_id = $1)
                 + (SELECT pg_column_size(r.*) FROM rx_team.refs r WHERE team_id = $1 AND ref = 'tasks/task')
                 + coalesce((SELECT pg_column_size(o.*) FROM admin_private.operations o WHERE team_id = $1 AND operation_id = $2), 0)
                 + coalesce((SELECT pg_column_size(a.*) FROM public.admin_audit a
                     WHERE team_id = $1 AND details->>'operationId' = $2), 0) AS bytes`,
              [seed.teamId, operationId ?? '']
            )
          ).rows[0].bytes
        );
      const root = await rootOf(seed);
      await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
      const before = await bytes();
      const rows: Records = Object.fromEntries(
        Array.from({ length: 1000 }, (_, index) => [
          `r${index}`,
          { entity: 'AssetCategory' as const, fields: { name: `Record ${index}`, description: 'x'.repeat(200) } }
        ])
      );
      const upload = command({
        type: 'upload',
        register: null,
        taskId: 'task',
        expectedHead: root,
        commits: [signed('big', root, {}, rows)]
      });
      await commands.operation(admin, seed.teamId, seed.appId, upload);
      expect(JSON.stringify(rows).length).toBeGreaterThan(250_000);
      expect((await bytes(upload.operationId)) - before).toBeLessThan(2000);
      expect((await projected.readCommit(admin, seed.teamId, seed.appId, 'big')).records).toEqual(rows);
    } finally {
      await removeWorkspace(seed);
    }
  });
  it('validates discussion anchors against the materialized data', async () => {
    const { seed, candidateId, head } = await mergedWorkspace('anchors');
    try {
      const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
      await op({ type: 'task', id: 'next', name: 'Next', expectedHead: head });
      const content = await projected.readCommit(admin, seed.teamId, seed.appId, head);
      const added: Records = { ...content.records, fresh: { entity: 'AssetCategory', fields: { name: 'Fresh' } } };
      await op({
        type: 'upload',
        register: null,
        taskId: 'next',
        expectedHead: head,
        commits: [signed('next-1', head, content.records, added)]
      });
      await op({ type: 'pr', id: 'next-pr', taskId: 'next', title: 'Next', description: '', target: 'shared' });
      await op({ type: 'pr_state', prId: 'next-pr', status: 'review', expectedRevision: 0 });
      const made = await op({ type: 'candidate', prId: 'next-pr', expectedRevision: 1, resolutions: [] });
      const thread = (id: string, recordId: string, field: string | null) =>
        op({
          type: 'thread',
          id,
          prId: 'next-pr',
          candidateId: made['candidateId'],
          recordId,
          field,
          body: 'Look',
          required: false,
          mentions: []
        });
      await thread('on-new', 'fresh', 'name');
      await thread('on-old', 'category', null);
      await expect(thread('no-field', 'fresh', 'description')).rejects.toMatchObject({ code: 'not_found' });
      await expect(thread('no-record', 'ghost', null)).rejects.toMatchObject({ code: 'not_found' });
      expect(candidateId).not.toBe(made['candidateId']);
    } finally {
      await removeWorkspace(seed);
    }
  });
  /** 经 PostgreSQL 仓储回放随机历史的驱动：与内存用例同一套场景与全量快照对照。 */
  function repositoryDriver(seed: { teamId: string; appId: string }): HistoryDriver {
    return {
      run: command_ => commands.operation(historyAdmin, seed.teamId, seed.appId, command(command_)),
      summary: () => projected.read(historyAdmin, seed.teamId, seed.appId),
      records: () => projected.readRecords(historyAdmin, seed.teamId, seed.appId),
      commit: id => projected.readCommit(historyAdmin, seed.teamId, seed.appId, id),
      candidate: id => projected.readCandidate(historyAdmin, seed.teamId, seed.appId, id),
      history: query => projected.readHistory(historyAdmin, seed.teamId, seed.appId, query)
    };
  }
  it.each([3, 11, 27])(
    'replays random multi-task histories through PostgreSQL and matches the full-snapshot algorithm (seed %i)',
    async seed_ => {
      const seed = {
        ...input,
        teamId: randomUUID(),
        appId: `history-${seed_}`,
        bootstrapKey: randomUUID(),
        admin: historyAdmin
      };
      await repository.initialize(seed);
      try {
        const stats = await replayHistory(seed_, repositoryDriver(seed), 6);
        expect(stats.commits).toBeGreaterThan(5);
        const rows = await pool.query<{ record_id: string }>(
          `SELECT record_id FROM ${teamTables.shared} WHERE team_id = $1`,
          [seed.teamId]
        );
        expect(rows.rowCount).toBe(
          Object.keys((await projected.readRecords(historyAdmin, seed.teamId, seed.appId)).records).length
        );
      } finally {
        await removeWorkspace(seed);
      }
    },
    60000
  );
  /**
   * 挂起点：在 admin_audit 插入满足 `condition` 的事件时，让写入它的事务等在一把咨询锁上，直到测试释放。
   * 审计写在命令事务的末尾（业务行与引用已写、版本行未动），所以一条真实命令会停在事务中途、持有它已取得的全部行锁。
   * 发出要停下的那条命令之后先等 `parked()` 再发后到的：过了一会儿仍没有结果，不说明它已经走到挂起点——机器忙时它可能还没取锁，
   * 后到的命令会抢在它前面提交。
   */
  async function suspend(name: string, condition: string) {
    const key = Math.floor(Math.random() * 2 ** 31);
    const holder = await pool.connect();
    await holder.query('SELECT pg_advisory_lock($1)', [key]);
    await pool.query(
      `CREATE FUNCTION admin_private.${name}() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN PERFORM pg_advisory_xact_lock(${key}); RETURN NEW; END $$`
    );
    await pool.query(
      `CREATE TRIGGER ${name} BEFORE INSERT ON public.admin_audit FOR EACH ROW WHEN (${condition})
       EXECUTE FUNCTION admin_private.${name}()`
    );
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      await holder.query('SELECT pg_advisory_unlock($1)', [key]);
    };
    /** 有没有事务正等在这把咨询锁上（一个参数的 bigint 键：高 32 位在 classid、低 32 位在 objid，objsubid 为 1）。 */
    const waiting = async () =>
      (
        await holder.query<{ waiting: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_locks l JOIN pg_database d ON d.oid = l.database
             WHERE d.datname = current_database() AND l.locktype = 'advisory' AND NOT l.granted
               AND l.classid = 0 AND l.objid = $1 AND l.objsubid = 1) AS waiting`,
          [key]
        )
      ).rows[0].waiting;
    return {
      release,
      /** 等到 `command` 真的停在挂起点上；它没停下就有了结果时，抛出它的错误，或指明它没有经过挂起点。 */
      parked: async (command: Promise<unknown>) => {
        while (!(await waiting())) {
          if ((await outcomeWithin(command, 10)) === 'pending') continue;
          await command;
          throw new Error(`the command finished without stopping at ${name}`);
        }
      },
      drop: async () => {
        await release();
        holder.release();
        await pool.query(`DROP TRIGGER IF EXISTS ${name} ON public.admin_audit`);
        await pool.query(`DROP FUNCTION IF EXISTS admin_private.${name}()`);
      }
    };
  }
  /** 一个只有初始管理员的新工作区，带便捷的命令入口。 */
  async function freshWorkspace(appId: string) {
    const seed = { ...input, teamId: randomUUID(), appId, bootstrapKey: randomUUID() };
    await repository.initialize(seed);
    const op = (data: Record<string, unknown>, actor: Identity = admin) =>
      commands.operation(actor, seed.teamId, seed.appId, command(data));
    return { seed, op };
  }
  /** 一个新任务：建任务并上传一个新增一条分类的提交，返回任务头。 */
  async function seededTask(
    seed: { teamId: string; appId: string },
    op: (data: Record<string, unknown>) => Promise<Record<string, unknown>>,
    id: string
  ) {
    const root = await rootOf(seed);
    await op({ type: 'task', id, name: id, expectedHead: root });
    const commit = signed(`${id}-1`, root, {}, { [id]: { entity: 'AssetCategory', fields: { name: id } } });
    await op({ type: 'upload', register: null, taskId: id, expectedHead: root, commits: [commit] });
    return commit.commitId;
  }
  const comment = (prId: string, body: string, id = randomUUID()) => ({
    type: 'thread',
    id,
    prId,
    candidateId: null,
    recordId: null,
    field: null,
    body,
    required: false,
    mentions: []
  });

  it('runs uploads to different tasks and comments on different PRs in parallel, and serializes comments on the same PR', async () => {
    const { seed, op } = await freshWorkspace('parallel');
    const uploads = await suspend(
      'pause_upload',
      `NEW.action = 'upload' AND NEW.details->'details'->>'taskId' = 'slow'`
    );
    try {
      const root = await rootOf(seed);
      for (const id of ['slow', 'fast']) await op({ type: 'task', id, name: id, expectedHead: root });
      const upload = (taskId: string) =>
        op({
          type: 'upload',
          register: null,
          taskId,
          expectedHead: root,
          commits: [
            signed(`${taskId}-1`, root, {}, { [taskId]: { entity: 'AssetCategory', fields: { name: taskId } } })
          ]
        });
      const slow = upload('slow');
      // 上传 slow 停在事务中途，已持有治理行共享锁与 slow 的任务引用排他锁
      await uploads.parked(slow);
      await expect(outcomeWithin(slow, 300)).resolves.toBe('pending');
      // 另一个任务的上传不排在它后面：只共享治理行，各锁各的任务引用
      await expect(outcomeWithin(upload('fast'), 3000)).resolves.toBe('resolved');
      await expect(outcomeWithin(slow, 100)).resolves.toBe('pending');
      await uploads.release();
      await expect(slow).resolves.toMatchObject({ taskId: 'slow', head: 'slow-1' });
    } finally {
      await uploads.drop();
    }
    for (const id of ['slow', 'fast'])
      await op({ type: 'pr', id: `pr-${id}`, taskId: id, title: id, description: '', target: 'shared' });
    const slowCommentId = randomUUID();
    const comments = await suspend(
      'pause_comment',
      // 评论正文不在审计详情白名单里（ADMIN-US-259），挂起按讨论标识匹配
      `NEW.action = 'thread' AND NEW.details->'details'->>'id' = '${slowCommentId}'`
    );
    try {
      const slow = op(comment('pr-slow', 'slow', slowCommentId));
      await comments.parked(slow);
      await expect(outcomeWithin(slow, 300)).resolves.toBe('pending');
      // 别的 PR 上的评论立即完成；同一个 PR 上的评论排在 PR 行锁后面
      await expect(outcomeWithin(op(comment('pr-fast', 'fast')), 3000)).resolves.toBe('resolved');
      const same = op(comment('pr-slow', 'same PR'));
      await expect(outcomeWithin(same, 500)).resolves.toBe('pending');
      await comments.release();
      await expect(slow).resolves.toMatchObject({ threadId: expect.any(String) });
      await expect(same).resolves.toMatchObject({ threadId: expect.any(String) });
      const summary = await projected.read(admin, seed.teamId, seed.appId);
      expect(summary.threads.map(thread => thread.comments[0].body).sort()).toEqual(['fast', 'same PR', 'slow']);
    } finally {
      await comments.drop();
      await removeWorkspace(seed);
    }
  });

  it('makes a revocation wait for an in-flight approval, and rejects approvals and comments that wait behind a revocation', async () => {
    const { seed, op } = await freshWorkspace('governance-locks');
    const reviewer = newcomer('locks-reviewer');
    try {
      await joinWorkbench(seed, reviewer, ['read', 'comment', 'review']);
      const source = await seededTask(seed, op, 'task');
      await op({ type: 'pr', id: 'pr', taskId: 'task', title: 'PR', description: '', target: 'shared' });
      await op({ type: 'pr_state', prId: 'pr', status: 'review', expectedRevision: 0 });
      const { candidateId } = await op({ type: 'candidate', prId: 'pr', expectedRevision: 1, resolutions: [] });
      const approve = (expectedRevision: number) =>
        op(
          {
            type: 'review',
            prId: 'pr',
            candidateId,
            expectedSource: source,
            decision: 'approve',
            reason: '',
            expectedRevision
          },
          reviewer
        );
      // 调权限经平台的成员命令（ADMIN-US-290 阶段 M）：它锁成员行，引擎命令经 lock_members() 共享锁全部成员行
      const grant = (permissions: string[], expectedGeneration: number) =>
        asMember(pool, admin, 'rx_team_set_permissions', {
          p_team_id: seed.teamId,
          p_user_id: reviewer.id,
          p_permissions: permissions,
          p_expected_generation: expectedGeneration
        });

      // 1. 批准停在事务中途（持有成员行的共享锁）：撤权要锁那一行成员，必须等批准提交
      const reviews = await suspend('pause_review', `NEW.action = 'review'`);
      try {
        const approval = approve(0);
        await reviews.parked(approval);
        await expect(outcomeWithin(approval, 300)).resolves.toBe('pending');
        const revoke = grant(['read'], 1);
        await expect(outcomeWithin(revoke, 500)).resolves.toBe('pending');
        await reviews.release();
        await expect(approval).resolves.toMatchObject({ reviewId: expect.any(String) });
        await expect(revoke).resolves.toMatchObject({ generation: 2 });
      } finally {
        await reviews.drop();
      }
      const audit = (await projected.read(admin, seed.teamId, seed.appId)).audit.map(event => event.action);
      expect(audit.indexOf('review')).toBeLessThan(audit.lastIndexOf('member'));
      // 撤权在批准之后提交，批准随授权代次一起失效
      const root = await rootOf(seed);
      await expect(
        op({ type: 'merge', prId: 'pr', candidateId, expectedSource: source, expectedTarget: root })
      ).rejects.toMatchObject({ code: 'approval' });

      // 2. 撤权停在事务中途（持有成员行的排他锁）：等在它后面的批准与评论，按撤权后的成员关系裁决，一律拒绝
      await grant(['read', 'review', 'comment'], 2);
      const members = await suspend('pause_member', `NEW.action = 'member'`);
      try {
        const revoked = grant(['read'], 3);
        await members.parked(revoked);
        await expect(outcomeWithin(revoked, 300)).resolves.toBe('pending');
        const late = approve(1);
        const remark = op(comment('pr', 'after revocation'), reviewer);
        await expect(outcomeWithin(late, 300)).resolves.toBe('pending');
        await expect(outcomeWithin(remark, 100)).resolves.toBe('pending');
        await members.release();
        await expect(revoked).resolves.toMatchObject({ generation: 4 });
        await expect(late).rejects.toMatchObject({ code: 'forbidden' });
        await expect(remark).rejects.toMatchObject({ code: 'forbidden' });
      } finally {
        await members.drop();
      }
      // 撤权已提交：之后的批准、评论与合并同样被拒
      await expect(approve(1)).rejects.toMatchObject({ code: 'forbidden' });
      await expect(op(comment('pr', 'later'), reviewer)).rejects.toMatchObject({ code: 'forbidden' });
      await expect(
        op({ type: 'merge', prId: 'pr', candidateId, expectedSource: source, expectedTarget: root }, reviewer)
      ).rejects.toMatchObject({ code: 'forbidden' });
    } finally {
      await removeWorkspace(seed);
    }
  });

  it('两名全权管理员同时把对方降为编辑者：后到的一条等在治理行上，按先到者提交后的成员关系裁决而被拒，工作台始终留有一名全权管理员（ADMIN-US-241 AC#5 第二场景，契约 C13「全权管理员」）', async () => {
    const { seed } = await freshWorkspace('admin-race');
    try {
      const second = newcomer('second-admin');
      const full = [...allPermissions];
      await joinWorkbench(seed, second, full);
      const members = async () => (await projected.read(admin, seed.teamId, seed.appId)).members;
      const generationOf = async (id: string) => (await members()).find(member => member.id === id)?.generation;
      const demote = (actor: Identity, target: Identity, expectedGeneration: number | undefined) =>
        asMember(pool, actor, 'rx_team_set_permissions', {
          p_team_id: seed.teamId,
          p_user_id: target.id,
          p_permissions: ['read', 'edit', 'comment'],
          p_expected_generation: expectedGeneration
        });
      const adminGeneration = await generationOf(admin.id);
      const secondGeneration = await generationOf(second.id);

      // 先到的降级停在事务末尾（持有团队行的锁），后到的必须等它提交，再按提交后的成员关系裁决
      const paused = await suspend('pause_admin_race', `NEW.action = 'member'`);
      try {
        const first = demote(admin, second, secondGeneration);
        await paused.parked(first);
        await expect(outcomeWithin(first, 300)).resolves.toBe('pending');
        const late = demote(second, admin, adminGeneration);
        await expect(outcomeWithin(late, 300)).resolves.toBe('pending');
        await paused.release();
        await expect(first).resolves.toMatchObject({ generation: (secondGeneration ?? 0) + 1 });
        await expect(late).rejects.toMatchObject({ message: 'forbidden', code: '42501' });
      } finally {
        await paused.drop();
      }
      const fullMembers = (await members()).filter(
        member => member.active && full.every(permission => member.permissions.includes(permission))
      );
      expect(fullMembers.map(member => member.id)).toEqual([admin.id]);
    } finally {
      await removeWorkspace(seed);
    }
  });

  it('改档与合并、批准并发：按提交先后裁决，被拒的一方不留下只提交了一半的状态（ADMIN-US-243 AC#12）', async () => {
    const { seed, op } = await freshWorkspace('policy-race');
    const reviewer = newcomer('policy-race-reviewer');
    const twoStages = [
      { id: 'first', name: '初审', minimum: 1, reviewers: [], after: [] },
      { id: 'second', name: '复核', minimum: 1, reviewers: [], after: ['first'] }
    ];
    try {
      await joinWorkbench(seed, reviewer, ['read', 'comment', 'review']);
      const policyVersion = async () => (await projected.read(admin, seed.teamId, seed.appId)).policy.version;
      const headOf = async () => (await projected.read(admin, seed.teamId, seed.appId)).head;
      const prStatus = async (prId: string) =>
        (await projected.read(admin, seed.teamId, seed.appId)).prs.find(pr => pr.id === prId)?.status;
      const actions = async () =>
        (await projected.read(admin, seed.teamId, seed.appId)).audit.map(event => event.action);
      /** 需要审核档下送审并生成合并预览的变更请求；`approved` 时审核者先批准。 */
      const request = async (id: string, approved: boolean) => {
        // 从当前主干起步（前面的场景可能已经合并过）：新增一条分类
        const head = await headOf();
        const { records: before } = await projected.readRecords(admin, seed.teamId, seed.appId);
        await op({ type: 'task', id, name: id, expectedHead: head });
        const commit = signed(`${id}-1`, head, before, {
          ...before,
          [id]: { entity: 'AssetCategory', fields: { name: id } }
        });
        await op({ type: 'upload', register: null, taskId: id, expectedHead: head, commits: [commit] });
        const source = commit.commitId;
        await op({ type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
        await op({ type: 'pr_state', prId: id, status: 'review', expectedRevision: 0 });
        const { candidateId } = await op({ type: 'candidate', prId: id, expectedRevision: 1, resolutions: [] });
        const approve = () =>
          op(
            {
              type: 'review',
              prId: id,
              candidateId,
              expectedSource: source,
              decision: 'approve',
              reason: '',
              expectedRevision: 0
            },
            reviewer
          );
        if (approved) await approve();
        return { source, candidateId: String(candidateId), approve };
      };
      const merge = async (prId: string, candidateId: string, source: string) =>
        op({ type: 'merge', prId, candidateId, expectedSource: source, expectedTarget: await headOf() });
      const changePolicy = async () =>
        op({ type: 'policy', stages: twoStages, expectedVersion: await policyVersion() });

      // 1. 改档先提交：合并等在治理行上，按新规则以 stale 被拒；变更请求仍在审核中，主干不变
      const first = await request('first', true);
      const headBefore = await headOf();
      const pausedPolicy = await suspend('pause_policy_race', `NEW.action = 'policy'`);
      try {
        const changing = changePolicy();
        await pausedPolicy.parked(changing);
        await expect(outcomeWithin(changing, 300)).resolves.toBe('pending');
        const merging = merge('first', first.candidateId, first.source);
        await expect(outcomeWithin(merging, 300)).resolves.toBe('pending');
        await pausedPolicy.release();
        await expect(changing).resolves.toMatchObject({});
        await expect(merging).rejects.toMatchObject({ code: 'stale' });
      } finally {
        await pausedPolicy.drop();
      }
      expect(await prStatus('first')).toBe('review');
      expect(await headOf()).toBe(headBefore);
      expect((await actions()).filter(action => action === 'merge')).toEqual([]);

      // 2. 合并先提交：改档等它提交后成功，审计里合并在前、改档在后
      await op({
        type: 'policy',
        stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
        expectedVersion: await policyVersion()
      });
      const second = await request('second', true);
      const pausedMerge = await suspend('pause_merge_race', `NEW.action = 'merge'`);
      try {
        const merging = merge('second', second.candidateId, second.source);
        await pausedMerge.parked(merging);
        await expect(outcomeWithin(merging, 300)).resolves.toBe('pending');
        const changing = changePolicy();
        await expect(outcomeWithin(changing, 300)).resolves.toBe('pending');
        await pausedMerge.release();
        await expect(merging).resolves.toMatchObject({});
        await expect(changing).resolves.toMatchObject({});
      } finally {
        await pausedMerge.drop();
      }
      expect(await prStatus('second')).toBe('merged');
      const ordered = await actions();
      expect(ordered.lastIndexOf('merge')).toBeLessThan(ordered.lastIndexOf('policy'));

      // 3. 改档先于批准提交：批准以 stale 被拒，不留下批准
      await op({
        type: 'policy',
        stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
        expectedVersion: await policyVersion()
      });
      const third = await request('third', false);
      const pausedPolicyAgain = await suspend('pause_policy_review', `NEW.action = 'policy'`);
      try {
        const changing = changePolicy();
        await pausedPolicyAgain.parked(changing);
        await expect(outcomeWithin(changing, 300)).resolves.toBe('pending');
        const approving = third.approve();
        await expect(outcomeWithin(approving, 300)).resolves.toBe('pending');
        await pausedPolicyAgain.release();
        await expect(changing).resolves.toMatchObject({});
        await expect(approving).rejects.toMatchObject({ code: 'stale' });
      } finally {
        await pausedPolicyAgain.drop();
      }
      expect((await actions()).filter(action => action === 'review')).toHaveLength(2);

      // 4. 批准先提交：改档等它提交后成功，旧批准随改档过期，不计入重新生成的合并预览
      await op({
        type: 'policy',
        stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
        expectedVersion: await policyVersion()
      });
      const fourth = await request('fourth', false);
      const pausedReview = await suspend('pause_review_policy', `NEW.action = 'review'`);
      try {
        const approving = fourth.approve();
        await pausedReview.parked(approving);
        await expect(outcomeWithin(approving, 300)).resolves.toBe('pending');
        const changing = changePolicy();
        await expect(outcomeWithin(changing, 300)).resolves.toBe('pending');
        await pausedReview.release();
        await expect(approving).resolves.toMatchObject({ reviewId: expect.any(String) });
        await expect(changing).resolves.toMatchObject({});
      } finally {
        await pausedReview.drop();
      }
      const revision = (await projected.read(admin, seed.teamId, seed.appId)).prs.find(
        pr => pr.id === 'fourth'
      )!.revision;
      const { candidateId: fresh } = await op({
        type: 'candidate',
        prId: 'fourth',
        expectedRevision: revision,
        resolutions: []
      });
      await expect(merge('fourth', String(fresh), fourth.source)).rejects.toMatchObject({ code: 'approval' });
      expect(await prStatus('fourth')).toBe('review');
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('re-reads the PRs of a task after locking its ref, so an upload never misses a PR created while it waited', async () => {
    const { seed, op } = await freshWorkspace('upload-recheck');
    const holder = await pool.connect();
    try {
      const head = await seededTask(seed, op, 'task');
      await holder.query('BEGIN');
      await holder.query(
        "SELECT 1 FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'tasks/task' FOR UPDATE",
        [seed.teamId, seed.appId]
      );
      const next = signed(
        'task-2',
        head,
        { task: { entity: 'AssetCategory', fields: { name: 'task' } } },
        { task: { entity: 'AssetCategory', fields: { name: 'renamed' } } }
      );
      // 上传已锁定任务名下（此时为空）的 PR，正等任务引用；等待期间有人在这个任务上建了 PR 并提交
      const upload = op({ type: 'upload', register: null, taskId: 'task', expectedHead: head, commits: [next] });
      await expect(outcomeWithin(upload, 300)).resolves.toBe('pending');
      // 平台的 PR 行连同 Admin 的 pull_meta（ADMIN-US-290 阶段 C）：一条草稿
      await holder.query(
        `INSERT INTO rx_team.pulls(team_id, app_id, pull_id, source_ref, title, author_id, state, revision, draft,
           created_at, updated_at)
         VALUES ($1, $2, 'late-pr', 'tasks/task', 'Late', $3, 'open', 1, true, now(), now())`,
        [seed.teamId, seed.appId, admin.id]
      );
      await holder.query(
        `INSERT INTO admin_private.pull_meta(team_id, app_id, pull_id, revision, candidate_id, subscribers)
         VALUES ($1, $2, 'late-pr', 0, NULL, ARRAY[$3])`,
        [seed.teamId, seed.appId, admin.id]
      );
      await holder.query('COMMIT');
      // 上传发现 PR 集合变了，整体重来：新 PR 同样被锁定并随上传过期，修订号前进
      await expect(upload).resolves.toMatchObject({ head: 'task-2' });
      const pr = await pool.query<{ revision: number; candidate_id: string | null }>(
        `SELECT revision, candidate_id FROM ${teamTables.prs} WHERE team_id = $1 AND id = 'late-pr'`,
        [seed.teamId]
      );
      expect(pr.rows).toEqual([{ revision: 1, candidate_id: null }]);
    } finally {
      holder.release();
      await removeWorkspace(seed);
    }
  });

  /** 接替登记（ADMIN-US-256）：把 `taskId` 接替为 `id`，新起点取当前主干头，版本链为空。 */
  const succession = async (
    seed: { teamId: string; appId: string },
    id: string,
    taskId: string,
    expectedHead: string
  ) => ({
    type: 'succeed',
    id,
    taskId,
    expectedHead,
    base: await rootOf(seed),
    commits: []
  });
  /** 分支引用的头与登记表里接替自它的分支（命令路径与只读投影之外，直接读私有表）。 */
  async function branchOf(seed: { teamId: string; appId: string }, taskId: string) {
    const head = await pool.query<{ head: string }>(
      'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
      [seed.teamId, seed.appId, `tasks/${taskId}`]
    );
    const successors = await pool.query<{ id: string }>(
      'SELECT id FROM admin_private.tasks WHERE team_id = $1 AND app_id = $2 AND succeeded_from = $3 ORDER BY id',
      [seed.teamId, seed.appId, taskId]
    );
    return { head: head.rows[0]?.head, successors: successors.rows.map(row => row.id) };
  }

  it('接替登记与推送同时到达：先提交的一方生效，后到的推送以 state 或接替以 diverged 被拒，原分支在接替之后不会多出版本', async () => {
    const { seed, op } = await freshWorkspace('succeed-upload');
    try {
      const head = await seededTask(seed, op, 'task');
      const renamed = (id: string, parent: string) =>
        signed(
          id,
          parent,
          { task: { entity: 'AssetCategory', fields: { name: 'task' } } },
          { task: { entity: 'AssetCategory', fields: { name: id } } }
        );
      // 1. 接替停在事务中途（持有原分支引用的排他锁，接替分支的行已写、未提交）：推送等在锁上；接替提交之后推送在取锁后另读「被谁接替」，
      //    看得到刚提交的接替，以 state 拒绝并带接替分支，原分支的头不动
      const successions = await suspend('pause_succeed', `NEW.action = 'succeed'`);
      try {
        const succeeding = op(await succession(seed, 'next', 'task', head));
        await successions.parked(succeeding);
        await expect(outcomeWithin(succeeding, 300)).resolves.toBe('pending');
        const upload = op({
          type: 'upload',
          register: null,
          taskId: 'task',
          expectedHead: head,
          commits: [renamed('task-2', head)]
        });
        await expect(outcomeWithin(upload, 500)).resolves.toBe('pending');
        await successions.release();
        await expect(succeeding).resolves.toMatchObject({ taskId: 'next', succeededFrom: 'task' });
        await expect(upload).rejects.toMatchObject({ code: 'state', details: { successorId: 'next' } });
      } finally {
        await successions.drop();
      }
      expect(await branchOf(seed, 'task')).toEqual({ head, successors: ['next'] });
      const stored = await pool.query(`SELECT 1 FROM ${teamTables.commits} WHERE team_id = $1 AND id = $2`, [
        seed.teamId,
        'task-2'
      ]);
      expect(stored.rows).toEqual([]);

      // 2. 推送停在事务中途：接替等在锁上；推送提交之后接替读到前进了的头，以 diverged 拒绝并带回云端头，没有接替分支
      const other = await seededTask(seed, op, 'other');
      const uploads = await suspend(
        'pause_upload_other',
        `NEW.action = 'upload' AND NEW.details->'details'->>'taskId' = 'other'`
      );
      try {
        const upload = op({
          type: 'upload',
          register: null,
          taskId: 'other',
          expectedHead: other,
          commits: [
            signed(
              'other-2',
              other,
              { other: { entity: 'AssetCategory', fields: { name: 'other' } } },
              { other: { entity: 'AssetCategory', fields: { name: 'other-2' } } }
            )
          ]
        });
        await uploads.parked(upload);
        await expect(outcomeWithin(upload, 300)).resolves.toBe('pending');
        const succeeding = op(await succession(seed, 'other-next', 'other', other));
        await expect(outcomeWithin(succeeding, 500)).resolves.toBe('pending');
        await uploads.release();
        await expect(upload).resolves.toMatchObject({ taskId: 'other', head: 'other-2' });
        await expect(succeeding).rejects.toMatchObject({ code: 'diverged', details: { remoteHead: 'other-2' } });
      } finally {
        await uploads.drop();
      }
      expect(await branchOf(seed, 'other')).toEqual({ head: 'other-2', successors: [] });
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('接替登记与送审同时到达（ADMIN-US-257 起）：送审先提交时接替整体重来、照常登记并把审核中的变更请求改指接替分支；接替先提交时送审以 state 被拒', async () => {
    const { seed, op } = await freshWorkspace('succeed-submit');
    try {
      const submit = (id: string, taskId: string, expectedSource: string) =>
        op({ type: 'submit', id, taskId, title: taskId, description: '', expectedSource });
      // 1. 送审停在事务中途（新的变更请求已写、未提交，接替在锁定变更请求时看不到它）：接替等在原分支引用上；送审提交之后接替发现
      //    名下的变更请求变了，整体重来，锁住审核中的变更请求，把它改指接替分支（修订号加一、合并预览清空）
      const first = await seededTask(seed, op, 'first');
      const submits = await suspend('pause_submit', `NEW.action = 'submit'`);
      try {
        const submitting = submit('pr-first', 'first', first);
        await submits.parked(submitting);
        await expect(outcomeWithin(submitting, 300)).resolves.toBe('pending');
        const succeeding = op(await succession(seed, 'first-next', 'first', first));
        await expect(outcomeWithin(succeeding, 500)).resolves.toBe('pending');
        await submits.release();
        await expect(submitting).resolves.toMatchObject({ prId: 'pr-first' });
        await expect(succeeding).resolves.toMatchObject({ taskId: 'first-next', prId: 'pr-first' });
      } finally {
        await submits.drop();
      }
      expect(await branchOf(seed, 'first')).toEqual({ head: first, successors: ['first-next'] });
      const prs = await pool.query<{ id: string; task_id: string; status: string; candidate_id: string | null }>(
        `SELECT id, task_id, status, candidate_id FROM ${teamTables.prs} WHERE team_id = $1 AND app_id = $2 ORDER BY id`,
        [seed.teamId, seed.appId]
      );
      expect(prs.rows).toEqual([{ id: 'pr-first', task_id: 'first-next', status: 'review', candidate_id: null }]);

      // 2. 接替停在事务中途：送审等在原分支引用上；接替提交之后送审读到「已被接替」，以 state 拒绝并带接替分支，没有新的变更请求
      const second = await seededTask(seed, op, 'second');
      const successions = await suspend('pause_succeed_second', `NEW.action = 'succeed'`);
      try {
        const succeeding = op(await succession(seed, 'second-next', 'second', second));
        await successions.parked(succeeding);
        await expect(outcomeWithin(succeeding, 300)).resolves.toBe('pending');
        const submitting = submit('pr-second', 'second', second);
        await expect(outcomeWithin(submitting, 500)).resolves.toBe('pending');
        await successions.release();
        await expect(succeeding).resolves.toMatchObject({ taskId: 'second-next' });
        await expect(submitting).rejects.toMatchObject({ code: 'state', details: { successorId: 'second-next' } });
      } finally {
        await successions.drop();
      }
      const after = await pool.query<{ id: string }>(
        `SELECT id FROM ${teamTables.prs} WHERE team_id = $1 AND app_id = $2 ORDER BY id`,
        [seed.teamId, seed.appId]
      );
      expect(after.rows).toEqual([{ id: 'pr-first' }]);
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('两次接替同一分支：只放行一次，后到的一次以 state 被拒；锁外写进的接替撞上唯一部分索引，命令重试后同样以 state 被拒', async () => {
    const { seed, op } = await freshWorkspace('succeed-twice');
    const holder = await pool.connect();
    try {
      // 1. 两条接替经命令路径同时到达：后到的一条等在原分支引用上，先到的提交之后读到「已被接替」
      const head = await seededTask(seed, op, 'task');
      const successions = await suspend(
        'pause_succeed_first',
        `NEW.action = 'succeed' AND NEW.details->'details'->>'id' = 'first'`
      );
      try {
        const first = op(await succession(seed, 'first', 'task', head));
        await successions.parked(first);
        await expect(outcomeWithin(first, 300)).resolves.toBe('pending');
        const second = op(await succession(seed, 'second', 'task', head));
        await expect(outcomeWithin(second, 500)).resolves.toBe('pending');
        await successions.release();
        await expect(first).resolves.toMatchObject({ taskId: 'first' });
        await expect(second).rejects.toMatchObject({ code: 'state', details: { successorId: 'first' } });
      } finally {
        await successions.drop();
      }
      expect(await branchOf(seed, 'task')).toEqual({ head, successors: ['first'] });
      const root = await rootOf(seed);
      const insert = (client: pg.PoolClient | pg.Pool, id: string, from: string, originTaskId: string | null = null) =>
        client.query(
          `INSERT INTO admin_private.tasks(team_id, app_id, id, name, owner_id, base, origin_task_id, succeeded_from)
           VALUES ($1, $2, $3, $3, $4, $5, $6, $7)`,
          [seed.teamId, seed.appId, id, admin.id, root, originTaskId, from]
        );
      // 唯一部分索引：同一分支的第二条接替行写不进去；另存与接替只占其一，也不接替自己
      await expect(insert(pool, 'again', 'task')).rejects.toMatchObject({ code: '23505' });
      await expect(insert(pool, 'both', 'first', 'first')).rejects.toMatchObject({ code: '23514' });
      await expect(insert(pool, 'self', 'self')).rejects.toMatchObject({ code: '23514' });

      // 2. 锁外写进的接替：另一个事务写下接替 other 的行、尚未提交，命令读「被谁接替」时看不到它，写接替分支时等在唯一部分索引上；
      //    那个事务提交后命令撞上 23505，整体重试，这一次读到已被接替，以 state 拒绝
      const other = await seededTask(seed, op, 'other');
      await holder.query('BEGIN');
      await insert(holder, 'intruder', 'other');
      const succeeding = op(await succession(seed, 'other-next', 'other', other));
      await expect(outcomeWithin(succeeding, 500)).resolves.toBe('pending');
      await holder.query('COMMIT');
      await expect(succeeding).rejects.toMatchObject({ code: 'state', details: { successorId: 'intruder' } });
      expect(await branchOf(seed, 'other')).toEqual({ head: other, successors: ['intruder'] });
    } finally {
      // 断言失败时那个事务可能还开着：回滚它（没有进行中的事务时只是一条警告），否则清理工作区会等在它的行锁上
      await holder.query('ROLLBACK');
      holder.release();
      await removeWorkspace(seed);
    }
  }, 60000);

  /** 分支的可变状态行（ADMIN-US-253，命令路径与只读投影之外，直接读私有表）：名称、是否已归档、是否已删除与状态修订号。 */
  async function stateOf(seed: { teamId: string; appId: string }, taskId: string) {
    const found = await pool.query<{ name: string; archived: boolean; deleted: boolean; revision: number }>(
      `SELECT name, archived_at IS NOT NULL AS archived, deleted_at IS NOT NULL AS deleted, revision
       FROM admin_private.task_states WHERE team_id = $1 AND app_id = $2 AND task_id = $3`,
      [seed.teamId, seed.appId, taskId]
    );
    return found.rows[0];
  }

  it('每条分支都有状态行（ADMIN-US-253）：命令路径新建与接替登记的、迁移所有者直接写进分支表的，都由插入后触发器得到初始状态行；改名只改状态行，登记表里的名称不变，投影与接替带出当前名称', async () => {
    const { seed, op } = await freshWorkspace('branch-states');
    try {
      const head = await seededTask(seed, op, 'task');
      await op({ type: 'rename_task', taskId: 'task', name: '  调价  ', expectedRevision: 0 });
      await op(await succession(seed, 'next', 'task', head));
      const root = await rootOf(seed);
      await pool.query(
        `INSERT INTO admin_private.tasks(team_id, app_id, id, name, owner_id, base) VALUES ($1, $2, 'direct', '直接', $3, $4)`,
        [seed.teamId, seed.appId, admin.id, root]
      );
      const rows = await pool.query(
        `SELECT t.id, t.name AS registered, s.name, s.owner_id, s.archived_at, s.deleted_at, s.revision,
           s.changed_at IS NOT NULL AS changed, s.changed_by
         FROM admin_private.tasks t
         JOIN admin_private.task_states s ON s.team_id = t.team_id AND s.app_id = t.app_id AND s.task_id = t.id
         WHERE t.team_id = $1 AND t.app_id = $2 ORDER BY t.id`,
        [seed.teamId, seed.appId]
      );
      const initial = { owner_id: admin.id, archived_at: null, deleted_at: null, revision: 0, changed: false };
      expect(rows.rows).toEqual([
        { id: 'direct', registered: '直接', name: '直接', ...initial, changed_by: null },
        // 接替分支取被接替分支的当前名称（状态行里改过的），自己的状态从初始值开始
        { id: 'next', registered: '调价', name: '调价', ...initial, changed_by: null },
        // 改名只改状态行：登记表里仍是登记时的名称，状态行去掉首尾空白、修订号加一、记下操作者
        { id: 'task', registered: 'task', name: '调价', ...initial, revision: 1, changed: true, changed_by: admin.id }
      ]);
      // 全库没有缺状态行的分支（回填与触发器保证，投影内连接状态行，不靠视图兜底）
      const missing = await pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM admin_private.tasks t WHERE NOT EXISTS (
           SELECT 1 FROM admin_private.task_states s WHERE s.team_id = t.team_id AND s.app_id = t.app_id AND s.task_id = t.id)`
      );
      expect(missing.rows[0].count).toBe(0);
      // 只读投影（浏览器同一条路径）：名称取自状态行，带出修订号、最后变更与接替
      const tasks = (await projected.read(admin, seed.teamId, seed.appId)).tasks;
      expect(tasks.find(task => task.id === 'task')).toMatchObject({
        name: '调价',
        stateRevision: 1,
        stateChangedBy: admin.id,
        stateChangedAt: expect.any(Number),
        archivedAt: null,
        deletedAt: null,
        succeededBy: 'next'
      });
      expect(tasks.find(task => task.id === 'next')).toMatchObject({ name: '调价', stateRevision: 0 });
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('两次改名同时到达（ADMIN-US-253）：后到的一次等在分支引用的行锁上，先到的提交之后读到新的修订号，以 stale 拒绝并带回当前修订号；锁外改写的状态行让写回的比较交换落空，以 stale 拒绝、整条命令回滚', async () => {
    const { seed, op } = await freshWorkspace('branch-rename-race');
    const holder = await pool.connect();
    try {
      await seededTask(seed, op, 'task');
      // 1. 第一次改名停在事务中途（持有分支引用的排他锁，状态行已改、未提交）：第二次改名等在锁上；第一次提交之后第二次在取锁后
      //    另读状态行，看到修订号已是 1，以 stale 拒绝
      const renames = await suspend(
        'pause_rename_first',
        `NEW.action = 'rename_task' AND NEW.details->'details'->>'name' = '甲'`
      );
      try {
        const first = op({ type: 'rename_task', taskId: 'task', name: '甲', expectedRevision: 0 });
        await renames.parked(first);
        await expect(outcomeWithin(first, 300)).resolves.toBe('pending');
        const second = op({ type: 'rename_task', taskId: 'task', name: '乙', expectedRevision: 0 });
        await expect(outcomeWithin(second, 500)).resolves.toBe('pending');
        await renames.release();
        await expect(first).resolves.toMatchObject({ taskId: 'task', revision: 1, after: { name: '甲' } });
        await expect(second).rejects.toMatchObject({ code: 'stale', details: { current: 1 } });
      } finally {
        await renames.drop();
      }
      expect(await stateOf(seed, 'task')).toEqual({ name: '甲', archived: false, deleted: false, revision: 1 });

      // 2. 锁外改写的状态行：另一个事务改了状态行、尚未提交，命令读到的仍是修订号 1，写回时等在那一行上；那个事务提交后
      //    比较交换落空，命令以 stale 拒绝，整条回滚——状态行是那个事务写下的，没有这次改名的审计
      await holder.query('BEGIN');
      await holder.query(
        `UPDATE admin_private.task_states SET name = '丙', revision = 2, changed_at = 1, changed_by = 'intruder'
         WHERE team_id = $1 AND app_id = $2 AND task_id = 'task'`,
        [seed.teamId, seed.appId]
      );
      const third = op({ type: 'rename_task', taskId: 'task', name: '丁', expectedRevision: 1 });
      await expect(outcomeWithin(third, 500)).resolves.toBe('pending');
      await holder.query('COMMIT');
      await expect(third).rejects.toMatchObject({ code: 'stale' });
      expect(await stateOf(seed, 'task')).toEqual({ name: '丙', archived: false, deleted: false, revision: 2 });
      const audits = await pool.query<{ name: string }>(
        `SELECT details->'details'->>'name' AS name FROM public.admin_audit
         WHERE team_id = $1 AND app_id = $2 AND action = 'rename_task' ORDER BY seq`,
        [seed.teamId, seed.appId]
      );
      expect(audits.rows).toEqual([{ name: '甲' }]);
    } finally {
      // 断言失败时那个事务可能还开着：回滚它（没有进行中的事务时只是一条警告），否则清理工作区会等在它的行锁上
      await holder.query('ROLLBACK');
      holder.release();
      await removeWorkspace(seed);
    }
  }, 60000);

  it('归档或删除与推送同时到达（ADMIN-US-253）：归档或删除先提交时推送在取锁后另读状态行，以 state 拒绝、分支头不动；推送先提交时归档照常成功', async () => {
    const { seed, op } = await freshWorkspace('branch-close-upload');
    const next = (taskId: string, id: string, parent: string) =>
      signed(
        id,
        parent,
        { [taskId]: { entity: 'AssetCategory', fields: { name: taskId } } },
        { [taskId]: { entity: 'AssetCategory', fields: { name: id } } }
      );
    try {
      // 1. 归档（删除）停在事务中途：推送等在分支引用上；归档（删除）提交之后推送读到已归档（已删除），以 state 拒绝
      for (const [type, taskId, message] of [
        ['archive_task', 'archived', '此分支已归档'],
        ['delete_task', 'deleted', '此分支已删除']
      ] as const) {
        const head = await seededTask(seed, op, taskId);
        const pause = await suspend(`pause_${type}`, `NEW.action = '${type}'`);
        try {
          const closing = op({ type, taskId, expectedRevision: 0 });
          await pause.parked(closing);
          await expect(outcomeWithin(closing, 300)).resolves.toBe('pending');
          const upload = op({
            type: 'upload',
            register: null,
            taskId,
            expectedHead: head,
            commits: [next(taskId, `${taskId}-2`, head)]
          });
          await expect(outcomeWithin(upload, 500)).resolves.toBe('pending');
          await pause.release();
          await expect(closing).resolves.toMatchObject({ taskId, revision: 1 });
          await expect(upload).rejects.toMatchObject({ code: 'state', message });
        } finally {
          await pause.drop();
        }
        expect(await branchOf(seed, taskId)).toEqual({ head, successors: [] });
      }

      // 2. 推送停在事务中途：归档等在分支引用上；推送提交之后归档照常成功，分支头是推送之后的
      const open = await seededTask(seed, op, 'open');
      const uploads = await suspend(
        'pause_upload_open',
        `NEW.action = 'upload' AND NEW.details->'details'->>'taskId' = 'open'`
      );
      try {
        const upload = op({
          type: 'upload',
          register: null,
          taskId: 'open',
          expectedHead: open,
          commits: [next('open', 'open-2', open)]
        });
        await uploads.parked(upload);
        await expect(outcomeWithin(upload, 300)).resolves.toBe('pending');
        const archiving = op({ type: 'archive_task', taskId: 'open', expectedRevision: 0 });
        await expect(outcomeWithin(archiving, 500)).resolves.toBe('pending');
        await uploads.release();
        await expect(upload).resolves.toMatchObject({ taskId: 'open', head: 'open-2' });
        await expect(archiving).resolves.toMatchObject({ taskId: 'open', revision: 1, after: { archived: true } });
      } finally {
        await uploads.drop();
      }
      expect(await branchOf(seed, 'open')).toEqual({ head: 'open-2', successors: [] });
      expect(await stateOf(seed, 'open')).toEqual({ name: 'open', archived: true, deleted: false, revision: 1 });
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  /** 状态行上的所有者、两份名单与待接收的接收方（ADMIN-US-254）。 */
  async function transferOf(seed: { teamId: string; appId: string }, taskId: string) {
    const found = await pool.query<{
      owner_id: string;
      past_owners: string[];
      version_authors: string[];
      transfer_to: string | null;
      revision: number;
    }>(
      `SELECT owner_id, past_owners, version_authors, transfer_to, revision
       FROM admin_private.task_states WHERE team_id = $1 AND app_id = $2 AND task_id = $3`,
      [seed.teamId, seed.appId, taskId]
    );
    return found.rows[0];
  }

  it('分支移交（ADMIN-US-254）：新登记的分支由插入前触发器得到历任所有者，上传以并集追加版本作者、修订号不变；接收与上传同时到达只有一种结果——上传先提交时多出那个版本，接收先提交时上传以 forbidden 被拒、没有新版本（AC#14）', async () => {
    const { seed, op } = await freshWorkspace('branch-transfer');
    const next = (taskId: string, id: string, parent: string) =>
      signed(
        id,
        parent,
        { [taskId]: { entity: 'AssetCategory', fields: { name: taskId } } },
        { [taskId]: { entity: 'AssetCategory', fields: { name: id } } }
      );
    try {
      const yi = newcomer('yi');
      await joinWorkbench(seed, yi, ['read', 'edit', 'comment']);
      // 1. 名单：触发器写下历任所有者；上传追加版本作者，状态修订号不变
      const first = await seededTask(seed, op, 'first');
      expect(await transferOf(seed, 'first')).toEqual({
        owner_id: admin.id,
        past_owners: [admin.id],
        version_authors: [admin.id],
        transfer_to: null,
        revision: 0
      });

      // 2. 接收停在事务中途：上传等在分支引用上；接收提交之后上传按新所有者裁决，以 forbidden 拒绝，分支头不动
      await op({ type: 'transfer_task', taskId: 'first', toId: yi.id, expectedRevision: 0 });
      const pause = await suspend('pause_answer_transfer', `NEW.action = 'answer_transfer'`);
      try {
        const accept = op({ type: 'answer_transfer', taskId: 'first', accept: true, expectedRevision: 1 }, yi);
        await pause.parked(accept);
        await expect(outcomeWithin(accept, 300)).resolves.toBe('pending');
        const upload = op({
          type: 'upload',
          register: null,
          taskId: 'first',
          expectedHead: first,
          commits: [next('first', 'first-2', first)]
        });
        await expect(outcomeWithin(upload, 500)).resolves.toBe('pending');
        await pause.release();
        await expect(accept).resolves.toMatchObject({ accepted: true, fromId: admin.id, toId: yi.id });
        await expect(upload).rejects.toMatchObject({ code: 'forbidden' });
      } finally {
        await pause.drop();
      }
      expect(await branchOf(seed, 'first')).toEqual({ head: first, successors: [] });
      expect(await transferOf(seed, 'first')).toMatchObject({
        owner_id: yi.id,
        // 历任所有者按先后保留顺序（分支菜单的「移交自」取我之前的那一位），不按标识排序
        past_owners: [admin.id, yi.id],
        transfer_to: null,
        revision: 2
      });

      // 3. 上传停在事务中途：接收等在分支引用上；上传提交之后接收照常，分支多出那个版本
      const second = await seededTask(seed, op, 'second');
      await op({ type: 'transfer_task', taskId: 'second', toId: yi.id, expectedRevision: 0 });
      const uploads = await suspend(
        'pause_upload_second',
        `NEW.action = 'upload' AND NEW.details->'details'->>'taskId' = 'second'`
      );
      try {
        const upload = op({
          type: 'upload',
          register: null,
          taskId: 'second',
          expectedHead: second,
          commits: [next('second', 'second-2', second)]
        });
        await uploads.parked(upload);
        await expect(outcomeWithin(upload, 300)).resolves.toBe('pending');
        const accept = op({ type: 'answer_transfer', taskId: 'second', accept: true, expectedRevision: 1 }, yi);
        await expect(outcomeWithin(accept, 500)).resolves.toBe('pending');
        await uploads.release();
        await expect(upload).resolves.toMatchObject({ taskId: 'second', head: 'second-2' });
        await expect(accept).resolves.toMatchObject({ accepted: true });
      } finally {
        await uploads.drop();
      }
      expect(await branchOf(seed, 'second')).toEqual({ head: 'second-2', successors: [] });
      expect(await transferOf(seed, 'second')).toMatchObject({ owner_id: yi.id, transfer_to: null });
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('归档与送审同时到达（ADMIN-US-253）：只成一方——送审先提交时归档读到审核中的变更请求，以 state 拒绝（先撤回）；归档先提交时送审以 state 拒绝，没有新的变更请求', async () => {
    const { seed, op } = await freshWorkspace('branch-archive-submit');
    const submit = (id: string, taskId: string, expectedSource: string) =>
      op({ type: 'submit', id, taskId, title: taskId, description: '', expectedSource });
    try {
      // 1. 送审停在事务中途（新的变更请求已写、未提交）：归档等在分支引用上；送审提交之后归档在取锁后另读名下的变更请求，看到审核中的那条
      const first = await seededTask(seed, op, 'first');
      const submits = await suspend('pause_submit_archive', `NEW.action = 'submit'`);
      try {
        const submitting = submit('pr-first', 'first', first);
        await submits.parked(submitting);
        await expect(outcomeWithin(submitting, 300)).resolves.toBe('pending');
        const archiving = op({ type: 'archive_task', taskId: 'first', expectedRevision: 0 });
        await expect(outcomeWithin(archiving, 500)).resolves.toBe('pending');
        await submits.release();
        await expect(submitting).resolves.toMatchObject({ prId: 'pr-first' });
        await expect(archiving).rejects.toMatchObject({
          code: 'state',
          message: '分支有进行中的变更请求：先撤回变更请求'
        });
      } finally {
        await submits.drop();
      }
      expect(await stateOf(seed, 'first')).toEqual({ name: 'first', archived: false, deleted: false, revision: 0 });

      // 2. 归档停在事务中途：送审等在分支引用上；归档提交之后送审读到已归档，以 state 拒绝，没有新的变更请求
      const second = await seededTask(seed, op, 'second');
      const archives = await suspend('pause_archive_submit', `NEW.action = 'archive_task'`);
      try {
        const archiving = op({ type: 'archive_task', taskId: 'second', expectedRevision: 0 });
        await archives.parked(archiving);
        await expect(outcomeWithin(archiving, 300)).resolves.toBe('pending');
        const submitting = submit('pr-second', 'second', second);
        await expect(outcomeWithin(submitting, 500)).resolves.toBe('pending');
        await archives.release();
        await expect(archiving).resolves.toMatchObject({ taskId: 'second', revision: 1 });
        await expect(submitting).rejects.toMatchObject({ code: 'state', message: '此分支已归档' });
      } finally {
        await archives.drop();
      }
      const prs = await pool.query<{ id: string; task_id: string; status: string }>(
        `SELECT id, task_id, status FROM ${teamTables.prs} WHERE team_id = $1 AND app_id = $2 ORDER BY id`,
        [seed.teamId, seed.appId]
      );
      expect(prs.rows).toEqual([{ id: 'pr-first', task_id: 'first', status: 'review' }]);
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('builds a candidate only after an in-flight merge has committed, on the merged head', async () => {
    const { seed, op } = await freshWorkspace('candidate-waits-merge');
    try {
      await op({ type: 'policy', stages: [], expectedVersion: 1 });
      const prepared: Record<string, string> = {};
      for (const id of ['first', 'second']) {
        prepared[id] = await seededTask(seed, op, id);
        await op({ type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
        await op({ type: 'pr_state', prId: id, status: 'review', expectedRevision: 0 });
      }
      const { candidateId } = await op({ type: 'candidate', prId: 'first', expectedRevision: 1, resolutions: [] });
      const root = await rootOf(seed);
      const merges = await suspend('pause_merge', `NEW.action = 'merge'`);
      try {
        // 合并停在事务中途：已锁定共享引用、写好共享记录与合并提交，尚未提交
        const merge = op({
          type: 'merge',
          prId: 'first',
          candidateId,
          expectedSource: prepared['first'],
          expectedTarget: root
        });
        await merges.parked(merge);
        await expect(outcomeWithin(merge, 300)).resolves.toBe('pending');
        // 另一个 PR 生成候选要读共享内容：对共享引用加共享锁，等合并提交，不会读到合并到一半的共享分支
        const candidate = op({ type: 'candidate', prId: 'second', expectedRevision: 1, resolutions: [] });
        await expect(outcomeWithin(candidate, 500)).resolves.toBe('pending');
        await merges.release();
        const { head } = await merge;
        const made = await candidate;
        const content = await projected.readCandidate(admin, seed.teamId, seed.appId, String(made['candidateId']));
        expect(content.target).toBe(head);
        expect(Object.keys(content.records).sort()).toEqual(['first', 'second']);
      } finally {
        await merges.drop();
      }
    } finally {
      await removeWorkspace(seed);
    }
  });

  /** 一条命令产生的 WAL 字节数。 */
  async function walOf(work: () => Promise<unknown>): Promise<number> {
    const before = (await pool.query<{ lsn: string }>('SELECT pg_current_wal_lsn() AS lsn')).rows[0].lsn;
    await work();
    const after = (await pool.query<{ lsn: string }>('SELECT pg_current_wal_lsn() AS lsn')).rows[0].lsn;
    return Number((await pool.query('SELECT pg_wal_lsn_diff($1, $2) AS bytes', [after, before])).rows[0].bytes);
  }

  it('keeps the WAL of an ordinary command bounded and the touched rows the same size however long the history grows', async () => {
    const { seed, op } = await freshWorkspace('bounded-wal');
    try {
      let head = await seededTask(seed, op, 'task');
      let content: Records = { task: { entity: 'AssetCategory', fields: { name: 'task' } } };
      await op({ type: 'pr', id: 'pr', taskId: 'task', title: 'PR', description: '', target: 'shared' });
      // 取几次里最少的一次：插入恰好写满一个索引页时要把它分成两页，那一次多出约 4 KB，变长之前也有，一段时间里甚至能占到一多半；
      // 命令自己写的字节随历史变长的话，每一次都会变多，最少的一次也藏不住
      const sample = async () => {
        const values: number[] = [];
        for (let index = 0; index < 21; index++) values.push(await walOf(() => op(comment('pr', 'measured'))));
        return Math.min(...values);
      };
      const governance = async () =>
        Number(
          (
            await pool.query('SELECT pg_column_size(w.*) AS bytes FROM admin_private.workspaces w WHERE team_id = $1', [
              seed.teamId
            ])
          ).rows[0].bytes
        );
      const early = await sample();
      const earlyRow = await governance();
      // 历史再长 150 条命令：50 次上传与 100 条评论
      for (let index = 0; index < 50; index++) {
        const next: Records = { ...content, [`r${index}`]: { entity: 'AssetCategory', fields: { name: `R${index}` } } };
        const commit = signed(uuidv7(), head, content, next);
        await op({ type: 'upload', register: null, taskId: 'task', expectedHead: head, commits: [commit] });
        head = commit.commitId;
        content = next;
      }
      for (let index = 0; index < 100; index++) await op(comment('pr', `filler ${index}`));
      const late = await sample();
      expect(late).toBeLessThan(50_000);
      expect(late - early).toBeLessThan(3_000);
      expect(await governance()).toBe(earlyRow);
      const pr = await pool.query(
        `SELECT pg_column_size(p.*) AS bytes FROM ${teamTables.prs} p WHERE team_id = $1 AND id = 'pr'`,
        [seed.teamId]
      );
      expect(Number(pr.rows[0].bytes)).toBeLessThan(1_000);
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('replays a receipt within the retention period, treats an expired one as a new request without duplicating commits, and sweeps expired receipts in bounded batches', async () => {
    const { seed, op } = await freshWorkspace('retention');
    const age = (where: string, params: unknown[] = []) =>
      pool.query(`UPDATE admin_private.operations SET at = at - $2 WHERE team_id = $1 AND ${where}`, [
        seed.teamId,
        receiptRetentionMs + 60_000,
        ...params
      ]);
    const count = async (sql: string) => Number((await pool.query(sql, [seed.teamId])).rows[0].count);
    const send = (sent: Command) => commands.operation(admin, seed.teamId, seed.appId, sent);
    const receipt = (operationId: string) => projected.receipt(admin, seed.teamId, seed.appId, operationId);
    try {
      const root = await rootOf(seed);
      const task = command({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
      const created = await send(task);
      const upload = command({
        type: 'upload',
        register: null,
        taskId: 'task',
        expectedHead: root,
        commits: [signed('c1', root, {}, { a: { entity: 'AssetCategory', fields: { name: 'A' } } })]
      });
      const first = await send(upload);
      const audited = await count('SELECT count(*) FROM public.admin_audit WHERE team_id = $1');
      // 保留期内：同一操作 ID 原样返回原结果，不再写任何行；登记分支的回执在 Admin，推送的在平台
      await expect(send(task)).resolves.toEqual(created);
      await expect(send(upload)).resolves.toEqual(first);
      await expect(receipt(task.operationId)).resolves.toEqual({ status: 'accepted', value: created });
      await expect(receipt(upload.operationId)).resolves.toEqual({ status: 'unknown' });
      expect(await count('SELECT count(*) FROM public.admin_audit WHERE team_id = $1')).toBe(audited);
      // 过期：回执不再可读，重试按新请求裁决——任务头已前进，报分叉，提交按 ID 去重、没有重复；登记过的分支已经在
      await age('operation_id = $3', [task.operationId]);
      await pool.query(
        `UPDATE rx_team.commit_operations SET created_at = created_at - $3 * interval '1 millisecond'
         WHERE team_id = $1 AND operation_id = $2`,
        [seed.teamId, upload.operationId, receiptRetentionMs + 60_000]
      );
      await expect(receipt(task.operationId)).resolves.toEqual({ status: 'unknown' });
      await expect(send(task)).rejects.toMatchObject({ code: 'exists' });
      await expect(send(upload)).rejects.toMatchObject({ code: 'diverged' });
      expect(await count(`SELECT count(*) FROM ${teamTables.commits} WHERE team_id = $1 AND id = 'c1'`)).toBe(1);
      // 根与上传的那一个提交
      expect(await count(`SELECT count(*) FROM ${teamTables.commits} WHERE team_id = $1`)).toBe(2);
      // 过期回执由之后的普通写事务顺手清掉：下一条命令就删除了登记分支那条过期回执
      await op({ type: 'task', id: 't0', name: 'T0', expectedHead: root });
      expect(
        await count(
          `SELECT count(*) FROM admin_private.operations WHERE team_id = $1 AND operation_id = '${task.operationId}'`
        )
      ).toBe(0);
      // 有界清理：积压 25 条过期回执，每个写事务最多清理 receiptSweepLimit 条，最旧的先清
      for (let index = 1; index < 25; index++)
        await op({ type: 'task', id: `t${index}`, name: `T${index}`, expectedHead: root });
      await age('true');
      const expired = 'SELECT count(*) FROM admin_private.operations WHERE team_id = $1 AND at <= $2';
      const expiredCount = async () =>
        Number((await pool.query(expired, [seed.teamId, Date.now() - receiptRetentionMs])).rows[0].count);
      expect(await expiredCount()).toBe(25);
      await op({ type: 'task', id: 'sweep-1', name: 'Sweep', expectedHead: root });
      expect(await expiredCount()).toBe(25 - receiptSweepLimit);
      await op({ type: 'task', id: 'sweep-2', name: 'Sweep', expectedHead: root });
      expect(await expiredCount()).toBe(0);
      expect(await count('SELECT count(*) FROM admin_private.operations WHERE team_id = $1')).toBe(2);
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('serves a summary whose size does not depend on how many commits the workspace holds', async () => {
    const summaryBytes = async (commits: number) => {
      const { seed, op } = await freshWorkspace(`summary-${commits}`);
      try {
        let head = await rootOf(seed);
        await op({ type: 'task', id: 'task', name: 'Task', expectedHead: head });
        let content: Records = {};
        let serialNumber = 0;
        for (const size of [commits / 2, commits / 2]) {
          const batch: Commit[] = [];
          for (let index = 0; index < size; index++) {
            const id = `r${serialNumber++}`;
            const next: Records = { ...content, [id]: { entity: 'AssetCategory', fields: { name: id } } };
            batch.push(signed(uuidv7(), batch.at(-1)?.commitId ?? head, content, next));
            content = next;
          }
          await op({ type: 'upload', register: null, taskId: 'task', expectedHead: head, commits: batch });
          head = batch.at(-1)!.commitId;
        }
        await op({ type: 'pr', id: 'pr', taskId: 'task', title: 'PR', description: '', target: 'shared' });
        await op(comment('pr', 'Size'));
        return Buffer.byteLength(JSON.stringify(await projected.read(admin, seed.teamId, seed.appId)));
      } finally {
        await removeWorkspace(seed);
      }
    };
    const few = await summaryBytes(10);
    const many = await summaryBytes(200);
    expect(many).toBeLessThan(50_000);
    expect(Math.abs(many - few)).toBeLessThan(100);
  }, 60000);

  /** 一个记录每条 SQL 与参数的连接池：命令事务与只读查询都经它执行，用来对实际发出的查询做执行计划检查。 */
  function recordingPool(statements: { sql: string; params: unknown[] }[]): pg.Pool {
    const recorded =
      (target: { query: (...values: unknown[]) => unknown }) =>
      (...args: unknown[]) => {
        if (typeof args[0] === 'string') statements.push({ sql: args[0], params: (args[1] as unknown[]) ?? [] });
        return target.query(...args);
      };
    return {
      connect: async () => {
        const client = await pool.connect();
        return new Proxy(client, {
          get(target, property) {
            if (property === 'query') return recorded(target as never);
            const value: unknown = Reflect.get(target, property);
            return typeof value === 'function' ? (value as (...values: unknown[]) => unknown).bind(target) : value;
          }
        });
      },
      query: recorded(pool as never)
    } as unknown as pg.Pool;
  }
  interface PlanNode {
    'Node Type': string;
    'Relation Name'?: string;
    'Index Name'?: string;
    Plans?: PlanNode[];
  }
  const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)];
  /** 关掉顺序扫描再取执行计划：还剩顺序扫描说明没有能用的索引。 */
  async function planOf(sql: string, params: unknown[]): Promise<PlanNode[]> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL enable_seqscan = off');
      const result = await client.query<{ 'QUERY PLAN': { Plan: PlanNode }[] }>(`EXPLAIN (FORMAT JSON) ${sql}`, params);
      return flatten(result.rows[0]['QUERY PLAN'][0].Plan);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  it('lists my workspaces and the members of a workspace through indexes, never scanning the membership table', async () => {
    const { seed } = await freshWorkspace('indexed-members');
    try {
      const statements: { sql: string; params: unknown[] }[] = [];
      const recording = pgReads(recordingPool(statements));
      const reads = (view: string) =>
        statements.filter(statement => new RegExp(`FROM public\\.${view}\\b`).test(statement.sql));
      const mine = await recording.list(admin);
      expect(mine).toContainEqual({ teamId: seed.teamId, appId: seed.appId, name: input.name });
      const listing = reads('admin_workspaces');
      expect(listing).toHaveLength(1);
      // 「我的工作区」从本人的成员行出发，只按用户索引读，不扫其他团队
      const listPlan = await planOf(listing[0].sql, listing[0].params);
      expect(listPlan.filter(node => node['Node Type'] === 'Seq Scan').map(node => node['Relation Name'])).toEqual([]);
      // 成员在平台的 rx_team.members（ADMIN-US-290 阶段 M），按用户的索引 members_user
      expect(listPlan.map(node => node['Index Name'])).toContain('members_user');

      statements.length = 0;
      await recording.read(admin, seed.teamId, seed.appId);
      const members = [...reads('admin_members'), ...reads('admin_workspaces')];
      expect(members.length).toBeGreaterThan(1);
      for (const statement of members) {
        const plan = await planOf(statement.sql, statement.params);
        expect(plan.filter(node => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'members')).toEqual(
          []
        );
        expect(plan.some(node => node['Index Name']?.startsWith('members_'))).toBe(true);
      }
    } finally {
      await removeWorkspace(seed);
    }
  });
  it('reads the units of a batch of versions through the primary key even when statistics claim thousands of units per version', async () => {
    // 历史里有许多大合并（每个上千个单元）时，commit_changes 上「每个版本有几个单元」的估计被它们拉高：按 `commit_id = ANY(...)` 读
    // 100 个版本，规划器估出几十万行，改走整表的并行顺序扫描（ADMIN-US-248 AC#1 规模复测：起点落后 100 个版本的合并因此慢的一簇）。
    // 这里在一个回滚的事务里造出同样的形状：300 个大版本各 1000 个单元、100 个小版本各 5 个单元，把 commit_id 的不同值个数定成 50
    // 再收集统计，核对仓储读那 100 个小版本时实际发出的语句仍按主键逐个版本读。
    const { seed } = await freshWorkspace('skewed-units');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const root = (
        await client.query<{ id: string }>(
          `SELECT id FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'`,
          [seed.teamId, seed.appId]
        )
      ).rows[0].id;
      await client.query(
        `INSERT INTO rx_team.commits(team_id, app_id, commit_id, parent_ids, kind, author_id, message, created_at,
           content_fingerprint, uploaded_by)
         SELECT $1, $2, size || '-' || i, ARRAY[$3], 'normal', $4, size || ' ' || i,
           timestamptz '2026-12-01T00:00:00Z' + i * interval '1 second', encode(sha256(convert_to(size || '-' || i, 'UTF8')), 'hex'),
           $4
         FROM generate_series(1, 300) AS i CROSS JOIN unnest(ARRAY['big', 'skew']) AS size
         WHERE size = 'big' OR i <= 100`,
        [seed.teamId, seed.appId, root, admin.id]
      );
      await client.query(
        `INSERT INTO rx_team.commit_changes(team_id, app_id, commit_id, sequence, unit_id, transaction_id, namespace,
           entity, entity_id, operation, patch, inverse_patch, origin)
         SELECT $1, $2, c.id, u, c.id || '-' || u, NULL, 'assets', 'AssetCategory', 'record-' || u, 'update',
           jsonb_build_object('name', 'after ' || c.id), jsonb_build_object('name', 'before ' || c.id), 'local'
         FROM ${teamTables.commits} c
         CROSS JOIN LATERAL generate_series(0, CASE WHEN c.id LIKE 'big-%' THEN 999 ELSE 9 END) AS u
         WHERE c.team_id = $1 AND c.app_id = $2 AND c.kind = 'normal'
         ORDER BY md5(c.id || '-' || u)`,
        [seed.teamId, seed.appId]
      );
      await client.query('ALTER TABLE rx_team.commit_changes ALTER COLUMN commit_id SET (n_distinct = 50)');
      await client.query('ANALYZE rx_team.commit_changes');
      // 规模复测里这张表远大于 effective_cache_size（镜像默认 128 MB）：按缓存放不下整张表来估随机读的代价
      await client.query("SET LOCAL effective_cache_size = '4MB'");
      const statements: { sql: string; params: unknown[] }[] = [];
      const recording = {
        query: (sql: string, params: unknown[]) => {
          statements.push({ sql, params });
          return client.query(sql, params);
        }
      } as unknown as Pick<pg.PoolClient, 'query'>;
      const ids = Array.from({ length: 100 }, (_, i) => `skew-${i + 1}`);
      const store = new PgCommitStore(recording, seed.teamId, seed.appId);
      const all = await store.changes(ids);
      expect(all.size).toBe(100);
      expect(
        all
          .get('skew-7')
          ?.map(unit => unit.unitId)
          .slice(0, 3)
      ).toEqual(['skew-7-0', 'skew-7-1', 'skew-7-2']);
      const some = await store.changes(['skew-3', 'skew-3', 'missing'], ['record-5', 'record-9']);
      expect([...some.keys()]).toEqual(['skew-3']);
      expect(some.get('skew-3')?.map(unit => unit.unitId)).toEqual(['skew-3-5', 'skew-3-9']);
      expect(statements).toHaveLength(2);
      for (const statement of statements) {
        const result = await client.query<{ 'QUERY PLAN': { Plan: PlanNode }[] }>(
          `EXPLAIN (FORMAT JSON) ${statement.sql}`,
          statement.params
        );
        const plan = flatten(result.rows[0]['QUERY PLAN'][0].Plan);
        expect(plan.filter(node => node['Relation Name'] === 'commit_changes').map(node => node['Node Type'])).toEqual([
          'Index Scan'
        ]);
        expect(plan.map(node => node['Index Name'])).toContain('commit_changes_pkey');
      }
    } finally {
      await client.query('ROLLBACK');
      client.release();
      await removeWorkspace(seed);
    }
  }, 60000);
  /** 非资产清单（项目 / 里程碑 / 标签）的工作区，免审批策略。 */
  async function planningWorkspace(appId: string) {
    const seed = { ...input, teamId: randomUUID(), appId, bootstrapKey: randomUUID(), schema: planningSchema };
    await repository.initialize(seed);
    const op = (data: Record<string, unknown>, actor: Identity = admin) =>
      commands.operation(actor, seed.teamId, seed.appId, command(data));
    return { seed, op };
  }
  const planned = (id: string, parent: string, before: Records, after: Records) =>
    taskCommit({
      id,
      parent,
      authorId: admin.id,
      message: id,
      changes: diffRecords(before, after, planningNamespaces)
    });
  const without = (records: Records, ...ids: string[]): Records =>
    Object.fromEntries(Object.entries(records).filter(([id]) => !ids.includes(id)));
  const errorOf = async (work: Promise<unknown>) => {
    try {
      await work;
      return null;
    } catch (error) {
      return error as { code?: string; message: string; details?: Record<string, unknown> };
    }
  };
  const project = (title: string, fields: Records[string]['fields'] = {}) => ({
    entity: 'Project',
    fields: { title, ...fields }
  });
  const milestone = (name: string, projectId: string) => ({
    entity: 'Milestone',
    fields: { name, dueOn: '2026-05-01', projectId }
  });
  /** 建 PR、请求审核并生成候选（若 PR 已存在只生成候选），返回候选的完整内容。 */
  async function plannedCandidate(
    seed: { teamId: string; appId: string },
    op: (data: Record<string, unknown>) => Promise<Record<string, unknown>>,
    task: string,
    revision: number
  ) {
    if (revision === 1) {
      await op({ type: 'pr', id: `pr-${task}`, taskId: task, title: task, description: '', target: 'shared' });
      await op({ type: 'pr_state', prId: `pr-${task}`, status: 'review', expectedRevision: 0 });
    }
    const result = await op({ type: 'candidate', prId: `pr-${task}`, expectedRevision: revision, resolutions: [] });
    return projected.readCandidate(admin, seed.teamId, seed.appId, String(result['candidateId']));
  }

  it('walks the whole flow on a non-asset schema: the schema finds the violations, the fixed candidate is approved and merged (AC#7)', async () => {
    const { seed, op } = await planningWorkspace('planning-flow');
    const reviewer = newcomer('planning-reviewer');
    try {
      expect(await projected.readSchema(admin, seed.teamId, seed.appId, 1)).toEqual(planningSchema);
      // 邀请只接受预设角色（ADMIN-US-245）：审核者
      await joinWorkbench(seed, reviewer, ['read', 'comment', 'review']);
      const root = await rootOf(seed);
      await op({ type: 'task', id: 'plan', name: 'Plan', expectedHead: root });
      const broken: Records = {
        p1: project('Apollo', { code: 'AP', budget: 10 }),
        p2: project('Apollo', { code: 'AP', budget: -1, stage: 'late' }),
        m1: milestone('Kickoff', 'p1'),
        m2: milestone('Review', 'missing')
      };
      await op({
        type: 'upload',
        register: null,
        taskId: 'plan',
        expectedHead: root,
        commits: [planned('plan-1', root, {}, broken)]
      });
      const first = await plannedCandidate(seed, op, 'plan', 1);
      expect(first.checks.map(check => `${check.recordId}.${check.field}: ${check.message}`)).toEqual([
        'm2.projectId: 关联记录不存在',
        'p2.title: 名称必须唯一',
        'p2.code: 取值必须唯一',
        'p2.budget: 必须为非负数',
        'p2.stage: 取值不在允许范围内'
      ]);
      const fixed: Records = {
        ...broken,
        // 清掉取值写成 null（客户端改字段写的就是这种单元）：平台的修改单元按补丁合并字段，补丁里没有的字段原样保留（ADMIN-US-290
        // 阶段 C），不像 Admin 现行的写法把只在反向补丁里的字段删掉
        p2: project('Gemini', { code: 'GE', budget: 1, stage: null }),
        m2: milestone('Review', 'p2')
      };
      await op({
        type: 'upload',
        register: null,
        taskId: 'plan',
        expectedHead: 'plan-1',
        commits: [planned('plan-2', 'plan-1', broken, fixed)]
      });
      const second = await plannedCandidate(seed, op, 'plan', 3);
      expect(second.checks).toEqual([]);
      await op(
        {
          type: 'review',
          prId: 'pr-plan',
          candidateId: second.id,
          expectedSource: second.source,
          decision: 'approve',
          reason: '',
          expectedRevision: 0
        },
        reviewer
      );
      await op({
        type: 'merge',
        prId: 'pr-plan',
        candidateId: second.id,
        expectedSource: 'plan-2',
        expectedTarget: root
      });
      expect((await projected.readRecords(admin, seed.teamId, seed.appId)).records).toEqual(fixed);
      // 唯一与关联检查经平台按字段取值查主干记录（ADMIN-US-290 阶段 C：Admin 的键索引不在了，平台的 findRecords 按规范化的取值比较）
      // 删除仍被引用的项目：未改动的里程碑经平台的按字段查询被找出来，报关联记录不存在
      await op({
        type: 'task',
        id: 'drop',
        name: 'Drop',
        expectedHead: (await projected.read(admin, seed.teamId, seed.appId)).head
      });
      const head = (await projected.read(admin, seed.teamId, seed.appId)).head;
      await op({
        type: 'upload',
        register: null,
        taskId: 'drop',
        expectedHead: head,
        commits: [planned('drop-1', head, fixed, without(fixed, 'p1'))]
      });
      const dropped = await plannedCandidate(seed, op, 'drop', 1);
      expect(dropped.checks.map(check => `${check.recordId}.${check.field}: ${check.message}`)).toEqual([
        'm1.projectId: 关联记录不存在'
      ]);
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('rejects an upload whose changes do not fit the parent content, as a whole batch and without writing anything', async () => {
    const { seed, op } = await planningWorkspace('planning-upload');
    try {
      const root = await rootOf(seed);
      await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
      const first = planned('c1', root, {}, { p1: project('Apollo', { budget: 10 }) });
      await op({ type: 'upload', register: null, taskId: 'task', expectedHead: root, commits: [first] });
      const fine = planned(
        'c2',
        'c1',
        { p1: project('Apollo', { budget: 10 }) },
        { p1: project('Apollo', { budget: 20 }) }
      );
      const forged = taskCommit({
        id: 'c3',
        parent: 'c2',
        authorId: admin.id,
        message: 'forged',
        changes: [
          {
            namespace: 'planning',
            entity: 'Project',
            entityId: 'p1',
            operation: 'update',
            patch: { budget: 30 },
            inversePatch: { budget: 99 }
          }
        ]
      });
      const rejected = await errorOf(
        op({ type: 'upload', register: null, taskId: 'task', expectedHead: 'c1', commits: [fine, forged] })
      );
      expect(rejected).toMatchObject({ code: 'invalid', message: '版本内容与其父版本不一致' });
      const stored = await pool.query(
        `SELECT id FROM ${teamTables.commits} WHERE team_id = $1 AND kind = 'normal' ORDER BY id`,
        [seed.teamId]
      );
      expect(stored.rows.map(row => row['id'])).toEqual(['c1']);
      const unknown = taskCommit({
        id: 'c4',
        parent: 'c1',
        authorId: admin.id,
        message: 'unknown field',
        changes: [{ ...forged.units[0], patch: { owner: 'x' }, inversePatch: {} }]
      });
      expect(
        await errorOf(op({ type: 'upload', register: null, taskId: 'task', expectedHead: 'c1', commits: [unknown] }))
      ).toMatchObject({
        code: 'invalid',
        message: '字段不受支持'
      });
      await op({ type: 'upload', register: null, taskId: 'task', expectedHead: 'c1', commits: [fine] });
    } finally {
      await removeWorkspace(seed);
    }
  });

  it('builds candidates and merges from the changed records only: the same statements and lookup sizes for 300 and 3000 shared records', async () => {
    const reads = async (count: number) => {
      const { seed, op } = await planningWorkspace(`planning-reads-${count}`);
      try {
        const records: Records = {};
        for (let index = 0; index < count; index++) {
          records[`p${index}`] = project(`Project ${index}`, { code: `C${index}` });
          records[`m${index}a`] = milestone(`A ${index}`, `p${index}`);
          records[`m${index}b`] = milestone(`B ${index}`, `p${index}`);
        }
        await op({ type: 'policy', stages: [], expectedVersion: 1 });
        const root = await rootOf(seed);
        await op({ type: 'task', id: 'seed', name: 'Seed', expectedHead: root });
        await op({
          type: 'upload',
          register: null,
          taskId: 'seed',
          expectedHead: root,
          commits: [planned('seed-1', root, {}, records)]
        });
        const seedCandidate = await plannedCandidate(seed, op, 'seed', 1);
        await op({
          type: 'merge',
          prId: 'pr-seed',
          candidateId: seedCandidate.id,
          expectedSource: 'seed-1',
          expectedTarget: root
        });
        const head = (await projected.read(admin, seed.teamId, seed.appId)).head;
        const edited: Records = {
          ...without(records, 'p3'),
          p1: project('Renamed', { code: 'C1' }),
          extra: milestone('Extra', 'p2')
        };
        await op({ type: 'task', id: 'edit', name: 'Edit', expectedHead: head });
        await op({
          type: 'upload',
          register: null,
          taskId: 'edit',
          expectedHead: head,
          commits: [planned('edit-1', head, records, edited)]
        });
        await op({ type: 'pr', id: 'pr-edit', taskId: 'edit', title: 'edit', description: '', target: 'shared' });
        await op({ type: 'pr_state', prId: 'pr-edit', status: 'review', expectedRevision: 0 });
        const statements: { sql: string; params: unknown[] }[] = [];
        const recording = entryCommands(recordingPool(statements), { reads: pool });
        const result = await recording.operation(
          admin,
          seed.teamId,
          seed.appId,
          command({ type: 'candidate', prId: 'pr-edit', expectedRevision: 1, resolutions: [] })
        );
        const candidate = await projected.readCandidate(admin, seed.teamId, seed.appId, String(result['candidateId']));
        expect(candidate.checks.map(check => `${check.recordId}.${check.field}`)).toEqual([
          'm3a.projectId',
          'm3b.projectId'
        ]);
        // ADMIN-US-290 阶段 C 起主干记录在平台的 rx_team.records：候选与合并经平台按记录键与字段取值读
        const candidateReads = statements.filter(statement => /rx_team\.records\b/.test(statement.sql));
        statements.length = 0;
        // 共享数据还没有改动，仍按同一份候选合并：重新核对同样只读改动过的记录
        const fixedEdit = { ...edited, m3a: milestone('A 3', 'p2'), m3b: milestone('B 3', 'p2') };
        await op({
          type: 'upload',
          register: null,
          taskId: 'edit',
          expectedHead: 'edit-1',
          commits: [planned('edit-2', 'edit-1', edited, fixedEdit)]
        });
        const clean = await plannedCandidate(seed, op, 'edit', 3);
        expect(clean.checks).toEqual([]);
        statements.length = 0;
        await recording.operation(
          admin,
          seed.teamId,
          seed.appId,
          command({
            type: 'merge',
            prId: 'pr-edit',
            candidateId: clean.id,
            expectedSource: 'edit-2',
            expectedTarget: head
          })
        );
        const mergeReads = statements.filter(
          statement => /SELECT/.test(statement.sql) && /rx_team\.records\b/.test(statement.sql)
        );
        // 每条读取都带记录键或字段取值的过滤，从不整表读取主干记录（语句与参数的形状与主干记录的总数无关，见下面的比较）
        for (const statement of [...candidateReads, ...mergeReads])
          expect(statement.params.length, statement.sql).toBeGreaterThan(2);
        const shape = (list: typeof statements) =>
          list.map(statement => [
            statement.sql.replace(/\s+/g, ' ').trim(),
            ...statement.params.slice(2).map(param => (Array.isArray(param) ? param.length : typeof param))
          ]);
        return { candidate: shape(candidateReads), merge: shape(mergeReads) };
      } finally {
        await removeWorkspace(seed);
      }
    };
    const small = await reads(100);
    const large = await reads(1000);
    expect(large).toEqual(small);
    expect(small.candidate.length).toBeGreaterThan(2);
  }, 120000);

  it('registers a new schema version only from the deployment (ADMIN-US-246) and only when every shared record passes it; the key index is rebuilt', async () => {
    const { seed, op } = await planningWorkspace('planning-schema');
    try {
      await op({ type: 'policy', stages: [], expectedVersion: 1 });
      const root = await rootOf(seed);
      await op({ type: 'task', id: 'seed', name: 'Seed', expectedHead: root });
      const shared: Records = { p1: project('Apollo'), p2: project('Zeus') };
      await op({
        type: 'upload',
        register: null,
        taskId: 'seed',
        expectedHead: root,
        commits: [planned('seed-1', root, {}, shared)]
      });
      const seedCandidate = await plannedCandidate(seed, op, 'seed', 1);
      await op({
        type: 'merge',
        prId: 'pr-seed',
        candidateId: seedCandidate.id,
        expectedSource: 'seed-1',
        expectedTarget: root
      });
      const required = structuredClone({ ...planningSchema, schemaVersion: 2 });
      Object.assign(
        required.entities[0].fields.find(field => field.field === 'code')!,
        { required: true }
      );
      // 会话里登记：连管理员也被拒
      expect(await errorOf(op({ type: 'schema', schema: required, expectedVersion: 1 }))).toMatchObject({
        code: 'forbidden'
      });
      const register = (schema: SchemaManifest) =>
        repository.registerSchema({
          teamId: seed.teamId,
          appId: seed.appId,
          schema,
          releaseId: 'release-1',
          dryRun: false
        });
      expect(await register(required)).toEqual({
        status: 'rejected',
        schemaVersion: 1,
        checks: [
          { recordId: 'p1', field: 'code', message: '必填文本不能为空' },
          { recordId: 'p2', field: 'code', message: '必填文本不能为空' }
        ],
        total: 2
      });
      const unique = structuredClone({ ...planningSchema, schemaVersion: 2 });
      Object.assign(
        unique.entities[0].fields.find(field => field.field === 'stage')!,
        { unique: true }
      );
      expect(await register(unique)).toEqual({ status: 'upgraded', schemaVersion: 2 });
      const versions = await pool.query(
        'SELECT version FROM admin_private.schema_meta WHERE team_id = $1 ORDER BY version',
        [seed.teamId]
      );
      expect(versions.rows.map(row => row['version'])).toEqual([1, 2]);
      expect((await projected.read(admin, seed.teamId, seed.appId)).schemaVersion).toBe(2);
      expect(await projected.readSchema(admin, seed.teamId, seed.appId, 2)).toEqual(unique);
      expect(await errorOf(projected.readSchema(admin, seed.teamId, seed.appId, 3))).toMatchObject({
        code: 'not_found'
      });
      // 比现在旧的编号不能登记
      expect(await errorOf(register(planningSchema))).toMatchObject({ code: 'invalid' });
    } finally {
      await removeWorkspace(seed);
    }
  });

  it('部署时演练与登记数据模式（ADMIN-US-246 AC#3、AC#4）：主干满足时演练不写、登记升到新编号并留一条执行者为部署身份的审计，重跑已是最新、不再写审计；编号相同而内容不同时写明工作台并拒绝', async () => {
    const { seed, op } = await planningWorkspace('planning-deploy-schema');
    const root = (await projected.read(admin, seed.teamId, seed.appId)).head;
    try {
      await op({ type: 'policy', stages: [], expectedVersion: 1 });
      await op({ type: 'task', id: 'seed', name: 'Seed', expectedHead: root });
      const auditCount = async () =>
        Number(
          (
            await pool.query('SELECT count(*) AS n FROM public.admin_audit WHERE team_id = $1 AND app_id = $2', [
              seed.teamId,
              seed.appId
            ])
          ).rows[0]['n']
        );
      const base = { teamId: seed.teamId, appId: seed.appId, releaseId: 'release-7' };
      // 编号相同、内容不同的清单：去掉项目实体
      const narrowed = structuredClone({ ...planningSchema, schemaVersion: 2 });
      narrowed.entities = narrowed.entities.filter(entity => entity.entity !== 'Project');
      const before = await auditCount();
      const unique = structuredClone({ ...planningSchema, schemaVersion: 2 });
      expect(await repository.registerSchema({ ...base, schema: unique, dryRun: true })).toEqual({
        status: 'upgradable',
        schemaVersion: 2
      });
      expect((await projected.read(admin, seed.teamId, seed.appId)).schemaVersion).toBe(1);
      expect(await auditCount()).toBe(before);
      expect(await repository.registerSchema({ ...base, schema: unique, dryRun: false })).toEqual({
        status: 'upgraded',
        schemaVersion: 2
      });
      expect((await projected.read(admin, seed.teamId, seed.appId)).schemaVersion).toBe(2);
      expect(await auditCount()).toBe(before + 1);
      const last = await pool.query(
        'SELECT actor_id FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 ORDER BY seq DESC LIMIT 1',
        [seed.teamId, seed.appId]
      );
      expect(last.rows[0]['actor_id']).toBe('deploy:release-7');
      expect(await repository.registerSchema({ ...base, schema: unique, dryRun: false })).toEqual({
        status: 'current',
        schemaVersion: 2
      });
      expect(await auditCount()).toBe(before + 1);
      expect(
        await errorOf(repository.registerSchema({ ...base, schema: { ...narrowed, schemaVersion: 2 }, dryRun: false }))
      ).toMatchObject({ code: 'idempotency', details: { workspace: `${seed.teamId}/${seed.appId}` } });
      expect(narrowed.entities.length).toBeGreaterThan(0);
    } finally {
      await removeWorkspace(seed);
    }
  }, 120000);

  /** 从主干头开一条分支、推送一个版本并合并到主干的助手。 */
  const lander =
    (seed: { teamId: string; appId: string }, schema: SchemaManifest) =>
    async (task: string, before: Records, after: Records) => {
      const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
      const { head } = await projected.read(admin, seed.teamId, seed.appId);
      await op({ type: 'task', id: task, name: task, expectedHead: head });
      const changes = diffRecords(before, after, namespaceOf(schema));
      const commits = [taskCommit({ id: `${task}-1`, parent: head, authorId: admin.id, message: task, changes })];
      await op({ type: 'upload', register: null, taskId: task, expectedHead: head, commits });
      await op({ type: 'merge_branch', taskId: task, title: task, description: '', expectedSource: `${task}-1` });
    };

  it('主干的记录带着系统字段（浏览器推送的都带）：多一个实体的下一版照常演练与登记，之后新实体的记录与旧记录的修改照常合并', async () => {
    const seed = { ...input, teamId: randomUUID(), appId: 'system-fields', bootstrapKey: randomUUID() };
    await repository.initialize(seed);
    const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
    const schema: SchemaManifest = {
      schemaVersion: assetSchema.schemaVersion + 1,
      entities: [...assetSchema.entities, ...planningSchema.entities]
    };
    const written = { createdAt: '2026-12-23T00:00:00.000Z', createdBy: admin.id };
    const computers = (description: string | null, updatedAt: string, updatedBy: string | null): Records => ({
      computers: { entity: 'AssetCategory', fields: { name: '电脑', description, ...written, updatedAt, updatedBy } }
    });
    const land = lander(seed, schema);
    try {
      await op({ type: 'policy', stages: [], expectedVersion: 1 });
      const imported = computers(null, written.createdAt, null);
      await land('import', {}, imported);
      const target = { teamId: seed.teamId, appId: seed.appId, schema, releaseId: 'release-9' };
      const { schemaVersion } = schema;
      expect(await repository.registerSchema({ ...target, dryRun: true })).toEqual({
        status: 'upgradable',
        schemaVersion
      });
      expect(await repository.registerSchema({ ...target, dryRun: false })).toEqual({
        status: 'upgraded',
        schemaVersion
      });
      const edited: Records = { ...computers('每年盘点', '2026-12-24T00:00:00.000Z', admin.id), p1: project('Apollo') };
      await land('edit', imported, edited);
      const { rows } = await pool.query(
        'SELECT entity_id, fields FROM rx_team.records WHERE team_id = $1 AND app_id = $2 ORDER BY entity_id',
        [seed.teamId, seed.appId]
      );
      expect(rows).toEqual([
        { entity_id: 'computers', fields: edited.computers.fields },
        { entity_id: 'p1', fields: expect.objectContaining({ title: 'Apollo' }) }
      ]);
    } finally {
      await removeWorkspace(seed);
    }
  }, 120000);

  /** 资产清单的下一版：分类多一个可空、非必填的 `note`（ADMIN-US-292）。 */
  const notedSchema = (): SchemaManifest => {
    const manifest = structuredClone(assetSchema) as unknown as {
      entities: { entity: string; fields: Record<string, unknown>[] }[];
    };
    const { fields } = manifest.entities.find(entity => entity.entity === 'AssetCategory')!;
    const at = fields.findIndex(field => field['field'] === 'description');
    fields.splice(at + 1, 0, { ...fields[at], field: 'note', displayName: '备注' });
    return parseSchemaManifest({ ...manifest, schemaVersion: assetSchema.schemaVersion + 1 });
  };
  const categoryRow = (name: string, fields: Records[string]['fields'] = {}) => ({
    entity: 'AssetCategory',
    fields: { name, description: null, ...fields }
  });

  it('给已有实体加一个可空字段（ADMIN-US-292）：旧记录没有这个键也照常登记；登记前的预览删掉的旧记录在主干上填了新字段，刷新预览与推送都成功', async () => {
    const seed = { ...input, teamId: randomUUID(), appId: 'added-field', bootstrapKey: randomUUID() };
    await repository.initialize(seed);
    const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
    const schema = notedSchema();
    const land = lander(seed, schema);
    const threads = async () =>
      Object.fromEntries(
        (await projected.read(admin, seed.teamId, seed.appId)).threads.map(({ id, resolved }) => [id, resolved])
      );
    try {
      await op({ type: 'policy', stages: [], expectedVersion: 1 });
      const imported: Records = { old: categoryRow('旧记录'), kept: categoryRow('显示器') };
      await land('import', {}, imported);

      // 登记之前：一条分支删掉旧记录、改了另一条，送审；讨论锚定在两条记录上并已解决
      const { head } = await projected.read(admin, seed.teamId, seed.appId);
      const edited: Records = { kept: categoryRow('显示屏') };
      await op({ type: 'task', id: 'drop', name: 'drop', expectedHead: head });
      const commits = [signed('drop-1', head, imported, edited)];
      await op({ type: 'upload', register: null, taskId: 'drop', expectedHead: head, commits });
      const { id: candidateId } = await plannedCandidate(seed, op, 'drop', 1);
      for (const [id, recordId, field] of [
        ['old-row', 'old', null],
        ['kept-name', 'kept', 'name']
      ]) {
        const thread = {
          id,
          prId: 'pr-drop',
          candidateId,
          recordId,
          field,
          body: 'Check',
          required: true,
          mentions: []
        };
        await op({ type: 'thread', ...thread });
        await op({ type: 'resolve_thread', threadId: id, resolved: true, expectedRevision: 0 });
      }

      const target = { teamId: seed.teamId, appId: seed.appId, schema, releaseId: 'release-10' };
      const { schemaVersion } = schema;
      expect(await repository.registerSchema({ ...target, dryRun: true })).toEqual({
        status: 'upgradable',
        schemaVersion
      });
      expect(await repository.registerSchema({ ...target, dryRun: false })).toEqual({
        status: 'upgraded',
        schemaVersion
      });
      // 新应用在升级后的副本上填值：填之前是空值，主干上则没有这个键
      await land(
        'fill',
        { old: categoryRow('旧记录', { note: null }) },
        { old: categoryRow('旧记录', { note: '补填' }), fresh: categoryRow('键盘', { note: '新记录' }) }
      );
      const { rows } = await pool.query(
        "SELECT entity_id, fields->>'note' AS note FROM rx_team.records WHERE team_id = $1 AND app_id = $2 ORDER BY entity_id",
        [seed.teamId, seed.appId]
      );
      expect(rows).toEqual([
        { entity_id: 'fresh', note: '新记录' },
        { entity_id: 'kept', note: null },
        { entity_id: 'old', note: '补填' }
      ]);

      // 刷新：删掉的那条与主干的修改冲突，结果里又有了它，讨论重新打开；没变的不动
      const pull = async () =>
        (await projected.read(admin, seed.teamId, seed.appId)).prs.find(pr => pr.id === 'pr-drop')!;
      await op({
        type: 'candidate',
        prId: 'pr-drop',
        expectedRevision: (await pull()).revision,
        resolutions: []
      });
      expect(await threads()).toEqual({ 'old-row': false, 'kept-name': true });

      // 推送：只有锚定处变了的跟着打开
      const next: Records = { kept: categoryRow('大显示屏') };
      await op({
        type: 'upload',
        register: null,
        taskId: 'drop',
        expectedHead: 'drop-1',
        commits: [signed('drop-2', 'drop-1', edited, next)]
      });
      await op({
        type: 'candidate',
        prId: 'pr-drop',
        expectedRevision: (await pull()).revision,
        resolutions: []
      });
      expect(await threads()).toEqual({ 'old-row': false, 'kept-name': false });
    } finally {
      await removeWorkspace(seed);
    }
  }, 120000);

  it('登记只被平台拒绝（ADMIN-US-292 AC#7）：演练与登记都逐条写明记录与说明，带总数，工作台保持原编号', async () => {
    const seed = { ...input, teamId: randomUUID(), appId: 'platform-refusal', bootstrapKey: randomUUID() };
    await repository.initialize(seed);
    try {
      const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
      await op({ type: 'policy', stages: [], expectedVersion: 1 });
      await lander(seed, assetSchema)('import', {}, { c1: categoryRow('一'), c2: categoryRow('二') });
      // Admin 按实体名认记录，平台连命名空间一起认
      await pool.query("UPDATE rx_team.records SET namespace = 'moved' WHERE team_id = $1 AND app_id = $2", [
        seed.teamId,
        seed.appId
      ]);
      const target = { teamId: seed.teamId, appId: seed.appId, schema: notedSchema(), releaseId: 'release-11' };
      for (const dryRun of [true, false]) {
        expect(await repository.registerSchema({ ...target, dryRun })).toMatchObject({
          status: 'rejected',
          checks: ['c1', 'c2'].map(recordId => ({ recordId, field: '$record', message: '实体不受支持' })),
          total: 2
        });
      }
      const registered = await pool.query(
        'SELECT version FROM admin_private.schema_meta WHERE team_id = $1 AND app_id = $2',
        [seed.teamId, seed.appId]
      );
      expect(registered.rows).toEqual([{ version: assetSchema.schemaVersion }]);
    } finally {
      await removeWorkspace(seed);
    }
  }, 60000);

  it('主干有记录不满足新数据模式时（ADMIN-US-246 AC#3、AC#4 的不满足情形）：演练与登记都报出不能升级，列出前 100 条违规与总数，工作台保持原编号、不写审计', async () => {
    const { seed, op } = await planningWorkspace('planning-deploy-reject');
    const root = (await projected.read(admin, seed.teamId, seed.appId)).head;
    try {
      await op({ type: 'policy', stages: [], expectedVersion: 1 });
      await op({ type: 'task', id: 'seed', name: 'Seed', expectedHead: root });
      // 101 个没有编码的项目进入主干：新数据模式把编码改为必填，101 条都不满足
      const shared: Records = Object.fromEntries(
        Array.from({ length: 101 }, (_, index) => [`p${index}`, project(`项目 ${index}`)])
      );
      await op({
        type: 'upload',
        register: null,
        taskId: 'seed',
        expectedHead: root,
        commits: [planned('seed-1', root, {}, shared)]
      });
      const seedCandidate = await plannedCandidate(seed, op, 'seed', 1);
      await op({
        type: 'merge',
        prId: 'pr-seed',
        candidateId: seedCandidate.id,
        expectedSource: 'seed-1',
        expectedTarget: root
      });
      const audits = async () =>
        Number(
          (
            await pool.query('SELECT count(*) AS n FROM public.admin_audit WHERE team_id = $1 AND app_id = $2', [
              seed.teamId,
              seed.appId
            ])
          ).rows[0]['n']
        );
      const before = await audits();
      const required = structuredClone({ ...planningSchema, schemaVersion: 2 });
      Object.assign(
        required.entities[0].fields.find(field => field.field === 'code')!,
        { required: true }
      );
      for (const dryRun of [true, false]) {
        const report = await repository.registerSchema({
          teamId: seed.teamId,
          appId: seed.appId,
          schema: required,
          releaseId: 'release-8',
          dryRun
        });
        expect(report).toMatchObject({ status: 'rejected', schemaVersion: 1, total: 101 });
        expect(report.status === 'rejected' && report.checks).toHaveLength(100);
        expect(report.status === 'rejected' && report.checks[0]).toMatchObject({
          field: 'code',
          message: '必填文本不能为空'
        });
        expect(schemaExitCode(report)).toBe(1);
        expect((await projected.read(admin, seed.teamId, seed.appId)).schemaVersion).toBe(1);
        expect(await audits()).toBe(before);
      }
    } finally {
      await removeWorkspace(seed);
    }
  }, 120000);
});
