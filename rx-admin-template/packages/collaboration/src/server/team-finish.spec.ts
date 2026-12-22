/**
 * 经平台引擎执行的命令的收尾（ADMIN-US-290 阶段 E2，构建计划 X4、X27、X28、T21）：每条命令按翻译层（`team-commands/request.ts`）发给装了
 * Admin 扩展的平台内存命令入口，请求翻回 Admin 命令，附表写完之后由 `finishCommand()` 收尾——结果随平台的响应与回执交回，通知、审计、
 * 订阅者、重新打开的讨论、用量与版本行写在同一个事务里。结果、通知与审计详情的形状另与上移命令的金样比对：键的集合必须是金样里同一种命令
 * 出现过的。
 */
import type { TeamPullView, TeamWithExtension, TeamWorkbench } from '@aiao/rx-plugin-team';
import type { TeamCommandEvent } from '@aiao/rx-plugin-team/server';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Commit, QuotaSettings, Stage, Thread, Workspace } from '../model.js';
import { taskRef, teamRequestOf, type TeamRequestFacts } from '../team-commands/request.js';
import { adminResultOf } from '../team-commands/result.js';
import {
  adminDesk,
  category,
  directPolicy,
  headOf,
  historyExtension,
  loadedState,
  registerBranch,
  reviewPolicy,
  submitBranch,
  type AdminDesk
} from './admin-desk.testing.js';
import { deferredUsage } from './lifted-commands.js';
import { commitBytes, defaultQuota } from './quota.js';
import { adminKey, type AdminCommandStore } from './team-app-store.js';
import {
  adminCommandOf,
  finishCommand,
  noUsage,
  type AccruedUsage,
  type AdminPullMeta,
  type FinishedCommand
} from './team-finish.js';
import { completeResult } from './team-finish.testing.js';
import { rulesOf } from './team-guards.js';
import { deskMembers, deskPartition, teamRejection, trunkRef, type TeamUnit } from './team-server.testing.js';

const { owner, colleague, reviewer, second, merger, admin } = deskMembers;
const key = (...rest: readonly (string | number)[]) => adminKey(deskPartition, ...rest);

// ———————————————————————————————————————— 金样 ————————————————————————————————————————

/** 金样里一步的记录，只取这里比对的几项。 */
interface GoldenStep {
  readonly command?: string;
  readonly status?: number;
  readonly body?: Record<string, unknown>;
  readonly notifications?: readonly { readonly kind: string; readonly details: object }[];
  readonly audit?: readonly { readonly action: string; readonly event: { readonly details: object } }[];
}
const golden = JSON.parse(readFileSync(new URL('./lifted-commands.golden.json', import.meta.url), 'utf8')) as Record<
  string,
  GoldenStep[]
>;
/** 金样里成功的步骤（平台引擎执行的命令）。 */
const succeeded = Object.values(golden)
  .flat()
  .filter(step => step.status === 200 && step.body !== undefined);
const keysOf = (value: object) => Object.keys(value).sort().join(',');
/** 金样里出现过的几种键的集合：每种命令的结果、每种通知的详情、每种审计动作的详情。 */
const goldenKeys = {
  result: (type: string) => succeeded.filter(step => step.command === type).map(step => keysOf(step.body ?? {})),
  notice: (kind: string) =>
    succeeded
      .flatMap(step => step.notifications ?? [])
      .flatMap(item => (item.kind === kind ? keysOf(item.details) : [])),
  audit: (action: string) =>
    succeeded
      .flatMap(step => step.audit ?? [])
      .flatMap(item => (item.action === action ? keysOf(item.event.details) : []))
};

// ———————————————————————————————————————— 驾驶 ————————————————————————————————————————

/** 正在收尾的一条命令；没有时平台的命令是铺垫，只写附表、不收尾。 */
interface Running {
  readonly before: Workspace;
  readonly command: FinishedCommand;
  readonly fingerprint: string;
  readonly events: TeamCommandEvent[];
  readonly reopened: Map<string, readonly string[]>;
  readonly accrued: AccruedUsage;
  /** 平台上还剩几步：最后一步之后收尾（一步转换 `transition` 是平台后续 P-E5，这里拆成现有的单步） */
  steps: number;
}
/** 平台的一步：在 PR 上的哪个动作与请求体（预期修订号发之前现读）。 */
type PullStep = readonly [action: string, body: Record<string, unknown>];

/** 平台后续 P-E5 的一步转换拆成现有的单步：重开 → 改标题说明 → 草稿开关 → 生成预览，或关闭；同状态一步也没有。 */
function transitionSteps({ pull }: TeamPullView, input: Record<string, unknown>): PullStep[] {
  const to = input['to'];
  if (to === 'closed') return pull.state === 'closed' ? [] : [['close', {}]];
  const { title, description } = input;
  const reopened = pull.state === 'closed' ? [['reopen', {}] as const] : [];
  const edited = title === undefined ? [] : [['edit', { title, description }] as const];
  const switched = (pull.draft === true) === (to === 'draft') ? [] : [['draft', { draft: to === 'draft' }] as const];
  const generated = to === 'review' ? [['candidates', { resolutions: [] }] as const] : [];
  return [...reopened, ...edited, ...switched, ...generated];
}

/** 收尾的写法按取锁的先后（X28），版本行与广播在最后（X27）。 */
const writeOrder = [
  'addSubscriber',
  'reopenThreads',
  'insertNotifications',
  'insertAudit',
  'addUsage',
  'insertNotifications',
  'bumpVersion'
];
/** 把存储上的写按先后记进 `writes`，其余照旧；存储的私有字段要绑在它自己身上。 */
const recorded = (app: AdminCommandStore, writes: string[]): AdminCommandStore =>
  new Proxy(app, {
    get: (target, name) => {
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (writeOrder.includes(String(name))) writes.push(String(name));
        return Reflect.apply(value, target, args) as unknown;
      };
    }
  });
/** `writes` 去掉连着的重复之后是不是 `writeOrder` 的子序列。 */
const inOrder = (writes: readonly string[]) => {
  const distinct = writes.filter((name, index) => name !== writes[index - 1]);
  let next = 0;
  for (const name of writeOrder) if (name === distinct[next]) next += 1;
  return next === distinct.length;
};

/** 装了收尾的命令入口。 */
async function bench(policy = reviewPolicy, quota: QuotaSettings = defaultQuota) {
  let running: Running | null = null;
  let writes: string[] = [];
  let racing: ((app: AdminCommandStore) => Promise<unknown>) | null = null;
  const { extension } = historyExtension({
    side: app => (running === null ? app : deferredUsage(app, running.accrued)),
    after: async (context, event, histories) => {
      const reopened = [...histories].map(([pullId, history]) => [pullId, history.reopenedThreads] as const);
      if (running === null) {
        for (const [, ids] of reopened) await context.app.reopenThreads(context.partition, ids);
        return;
      }
      running.events.push(event);
      for (const [pullId, ids] of reopened) running.reopened.set(pullId, ids);
      running.steps -= 1;
      if (running.steps > 0) return;
      await racing?.(context.app);
      const app = recorded(context.app, writes);
      return { output: await finishCommand({ ...context, app }, { ...running, quota }) };
    }
  });
  const { desk, root, admin: state } = await adminDesk(extension, policy);

  /** 翻译一条命令之前先读的平台状态（客户端的 `command-route` 也是这样读）。 */
  const factsOf = async (userId: string, command: FinishedCommand): Promise<TeamRequestFacts> => {
    const pullId =
      'prId' in command ? command.prId
      : command.type === 'submit' ? command.id
      : null;
    const known = pullId !== null && Object.hasOwn(state().pullMeta, key(pullId));
    return {
      refHead: command.type === 'upload' ? desk.head(taskRef(command.taskId)) : null,
      draft: command.type === 'submit' && known ? { revision: state().pullMeta[key(command.id)].revision } : null,
      ...(pullId !== null && known ? { view: await desk.get<TeamPullView>(userId, `pulls/${pullId}`) } : {}),
      workbench: await desk.get<TeamWorkbench>(userId, 'workbench')
    };
  };

  /** 发一步平台命令；预期修订号现读。 */
  const step = async (userId: string, pullId: string, [action, body]: PullStep) => {
    const { pull } = await desk.get<TeamPullView>(userId, `pulls/${pullId}`);
    return desk.post<TeamWithExtension<object>>(userId, `pulls/${pullId}/${action}`, {
      expectedRevision: pull.revision,
      ...body
    });
  };

  /** 按翻译层把一条命令发给平台并收尾；交回结果与收尾写下的东西。 */
  const run = async (userId: string, command: FinishedCommand) => {
    const before = await loadedState(desk, loader => rulesOf(loader, command, { id: userId }));
    const facts = await factsOf(userId, command);
    const request = await teamRequestOf(command, facts);
    const { meta, ...input } = request.body;
    const { admin: declared } = meta as { admin: AdminPullMeta };
    // 请求翻回来就是用户发出的那条命令；推送由扩展翻，这里原样
    const rebuilt =
      command.type === 'upload' ?
        command
      : adminCommandOf(declared, input as unknown as Parameters<typeof adminCommandOf>[1], {
          pull: facts.view?.pull ?? null,
          policy: before.policy
        });
    expect(rebuilt).toEqual(command);
    const marks = {
      notices: state().notifications[key()]?.length ?? 0,
      audit: state().audit[key()]?.length ?? 0,
      version: state().version[key()] ?? { revision: 0, auditCount: 0 }
    };
    const steps = request.call === 'transition' && facts.view !== undefined ? transitionSteps(facts.view, input) : null;
    writes = [];
    running = {
      before,
      command: rebuilt,
      fingerprint: declared.fingerprint,
      events: [],
      reopened: new Map(),
      accrued: noUsage(),
      steps: steps?.length ?? 1
    };
    const answered = await answer(userId, command, { path: request.path, body: request.body, input, steps }).finally(
      () => (running = null)
    );
    expect(answered.extension?.['fingerprint']).toBe(declared.fingerprint);
    const stored = adminResultOf(command.type, answered);
    const notices = (state().notifications[key()] ?? []).slice(marks.notices);
    for (const { kind, details } of notices) expect(goldenKeys.notice(kind)).toContain(keysOf(details));
    const audit = (state().audit[key()] ?? []).slice(marks.audit).map(entry => entry.event);
    for (const { action, details } of audit) expect(goldenKeys.audit(action)).toContain(keysOf(details));
    const result = completeResult(stored, audit);
    expect(goldenKeys.result(command.type)).toContain(keysOf(result));
    expect(writes).toSatisfy(inOrder);
    expect(writes.filter(name => name === 'bumpVersion')).toHaveLength(1);
    expect(writes.at(-1)).toBe('bumpVersion');
    // 每条命令版本行恰好加一、只广播一次，修订号与审计条数对得上；Admin 的回执表一行也没有
    const version = { revision: marks.version.revision + 1, auditCount: marks.version.auditCount + audit.length };
    expect(state().version[key()]).toEqual(version);
    expect(state().receipts).toEqual({});
    const { revision, ...signal } = state().broadcasts[key()].at(-1) ?? { revision: 0 };
    expect(revision).toBe(version.revision);
    return { stored, result, notices: notices.map(({ kind, userId: to }) => [kind, to]), rows: notices, audit, signal };
  };

  /** 发出请求；同状态的改状态平台上什么都没有，`pull_meta` 照常加一、清掉预览（附表那一步的事），再直接收尾。 */
  const answer = async (
    userId: string,
    command: FinishedCommand,
    sent: {
      readonly path: string;
      readonly body: Readonly<Record<string, unknown>>;
      readonly input: Record<string, unknown>;
      readonly steps: readonly PullStep[] | null;
    }
  ): Promise<TeamWithExtension<object>> => {
    if (command.type === 'upload') return desk.post(userId, sent.path, { ...sent.body });
    if (sent.steps === null) return desk.post(userId, sent.path, sent.input);
    const pullId = 'prId' in command ? command.prId : (command as { id: string }).id;
    if (sent.steps.length === 0)
      return desk.database.transaction(async (_store, binding) => {
        if (running === null) throw new Error('no command is running');
        const app = binding.write();
        await app.bumpPullMeta(deskPartition, [pullId], { candidateId: null });
        const context = { app: recorded(app, writes), partition: deskPartition, userId, now: 1 };
        const extension = await finishCommand(context, { ...running, quota });
        return { extension };
      });
    let last: TeamWithExtension<object> = {};
    for (const item of sent.steps) last = await step(userId, pullId, item);
    return last;
  };
  /** 守卫判过之后、收尾之前先写进来的另一条命令。 */
  const race = (write: (app: AdminCommandStore) => Promise<unknown>) => {
    racing = write;
  };
  return { desk, root, state, run, race };
}

/** 一条命令，操作 ID 按用例给。 */
type Fields<T extends FinishedCommand['type']> = Omit<Extract<FinishedCommand, { type: T }>, 'operationId' | 'type'>;
const command = <T extends FinishedCommand['type']>(type: T, fields: Fields<T>, operationId = `admin-${type}`) =>
  ({ type, operationId, ...fields }) as unknown as FinishedCommand;

const office = category('insert', 'cat', { name: '办公' });
/** `pr-a` 此刻的当前预览，与合并要写明的几个标识。 */
async function previewOf(desk: AdminDesk, pullId: string) {
  const { candidate } = await desk.get<TeamPullView>(admin, `pulls/${pullId}`);
  if (candidate === null) throw new Error(`${pullId} has no preview`);
  return { candidateId: candidate.candidateId, expectedSource: candidate.source, expectedTarget: candidate.target };
}
/** 以平台的命令批准（铺垫，不收尾）。 */
const approve = async (desk: AdminDesk, userId: string, pullId: string) => {
  const { viewer } = await desk.get<TeamPullView>(userId, `pulls/${pullId}`);
  await desk.post(userId, `pulls/${pullId}/reviews`, {
    verdict: 'approve',
    candidateId: (await previewOf(desk, pullId)).candidateId,
    expectedRevision: viewer.reviewRevision
  });
};
/** 开启自动合并（铺垫，不收尾）。 */
const enableAutoMerge = async (desk: AdminDesk, userId: string, pullId: string) => {
  const { pull } = await desk.get<TeamPullView>(userId, `pulls/${pullId}`);
  await desk.post(userId, `pulls/${pullId}/auto-merge`, { enabled: true, expectedRevision: pull.revision });
};
const uploadOf = (
  desk: AdminDesk,
  userId: string,
  branch: string,
  units: readonly TeamUnit[],
  register: Fields<'upload'>['register'] = null
) => {
  const expectedHead = register?.base ?? headOf(desk, taskRef(branch));
  const commit = serializeCommitExchangeRecord(desk.draft(userId, branch, expectedHead, units)) as Commit;
  return command('upload', { taskId: branch, expectedHead, commits: [commit], register });
};

describe('推送', () => {
  it('首次推送登记分支：结果没有预览；审计记登记信息与版本条数；写入者的份额与工作台的存储各加一次', async () => {
    const { desk, root, state, run } = await bench();
    const upload = uploadOf(desk, owner, 'a', [office], { name: '分支甲', base: root, originBase: null });
    const { result, notices, audit, signal } = await run(owner, upload);
    expect(result).toEqual({ taskId: 'a', head: headOf(desk, 'tasks/a'), preview: null });
    expect(notices).toEqual([]);
    expect(audit).toEqual([
      expect.objectContaining({
        actorId: owner,
        action: 'upload',
        operationId: 'admin-upload',
        details: expect.objectContaining({
          taskId: 'a',
          register: { name: '分支甲', base: root, originBase: null },
          commitCount: 1,
          snapshot: { actor: 'u***@example.test', branch: '分支甲' }
        })
      })
    ]);
    expect(signal).toEqual({ kinds: ['tasks', 'audit'], prIds: [], noticeUserIds: [] });
    const bytes = commitBytes((upload as Extract<FinishedCommand, { type: 'upload' }>).commits[0]);
    expect(state().workbenches[key()].usage).toEqual({ versions: 0, storage: bytes });
    expect(state().memberUsage[key(owner)]).toEqual({ versions: 1, bytes });
  });

  it('审核中推送：结果带新预览与重新打开的讨论，给审核过的人写「有新版本」，清掉自动合并', async () => {
    const { desk, state, run } = await bench();
    await registerBranch(desk, owner, 'a', [office]);
    const { candidate } = await submitBranch(desk, owner, 'a');
    await approve(desk, second, 'pr-a');
    await desk.database.transaction(async (_store, app) => app.write().addSubscriber(deskPartition, 'pr-a', reviewer));
    const thread: Thread = {
      id: 'th-1',
      prId: 'pr-a',
      candidateId: candidate.candidateId,
      recordId: 'cat',
      field: 'name',
      required: true,
      resolved: true,
      resolvedCandidateId: candidate.candidateId,
      revision: 3,
      comments: []
    };
    state().threads[key('th-1')] = thread;
    const upload = uploadOf(desk, owner, 'a', [category('update', 'cat', { name: '办公二' }, { name: '办公' })]);
    const { result, notices, audit, signal } = await run(owner, upload);
    const { candidateId } = await previewOf(desk, 'pr-a');
    expect(candidateId).not.toBe(candidate.candidateId);
    expect(result).toEqual({
      taskId: 'a',
      head: headOf(desk, 'tasks/a'),
      preview: { prId: 'pr-a', candidateId, conflictCount: 0, checkCount: 0, reopenedThreads: ['th-1'] }
    });
    expect(notices).toEqual([['new-version', second]]);
    expect(state().threads[key('th-1')]).toEqual({ ...thread, resolved: false, revision: 4 });
    expect(audit.map(event => event.action)).toEqual(['upload']);
    expect(signal).toEqual({
      kinds: ['tasks', 'prs', 'details', 'notices', 'audit'],
      prIds: ['pr-a'],
      noticeUserIds: [second]
    });
  });

  it('开着自动合并时推送：结果写明清掉的是谁开启的，因为来源更新；开启者收到失效的通知', async () => {
    const { desk, run } = await bench();
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    await enableAutoMerge(desk, merger, 'pr-a');
    const { result, notices } = await run(owner, uploadOf(desk, owner, 'a', [category('insert', 'n', { name: '新' })]));
    expect(result['autoMergeCleared']).toEqual({ prId: 'pr-a', by: merger, reason: 'source-updated' });
    expect(notices).toEqual([['auto-merge-lapsed', merger]]);
  });

  it('并发的写入先提交、累加之后越过配额：整笔拒绝，一样都不留下', async () => {
    const { desk, state, run, race } = await bench();
    const head = await registerBranch(desk, owner, 'a', [office]);
    const upload = uploadOf(desk, owner, 'a', [category('insert', 'n', { name: '新' })]);
    const [commit] = (upload as Extract<FinishedCommand, { type: 'upload' }>).commits;
    const { usage } = state().workbenches[key()];
    // 守卫读到的用量放得下二十个这样的版本（写入者的份额是配额的 20%，也够）；并发的那一条先写进来，只差一个字节放不下
    const bytes = commitBytes(commit);
    const storage = usage.storage + 20 * bytes;
    const raced = 19 * bytes + 1;
    state().workbenches[key()] = { ...state().workbenches[key()], quota: { versions: null, storage } };
    race(app => app.addUsage(deskPartition, { versions: 0, storage: raced }, null));
    const error = await teamRejection(run(owner, upload));
    expect(error.details).toMatchObject({
      problem: 'ext:limit',
      item: 'storage',
      used: usage.storage + raced,
      quota: storage
    });
    expect(headOf(desk, 'tasks/a')).toBe(head);
    expect(state().workbenches[key()].usage).toEqual(usage);
    expect(state().audit[key()]).toBeUndefined();
    expect(state().version[key()]).toBeUndefined();
  });
});

describe('建变更请求、送审与改状态', () => {
  it('建草稿：变更请求标识与分支头；作者之外没有人收到通知', async () => {
    const { desk, run } = await bench();
    const head = await registerBranch(desk, owner, 'a', [office]);
    const draft = command('pr', { id: 'pr-a', taskId: 'a', title: '草稿', description: '说明', target: 'shared' });
    const { result, notices, audit, signal } = await run(owner, draft);
    expect(result).toEqual({ prId: 'pr-a', head });
    expect(notices).toEqual([]);
    expect(audit[0].details).toMatchObject({ id: 'pr-a', taskId: 'a', title: '草稿', target: 'shared' });
    expect(signal).toEqual({ kinds: ['prs', 'audit'], prIds: ['pr-a'], noticeUserIds: [] });
  });

  it('一步送审与送审一条草稿：同一种结果，给能审核的人各写一条「被请求审核」', async () => {
    const { desk, state, run } = await bench();
    const head = await registerBranch(desk, owner, 'a', [office]);
    const submit = (id: string, taskId: string, expectedSource: string, title = '上架') =>
      command('submit', { id, taskId, title, description: '说明', expectedSource }, `admin-submit-${id}`);
    const first = await run(owner, submit('pr-a', 'a', head));
    const requested = [reviewer, second, merger, admin].map(userId => ['review-requested', userId]);
    expect(first.result).toEqual({
      prId: 'pr-a',
      revision: 0,
      head,
      candidateId: (await previewOf(desk, 'pr-a')).candidateId,
      conflictCount: 0,
      checkCount: 0,
      reopenedThreads: []
    });
    expect(first.notices.toSorted()).toEqual(requested.toSorted());
    expect(first.signal).toMatchObject({ kinds: ['prs', 'details', 'notices', 'audit'], prIds: ['pr-a'] });
    const other = await registerBranch(desk, colleague, 'b', [category('insert', 'b', { name: '乙' })]);
    await run(colleague, command('pr', { id: 'pr-b', taskId: 'b', title: '旧', description: '', target: 'shared' }));
    const second_ = await run(colleague, submit('pr-b', 'b', other, '新标题'));
    expect(second_.result).toEqual({
      prId: 'pr-b',
      revision: state().pullMeta[key('pr-b')].revision,
      head: other,
      candidateId: (await previewOf(desk, 'pr-b')).candidateId,
      conflictCount: 0,
      checkCount: 0,
      reopenedThreads: []
    });
    expect(second_.notices.toSorted()).toEqual(requested.toSorted());
    expect(second_.audit[0].details).toMatchObject({ id: 'pr-b', taskId: 'b', title: '新标题', expectedSource: other });
  });

  it('撤回为草稿、关闭、再关闭一次与重新送审：开着的自动合并记下为什么清掉，同状态平台不动、Admin 照常收尾', async () => {
    const { desk, state, run } = await bench();
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    const revision = () => state().pullMeta[key('pr-a')].revision;
    const move = (status: 'draft' | 'review' | 'closed') =>
      command('pr_state', { prId: 'pr-a', status, expectedRevision: revision() }, `admin-${status}-${revision()}`);
    await enableAutoMerge(desk, merger, 'pr-a');
    const withdrawn = await run(owner, move('draft'));
    expect(withdrawn.result).toEqual({
      prId: 'pr-a',
      revision: revision(),
      at: expect.any(Number),
      autoMergeCleared: { prId: 'pr-a', by: merger, reason: 'withdrawn' }
    });
    expect(withdrawn.notices).toContainEqual(['auto-merge-lapsed', merger]);
    const back = await run(owner, move('review'));
    expect(back.result).toMatchObject({ prId: 'pr-a', revision: revision(), conflictCount: 0, reopenedThreads: [] });
    expect(back.notices.map(([kind]) => kind)).toEqual(Array(4).fill('review-requested'));
    const closed = await run(owner, move('closed'));
    expect(closed.result).toEqual({ prId: 'pr-a', revision: revision(), at: expect.any(Number) });
    const previous = revision();
    const again = await run(owner, move('closed'));
    expect(again.result).toEqual({ prId: 'pr-a', revision: previous + 1, at: 1 });
    expect(again.signal).toEqual({ kinds: ['prs', 'audit'], prIds: ['pr-a'], noticeUserIds: [] });
  });

  it('重新生成预览：预览、修订号与重新打开的讨论；审计只记冲突选择的条数', async () => {
    const { desk, state, run } = await bench();
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    const { revision } = state().pullMeta[key('pr-a')];
    const { result, notices, audit, signal } = await run(
      owner,
      command('candidate', { prId: 'pr-a', expectedRevision: revision, resolutions: [] })
    );
    const { candidateId } = await previewOf(desk, 'pr-a');
    expect(result).toEqual({ candidateId, revision: revision + 1, reopenedThreads: [] });
    expect(notices).toEqual([]);
    expect(audit[0].details).toMatchObject({ prId: 'pr-a', expectedRevision: revision, resolutionCount: 0 });
    expect(signal).toEqual({ kinds: ['prs', 'details', 'audit'], prIds: ['pr-a'], noticeUserIds: [] });
  });
});

describe('审核', () => {
  const stage = (id: string, reviewers: string[], after: string[] = []): Stage => ({
    id,
    name: id,
    minimum: 1,
    reviewers,
    after
  });
  const review = (
    preview: Awaited<ReturnType<typeof previewOf>>,
    decision: 'approve' | 'request_changes',
    expectedRevision = 0
  ) =>
    command('review', {
      prId: 'pr-a',
      candidateId: preview.candidateId,
      expectedSource: preview.expectedSource,
      decision,
      reason: '看过了',
      expectedRevision
    });

  it('批准让后续阶段可以审核：审核者加进订阅者，订阅者收到通知，后续阶段的人收到「可以审核了」', async () => {
    const stages = [stage('first', [reviewer]), stage('second', [second], ['first'])];
    const { desk, state, run } = await bench({ ...reviewPolicy, stages });
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    const { result, notices, audit, signal } = await run(reviewer, review(await previewOf(desk, 'pr-a'), 'approve'));
    const [entry] = Object.values(state().reviewMeta);
    expect(result).toEqual({ reviewId: entry.id, revision: 1 });
    expect(state().pullMeta[key('pr-a')].subscribers).toEqual([owner, reviewer]);
    expect(notices).toContainEqual(['stage-ready', second]);
    expect(notices).toContainEqual(['change-request', owner]);
    expect(audit.map(event => event.action)).toEqual(['review']);
    expect(signal).toMatchObject({ kinds: ['prs', 'details', 'notices', 'audit'], prIds: ['pr-a'] });
  });

  it('退回修改给作者写「被退回」，不再另收订阅者的通用通知；撤销阻塞意见只有审核标识', async () => {
    const { desk, state, run } = await bench();
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    const returned = await run(reviewer, review(await previewOf(desk, 'pr-a'), 'request_changes'));
    expect(returned.notices).toEqual([['returned', owner]]);
    const dismissed = await run(
      admin,
      command('dismiss', { prId: 'pr-a', reviewerId: reviewer, reason: '误会', expectedRevision: 1 })
    );
    const metas = Object.values(state().reviewMeta).map(meta => meta.id);
    expect(dismissed.result).toEqual({ reviewId: metas[1] });
    expect(dismissed.signal).toEqual({ kinds: ['details', 'audit'], prIds: ['pr-a'], noticeUserIds: [] });
    expect(dismissed.audit[0].details).toMatchObject({ reviewerId: reviewer, reason: '误会', expectedRevision: 1 });
  });

  it('最后一个批准触发自动合并：结果带合并的那一份（合并人是开启者），审计两条、同一个操作 ID', async () => {
    const { desk, state, run } = await bench();
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    await enableAutoMerge(desk, merger, 'pr-a');
    const preview = await previewOf(desk, 'pr-a');
    const { result, audit, signal } = await run(reviewer, review(preview, 'approve'));
    const [entry] = Object.values(state().reviewMeta);
    expect(result).toEqual({
      reviewId: entry.id,
      revision: 1,
      autoMerged: {
        head: headOf(desk, trunkRef),
        prId: 'pr-a',
        taskId: 'a',
        candidateId: preview.candidateId,
        source: preview.expectedSource,
        policy: { version: 1, stages: reviewPolicy.stages },
        approvals: [entry.id],
        mergedBy: merger,
        trigger: 'auto_merge'
      }
    });
    expect(audit.map(event => [event.action, event.actorId, event.operationId])).toEqual([
      ['review', reviewer, 'admin-review'],
      ['merge', reviewer, 'admin-review']
    ]);
    expect(audit[1].details).toMatchObject({ approvedBy: [reviewer], result: { trigger: 'auto_merge' } });
    expect(signal).toMatchObject({ kinds: ['prs', 'details', 'shared', 'notices', 'audit'] });
    expect(state().workbenches[key()].usage.versions).toBe(1);
  });

  it('开启者失去合并权：批准照记，结果写明自动合并为什么失效', async () => {
    const { desk, run } = await bench();
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    await enableAutoMerge(desk, merger, 'pr-a');
    desk.database.member(deskPartition.teamId, merger, ['read', 'edit', 'comment', 'review']);
    const { result, notices } = await run(reviewer, review(await previewOf(desk, 'pr-a'), 'approve'));
    expect(result).toMatchObject({ autoMergeLapsed: { prId: 'pr-a', by: merger, reason: 'permission' } });
    expect(notices).toContainEqual(['auto-merge-lapsed', merger]);
    expect(headOf(desk, trunkRef)).toBe('root');
  });
});

describe('合并', () => {
  it('合并：主干头、批准与合并人；作者收到「已合并」，审核者是订阅者；合并不算审核明细的改动', async () => {
    const { desk, state, run } = await bench({ ...reviewPolicy, keepApprovals: true });
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    await approve(desk, reviewer, 'pr-a');
    await desk.database.transaction(async (_store, app) => app.write().addSubscriber(deskPartition, 'pr-a', reviewer));
    const preview = await previewOf(desk, 'pr-a');
    const { result, notices, audit, signal } = await run(merger, command('merge', { prId: 'pr-a', ...preview }));
    const [entry] = Object.values(state().reviewMeta);
    expect(result).toEqual({
      head: headOf(desk, trunkRef),
      prId: 'pr-a',
      taskId: 'a',
      candidateId: preview.candidateId,
      source: preview.expectedSource,
      policy: { version: 1, stages: reviewPolicy.stages, keepApprovals: true },
      approvals: [entry.id],
      approvalPreviews: [
        { reviewId: entry.id, originalCandidateId: preview.candidateId, mergedCandidateId: preview.candidateId }
      ],
      mergedBy: merger
    });
    expect(notices).toEqual([
      ['merged', owner],
      ['change-request', reviewer]
    ]);
    expect(audit[0].details).toMatchObject({ approvedBy: [reviewer], expectedTarget: preview.expectedTarget });
    expect(signal).toEqual({
      kinds: ['prs', 'shared', 'notices', 'audit'],
      prIds: ['pr-a'],
      noticeUserIds: [owner, reviewer].toSorted()
    });
  });

  it('批准并合并：一条命令写批准与合并两条审计，结果是两步的并集', async () => {
    const { desk, state, run } = await bench();
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    const preview = await previewOf(desk, 'pr-a');
    const { result, notices, audit } = await run(
      merger,
      command('approve_merge', { prId: 'pr-a', ...preview, reason: '可以', expectedRevision: 0 })
    );
    const [entry] = Object.values(state().reviewMeta);
    expect(result).toMatchObject({
      head: headOf(desk, trunkRef),
      reviewId: entry.id,
      revision: 1,
      approvals: [entry.id],
      mergedBy: merger,
      trigger: 'approve_merge'
    });
    expect(notices).toEqual([['merged', owner]]);
    expect(audit.map(event => [event.action, event.operationId])).toEqual([
      ['review', 'admin-approve_merge'],
      ['merge', 'admin-approve_merge']
    ]);
    expect(state().version[key()]).toEqual({ revision: 1, auditCount: 2 });
  });

  it('一键合并：标识由平台生成；主干的用量越过 80% 时管理员收到「用量接近上限」，只写越过的那一次', async () => {
    const { desk, state, run } = await bench(directPolicy);
    // 上限的 80% 是 16：第一次合并到 15，第二次越过，第三次已经在上面
    const usage = { versions: 14, storage: 0 };
    state().workbenches[key()] = { ...state().workbenches[key()], quota: { versions: 20, storage: null }, usage };
    const landing = async (branch: string) => {
      const expectedSource = await registerBranch(desk, merger, branch, [category('insert', branch, { name: branch })]);
      return run(
        merger,
        command('merge_branch', { taskId: branch, title: branch, description: '', expectedSource }, `op-${branch}`)
      );
    };
    const first = await landing('a');
    const [pullId] = Object.keys(state().pullMeta).map(item => item.split('|')[2]);
    expect(first.result).toEqual({
      head: headOf(desk, trunkRef),
      prId: pullId,
      taskId: 'a',
      candidateId: expect.any(String),
      source: headOf(desk, 'tasks/a'),
      policy: { version: 1, stages: [] }
    });
    expect(first.notices).toEqual([]);
    expect(first.signal).toEqual({ kinds: ['prs', 'details', 'shared', 'audit'], prIds: [pullId], noticeUserIds: [] });
    const { notices, rows, signal } = await landing('b');
    expect(notices).toEqual([['quota-near-limit', admin]]);
    expect(rows[0].details).toEqual({ item: 'versions', used: 16, quota: 20 });
    expect(signal).toMatchObject({ kinds: ['prs', 'details', 'shared', 'notices', 'audit'], noticeUserIds: [admin] });
    expect((await landing('c')).notices).toEqual([]);
  });

  it('开关自动合并：关闭时交回的是开启的那一位，由别人关掉时他收到通知', async () => {
    const { desk, state, run } = await bench();
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    const flip = (enabled: boolean) =>
      command(
        'auto_merge',
        { prId: 'pr-a', enabled, expectedRevision: state().pullMeta[key('pr-a')].revision },
        `op-${enabled}`
      );
    const on = await run(merger, flip(true));
    expect(on.result).toEqual({ prId: 'pr-a', enabled: true, by: merger, revision: 1 });
    expect(on.notices).toEqual([['change-request', owner]]);
    const off = await run(admin, flip(false));
    expect(off.result).toEqual({ prId: 'pr-a', enabled: false, by: merger, revision: 2 });
    expect(off.notices).toContainEqual(['auto-merge-lapsed', merger]);
  });
});

describe('主干保护', () => {
  const stages = (...ids: string[]): Stage[] => ids.map(id => ({ id, name: id, minimum: 1, reviewers: [], after: [] }));

  it('改动前后的两份与档位；保留批准只在用户改了它或原来开着时记，与命令入口今天的相同', async () => {
    const { run } = await bench();
    const change = (expectedVersion: number, next: Stage[], keepApprovals?: boolean) =>
      run(
        admin,
        command(
          'policy',
          { stages: next, expectedVersion, ...(keepApprovals === undefined ? {} : { keepApprovals }) },
          `op-${expectedVersion}`
        )
      );
    const plain = await change(1, stages('a', 'b'));
    expect(plain.result).toEqual({
      policyVersion: 2,
      previousVersion: 1,
      previousStages: reviewPolicy.stages,
      from: 'review',
      to: 'staged'
    });
    expect(plain.notices.map(([kind]) => kind)).toEqual(Array(5).fill('protection'));
    expect(plain.audit[0].details).not.toHaveProperty('keepApprovals');
    expect(plain.signal).toMatchObject({ kinds: ['policy', 'notices', 'audit'], prIds: [] });
    const on = await change(2, stages('a', 'b'), true);
    expect(on.result).toMatchObject({ previousKeepApprovals: false, keepApprovals: true });
    expect(on.audit[0].details).toMatchObject({ keepApprovals: true });
    const kept = await change(3, stages('a'));
    expect(kept.result).toMatchObject({ previousKeepApprovals: true, keepApprovals: true });
    expect(kept.audit[0].details).not.toHaveProperty('keepApprovals');
    const off = await change(4, stages('a'), false);
    expect(off.result).toMatchObject({ previousKeepApprovals: true, keepApprovals: false });
    expect(off.audit[0].details).toMatchObject({ keepApprovals: false });
  });
});

describe('请求翻回命令', () => {
  const target = { pull: null, policy: {} };

  it('缺了一定带着的一项：按内部错误失败，不猜', () => {
    const input = { operationId: 'op', sourceRef: 'tasks/a', title: 't', description: '', expectedSourceHead: 'c' };
    const meta = { fingerprint: 'f'.repeat(64) };
    expect(() => adminCommandOf({ ...meta, type: 'merge_branch' }, input, target)).toThrow('expectedSource');
    expect(() => adminCommandOf({ ...meta, type: 'submit', expectedSource: 'c' }, input, target)).toThrow('pullId');
    expect(() =>
      adminCommandOf(
        { ...meta, type: 'pr_state', revision: 1 },
        { operationId: 'op', to: 'closed', expectedRevision: 1 },
        target
      )
    ).toThrow('the change request');
    expect(() =>
      adminCommandOf({ ...meta, type: 'merge_branch', expectedSource: 'c' }, { ...input, sourceRef: 'shared' }, target)
    ).toThrow('is not a branch');
  });
});

describe('输出的大小（平台随回执保存，上限 64 KiB）', () => {
  it('金样里每个成功的结果连同请求指纹都不超过 16 KiB', () => {
    expect(succeeded.length).toBeGreaterThan(40);
    const sizes = succeeded.map(step => {
      // 金样把标识换成了占位（`<commit:1>`），按 64 个字符（最长的标识与散列）量
      const admin = JSON.stringify(step.body).replaceAll(/<[^<>"]+>/g, '0'.repeat(64));
      const output = `{"admin":${admin},"fingerprint":"${'0'.repeat(64)}"}`;
      return new TextEncoder().encode(output).byteLength;
    });
    expect(Math.max(...sizes)).toBeLessThanOrEqual(16 * 1024);
  });

  /** 阶段数与阶段名都写到上限的主干保护：20 个阶段，每个阶段名 10000 个字符（D-44），约 600 KB。 */
  const largest: Stage[] = Array.from({ length: 20 }, (_, index) => ({
    id: `s${index}`,
    name: '审'.repeat(10_000),
    minimum: 1,
    reviewers: [],
    after: []
  }));
  const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

  /** 主干保护改成写到上限的那一份，每个阶段要一个人批准；送审之后还差最后一个人，交回那个人。 */
  async function almostApproved({ desk, state, run }: Awaited<ReturnType<typeof bench>>) {
    await run(admin, command('policy', { stages: largest, expectedVersion: 1 }));
    await registerBranch(desk, owner, 'a', [office]);
    await submitBranch(desk, owner, 'a');
    const [last, ...others] = largest.map((_, index) => `u-listed-${index}`);
    for (const id of [last, ...others]) {
      desk.database.member(deskPartition.teamId, id, ['read', 'comment', 'review']);
      const { generation } = desk.database.state.members[`${deskPartition.teamId}|${id}`];
      state().members[key(id)] = { ...state().members[key(reviewer)], id, generation };
    }
    for (const id of others) await approve(desk, id, 'pr-a');
    return last;
  }

  /** 三种写进主干的命令：铺好最后一步，交回谁发哪条命令。 */
  type Landing = (desk: AdminDesk, last: string) => Promise<readonly [userId: string, command: FinishedCommand]>;
  const merging: Landing = async (desk, last) => {
    await approve(desk, last, 'pr-a');
    return [merger, command('merge', { prId: 'pr-a', ...(await previewOf(desk, 'pr-a')) })];
  };
  const approving: Landing = async desk => {
    const preview = await previewOf(desk, 'pr-a');
    return [merger, command('approve_merge', { prId: 'pr-a', ...preview, reason: '', expectedRevision: 0 })];
  };
  const triggering: Landing = async (desk, last) => {
    await enableAutoMerge(desk, merger, 'pr-a');
    const { candidateId, expectedSource } = await previewOf(desk, 'pr-a');
    const decision = { decision: 'approve', reason: '', expectedRevision: 0 } as const;
    return [last, command('review', { prId: 'pr-a', candidateId, expectedSource, ...decision })];
  };

  it.each<[string, Landing]>([
    ['合并', merging],
    ['批准并合并', approving],
    ['批准触发自动合并', triggering]
  ])('主干保护写到最大时照样能%s，之后也改得短：平台只存它的修订号，全文在审计里', async (_name, prepare) => {
    const at = await bench();
    const landing = await at.run(...(await prepare(at.desk, await almostApproved(at))));
    const mergeOf = (value: Record<string, unknown>) => (value['autoMerged'] ?? value) as Record<string, unknown>;
    expect(mergeOf(landing.stored)['policy']).toEqual({ version: 2 });
    expect(mergeOf(landing.result)).toMatchObject({
      head: headOf(at.desk, trunkRef),
      policy: { version: 2, stages: largest }
    });
    const shortened = await at.run(admin, command('policy', { stages: [], expectedVersion: 2 }, 'op-short'));
    const versions = { policyVersion: 3, previousVersion: 2, from: 'staged', to: 'none' };
    expect(shortened.stored).toEqual(versions);
    expect(shortened.result).toEqual({ ...versions, previousStages: largest });
    for (const { stored } of [landing, shortened]) expect(bytesOf(stored)).toBeLessThan(4 * 1024);
  });
});
