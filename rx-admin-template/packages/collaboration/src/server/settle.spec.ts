/**
 * 改变状态的命令执行之后的收尾里与执行者无关的部分（ADMIN-US-290 阶段 E2，构建计划 X4）：审核结论、合并与订阅者的通知、用量越线、按白名单
 * 写的审计。引擎与平台扩展的 `afterCommand` 用同一份；回执与修订号不在这里（`engine.ts` 的 `settle()`）。
 */
import { describe, expect, it } from 'vitest';
import type { Command, Environment, Identity, Workspace } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { bootstrap } from './engine.js';
import { settleAudit, settleNotices, type Settlement } from './settle.js';

const who = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = who('admin');
const quota = { versions: 10, storage: 1_000, share: 50, historyHint: 1000 };

/** 一个分支、一条审核中的变更请求与它的当前预览：作者是管理员，`jia` 能审能合，`yi` 只读、已订阅。 */
function seeded() {
  let serial = 0;
  const env: Environment = { now: 1000, id: () => `generated-${++serial}` };
  const { state } = bootstrap(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env
  );
  for (const [id, permissions] of [
    ['jia', rolePresets.merger],
    ['yi', ['read']]
  ] as const)
    state.members[id] = { ...who(id), permissions: [...permissions], generation: 1, active: true };
  state.tasks['t1'] = {
    id: 't1',
    name: '改价',
    ownerId: 'admin',
    base: state.root,
    head: 'c1',
    originTaskId: null,
    succeededFrom: null,
    originBase: null,
    archivedAt: null,
    deletedAt: null,
    stateRevision: 0,
    stateChangedAt: null,
    stateChangedBy: null,
    pastOwners: ['admin'],
    versionAuthors: ['admin'],
    transfer: null
  };
  state.candidates['k1'] = {
    id: 'k1',
    prId: 'p1',
    base: state.root,
    source: 'c1',
    target: state.head,
    schemaVersion: state.schemaVersion,
    policyVersion: state.policy.version,
    resolutions: [],
    conflicts: [],
    checks: [],
    actorId: 'admin',
    at: 900,
    overrides: [],
    changes: []
  };
  state.prs['p1'] = {
    id: 'p1',
    taskId: 't1',
    authorId: 'admin',
    title: '六月调价',
    description: '',
    target: 'shared',
    status: 'review',
    revision: 1,
    candidateId: 'k1',
    subscribers: ['admin', 'yi'],
    autoMerge: null
  };
  state.audit = [];
  return { state, env };
}
/** 收尾的输入：命令没有另写通知、用量没有变化。 */
const settlement = (
  { state, env }: ReturnType<typeof seeded>,
  user: Identity,
  command: Command,
  result: Record<string, unknown>
): Settlement => ({
  next: state,
  written: state.notifications.length,
  usage: { ...state.usage },
  user,
  command,
  result,
  env,
  quota
});
const notices = (state: Workspace) => state.notifications.map(({ userId, kind, details }) => [userId, kind, details]);
const review = (decision: 'approve' | 'request_changes'): Command => ({
  type: 'review',
  operationId: 'op',
  prId: 'p1',
  candidateId: 'k1',
  expectedSource: 'c1',
  decision,
  reason: '',
  expectedRevision: 0
});
const merged = { prId: 'p1', candidateId: 'k1', commitId: 'm1', mergedBy: 'jia' };

describe('收尾的通知（ADMIN-US-290 E2，X4）', () => {
  it('审核结论：审核者加进订阅者；作者收「被退回修改」，不再收通用通知，其余订阅者收通用通知，操作者本人不收', () => {
    const seed = seeded();
    settleNotices(settlement(seed, who('jia'), review('request_changes'), { reviewId: 'r1' }));
    expect(seed.state.prs['p1'].subscribers).toEqual(['admin', 'yi', 'jia']);
    expect(notices(seed.state)).toEqual([
      ['admin', 'returned', { actorId: 'jia' }],
      ['yi', 'change-request', {}]
    ]);
  });

  it('命令里已按类别收到通知的人不再收通用通知（同一事件对同一人只写一条）', () => {
    const seed = seeded();
    const input = settlement(
      seed,
      who('jia'),
      { type: 'pr_state', operationId: 'op', prId: 'p1', status: 'review', expectedRevision: 1 },
      { prId: 'p1' }
    );
    seed.state.notifications.push({
      id: 'n1',
      userId: 'yi',
      prId: 'p1',
      threadId: null,
      candidateId: 'k1',
      read: false,
      at: 1000,
      kind: 'new-version',
      details: {}
    });
    settleNotices(input);
    expect(notices(seed.state)).toEqual([
      ['yi', 'new-version', {}],
      ['admin', 'change-request', {}]
    ]);
  });

  it('用量由低于 80% 变为不低于 80%：给持有 manage 的成员写「用量接近上限」，含操作者本人；没有越线不写', () => {
    const seed = seeded();
    const rename: Command = {
      type: 'rename_task',
      operationId: 'op',
      taskId: 't1',
      name: '改价二',
      expectedRevision: 0
    };
    const input = settlement(seed, admin, rename, {});
    settleNotices(input);
    expect(notices(seed.state)).toEqual([]);
    seed.state.usage = { versions: 8, storage: 10 };
    settleNotices(input);
    expect(notices(seed.state)).toEqual([['admin', 'quota-near-limit', { item: 'versions', used: 8, quota: 10 }]]);
  });
});

describe('收尾的审计（ADMIN-US-290 E2，X4）', () => {
  const actions = (state: Workspace) => state.audit.map(event => [event.action, event.operationId, event.actorId]);

  it('多数命令一条：动作是命令类型，详情按白名单收录并带快照', () => {
    const seed = seeded();
    settleAudit(
      settlement(
        seed,
        admin,
        {
          type: 'pr',
          operationId: 'op',
          id: 'p1',
          taskId: 't1',
          title: '六月调价',
          description: '正文',
          target: 'shared'
        },
        { prId: 'p1' }
      )
    );
    expect(actions(seed.state)).toEqual([['pr', 'op', 'admin']]);
    const [event] = seed.state.audit;
    expect(event.at).toBe(1000);
    expect(event.details).toMatchObject({
      id: 'p1',
      taskId: 't1',
      snapshot: { actor: 'a***@example.test', branch: '改价', request: '六月调价' }
    });
    expect(event.details).not.toHaveProperty('description');
  });

  it('批准并合并写两条：review 与 merge，带同一个操作标识，取自同一份结果', () => {
    const seed = seeded();
    const command: Command = {
      type: 'approve_merge',
      operationId: 'op',
      prId: 'p1',
      candidateId: 'k1',
      expectedSource: 'c1',
      expectedTarget: seed.state.head,
      reason: '',
      expectedRevision: 0
    };
    settleAudit(
      settlement(seed, who('jia'), command, { reviewId: 'r1', revision: 1, ...merged, trigger: 'approve_merge' })
    );
    expect(actions(seed.state)).toEqual([
      ['review', 'op', 'jia'],
      ['merge', 'op', 'jia']
    ]);
    expect(seed.state.audit[1].details['result']).toMatchObject({ mergedBy: 'jia', trigger: 'approve_merge' });
  });

  it('批准触发了自动合并：另写一条 merge，结果取 autoMerged（合并人是开启者），没有触发时只有 review', () => {
    const seed = seeded();
    settleAudit(settlement(seed, who('jia'), review('approve'), { reviewId: 'r1' }));
    expect(actions(seed.state)).toEqual([['review', 'op', 'jia']]);
    const autoMerged = { ...merged, mergedBy: 'admin', trigger: 'auto_merge' };
    settleAudit(settlement(seed, who('jia'), review('approve'), { reviewId: 'r1', autoMerged }));
    expect(actions(seed.state).slice(1)).toEqual([
      ['review', 'op', 'jia'],
      ['merge', 'op', 'jia']
    ]);
    expect(seed.state.audit[2].details).toMatchObject({
      candidateId: 'k1',
      result: { mergedBy: 'admin', trigger: 'auto_merge' }
    });
  });

  it('订阅与标记通知已读不写审计', () => {
    const seed = seeded();
    settleAudit(
      settlement(seed, who('yi'), { type: 'subscribe', operationId: 'op', prId: 'p1', subscribed: true }, {})
    );
    settleAudit(settlement(seed, who('yi'), { type: 'read_notice', operationId: 'op2', id: 'n1' }, {}));
    expect(seed.state.audit).toEqual([]);
  });
});

it('回执与修订号不由它写：平台的命令由平台留回执，版本行由写回加一', () => {
  const seed = seeded();
  const input = settlement(seed, who('jia'), review('approve'), { reviewId: 'r1' });
  settleNotices(input);
  settleAudit(input);
  expect(seed.state.receipts).toEqual({});
  expect(seed.state.revision).toBe(0);
});
