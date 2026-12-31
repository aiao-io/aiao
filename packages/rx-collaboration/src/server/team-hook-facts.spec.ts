/**
 * 平台的命令入口上，规则与附表从守卫读过的状态里取的事实（ADMIN-US-290 阶段 E2，判据 C24）：在内存里的整套服务端上走一遍会用到它们的
 * 命令，每问一次都另去读一遍，两份要相同；守卫读过的不再调存储。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lineageBlockers, lineageOf } from '../approval.js';
import { taskCommit } from '../commit.testing.js';
import type { Command, DataRow, Identity, Member, Records } from '../model.js';
import { rolePresets, type RoleId } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import type { LineageFacts } from './team-app-store.js';
import type * as HookFactsModule from './team-hook-facts.js';
import { reviewRevision } from './team-rules.js';

type HookFacts = HookFactsModule.HookFacts;

/** 问过哪些事实：`<事实>:<从哪里取>`。 */
const asked = vi.hoisted(() => [] as string[]);

/** 拦截项只看合并得出的那几条：取的行多少可以不同，判定要相同。 */
const everyone = (reviews: LineageFacts['reviews']): Record<string, Member> =>
  Object.fromEntries(
    reviews.map(({ reviewerId }) => [
      reviewerId,
      { id: reviewerId, email: '', permissions: ['read', 'review'], generation: 1, active: true } as Member
    ])
  );
function blockersOf({ tasks, prs, reviews, threads }: LineageFacts, taskId: string) {
  const chain = lineageOf(Object.fromEntries(tasks.map(task => [task.id, task])), taskId);
  const branches = chain.map(id => prs.filter(pr => pr.taskId === id));
  const found = lineageBlockers(everyone(reviews), branches, reviews, threads);
  return { chain, reviews: found.reviews, threads: found.threads.map(thread => thread.id) };
}

vi.mock(import('./team-hook-facts.js'), async original => {
  const actual = await original();
  const guardedFacts: typeof actual.guardedFacts = (context, scratch) => {
    if (scratch.before === null) return actual.guardedFacts(context, scratch);
    const [guarded, stored] = [actual.guardedFacts(context, scratch), actual.storedFacts(context)];
    const same = async <T>(
      name: keyof HookFacts,
      ask: (facts: HookFacts) => Promise<T>,
      view = (value: T): unknown => value
    ) => {
      const answer = await ask(guarded);
      expect(view(answer), name).toEqual(view(await ask(stored)));
      asked.push(name);
      return answer;
    };
    return {
      // 守卫读过的分支另带着头
      task: id =>
        same(
          'task',
          facts => facts.task(id),
          task => ({ ...task, head: undefined })
        ),
      head: ref => same('head', facts => facts.head(ref)),
      pulls: ref =>
        same(
          'pulls',
          facts => facts.pulls(ref),
          ids => ids.toSorted()
        ),
      threads: id => same('threads', facts => facts.threads(id)),
      schema: version => same('schema', facts => facts.schema(version)),
      usage: userId =>
        same(
          'usage',
          facts => facts.usage(userId),
          ({ quota, usage, memberUsage }) => ({ quota, usage, mine: memberUsage[userId] ?? { versions: 0, bytes: 0 } })
        ),
      lineage: (pull, reviews) =>
        same(
          'lineage',
          facts => facts.lineage(pull, reviews),
          facts => blockersOf(facts, pull.sourceRef.slice('tasks/'.length))
        ),
      checks: id => same('checks', facts => facts.checks(id))
    };
  };
  return { ...actual, guardedFacts };
});

const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const [admin, owner, reviewer, second] = [person('admin'), person('owner'), person('reviewer'), person('second')];
const category = (name: string): DataRow => ({ entity: 'AssetCategory', fields: { name } });

let serial = 0;
const env = () => ({
  now: Date.UTC(2026, 11, 3),
  id: () => `0193c4e0-0000-7000-8000-${String(++serial).padStart(12, '0')}`
});

/** 一个工作台与发命令的几种写法：分支所有者是合并者，另有两名审核者。 */
function bench() {
  const space = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  const roles: [Identity, RoleId][] = [
    [owner, 'merger'],
    [reviewer, 'reviewer'],
    [second, 'reviewer']
  ];
  for (const [user, role] of roles)
    space.state.members[user.id] = { ...user, permissions: [...rolePresets[role]], generation: 1, active: true };
  const send = (actor: Identity, command: Record<string, unknown>) =>
    space.run(actor, { operationId: `operation-${++serial}`, ...command } as Command, env());
  const commitOn = async (head: string, records: Records) =>
    taskCommit({
      id: `version-${++serial}`,
      parent: head,
      authorId: owner.id,
      message: '改动',
      changes: diffAssets((await space.commit(admin, head)).records, records)
    });
  const push = async (taskId: string, records: Records) => {
    const { head } = space.state.tasks[taskId];
    const commits = [await commitOn(head, records)];
    return send(owner, { type: 'upload', register: null, taskId, expectedHead: head, commits });
  };
  const seen = (prId: string) => {
    const { candidateId, taskId } = space.state.prs[prId];
    return { prId, candidateId, expectedSource: space.state.tasks[taskId].head };
  };
  return {
    space,
    send,
    push,
    branch: async (id: string, records: Records) => {
      await send(owner, { type: 'task', id, name: id, expectedHead: space.state.head });
      return push(id, records);
    },
    fork: async (from: string, id: string, records: Records) => {
      const { head } = space.state.tasks[from];
      const commits = [await commitOn(head, records)];
      return send(owner, { type: 'fork', id, name: id, taskId: from, expectedHead: head, commits });
    },
    submit: (id: string, taskId: string) => {
      const { head } = space.state.tasks[taskId];
      return send(owner, { type: 'submit', id, taskId, title: id, description: '', expectedSource: head });
    },
    review: (prId: string, by: Identity, decision: 'approve' | 'request_changes') => {
      const reason = decision === 'approve' ? '' : '再核对';
      const expectedRevision = reviewRevision(space.state, prId, by.id);
      return send(by, { type: 'review', ...seen(prId), decision, reason, expectedRevision });
    },
    mergeBranch: (taskId: string) => {
      const { head } = space.state.tasks[taskId];
      return send(owner, { type: 'merge_branch', taskId, title: taskId, description: '', expectedSource: head });
    },
    merge: (prId: string) => send(admin, { type: 'merge', ...seen(prId), expectedTarget: space.state.head }),
    approveMerge: (prId: string) =>
      send(admin, {
        type: 'approve_merge',
        ...seen(prId),
        expectedTarget: space.state.head,
        reason: '',
        expectedRevision: reviewRevision(space.state, prId, admin.id)
      }),
    /** 变更请求此刻的修订号。 */
    revised: (prId: string) => ({ prId, expectedRevision: space.state.prs[prId].revision }),
    /** 乙开一条必须处理的讨论，锚定当前预览里的一条记录。 */
    thread: (id: string, prId: string, recordId: string) =>
      send(reviewer, {
        type: 'thread',
        id,
        prId,
        candidateId: space.state.prs[prId].candidateId,
        recordId,
        field: 'name',
        body: '名称要统一',
        required: true,
        mentions: []
      }),
    resolve: (threadId: string) => {
      const expectedRevision = space.state.threads[threadId].revision;
      return send(owner, { type: 'resolve_thread', threadId, resolved: true, expectedRevision });
    }
  };
}

afterEach(() => {
  asked.length = 0;
});
/** 从上次问起到现在问过的事实，去重排好。 */
const taken = () => [...new Set(asked.splice(0))].sort();

describe('从守卫读过的状态里取的事实，与另去读一遍的相同', () => {
  it('送审、推送时重算预览、刷新预览与改为待审核：分支、讨论与清单', async () => {
    const { send, push, branch, submit, thread, resolve, revised, space } = bench();
    await branch('a', { x: category('显示器') });
    taken();
    await submit('pr-a', 'a');
    expect(taken()).toEqual(['schema', 'task', 'threads']);
    await thread('t-1', 'pr-a', 'x');
    await resolve('t-1');
    await push('a', { x: category('显示屏') });
    expect(taken()).toEqual(['pulls', 'schema', 'task', 'threads', 'usage']);
    expect(space.state.threads['t-1'].resolved).toBe(false);
    await send(owner, { type: 'candidate', ...revised('pr-a'), resolutions: [] });
    expect(taken()).toEqual(['schema', 'task', 'threads']);
    await send(owner, { type: 'pr_state', ...revised('pr-a'), status: 'closed' });
    await send(owner, { type: 'pr_state', ...revised('pr-a'), status: 'review' });
    expect(taken()).toEqual(['schema', 'task', 'threads']);
  });

  // 合并之前总要取清单：里面有一对一关联时，存下的检查不作数，要重算
  it('退回修改之后再批准、合并：审核时的分支头、拦截项（连这条命令里刚写的批准）与存下的检查', async () => {
    const { branch, submit, review, merge, approveMerge, space } = bench();
    await branch('a', { x: category('显示器') });
    await submit('pr-a', 'a');
    taken();
    await review('pr-a', reviewer, 'request_changes');
    expect(taken()).toEqual(['head', 'task']);
    await review('pr-a', reviewer, 'approve');
    await merge('pr-a');
    expect(taken()).toEqual(['checks', 'head', 'lineage', 'schema', 'task']);
    // 批准并合并：他之前的退回修改由同一条命令里的批准解除
    await branch('b', { ...(await recordsNow(space)), y: category('键盘') });
    await submit('pr-b', 'b');
    await review('pr-b', admin, 'request_changes');
    await review('pr-b', reviewer, 'approve');
    taken();
    await approveMerge('pr-b');
    expect(space.state.prs['pr-b'].status).toBe('merged');
    expect(taken()).toEqual(['checks', 'head', 'lineage', 'schema', 'task']);
  });

  it('自动合并由批准触发、一键合并一条另存出的分支：来源链上的拦截项', async () => {
    const { send, branch, fork, submit, review, revised, mergeBranch, space } = bench();
    await branch('a', { x: category('显示器') });
    await submit('pr-a', 'a');
    await fork('a', 'b', { x: category('显示器'), y: category('键盘') });
    await send(owner, { type: 'auto_merge', ...revised('pr-a'), enabled: true });
    taken();
    await review('pr-a', reviewer, 'approve');
    expect(space.state.prs['pr-a'].status).toBe('merged');
    expect(taken()).toEqual(['checks', 'head', 'lineage', 'schema', 'task']);
    await send(admin, { type: 'policy', stages: [], expectedVersion: space.state.policy.version });
    await branch('c', { ...(await recordsNow(space)), z: category('鼠标') });
    await fork('c', 'd', { ...(await recordsNow(space)), z: category('鼠标垫') });
    taken();
    await mergeBranch('d');
    expect(taken()).toEqual(['checks', 'lineage', 'schema', 'task', 'threads']);
  });
});

/** 主干此刻的内容。 */
const recordsNow = async (space: AdminTestStack): Promise<Records> =>
  (await space.commit(admin, space.state.head)).records;
