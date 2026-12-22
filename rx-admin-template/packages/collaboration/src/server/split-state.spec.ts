import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import {
  CollaborationError,
  receiptRetentionMs,
  type Command,
  type DataRow,
  type HistoryQuery,
  type Identity,
  type Records
} from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { MemoryWorkspace, memoryReceiptSweep } from './memory.testing.js';
import { broadcastOf } from './signal.js';
import { stateChanges } from './state-changes.js';

const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
let serial = 0;
const env = (now = 1000) => ({ now, id: () => `generated-${++serial}` });
const category = (name: string): DataRow => ({ entity: 'AssetCategory', fields: { name } });
/** 用例跑在哪种工作台上：都走平台的命令入口与常设扩展，只有核对引擎为一条 Admin 自己的命令加载了哪些行时只跑引擎。 */
type Bench = AdminTestStack | MemoryWorkspace;
const input = { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema };
const create = () => AdminTestStack.create(input, env());
const act = (
  workspace: Bench,
  command: Record<string, unknown>,
  options: { now?: number; operationId?: string } = {}
) =>
  workspace.run(
    admin,
    { ...command, operationId: options.operationId ?? `operation-${++serial}` } as Command,
    env(options.now)
  );
/** 执行并返回错误码；没有抛错时返回 `none`。 */
const codeOf = async (work: () => Promise<unknown>) => {
  try {
    await work();
  } catch (error) {
    return error instanceof CollaborationError ? error.code : 'unexpected';
  }
  return 'none';
};
/** 从共享头起步的任务，带一个把记录改成 `records` 的提交。 */
async function started(workspace: Bench, id: string, records: Records) {
  const base = workspace.state.head;
  await act(workspace, { type: 'task', id, name: id, expectedHead: base });
  const before = (await workspace.commit(admin, base)).records;
  const commit = taskCommit({
    id: `${id}-c1`,
    parent: base,
    authorId: admin.id,
    message: id,
    changes: diffAssets(before, records)
  });
  await act(workspace, { type: 'upload', register: null, taskId: id, expectedHead: base, commits: [commit] });
  return commit.commitId;
}
/** 给任务开一个进入审核、已生成候选的 PR。 */
async function reviewed(workspace: Bench, taskId: string) {
  const prId = `pr-${taskId}`;
  await act(workspace, { type: 'pr', id: prId, taskId, title: taskId, description: '', target: 'shared' });
  await act(workspace, { type: 'pr_state', prId, status: 'review', expectedRevision: 0 });
  await act(workspace, { type: 'candidate', prId, expectedRevision: 1, resolutions: [] });
  return workspace.state.candidates[workspace.state.prs[prId].candidateId!];
}
/** 免审批策略下把任务合并进共享分支，返回合并提交。 */
async function merged(workspace: Bench, taskId: string, records: Records) {
  await started(workspace, taskId, records);
  const candidate = await reviewed(workspace, taskId);
  const result = await act(workspace, {
    type: 'merge',
    prId: `pr-${taskId}`,
    candidateId: candidate.id,
    expectedSource: candidate.source,
    expectedTarget: candidate.target
  });
  return String(result['head']);
}

describe('commands load only the rows they touch', () => {
  /** 最近一条命令加载的行：走平台的是守卫读过的（没有跑守卫的一行都没有），Admin 自己的是引擎加载并在执行中新增的。 */
  const loaded = (workspace: Bench) => {
    const state = workspace.lastLoaded ?? { prs: {}, threads: {}, tasks: {}, candidates: {}, reviews: [] };
    return {
      prs: Object.keys(state.prs),
      threads: Object.keys(state.threads),
      tasks: Object.keys(state.tasks),
      candidates: Object.keys(state.candidates),
      reviews: state.reviews.length
    };
  };
  it('a reply loads its thread and PR, a merge its own PR bundle, an upload the PRs of its task', async () => {
    const workspace = create();
    await act(workspace, { type: 'policy', stages: [], expectedVersion: 1 });
    for (const id of ['a', 'b', 'c']) {
      await started(workspace, id, { [id]: category(id) });
      await reviewed(workspace, id);
      for (let index = 0; index < 3; index++)
        await act(workspace, {
          type: 'thread',
          id: `t-${id}-${index}`,
          prId: `pr-${id}`,
          candidateId: null,
          recordId: null,
          field: null,
          body: 'Note',
          required: false,
          mentions: []
        });
    }
    // 回复是 Admin 自己的命令：它加载了哪些行由引擎的加载器记着，把此刻的状态与历史交给只跑引擎的工作区
    const engine = new MemoryWorkspace(structuredClone(workspace.state), {}, workspace.store);
    await act(engine, { type: 'reply', threadId: 't-a-1', body: 'Reply', mentions: [] });
    expect(loaded(engine)).toEqual({
      prs: ['pr-a'],
      threads: ['t-a-1'],
      tasks: [],
      candidates: [],
      reviews: 0
    });
    const candidate = workspace.state.candidates[workspace.state.prs['pr-b'].candidateId!];
    await act(workspace, {
      type: 'merge',
      prId: 'pr-b',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: workspace.state.root
    });
    expect(loaded(workspace)).toEqual({
      prs: ['pr-b'],
      threads: ['t-b-0', 't-b-1', 't-b-2'],
      tasks: ['b'],
      candidates: [candidate.id],
      reviews: 0
    });
    const content = (await workspace.commit(admin, 'c-c1')).records;
    const next = taskCommit({
      id: 'c-c2',
      parent: 'c-c1',
      authorId: admin.id,
      message: 'c2',
      changes: diffAssets(content, { ...content, extra: category('Extra') })
    });
    await act(workspace, { type: 'upload', register: null, taskId: 'c', expectedHead: 'c-c1', commits: [next] });
    // pr-c 在审核中：上传在同一事务里为它重新生成合并预览（ADMIN-US-262），另读它的讨论；新预览由平台随后写下，守卫没有读旧的那一份
    const regenerated = workspace.state.prs['pr-c'].candidateId!;
    expect(loaded(workspace)).toEqual({
      prs: ['pr-c'],
      threads: ['t-c-0', 't-c-1', 't-c-2'],
      tasks: ['c'],
      candidates: [],
      reviews: 0
    });
    // 只加载了 pr-c，结果与加载全部状态时一样：修订号前进，预览按新的任务头与此刻的共享头重新生成
    expect(workspace.state.prs['pr-c']).toMatchObject({ revision: 3 });
    expect(workspace.state.candidates[regenerated]).toMatchObject({ source: 'c-c2', target: workspace.state.head });
    expect(workspace.state.prs['pr-a'].candidateId).not.toBeNull();
  });
  it('a retried command with a receipt loads no PR or task rows', async () => {
    const workspace = create();
    await act(workspace, { type: 'policy', stages: [], expectedVersion: 1 });
    await started(workspace, 'task', { a: category('A') });
    const { id, source, target } = await reviewed(workspace, 'task');
    // 合并的请求只由命令写成：再发一次还是同一个请求，按平台的回执重放
    const merge = { type: 'merge', prId: 'pr-task', candidateId: id, expectedSource: source, expectedTarget: target };
    const first = await act(workspace, merge, { operationId: 'retried' });
    expect(loaded(workspace)).toMatchObject({ prs: ['pr-task'], tasks: ['task'] });
    expect(await act(workspace, merge, { operationId: 'retried' })).toEqual(first);
    expect(loaded(workspace)).toMatchObject({ prs: [], tasks: [] });
  });
});

describe('receipt retention', () => {
  it('replays a receipt within the retention period and treats an expired one as a new request', async () => {
    const workspace = create();
    const command = { type: 'task', id: 'task', name: 'Task', expectedHead: workspace.state.root };
    const first = await act(workspace, command, { now: 1000, operationId: 'op' });
    // 保留期的边界与平台相同（ADMIN-US-290 阶段 C，构建计划 §7）：写下之后整整 30 天那一刻仍然有效
    expect(await act(workspace, command, { now: 1000 + receiptRetentionMs, operationId: 'op' })).toEqual(first);
    // 过期后同一操作 ID 按新请求裁决：任务已存在
    expect(await codeOf(() => act(workspace, command, { now: 1000 + receiptRetentionMs + 1, operationId: 'op' }))).toBe(
      'exists'
    );
  });
  it('does not create a commit twice when an expired upload is retried', async () => {
    const workspace = create();
    await act(workspace, { type: 'task', id: 'task', name: 'Task', expectedHead: workspace.state.root });
    const commit = taskCommit({
      id: 'c1',
      parent: workspace.state.root,
      authorId: admin.id,
      message: 'c1',
      changes: diffAssets({}, { a: category('A') })
    });
    const upload = {
      type: 'upload',
      register: null,
      taskId: 'task',
      expectedHead: workspace.state.root,
      commits: [commit]
    };
    await act(workspace, upload, { now: 2000, operationId: 'upload' });
    expect(
      await codeOf(() => act(workspace, upload, { now: 2000 + receiptRetentionMs + 1, operationId: 'upload' }))
    ).toBe('diverged');
    expect((await workspace.store.commits(['c1'])).size).toBe(1);
    expect(workspace.state.tasks['task'].head).toBe('c1');
  });
  it('sweeps at most a bounded number of expired receipts per write, oldest first', async () => {
    const workspace = create();
    for (let index = 0; index < 25; index++)
      await act(
        workspace,
        { type: 'task', id: `t${index}`, name: `T${index}`, expectedHead: workspace.state.root },
        { now: 1000 + index, operationId: `op-${index}` }
      );
    const later = 1000 + receiptRetentionMs + 100;
    await act(
      workspace,
      { type: 'task', id: 'late-1', name: 'Late', expectedHead: workspace.state.root },
      { now: later, operationId: 'late-1' }
    );
    expect(Object.keys(workspace.state.receipts).sort()).toEqual(
      ['late-1', ...Array.from({ length: 25 - memoryReceiptSweep }, (_, i) => `op-${memoryReceiptSweep + i}`)].sort()
    );
    await act(
      workspace,
      { type: 'task', id: 'late-2', name: 'Late', expectedHead: workspace.state.root },
      { now: later, operationId: 'late-2' }
    );
    expect(Object.keys(workspace.state.receipts).sort()).toEqual(['late-1', 'late-2']);
  });
});

describe('commit history pages', () => {
  it('pages the shared branch newest first and a task branch down to its base, by task or by PR', async () => {
    const workspace = create();
    await act(workspace, { type: 'policy', stages: [], expectedVersion: 1 });
    const heads: string[] = [];
    let records: Records = {};
    for (let index = 1; index <= 5; index++) {
      records = { ...records, [`m${index}`]: category(`M${index}`) };
      heads.unshift(await merged(workspace, `m${index}`, records));
    }
    const page = (query: HistoryQuery) => workspace.history(admin, query);
    const ids = (value: { commits: { id: string }[] }) => value.commits.map(commit => commit.id);
    const first = await page({ branch: 'shared', limit: 2 });
    expect(ids(first)).toEqual(heads.slice(0, 2));
    expect(first.nextBefore).toBe(heads[1]);
    const second = await page({ branch: 'shared', limit: 2, before: first.nextBefore! });
    expect(ids(second)).toEqual(heads.slice(2, 4));
    const last = await page({ branch: 'shared', limit: 2, before: second.nextBefore! });
    expect(ids(last)).toEqual([heads[4]]);
    expect(last.nextBefore).toBeNull();
    expect(ids(await page({ branch: 'shared' }))).toEqual(heads);
    expect((await page({ branch: 'shared', limit: 5 })).nextBefore).toBeNull();

    await act(workspace, { type: 'task', id: 'long', name: 'Long', expectedHead: heads[0] });
    let parent = heads[0];
    let content = records;
    const chain: string[] = [];
    for (let index = 0; index < 3; index++) {
      const next = { ...content, [`l${index}`]: category(`L${index}`) };
      const commit = taskCommit({
        id: `long-${index}`,
        parent,
        authorId: admin.id,
        message: `L${index}`,
        changes: diffAssets(content, next)
      });
      await act(workspace, { type: 'upload', register: null, taskId: 'long', expectedHead: parent, commits: [commit] });
      chain.unshift(commit.commitId);
      parent = commit.commitId;
      content = next;
    }
    await act(workspace, {
      type: 'pr',
      id: 'pr-long',
      taskId: 'long',
      title: 'Long',
      description: '',
      target: 'shared'
    });
    expect(ids(await page({ taskId: 'long' }))).toEqual(chain);
    expect(await page({ prId: 'pr-long' })).toEqual(await page({ taskId: 'long' }));
    const narrow = await page({ prId: 'pr-long', limit: 2 });
    expect(ids(await page({ prId: 'pr-long', before: narrow.nextBefore! }))).toEqual([chain[2]]);
    expect((await page({ taskId: 'long' })).commits[0]).toEqual({
      id: 'long-2',
      parentIds: ['long-1'],
      kind: 'normal',
      authorId: admin.id,
      message: 'L2',
      createdAt: expect.any(String)
    });
  });
  it('rejects a missing or doubled selector, unknown branches or cursors, limits outside 1 to 100 and non-members', async () => {
    const workspace = create();
    await started(workspace, 'task', { a: category('A') });
    const code = (query: HistoryQuery, user = admin) => codeOf(() => workspace.history(user, query));
    expect(await code({})).toBe('invalid');
    expect(await code({ branch: 'shared', taskId: 'task' })).toBe('invalid');
    expect(await code({ branch: 'main' as 'shared' })).toBe('invalid');
    expect(await code({ taskId: 'missing' })).toBe('not_found');
    expect(await code({ prId: 'missing' })).toBe('not_found');
    expect(await code({ taskId: 'task', before: 'missing' })).toBe('not_found');
    for (const limit of [0, 101, 1.5]) expect(await code({ taskId: 'task', limit })).toBe('invalid');
    expect(await code({ taskId: 'task', limit: 100 })).toBe('none');
    expect(await code({ branch: 'shared' }, { id: 'stranger', email: 's@example.test', verified: true })).toBe(
      'forbidden'
    );
    expect(await workspace.history(admin, { branch: 'shared' })).toEqual({ commits: [], nextBefore: null });
  });
});

describe('state changes written back', () => {
  it('lists only the rows a command changed', async () => {
    const workspace = create();
    await started(workspace, 'task', { a: category('A') });
    const before = structuredClone(workspace.state);
    const after = structuredClone(workspace.state);
    after.tasks['task'].head = 'next';
    after.revision++;
    const changes = stateChanges(before, after);
    expect(changes.heads).toEqual({ task: { from: 'task-c1', to: 'next' } });
    expect(changes).toMatchObject({ tasks: [], shared: null, audit: [], receipts: [], revised: true });
    expect(stateChanges(before, structuredClone(before))).toMatchObject({ heads: {}, revised: false });
  });
  it('成员行只由平台的成员与邀请命令写（ADMIN-US-290 阶段 M）：引擎的副本改了或加了成员行按内部错误处理，不写回', () => {
    const workspace = create();
    const before = workspace.state;
    const changed = structuredClone(before);
    changed.members[admin.id].permissions = ['read'];
    expect(() => stateChanges(before, changed)).toThrow('The engine does not write member rows');
    const added = structuredClone(before);
    added.members['someone'] = {
      id: 'someone',
      email: 's@example.test',
      permissions: ['read'],
      generation: 1,
      active: true
    };
    expect(() => stateChanges(before, added)).toThrow('The engine does not write member rows');
  });
  it('treats removed rows and edits of immutable rows as internal errors, never as writes', async () => {
    const workspace = create();
    await started(workspace, 'task', { a: category('A') });
    await reviewed(workspace, 'task');
    const before = workspace.state;
    const edits: ((state: typeof before) => void)[] = [
      state => delete state.members['admin'],
      state => {
        state.tasks['task'].name = 'Renamed';
      },
      state => {
        state.candidates[state.prs['pr-task'].candidateId!].checks = [];
        state.candidates[state.prs['pr-task'].candidateId!].actorId = 'someone';
      },
      state => {
        state.audit[0].action = 'forged';
      }
    ];
    for (const edit of edits) {
      const after = structuredClone(before);
      edit(after);
      expect(() => stateChanges(before, after)).toThrow(Error);
      expect(() => stateChanges(before, after)).not.toThrow(CollaborationError);
    }
  });
  it('分支的可变状态（ADMIN-US-253）单独成组交回：名称、所有者、归档、删除与修订号随修订号加一一起变化，写回时按旧修订号比较交换', async () => {
    const workspace = create();
    await started(workspace, 'task', { a: category('A') });
    const before = workspace.state;
    const after = structuredClone(before);
    Object.assign(after.tasks['task'], {
      name: '改过的名称',
      archivedAt: 2000,
      stateRevision: 1,
      stateChangedAt: 2000,
      stateChangedBy: 'admin'
    });
    after.revision++;
    const changes = stateChanges(before, after);
    expect(changes.states).toEqual({
      task: {
        from: 0,
        to: {
          name: '改过的名称',
          ownerId: 'admin',
          archivedAt: 2000,
          deletedAt: null,
          stateRevision: 1,
          stateChangedAt: 2000,
          stateChangedBy: 'admin',
          transfer: null
        }
      }
    });
    // 只改状态时分支头不动，不写引用；名单没变，不写名单（ADMIN-US-254）
    expect(changes).toMatchObject({ tasks: [], heads: {}, lists: {} });
    expect(broadcastOf(changes).changed.kinds).toContain('tasks');
    expect(stateChanges(before, structuredClone(before)).states).toEqual({});
  });
  it('可变状态的变化没有让修订号恰好加一、或改了起点与另存来源，都按内部错误处理', async () => {
    const workspace = create();
    await started(workspace, 'task', { a: category('A') });
    const before = workspace.state;
    const edits: ((task: (typeof before)['tasks'][string]) => void)[] = [
      task => {
        task.name = '没加修订号';
      },
      task => {
        task.deletedAt = 2000;
      },
      task => {
        task.name = '跳了两号';
        task.stateRevision = 2;
      },
      task => {
        task.stateRevision = 1;
        task.base = 'elsewhere';
      },
      task => {
        task.stateRevision = 1;
        task.originTaskId = 'another';
      },
      task => {
        task.stateRevision = 1;
        task.succeededFrom = 'another';
      }
    ];
    for (const edit of edits) {
      const after = structuredClone(before);
      edit(after.tasks['task']);
      expect(() => stateChanges(before, after)).toThrow(Error);
      expect(() => stateChanges(before, after)).not.toThrow(CollaborationError);
    }
  });
});
