import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import {
  CollaborationError,
  type ChangeSet,
  type Command,
  type Identity,
  type Permission,
  type Resolution
} from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { parseCommand } from './input.js';
import { applyMigrations } from './migrate.js';
import { installRealtime } from './realtime-fixture.js';
import { CollaborationRepository } from './repository.js';

/**
 * 批准并合并与通过后自动合并（ADMIN-US-263 交付阶段第 3 步）在真实 PostgreSQL 上的证据：命令走仓储的命令事务（加载与加锁、写回、审计与
 * 广播）。批准并合并整笔成功（审核行、合并版本、两条同一操作标识的审计）或整笔不写；自动合并的三列经迁移落在变更请求行上、经只读投影
 * 读得到；批准到位时以开启者的身份合并（主干版本的作者是开启者），开启者失去合并权时只记批准、清掉三列并写「自动合并已失效」；推送新版本时
 * 清掉并在推送的审计上登记变更请求；与撤权、推送并发时按提交先后裁决，不出现「合并了但开启者已没有合并权」或「来源已变却合并了旧来源」。
 */
const run = promisify(execFile);
const container = `admin-auto-merge-${randomUUID()}`;
let pool: pg.Pool;
let repository: CollaborationRepository;
let started = false;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const scoped = (space: { teamId: string; appId: string }) => [space.teamId, space.appId];

/** 一个新工作台：管理员加上按角色预设加入的成员。 */
async function workbench(admin: Identity, others: readonly [Identity, readonly Permission[]][]) {
  const space = { teamId: randomUUID(), appId: 'assets' };
  await repository.initialize({ ...space, name: 'Auto merge', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  const op = (who: Identity, data: Record<string, unknown>) =>
    repository.operation(who, space.teamId, space.appId, { operationId: randomUUID(), ...data } as Command);
  for (const [who, permissions] of others) {
    await op(admin, {
      type: 'invite',
      id: `invite-${who.id}`,
      email: who.email,
      permissions,
      tokenHash: `hash-${who.id}`,
      expiresAt: Date.now() + 3_600_000,
      expectedVersion: 0
    });
    await op(who, { type: 'accept_invite', id: `invite-${who.id}`, tokenHash: `hash-${who.id}` });
  }
  return { space, op };
}
type Bench = Awaited<ReturnType<typeof workbench>>;

const one = async <T extends object>(sql: string, params: unknown[]) => (await pool.query<T>(sql, params)).rows[0];
const mainHead = async (space: Bench['space']) =>
  (
    await one<{ head: string }>(
      "SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
      scoped(space)
    )
  ).head;
const branchHead = async (space: Bench['space'], taskId: string) =>
  (
    await one<{ head: string }>('SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3', [
      ...scoped(space),
      `tasks/${taskId}`
    ])
  ).head;
const prRow = (space: Bench['space'], prId: string) =>
  one<{
    status: string;
    revision: number;
    candidate_id: string;
    auto_merge_by: string | null;
    auto_merge_generation: number | null;
    auto_merge_source: string | null;
  }>(
    `SELECT status, revision, candidate_id, auto_merge_by, auto_merge_generation, auto_merge_source
     FROM admin_private.prs WHERE team_id = $1 AND app_id = $2 AND id = $3`,
    [...scoped(space), prId]
  );
const reviews = async (space: Bench['space'], prId: string) =>
  (
    await pool.query<{ reviewer_id: string; decision: string }>(
      'SELECT reviewer_id, decision FROM admin_private.reviews WHERE team_id = $1 AND app_id = $2 AND pr_id = $3 ORDER BY seq',
      [...scoped(space), prId]
    )
  ).rows;
const auditOf = async (space: Bench['space'], prId: string) =>
  (
    await pool.query<{ actor_id: string; action: string; details: Record<string, unknown> }>(
      'SELECT actor_id, action, details FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND pr_id = $3 ORDER BY seq',
      [...scoped(space), prId]
    )
  ).rows;
const lapsed = async (space: Bench['space'], prId: string) =>
  (
    await pool.query<{ user_id: string; details: Record<string, unknown> }>(
      `SELECT user_id, details FROM admin_private.notifications
       WHERE team_id = $1 AND app_id = $2 AND pr_id = $3 AND kind = 'auto-merge-lapsed' ORDER BY seq`,
      [...scoped(space), prId]
    )
  ).rows;

/** 以 PostgREST 的方式扮演登录用户，在只读事务里经投影 `admin_prs` 读一条变更请求的自动合并开启者。 */
async function projectedBy(who: Identity, space: Bench['space'], prId: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    const { rows } = await client.query<{ auto_merge_by: string | null }>(
      'SELECT auto_merge_by FROM public.admin_prs WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [...scoped(space), prId]
    );
    return rows[0]?.auto_merge_by;
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
/** 作者推送一个版本并送审，返回变更请求标识。 */
async function submitted(bench: Bench, author: Identity, title: string, changes?: ChangeSet[]) {
  const parent = await mainHead(bench.space);
  const taskId = randomUUID();
  await bench.op(author, { type: 'task', id: taskId, name: title, expectedHead: parent });
  await bench.op(author, {
    type: 'upload',
    register: null,
    taskId,
    expectedHead: parent,
    commits: [
      changes ?
        taskCommit({ id: randomUUID(), parent, authorId: author.id, message: title, changes })
      : version(author, parent, title)
    ]
  });
  const id = randomUUID();
  await bench.op(author, {
    type: 'submit',
    id,
    taskId,
    title,
    description: '',
    expectedSource: await branchHead(bench.space, taskId)
  });
  return { id, taskId };
}
/** 一个新增分类的版本。 */
const version = (author: Identity, parent: string, title: string) =>
  taskCommit({
    id: randomUUID(),
    parent,
    authorId: author.id,
    message: title,
    changes: diffAssets(
      {},
      { [randomUUID()]: { entity: 'AssetCategory', fields: { name: `${title}-${randomUUID()}` } } }
    )
  });
/** 对当前合并预览的批准；`merge` 为 true 时是批准并合并。 */
async function conclusion(bench: Bench, who: Identity, prId: string, merge = false) {
  const pr = await prRow(bench.space, prId);
  const candidate = await one<{ source: string; target: string }>(
    'SELECT source, target FROM admin_private.candidates WHERE team_id = $1 AND app_id = $2 AND id = $3',
    [...scoped(bench.space), pr.candidate_id]
  );
  const base = {
    prId,
    candidateId: pr.candidate_id,
    expectedSource: candidate.source,
    reason: '',
    expectedRevision: 0
  };
  return merge ?
      { type: 'approve_merge', ...base, expectedTarget: candidate.target }
    : { type: 'review', ...base, decision: 'approve' };
}
const approve = async (bench: Bench, reviewer: Identity, prId: string, expectedRevision = 0) =>
  bench.op(reviewer, { ...(await conclusion(bench, reviewer, prId)), expectedRevision });

async function refreshPreview(bench: Bench, actor: Identity, prId: string, resolutions: Resolution[] = []) {
  const previous = await prRow(bench.space, prId);
  await bench.op(actor, { type: 'candidate', prId, expectedRevision: previous.revision, resolutions });
  const current = await prRow(bench.space, prId);
  return one<{ id: string; approval_base_id: string | null }>(
    'SELECT id, approval_base_id FROM admin_private.candidates WHERE team_id = $1 AND app_id = $2 AND id = $3',
    [...scoped(bench.space), current.candidate_id]
  );
}

type Submitted = Awaited<ReturnType<typeof submitted>>;
async function mergePreview(bench: Bench, actor: Identity, change: Submitted, candidateId?: string) {
  return bench.op(actor, {
    type: 'merge',
    prId: change.id,
    candidateId: candidateId ?? (await prRow(bench.space, change.id)).candidate_id,
    expectedSource: await branchHead(bench.space, change.taskId),
    expectedTarget: await mainHead(bench.space)
  });
}

const rejection = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (failure: unknown) => failure
  );
  expect(error).toBeInstanceOf(CollaborationError);
  return error as CollaborationError;
};

beforeAll(async () => {
  const password = randomUUID();
  await run('docker', [
    'run',
    '--rm',
    '-d',
    '--name',
    container,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-p',
    '127.0.0.1::5432',
    'supabase/postgres:17.6.1.136'
  ]);
  started = true;
  const { stdout } = await run('docker', ['port', container, '5432']);
  const connection = {
    host: '127.0.0.1',
    port: Number(stdout.trim().split(':').at(-1)),
    password,
    database: 'postgres',
    connectionTimeoutMillis: 2000
  };
  pool = new pg.Pool({ ...connection, user: 'postgres', max: 6 });
  await vi.waitFor(
    async () => {
      await pool.query('SELECT 1');
    },
    { timeout: 45000, interval: 500 }
  );
  const superuser = new pg.Client({ ...connection, user: 'supabase_admin' });
  await superuser.connect();
  try {
    await installRealtime(superuser);
  } finally {
    await superuser.end();
  }
  repository = new CollaborationRepository(pool);
  await applyMigrations(pool);
}, 120_000);

afterAll(async () => {
  await pool?.end();
  if (started) await run('docker', ['rm', '-f', container]);
});

describe('批准并合并与通过后自动合并在 PostgreSQL 上（ADMIN-US-263 AC#5、AC#6）', () => {
  it('批准并合并：审核行、合并与两条同一操作标识的审计在一个事务里落地；必须处理的讨论未解决时整笔不写', async () => {
    const admin = person('am-admin');
    const author = person('am-author');
    const merger = person('am-merger');
    const reviewer = person('am-reviewer');
    const bench = await workbench(admin, [
      [author, rolePresets.editor],
      [merger, rolePresets.merger],
      [reviewer, rolePresets.reviewer]
    ]);
    const first = await submitted(bench, author, 'first');
    const before = await mainHead(bench.space);
    const result = await bench.op(merger, await conclusion(bench, merger, first.id, true));
    expect(result).toMatchObject({ mergedBy: merger.id, trigger: 'approve_merge' });
    expect((await prRow(bench.space, first.id)).status).toBe('merged');
    expect(await mainHead(bench.space)).not.toBe(before);
    expect(await reviews(bench.space, first.id)).toEqual([{ reviewer_id: merger.id, decision: 'approve' }]);
    const events = (await auditOf(bench.space, first.id)).slice(-2);
    expect(events.map(event => [event.action, event.actor_id])).toEqual([
      ['review', merger.id],
      ['merge', merger.id]
    ]);
    expect(events[0].details['operationId']).toBe(events[1].details['operationId']);

    const second = await submitted(bench, author, 'second');
    await bench.op(reviewer, {
      type: 'thread',
      id: randomUUID(),
      prId: second.id,
      candidateId: null,
      recordId: null,
      field: null,
      body: 'check',
      required: true,
      mentions: []
    });
    const head = await mainHead(bench.space);
    const refused = await rejection(bench.op(merger, await conclusion(bench, merger, second.id, true)));
    expect(refused.code).toBe('thread');
    expect(await reviews(bench.space, second.id)).toEqual([]);
    expect(await mainHead(bench.space)).toBe(head);
    expect((await prRow(bench.space, second.id)).status).toBe('review');
  });

  it('自动合并：三列经投影可读；批准到位以开启者的身份合并；开启者被降权后只记批准、清掉三列并通知开启者与作者；推送新版本时清掉并登记在推送的审计上', async () => {
    const admin = person('auto-admin');
    const author = person('auto-author');
    const merger = person('auto-merger');
    const reviewer = person('auto-reviewer');
    const bench = await workbench(admin, [
      [author, rolePresets.editor],
      [merger, rolePresets.merger],
      [reviewer, rolePresets.reviewer]
    ]);
    const enable = async (prId: string) =>
      bench.op(merger, {
        type: 'auto_merge',
        prId,
        enabled: true,
        expectedRevision: (await prRow(bench.space, prId)).revision
      });

    const first = await submitted(bench, author, 'auto-first');
    await enable(first.id);
    expect(await prRow(bench.space, first.id)).toMatchObject({
      auto_merge_by: merger.id,
      auto_merge_generation: 1,
      auto_merge_source: await branchHead(bench.space, first.taskId)
    });
    // 作者（只读投影的读者，不持有合并权）经投影读得到开启者
    expect(await projectedBy(author, bench.space, first.id)).toBe(merger.id);
    const merged = await bench.op(reviewer, await conclusion(bench, reviewer, first.id));
    expect(merged['autoMerged']).toMatchObject({ mergedBy: merger.id });
    expect(await prRow(bench.space, first.id)).toMatchObject({ status: 'merged', auto_merge_by: null });
    const commit = await one<{ author_id: string }>(
      'SELECT author_id FROM admin_private.commits WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [...scoped(bench.space), await mainHead(bench.space)]
    );
    expect(commit.author_id).toBe(merger.id);
    expect((await auditOf(bench.space, first.id)).slice(-2).map(event => [event.action, event.actor_id])).toEqual([
      ['review', reviewer.id],
      ['merge', reviewer.id]
    ]);

    const second = await submitted(bench, author, 'auto-second');
    await enable(second.id);
    await bench.op(admin, {
      type: 'member',
      userId: merger.id,
      permissions: [...rolePresets.editor],
      active: true,
      expectedGeneration: 1
    });
    const head = await mainHead(bench.space);
    const kept = await bench.op(reviewer, await conclusion(bench, reviewer, second.id));
    expect(kept['autoMergeLapsed']).toMatchObject({ by: merger.id, reason: 'permission' });
    expect(await mainHead(bench.space)).toBe(head);
    expect(await prRow(bench.space, second.id)).toMatchObject({
      status: 'review',
      auto_merge_by: null,
      auto_merge_source: null
    });
    expect(await reviews(bench.space, second.id)).toEqual([{ reviewer_id: reviewer.id, decision: 'approve' }]);
    expect((await lapsed(bench.space, second.id)).map(notice => notice.user_id).sort()).toEqual(
      [merger.id, author.id].sort()
    );

    await bench.op(admin, {
      type: 'member',
      userId: merger.id,
      permissions: [...rolePresets.merger],
      active: true,
      expectedGeneration: 2
    });
    const third = await submitted(bench, author, 'auto-third');
    await enable(third.id);
    const source = await branchHead(bench.space, third.taskId);
    await bench.op(author, {
      type: 'upload',
      register: null,
      taskId: third.taskId,
      expectedHead: source,
      commits: [version(author, source, 'auto-third-again')]
    });
    expect((await prRow(bench.space, third.id)).auto_merge_by).toBeNull();
    const pushed = (await auditOf(bench.space, third.id)).at(-1)!;
    expect(pushed.action).toBe('upload');
    expect((pushed.details['details'] as Record<string, unknown>)['result']).toMatchObject({
      autoMergeCleared: { prId: third.id, by: merger.id, reason: 'source-updated' }
    });
    expect((await lapsed(bench.space, third.id)).map(notice => notice.user_id)).toEqual([merger.id]);
  });

  it('并发：批准并合并与撤销合并权、批准触发的自动合并与推送新版本，按提交先后裁决，结果与某一种先后一致', async () => {
    const admin = person('race-admin');
    const author = person('race-author');
    const merger = person('race-merger');
    const reviewer = person('race-reviewer');
    const bench = await workbench(admin, [
      [author, rolePresets.editor],
      [merger, rolePresets.merger],
      [reviewer, rolePresets.reviewer]
    ]);
    // 批准并合并 × 撤权：要么合并成功（批准在先），要么以无权限拒绝且审核行不写（撤权在先）
    const first = await submitted(bench, author, 'race-first');
    const approveMerge = await conclusion(bench, merger, first.id, true);
    const [merged, revoked] = await Promise.allSettled([
      bench.op(merger, approveMerge),
      bench.op(admin, {
        type: 'member',
        userId: merger.id,
        permissions: [...rolePresets.reviewer],
        active: true,
        expectedGeneration: 1
      })
    ]);
    expect(revoked.status).toBe('fulfilled');
    const status = (await prRow(bench.space, first.id)).status;
    if (merged.status === 'fulfilled') expect(status).toBe('merged');
    else {
      expect(merged.reason).toMatchObject({ code: 'forbidden' });
      expect(status).toBe('review');
      expect(await reviews(bench.space, first.id)).toEqual([]);
    }

    // 自动合并 × 推送：要么合并的是开启时的来源（批准在先，推送随后因分支已合并被拒），要么推送在先、标记清掉、批准只记下不合并
    await bench.op(admin, {
      type: 'member',
      userId: merger.id,
      permissions: [...rolePresets.merger],
      active: true,
      expectedGeneration: 2
    });
    const second = await submitted(bench, author, 'race-second');
    await bench.op(merger, {
      type: 'auto_merge',
      prId: second.id,
      enabled: true,
      expectedRevision: (await prRow(bench.space, second.id)).revision
    });
    const source = await branchHead(bench.space, second.taskId);
    const approval = await conclusion(bench, reviewer, second.id);
    const [approved, uploaded] = await Promise.allSettled([
      bench.op(reviewer, approval),
      bench.op(author, {
        type: 'upload',
        register: null,
        taskId: second.taskId,
        expectedHead: source,
        commits: [version(author, source, 'race-second-again')]
      })
    ]);
    const row = await prRow(bench.space, second.id);
    expect(row.auto_merge_by).toBeNull();
    if (row.status === 'merged') {
      expect(approved.status).toBe('fulfilled');
      expect(uploaded.status).toBe('rejected');
      expect(await branchHead(bench.space, second.taskId)).toBe(source);
    } else {
      expect(uploaded.status).toBe('fulfilled');
      expect(row.status).toBe('review');
    }
  });
});

describe('主干干净前进保留批准的持久化（ADMIN-US-264）', () => {
  it('默认关闭、切换开关使已有批准失效且产生审计和通知（ADMIN-US-264 AC#1）', async () => {
    const admin = person('admin');
    const author = person('editor');
    const reviewer = person('reviewer');
    const bench = await workbench(admin, [
      [author, rolePresets.editor],
      [reviewer, rolePresets.reviewer]
    ]);
    const stages = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
    const currentPolicy = () =>
      one<{ version: number; keep_approvals: boolean }>(
        `SELECT version, keep_approvals FROM admin_private.policies WHERE team_id = $1 AND app_id = $2
       ORDER BY version DESC LIMIT 1`,
        scoped(bench.space)
      );
    expect(await currentPolicy()).toEqual({ version: 1, keep_approvals: false });
    const change = await submitted(bench, author, '待合并的改动');
    const approve = async (prId: string, expectedRevision = 0) =>
      bench.op(reviewer, { ...(await conclusion(bench, reviewer, prId)), expectedRevision });
    const merge = async ({ id, taskId }: { id: string; taskId: string }) =>
      bench.op(admin, {
        type: 'merge',
        prId: id,
        candidateId: (await prRow(bench.space, id)).candidate_id,
        expectedSource: await branchHead(bench.space, taskId),
        expectedTarget: await mainHead(bench.space)
      });
    const refresh = async () =>
      bench.op(admin, {
        type: 'candidate',
        prId: change.id,
        expectedRevision: (await prRow(bench.space, change.id)).revision,
        resolutions: []
      });
    const advanceMain = async (title: string) => {
      const other = await submitted(bench, author, title);
      await approve(other.id);
      await merge(other);
      await refresh();
    };
    await approve(change.id);
    await advanceMain('默认关闭时的无关改动');
    expect((await rejection(merge(change))).code).toBe('approval');
    await approve(change.id, 1);

    await bench.op(admin, { type: 'policy', stages, keepApprovals: true, expectedVersion: 1 });
    expect(await currentPolicy()).toEqual({ version: 2, keep_approvals: true });
    await refresh();
    expect((await rejection(merge(change))).code).toBe('approval');
    await approve(change.id, 2);
    await bench.op(admin, { type: 'policy', stages, keepApprovals: false, expectedVersion: 2 });
    expect(await currentPolicy()).toEqual({ version: 3, keep_approvals: false });
    await refresh();
    await approve(change.id, 3);
    await advanceMain('关闭后的无关改动');
    const head = await mainHead(bench.space);
    expect((await rejection(merge(change))).code).toBe('approval');
    expect(await mainHead(bench.space)).toBe(head);

    const policyAudit = await pool.query(
      `SELECT actor_id, details FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND action = 'policy'
       ORDER BY seq`,
      scoped(bench.space)
    );
    expect(policyAudit.rows).toMatchObject(
      [true, false].map(keepApprovals => ({
        actor_id: admin.id,
        details: { details: { result: { previousKeepApprovals: !keepApprovals, keepApprovals } } }
      }))
    );
    const notices = await pool.query<{ user_id: string; details: { policyVersion: number; keepApprovals: boolean } }>(
      `SELECT user_id, details FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2 AND kind = 'protection'
       ORDER BY seq`,
      scoped(bench.space)
    );
    expect(notices.rows).toHaveLength(4);
    for (const user of [author, reviewer]) {
      expect(notices.rows.filter(item => item.user_id === user.id)).toMatchObject([
        { details: { policyVersion: 2, keepApprovals: true } },
        { details: { policyVersion: 3, keepApprovals: false } }
      ]);
    }
  });

  it('保留最初的批准，主干两次前进后经合并事务检查并记录预览来源', async () => {
    const admin = person('admin');
    const author = person('editor');
    const reviewer = person('reviewer');
    const merger = person('merger');
    const bench = await workbench(admin, [
      [author, rolePresets.editor],
      [reviewer, rolePresets.reviewer],
      [merger, rolePresets.merger]
    ]);
    const initial = await one<{ keep_approvals: boolean }>(
      'SELECT keep_approvals FROM admin_private.policies WHERE team_id = $1 AND app_id = $2 AND version = 1',
      scoped(bench.space)
    );
    expect(initial.keep_approvals).toBe(false);
    const stages = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
    for (const user of [author, merger]) {
      expect(
        (
          await rejection(
            bench.op(user, {
              type: 'policy',
              stages,
              keepApprovals: true,
              expectedVersion: 1
            })
          )
        ).code
      ).toBe('forbidden');
    }
    const revisions = await pool.query(
      'SELECT version FROM admin_private.policies WHERE team_id = $1 AND app_id = $2 ORDER BY version',
      scoped(bench.space)
    );
    expect(revisions.rows).toEqual([{ version: 1 }]);
    expect(
      (await rejection(bench.op(admin, { type: 'policy', stages: [], keepApprovals: true, expectedVersion: 1 }))).code
    ).toBe('invalid');
    await bench.op(admin, { type: 'policy', stages, keepApprovals: true, expectedVersion: 1 });

    const change = await submitted(bench, author, '被批准的改动');
    const original = await prRow(bench.space, change.id);
    await bench.op(reviewer, await conclusion(bench, reviewer, change.id));
    const merge = async (prId: string, taskId: string, candidateId: string) => {
      const { source, target } = await one<{ source: string; target: string }>(
        'SELECT source, target FROM admin_private.candidates WHERE team_id = $1 AND app_id = $2 AND id = $3',
        [...scoped(bench.space), candidateId]
      );
      expect(await branchHead(bench.space, taskId)).toBe(source);
      return bench.op(admin, { type: 'merge', prId, candidateId, expectedSource: source, expectedTarget: target });
    };
    for (const title of ['无关改动甲', '无关改动乙']) {
      const unrelated = await submitted(bench, author, title);
      await bench.op(reviewer, await conclusion(bench, reviewer, unrelated.id));
      await merge(unrelated.id, unrelated.taskId, (await prRow(bench.space, unrelated.id)).candidate_id);
      const previous = await prRow(bench.space, change.id);
      expect((await rejection(merge(change.id, change.taskId, previous.candidate_id))).code).toBe('stale');
      await bench.op(admin, {
        type: 'candidate',
        prId: change.id,
        expectedRevision: previous.revision,
        resolutions: []
      });
      const current = await prRow(bench.space, change.id);
      expect(
        (
          await one<{ approval_base_id: string }>(
            'SELECT approval_base_id FROM admin_private.candidates WHERE team_id = $1 AND app_id = $2 AND id = $3',
            [...scoped(bench.space), current.candidate_id]
          )
        ).approval_base_id
      ).toBe(original.candidate_id);
    }
    const current = await prRow(bench.space, change.id);
    await merge(change.id, change.taskId, current.candidate_id);
    expect(await reviews(bench.space, change.id)).toHaveLength(1);
    expect((await auditOf(bench.space, change.id)).at(-1)).toMatchObject({
      action: 'merge',
      details: {
        details: {
          result: {
            approvalPreviews: [{ originalCandidateId: original.candidate_id, mergedCandidateId: current.candidate_id }]
          }
        }
      }
    });
    expect(() =>
      parseCommand({
        type: 'candidate',
        prId: change.id,
        expectedRevision: 0,
        resolutions: [],
        operationId: 'fake-base',
        approvalBaseId: original.candidate_id
      })
    ).toThrow();
    expect(() =>
      parseCommand({
        type: 'review',
        prId: change.id,
        candidateId: current.candidate_id,
        expectedSource: original.candidate_id,
        decision: 'approve',
        reason: '',
        expectedRevision: 0,
        operationId: 'review-with-base',
        approvalBaseId: original.candidate_id
      })
    ).toThrow();
  });
});

it('沿用的批准不能跳过授权代次、必须处理讨论与退回修改（ADMIN-US-264 AC#4）', async () => {
  const admin = person('admin');
  const author = person('author');
  const reviewer = person('reviewer');
  const blocker = person('blocker');
  const bench = await workbench(admin, [
    [author, rolePresets.editor],
    [reviewer, rolePresets.reviewer],
    [blocker, rolePresets.reviewer]
  ]);
  const stages = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
  await bench.op(admin, { type: 'policy', stages, keepApprovals: true, expectedVersion: 1 });
  const change = await submitted(bench, author, '这条分支的改动');
  await bench.op(reviewer, await conclusion(bench, reviewer, change.id));
  const first = (await prRow(bench.space, change.id)).candidate_id;
  const unrelated = await submitted(bench, author, '无关记录的改动');
  await bench.op(reviewer, await conclusion(bench, reviewer, unrelated.id));
  const other = await prRow(bench.space, unrelated.id);
  await bench.op(admin, {
    type: 'merge',
    prId: unrelated.id,
    candidateId: other.candidate_id,
    expectedSource: await branchHead(bench.space, unrelated.taskId),
    expectedTarget: await mainHead(bench.space)
  });
  const stale = await prRow(bench.space, change.id);
  await bench.op(admin, { type: 'candidate', prId: change.id, expectedRevision: stale.revision, resolutions: [] });
  const candidateId = (await prRow(bench.space, change.id)).candidate_id;
  expect(
    (
      await one<{ approval_base_id: string }>(
        'SELECT approval_base_id FROM admin_private.candidates WHERE team_id = $1 AND app_id = $2 AND id = $3',
        [...scoped(bench.space), candidateId]
      )
    ).approval_base_id
  ).toBe(first);
  const head = await mainHead(bench.space);
  const merge = {
    type: 'merge',
    prId: change.id,
    candidateId,
    expectedSource: await branchHead(bench.space, change.taskId),
    expectedTarget: head
  };
  const generation = async () =>
    (
      await one<{ generation: number }>(
        'SELECT generation FROM admin_private.memberships WHERE team_id = $1 AND app_id = $2 AND user_id = $3',
        [...scoped(bench.space), reviewer.id]
      )
    ).generation;
  await bench.op(admin, {
    type: 'member',
    userId: reviewer.id,
    permissions: ['read'],
    active: true,
    expectedGeneration: await generation()
  });
  expect((await rejection(bench.op(admin, merge))).code).toBe('approval');
  await bench.op(admin, {
    type: 'member',
    userId: reviewer.id,
    permissions: rolePresets.reviewer,
    active: true,
    expectedGeneration: await generation()
  });
  expect((await rejection(bench.op(admin, merge))).code).toBe('approval');
  await bench.op(reviewer, { ...(await conclusion(bench, reviewer, change.id)), expectedRevision: 1 });

  await bench.op(blocker, {
    ...(await conclusion(bench, blocker, change.id)),
    decision: 'request_changes',
    reason: '还需要修改'
  });
  expect((await rejection(bench.op(admin, merge))).code).toBe('review');
  await bench.op(blocker, { ...(await conclusion(bench, blocker, change.id)), expectedRevision: 1 });
  const threadId = randomUUID();
  await bench.op(blocker, {
    type: 'thread',
    id: threadId,
    prId: change.id,
    candidateId,
    recordId: null,
    field: null,
    body: '需要先确认',
    required: true,
    mentions: []
  });
  expect((await rejection(bench.op(admin, merge))).code).toBe('thread');
  expect(await mainHead(bench.space)).toBe(head);
});

it('同字段改动、冲突选择变化和策略修订要求重新批准（ADMIN-US-264 AC#3）', async () => {
  const admin = person('admin');
  const author = person('author');
  const reviewer = person('reviewer');
  const bench = await workbench(admin, [
    [author, rolePresets.editor],
    [reviewer, rolePresets.reviewer]
  ]);
  const stages = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
  await bench.op(admin, { type: 'policy', stages, keepApprovals: true, expectedVersion: 1 });
  const id = randomUUID();
  const row = (name: string) => ({ [id]: { entity: 'AssetCategory', fields: { name } } });
  const apply = async (prId: string, taskId: string) => {
    const { candidate_id: candidateId } = await prRow(bench.space, prId);
    return bench.op(admin, {
      type: 'merge',
      prId,
      candidateId,
      expectedSource: await branchHead(bench.space, taskId),
      expectedTarget: await mainHead(bench.space)
    });
  };
  const approve = (prId: string, expectedRevision = 0) =>
    conclusion(bench, reviewer, prId).then(command => bench.op(reviewer, { ...command, expectedRevision }));
  const seed = await submitted(bench, author, '初始数据', diffAssets({}, row('初始值')));
  await approve(seed.id);
  await apply(seed.id, seed.taskId);
  const pending = await submitted(bench, author, '批准为 120', diffAssets(row('初始值'), row('120')));
  await approve(pending.id);
  const other = await submitted(bench, author, '主干改为 100', diffAssets(row('初始值'), row('100')));
  await approve(other.id);
  await apply(other.id, other.taskId);
  const target = await mainHead(bench.space);
  expect((await rejection(apply(pending.id, pending.taskId))).code).toBe('stale');
  const refresh = async (resolutions: Array<{ key: string; choice: string; value?: string }>) => {
    const previous = await prRow(bench.space, pending.id);
    await bench.op(admin, { type: 'candidate', prId: pending.id, expectedRevision: previous.revision, resolutions });
    const current = await prRow(bench.space, pending.id);
    return one<{ id: string; approval_base_id: string | null }>(
      'SELECT id, approval_base_id FROM admin_private.candidates WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [...scoped(bench.space), current.candidate_id]
    );
  };
  expect((await refresh([{ key: `${id}/name`, choice: 'source' }])).approval_base_id).toBeNull();
  expect((await rejection(apply(pending.id, pending.taskId))).code).toBe('approval');
  await approve(pending.id, 1);
  expect((await refresh([{ key: `${id}/name`, choice: 'custom', value: '999' }])).approval_base_id).toBeNull();
  expect((await rejection(apply(pending.id, pending.taskId))).code).toBe('approval');
  await approve(pending.id, 2);
  await bench.op(admin, { type: 'policy', stages: [{ ...stages[0], name: '新审核阶段' }], expectedVersion: 2 });
  expect((await refresh([{ key: `${id}/name`, choice: 'custom', value: '999' }])).approval_base_id).toBeNull();
  expect((await rejection(apply(pending.id, pending.taskId))).code).toBe('approval');
  expect(await mainHead(bench.space)).toBe(target);
  expect(await reviews(bench.space, pending.id)).toHaveLength(3);
});

const requiredStage = { id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] };
const changeCategory = (name: string) =>
  diffAssets({}, { [randomUUID()]: { entity: 'AssetCategory', fields: { name } } });

it.each(['来源前进', '接替分支', '主干已有相同改动'])('%s 会清除批准基准（ADMIN-US-264 AC#3）', async scenario => {
  const admin = person('admin');
  const author = person('editor');
  const reviewer = person('reviewer');
  const bench = await workbench(admin, [
    [author, rolePresets.editor],
    [reviewer, rolePresets.reviewer]
  ]);
  await bench.op(admin, { type: 'policy', stages: [requiredStage], keepApprovals: true, expectedVersion: 1 });
  const common = changeCategory('待审记录');
  const changes = scenario === '主干已有相同改动' ? [...common, ...changeCategory('另一条待审记录')] : common;
  const pending = await submitted(bench, author, '待审核', changes);
  await approve(bench, reviewer, pending.id);
  const original = await prRow(bench.space, pending.id);
  const other = await submitted(bench, author, '主干前进', scenario === '主干已有相同改动' ? common : undefined);
  await approve(bench, reviewer, other.id);
  await mergePreview(bench, admin, other);
  const main = await mainHead(bench.space);
  let current = pending;
  if (scenario === '来源前进') {
    const head = await branchHead(bench.space, pending.taskId);
    await bench.op(author, {
      type: 'upload',
      taskId: pending.taskId,
      register: null,
      expectedHead: head,
      commits: [version(author, head, '分支又修改一条记录')]
    });
  }
  if (scenario === '接替分支') {
    current = { ...pending, taskId: randomUUID() };
    await bench.op(author, {
      type: 'succeed',
      id: current.taskId,
      taskId: pending.taskId,
      base: main,
      expectedHead: await branchHead(bench.space, pending.taskId),
      commits: [taskCommit({ id: randomUUID(), parent: main, authorId: author.id, message: '接替后的修改', changes })]
    });
  }
  expect((await rejection(mergePreview(bench, admin, current, original.candidate_id))).code).toBe('stale');
  const refreshed = await refreshPreview(bench, admin, pending.id);
  expect(refreshed.approval_base_id).toBeNull();
  expect((await rejection(mergePreview(bench, admin, current))).code).toBe('approval');
  expect(await mainHead(bench.space)).toBe(main);
  await approve(bench, reviewer, pending.id, 1);
  await mergePreview(bench, admin, current);
  expect((await prRow(bench.space, current.id)).status).toBe('merged');
});

it('分支移交给审核者后，已沿用的批准失效（ADMIN-US-264 AC#4）', async () => {
  const admin = person('admin');
  const author = person('editor');
  const reviewer = person('reviewer');
  const bench = await workbench(admin, [
    [author, rolePresets.editor],
    [reviewer, rolePresets.merger]
  ]);
  await bench.op(admin, { type: 'policy', stages: [requiredStage], keepApprovals: true, expectedVersion: 1 });
  const pending = await submitted(bench, author, '将移交的分支');
  await approve(bench, reviewer, pending.id);
  const original = await prRow(bench.space, pending.id);
  const other = await submitted(bench, author, '主干推进');
  await approve(bench, reviewer, other.id);
  await mergePreview(bench, admin, other);
  expect((await refreshPreview(bench, admin, pending.id)).approval_base_id).toBe(original.candidate_id);
  await bench.op(author, { type: 'transfer_task', taskId: pending.taskId, toId: reviewer.id, expectedRevision: 0 });
  await bench.op(reviewer, { type: 'answer_transfer', taskId: pending.taskId, accept: true, expectedRevision: 1 });
  const main = await mainHead(bench.space);
  expect((await rejection(mergePreview(bench, admin, pending))).code).toBe('approval');
  expect(await mainHead(bench.space)).toBe(main);
});

it('主干改动讨论所指的字段后，批准沿用且必须重新处理讨论（ADMIN-US-264 AC#4）', async () => {
  const admin = person('admin');
  const author = person('editor');
  const reviewer = person('reviewer');
  const bench = await workbench(admin, [
    [author, rolePresets.editor],
    [reviewer, rolePresets.reviewer]
  ]);
  await bench.op(admin, { type: 'policy', stages: [requiredStage], keepApprovals: true, expectedVersion: 1 });
  const recordId = randomUUID();
  const category = (name: string) => ({ [recordId]: { entity: 'AssetCategory', fields: { name } } });
  const seed = await submitted(bench, author, '建立待讨论记录', diffAssets({}, category('原名称')));
  await approve(bench, reviewer, seed.id);
  await mergePreview(bench, admin, seed);
  const pending = await submitted(bench, author, '待审的独立修改');
  const original = await prRow(bench.space, pending.id);
  await approve(bench, reviewer, pending.id);
  const threadId = randomUUID();
  await bench.op(reviewer, {
    type: 'thread',
    id: threadId,
    prId: pending.id,
    candidateId: original.candidate_id,
    recordId,
    field: 'name',
    body: '确认工作台上的名称',
    required: true,
    mentions: []
  });
  await bench.op(reviewer, { type: 'resolve_thread', threadId, resolved: true, expectedRevision: 0 });
  const other = await submitted(
    bench,
    author,
    '重命名讨论中的记录',
    diffAssets(category('原名称'), category('新名称'))
  );
  await approve(bench, reviewer, other.id);
  await mergePreview(bench, admin, other);

  expect((await refreshPreview(bench, admin, pending.id)).approval_base_id).toBe(original.candidate_id);
  const thread = await one<{ resolved: boolean; revision: number }>(
    'SELECT resolved, revision FROM admin_private.threads WHERE team_id = $1 AND app_id = $2 AND id = $3',
    [...scoped(bench.space), threadId]
  );
  expect(thread).toEqual({ resolved: false, revision: 2 });
  expect((await rejection(mergePreview(bench, admin, pending))).code).toBe('thread');
  await bench.op(reviewer, { type: 'resolve_thread', threadId, resolved: true, expectedRevision: thread.revision });
  await mergePreview(bench, admin, pending);
  expect(await reviews(bench.space, pending.id)).toHaveLength(1);
});

it('无冲突时沿用第一阶段批准，同字段冲突后两阶段都须重审（ADMIN-US-264 AC#5）', async () => {
  const admin = person('admin');
  const author = person('editor');
  const reviewer = person('first-reviewer');
  const finalReviewer = person('second-reviewer');
  const bench = await workbench(admin, [
    [author, rolePresets.editor],
    [reviewer, rolePresets.reviewer],
    [finalReviewer, rolePresets.reviewer]
  ]);
  const stages = [
    { ...requiredStage, reviewers: [reviewer.id] },
    { id: 'final', name: '复核', minimum: 1, reviewers: [finalReviewer.id], after: [requiredStage.id] }
  ];
  await bench.op(admin, { type: 'policy', stages, keepApprovals: true, expectedVersion: 1 });
  const recordId = randomUUID();
  const category = (name: string) => ({ [recordId]: { entity: 'AssetCategory', fields: { name } } });
  const consent = async (title: string, changes?: ChangeSet[]) => {
    const request = await submitted(bench, author, title, changes);
    await approve(bench, reviewer, request.id);
    await approve(bench, finalReviewer, request.id);
    await mergePreview(bench, admin, request);
  };
  await consent('建立记录', diffAssets({}, category('最初名称')));
  const pending = await submitted(
    bench,
    author,
    '分支修改名称',
    diffAssets(category('最初名称'), category('分支名称'))
  );
  const original = await prRow(bench.space, pending.id);
  await consent('主干上的第一次无关修改');
  expect((await refreshPreview(bench, admin, pending.id)).approval_base_id).toBe(original.candidate_id);
  await approve(bench, reviewer, pending.id);
  await consent('主干上的第二次无关修改');
  expect((await refreshPreview(bench, admin, pending.id)).approval_base_id).toBe(original.candidate_id);
  expect((await rejection(mergePreview(bench, admin, pending))).code).toBe('approval');
  await approve(bench, finalReviewer, pending.id);

  await consent('主干修改同一个字段', diffAssets(category('最初名称'), category('主干名称')));
  const refreshed = await refreshPreview(bench, admin, pending.id, [{ key: `${recordId}/name`, choice: 'source' }]);
  expect(refreshed.approval_base_id).toBeNull();
  expect((await rejection(approve(bench, finalReviewer, pending.id, 1))).code).toBe('stage');
  await approve(bench, reviewer, pending.id, 1);
  expect((await rejection(mergePreview(bench, admin, pending))).code).toBe('approval');
  await approve(bench, finalReviewer, pending.id, 1);
  await mergePreview(bench, admin, pending);
});

it('关闭保留批准与合并并发时按治理锁顺序裁决（ADMIN-US-264 AC#8）', async () => {
  const admin = person('admin');
  const author = person('editor');
  const reviewer = person('reviewer');
  const bench = await workbench(admin, [
    [author, rolePresets.editor],
    [reviewer, rolePresets.reviewer]
  ]);
  await bench.op(admin, { type: 'policy', stages: [requiredStage], keepApprovals: true, expectedVersion: 1 });
  const pending = await submitted(bench, author, '待审修改');
  const original = await prRow(bench.space, pending.id);
  await approve(bench, reviewer, pending.id);
  const other = await submitted(bench, author, '主干推进');
  await approve(bench, reviewer, other.id);
  await mergePreview(bench, admin, other);
  expect((await refreshPreview(bench, admin, pending.id)).approval_base_id).toBe(original.candidate_id);
  const head = await mainHead(bench.space);
  const source = await branchHead(bench.space, pending.taskId);
  const candidateId = (await prRow(bench.space, pending.id)).candidate_id;
  const [change, merge] = await Promise.allSettled([
    bench.op(admin, { type: 'policy', stages: [requiredStage], keepApprovals: false, expectedVersion: 2 }),
    bench.op(admin, { type: 'merge', prId: pending.id, candidateId, expectedSource: source, expectedTarget: head })
  ]);
  expect(change.status).toBe('fulfilled');
  if (merge.status === 'rejected') {
    expect(merge.reason).toMatchObject({ code: 'stale' });
    expect(await mainHead(bench.space)).toBe(head);
    expect((await prRow(bench.space, pending.id)).status).toBe('review');
    return;
  }
  const audit = await pool.query<{ action: string }>(
    `SELECT action FROM public.admin_audit WHERE team_id = $1 AND app_id = $2
     AND (action = 'policy' OR (action = 'merge' AND pr_id = $3)) ORDER BY seq`,
    [...scoped(bench.space), pending.id]
  );
  expect(audit.rows.map(row => row.action)).toEqual(['policy', 'merge', 'policy']);
  expect((await prRow(bench.space, pending.id)).status).toBe('merged');
});

it('主干引入唯一约束冲突后，已沿用的批准无法跳过最终检查（ADMIN-US-264 AC#4）', async () => {
  const admin = person('admin');
  const author = person('editor');
  const reviewer = person('reviewer');
  const bench = await workbench(admin, [
    [author, rolePresets.editor],
    [reviewer, rolePresets.reviewer]
  ]);
  await bench.op(admin, { type: 'policy', stages: [requiredStage], keepApprovals: true, expectedVersion: 1 });
  const name = '唯一的分类名';
  const pending = await submitted(bench, author, '待审新增分类', changeCategory(name));
  await approve(bench, reviewer, pending.id);
  const original = await prRow(bench.space, pending.id);
  const unrelated = await submitted(bench, author, '无关变动');
  await approve(bench, reviewer, unrelated.id);
  await mergePreview(bench, admin, unrelated);
  expect((await refreshPreview(bench, admin, pending.id)).approval_base_id).toBe(original.candidate_id);

  const duplicate = await submitted(bench, author, '分支外新增同名分类', changeCategory(name));
  await approve(bench, reviewer, duplicate.id);
  await mergePreview(bench, admin, duplicate);
  const head = await mainHead(bench.space);
  const refreshed = await refreshPreview(bench, admin, pending.id);
  expect(refreshed.approval_base_id).toBeNull();
  expect((await rejection(mergePreview(bench, admin, pending))).code).toBe('checks');
  expect(await mainHead(bench.space)).toBe(head);
});
