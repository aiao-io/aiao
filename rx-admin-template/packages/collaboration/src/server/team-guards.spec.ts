/**
 * 平台命令在写之前的 Admin 守卫（ADMIN-US-290 阶段 E2，构建计划 X6、X7、X21、T19）：每种走平台的变更请求与工作台命令按翻译层
 * （`team-commands/request.ts`）翻成平台的请求、照平台的解析核对过，再以平台交给 `beforePullCommand` 的样子交给 `guardPullCommand()`。
 *
 * 守卫表的每一行都写明第一个拒绝的错误码、说明与详情，并与同一份规则直接用在 Admin 命令上（解析、读状态、`teamGuards()`，不经平台的请求）在同一个
 * 现场给出的逐项相同，几条规则同时不满足时先报哪一条也一样。金样里由守卫给出的拒绝，这张表一条不少。
 */
import type { TeamMergePolicy, TeamPull, TeamPullView, TeamWorkbench } from '@aiao/rx-plugin-team';
import { TeamCommitError, type TeamJsonObject, type TeamPullCommandCheck } from '@aiao/rx-plugin-team/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CollaborationError, type Identity, type Member, type Stage, type Thread } from '../model.js';
import { platformMetaTypes } from '../team-commands/families.js';
import { taskRef, type TeamRequestFacts } from '../team-commands/request.js';
import { authorize } from './access.js';
import {
  adminDesk,
  category,
  directPolicy,
  headOf,
  historyExtension,
  landOnTrunk,
  loadedState,
  pushBranch,
  regenerate,
  registerBranch,
  reviewPolicy,
  submitBranch,
  type AdminDesk
} from './admin-desk.testing.js';
import { parseTeamCommand } from './input.js';
import { adminKey, type AdminAppState, type AdminCommandStore, type TxScratch } from './team-app-store.js';
import { adminErrorOf, adminMessages } from './team-errors.js';
import type { FinishedPullCommand } from './team-finish.js';
import { adminMetaOf, guardPullCommand, rulesOf } from './team-guards.js';
import { afterGuards, checkOf, refusedBeforeHook, targetOf } from './team-guards.testing.js';
import { teamGuards } from './team-rules.js';
import { deskMembers, deskPartition, type TeamUnit } from './team-server.testing.js';

const { owner, colleague, reviewer, second, merger, admin } = deskMembers;
const key = (...rest: readonly (string | number)[]) => adminKey(deskPartition, ...rest);
const identity = (id: string): Identity => ({ id, email: '', verified: true });
const moved = adminMessages.stale;
const expired = adminMessages.previewExpired;
const denied = adminMessages.noPermission;
const notOwner = adminMessages.ownerOnly;

// ———————————————————————————————————————— 现场 ————————————————————————————————————————

/** 一个初始化好的工作台。 */
interface Scene {
  readonly desk: AdminDesk;
  readonly root: string;
  readonly state: () => AdminAppState;
}
/** 装了常设扩展的工作台：铺垫都经平台的命令，附表由扩展写。 */
async function scene(policy: TeamMergePolicy = reviewPolicy): Promise<Scene> {
  const { extension } = historyExtension({ after: () => Promise.resolve() });
  const { desk, root, admin: state } = await adminDesk(extension, policy);
  return { desk, root, state };
}

/** 平台此刻存着的一条变更请求；没有为 `null`。 */
const pullOf = ({ desk }: Scene, pullId: string): TeamPull | null => desk.database.state.pulls[key(pullId)] ?? null;
/** Admin 编号的修订号。 */
const revisionOf = ({ state }: Scene, pullId: string) => state().pullMeta[key(pullId)].revision;

/** 改一条分支的登记与状态。 */
const amend = ({ state }: Scene, branch: string, change: Partial<AdminAppState['tasks'][string]>) => {
  state().tasks[key(branch)] = { ...state().tasks[key(branch)], ...change };
};
/** 另一条分支接替了这条。 */
const succeededBy = ({ state }: Scene, branch: string, successor: string) => {
  const row = state().tasks[key(branch)];
  state().tasks[key(successor)] = { ...row, id: successor, name: successor, succeededFrom: branch };
};
/** 分支还没有推送过版本：头就是起点。 */
const emptied = (at: Scene, branch: string) => amend(at, branch, { base: headOf(at.desk, taskRef(branch)) });
/** 来源链超过上限：这条分支往上另有 101 条来源分支。 */
function deepLineage(at: Scene, branch: string): void {
  const row = at.state().tasks[key(branch)];
  const ids = Array.from({ length: 101 }, (_, index) => `origin-${index}`);
  amend(at, branch, { originTaskId: ids[0] });
  for (const [index, id] of ids.entries()) {
    at.state().tasks[key(id)] = { ...row, id, name: id, originTaskId: ids[index + 1] ?? null };
    at.desk.database.state.refs[key(taskRef(id))] = { head: at.root, revision: 1, updatedBy: owner };
  }
}

/** 只新增一条同名分类的分支，还没送审。 */
const branch = ({ desk }: Scene, userId: string, name = 'a') =>
  registerBranch(desk, userId, name, [category('insert', `c-${name}`, { name })]);
/** 建分支并送审，变更请求是 `pr-<分支>`。 */
async function submitted(at: Scene, userId: string, name = 'a'): Promise<string> {
  await branch(at, userId, name);
  await submitBranch(at.desk, userId, name);
  return `pr-${name}`;
}
/** 在已有的分支上建草稿。 */
const drafted = ({ desk }: Scene, userId: string, name = 'a', pullId = `pr-${name}`) =>
  desk.post(userId, 'pulls', { pullId, sourceRef: taskRef(name), title: name, description: '', draft: true });
/** 平台的一步：预期修订号现读。 */
const stepOf = (at: Scene, userId: string, pullId: string, action: string, body: Record<string, unknown> = {}) =>
  at.desk.post(userId, `pulls/${pullId}/${action}`, { expectedRevision: pullOf(at, pullId)?.revision, ...body });
/** 关闭。 */
const closed = (at: Scene, pullId: string) => stepOf(at, merger, pullId, 'close');

/** 当前合并预览的标识与两边的版本。 */
function previewOf(at: Scene, pullId: string) {
  const { candidateId } = at.state().pullMeta[key(pullId)];
  if (candidateId === null) throw new Error(`${pullId} has no preview`);
  const { source, target } = at.desk.database.state.candidates[key(candidateId)];
  return { candidateId, expectedSource: source, expectedTarget: target };
}
/** 批准或退回修改（铺垫）：预期修订号是这名审核者在这条变更请求上给过几次。 */
const judge = (at: Scene, userId: string, pullId: string, verdict: 'approve' | 'request_changes') => {
  const given = (at.desk.database.state.reviews[key(pullId)] ?? []).filter(item => item.reviewerId === userId);
  return at.desk.post(userId, `pulls/${pullId}/reviews`, {
    verdict,
    candidateId: previewOf(at, pullId).candidateId,
    reason: '看过了',
    expectedRevision: given.length
  });
};
/** 合并当前预览（铺垫）。 */
const mergeNow = (at: Scene, userId: string, pullId: string) => {
  const { candidateId, expectedSource, expectedTarget } = previewOf(at, pullId);
  const heads = { expectedSourceHead: expectedSource, expectedTargetHead: expectedTarget };
  return at.desk.post(userId, `pulls/${pullId}/merge`, { candidateId, ...heads });
};
/** 经审核把一条新分支合进主干（主干保护为一个阶段一人批准时）。 */
async function landed(at: Scene, name: string, units: readonly TeamUnit[]): Promise<void> {
  await registerBranch(at.desk, merger, name, units);
  await submitBranch(at.desk, merger, name);
  await judge(at, second, `pr-${name}`, 'approve');
  await mergeNow(at, merger, `pr-${name}`);
}
const officeName = (after: string, before: string) => category('update', 'office', { name: after }, { name: before });
/** 送审一条与主干在同一处字段冲突的变更请求 `pr-a`（经审核推进主干）。 */
async function conflicted(at: Scene, userId = owner): Promise<string> {
  await landed(at, 'seed', [category('insert', 'office', { name: '办公' })]);
  await registerBranch(at.desk, userId, 'a', [officeName('分支', '办公')]);
  await landed(at, 'trunk', [officeName('主干', '办公')]);
  await submitBranch(at.desk, userId, 'a');
  return 'pr-a';
}
/** 有合并权的人在冲突处手动填写了取值，生成了没有冲突的预览。 */
const customised = (at: Scene, userId: string, value = '手填') =>
  stepOf(at, userId, 'pr-a', 'candidates', {
    resolutions: [
      { namespace: 'assets', entity: 'AssetCategory', entityId: 'office', field: 'name', choice: 'custom', value }
    ]
  });
/** 送审一条检查不通过的变更请求 `pr-a`：与主干上的分类重名。 */
async function duplicated(at: Scene, userId = owner): Promise<string> {
  await landed(at, 'seed', [category('insert', 'office', { name: '办公' })]);
  await registerBranch(at.desk, userId, 'a', [category('insert', 'dup', { name: '办公' })]);
  await submitBranch(at.desk, userId, 'a');
  return 'pr-a';
}
const duplicateChecks = [{ recordId: 'office', field: 'name', message: '名称必须唯一' }];
/** 换成这几个审批阶段，再重新生成 `pr-a` 的预览（改了主干保护，之前的预览就过期了）。 */
async function protectedBy(at: Scene, ...stages: Stage[]): Promise<void> {
  const { policyRevision } = at.desk.database.state.workbenches[key()];
  const rules = { ...reviewPolicy, stages };
  await at.desk.post(admin, 'workbench/policy', { expectedRevision: policyRevision, policy: rules });
  await regenerate(at.desk, merger, 'pr-a');
}
/** 送审一条没有改动的变更请求 `pr-a`：新增又删掉。 */
async function unchanged(at: Scene): Promise<string> {
  await branch(at, owner);
  await pushBranch(at.desk, owner, 'a', [category('delete', 'c-a', null, { name: 'a' })]);
  await submitBranch(at.desk, owner, 'a');
  return 'pr-a';
}
/** 变更请求上必须处理、还没解决的讨论。 */
const requiredThread = ({ state }: Scene, pullId: string) => {
  const thread: Thread = {
    id: 'th-1',
    prId: pullId,
    candidateId: null,
    recordId: null,
    field: null,
    required: true,
    resolved: false,
    revision: 0,
    comments: []
  } as unknown as Thread;
  state().threads[key('th-1')] = thread;
};
/** 拦截项写明的位置：分支 `a` 上的变更请求 `pr-a`。 */
const place = { prId: 'pr-a', title: 'a', taskId: 'a', branch: 'a' };
/** 换掉一名成员的权限（Admin 的成员行是平台成员表上的视图，两边一起改）。 */
const grant = ({ desk, state }: Scene, userId: string, permissions: Member['permissions']) => {
  state().members[key(userId)] = { ...state().members[key(userId)], permissions };
  desk.database.member(deskPartition.teamId, userId, permissions);
};

// ———————————————————————————————————————— 命令与平台的请求 ————————————————————————————————————————

type Fields<T extends FinishedPullCommand['type']> = Omit<
  Extract<FinishedPullCommand, { type: T }>,
  'operationId' | 'type'
>;
const command = <T extends FinishedPullCommand['type']>(type: T, fields: Fields<T>): FinishedPullCommand =>
  ({ type, operationId: `admin-${type}`, ...fields }) as unknown as FinishedPullCommand;

/** 翻译之前先读的平台状态（客户端也是这样读）；变更请求不在时照一条刚删掉的读。 */
function factsOf(at: Scene, sent: FinishedPullCommand): TeamRequestFacts {
  const pullId = targetOf(sent);
  const pull = pullId === null ? null : pullOf(at, pullId);
  const { candidates, workbenches } = at.desk.database.state;
  const candidateId = pull?.candidateId ?? null;
  return {
    draft:
      sent.type === 'submit' && pull !== null && pull.draft === true ? { revision: revisionOf(at, pull.pullId) } : null,
    view: {
      pull: pull ?? { revision: 0 },
      candidate: candidateId === null ? null : candidates[key(candidateId)]
    } as TeamPullView,
    workbench: { policy: workbenches[key()].policy } as TeamWorkbench
  };
}

/** 一条命令在此刻的现场上交给钩子的样子（见 `team-guards.testing.ts` 的 `checkOf()`）；`facts` 换掉读到的几项。 */
const checkIn = (
  at: Scene,
  sent: FinishedPullCommand,
  { raw = false, facts = {} }: { readonly raw?: boolean; readonly facts?: TeamRequestFacts } = {}
): Promise<TeamPullCommandCheck> => {
  const pullId = targetOf(sent);
  return checkOf(sent, { ...factsOf(at, sent), ...facts }, pullId === null ? null : pullOf(at, pullId), raw);
};

// ———————————————————————————————————————— 两条路径的第一个拒绝 ————————————————————————————————————————

/** 命令入口回给用户的拒绝。 */
interface Refusal {
  readonly error: string;
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}
const refusalOf = ({ code, message, details }: CollaborationError): Refusal => ({ error: code, message, details });

/** 跑一段工作，交回它的错误；没有拒绝为 `null`。 */
const caught = async (work: () => Promise<unknown>): Promise<unknown> => {
  try {
    await work();
    return null;
  } catch (error) {
    return error;
  }
};

/** 钩子只读：平台与 Admin 的状态前后相同，一把锁也没有取。交回拒绝与暂存。 */
async function guarded(at: Scene, userId: string, check: TeamPullCommandCheck) {
  const before = structuredClone(at.desk.database.state);
  let scratch: TxScratch = { before: null, rules: null };
  let loads = 0;
  const error = await caught(() =>
    at.desk.database.transaction(async (_store, binding) => {
      const app = new Proxy(binding.read(), {
        get: (target, name) => {
          if (name === 'loader') loads += 1;
          const value: unknown = Reflect.get(target, name, target);
          return typeof value === 'function' ? (value.bind(target) as unknown) : value;
        }
      }) as AdminCommandStore;
      scratch = app.scratch();
      await guardPullCommand({ app, partition: deskPartition, userId }, check);
    })
  );
  expect(at.desk.database.state).toEqual(before);
  expect(at.desk.database.lockLog.at(-1)).toEqual([]);
  return { error, scratch, loads };
}
/** 钩子的拒绝换回 Admin 的（浏览器也是这样换）；没有拒绝为 `null`。 */
async function hookRefusal(at: Scene, userId: string, check: TeamPullCommandCheck, type: FinishedPullCommand['type']) {
  const { error } = await guarded(at, userId, check);
  if (error === null) return null;
  if (!(error instanceof TeamCommitError)) throw error;
  expect(error.details['problem']).toMatch(/^ext:/);
  return refusalOf(adminErrorOf(error, { command: type }));
}
/** 同一份规则直接用在 Admin 命令上给出的拒绝，不经平台的请求：解析 → 读状态 → 查看权 → 守卫。 */
async function ruleRefusal(at: Scene, userId: string, sent: FinishedPullCommand): Promise<Refusal | null> {
  const user = identity(userId);
  const error = await caught(async () => {
    const parsed = parseTeamCommand(structuredClone(sent)) as FinishedPullCommand;
    const state = await loadedState(at.desk, loader => rulesOf(loader, parsed, user));
    authorize(state, user, 'read');
    teamGuards(state, user, parsed, {});
  });
  if (error === null) return null;
  if (!(error instanceof CollaborationError)) throw error;
  return refusalOf(error);
}

// ———————————————————————————————————————— 守卫表 ————————————————————————————————————————

/** 守卫表的一行。 */
interface Row {
  readonly name: string;
  /** 主干保护，缺省为一个阶段一人批准 */
  readonly policy?: TeamMergePolicy;
  /** 铺好现场，交回谁发哪条命令 */
  readonly prepare: (at: Scene) => Promise<readonly [userId: string, command: FinishedPullCommand]>;
  /** 第一个拒绝；`null` 是放行 */
  readonly refusal: readonly [error: string, message: string, details?: (at: Scene) => Record<string, unknown>] | null;
  /** 发送之前的翻译或平台自己的解析先拒绝这个请求，说法相同：钩子照样判，这里不经它们直接交给它 */
  readonly raw?: boolean;
}

const pr = (taskId = 'a', id = 'pr-new', title = '标题', description = '') =>
  command('pr', { id, taskId, title, description, target: 'shared' });
const submit = (at: Scene, taskId = 'a', id = 'pr-new', fields: Partial<Fields<'submit'>> = {}) => {
  const expectedSource = at.desk.head(taskRef(taskId)) ?? at.root;
  return command('submit', { id, taskId, title: '标题', description: '', expectedSource, ...fields });
};
const mergeBranch = (at: Scene, taskId = 'a', fields: Partial<Fields<'merge_branch'>> = {}) => {
  const expectedSource = at.desk.head(taskRef(taskId)) ?? at.root;
  return command('merge_branch', { taskId, title: '标题', description: '', expectedSource, ...fields });
};
const state = (at: Scene, prId: string, status: 'draft' | 'review' | 'closed', off = 0) =>
  command('pr_state', { prId, status, expectedRevision: revisionOf(at, prId) + off });
const candidate = (at: Scene, prId: string, off = 0, resolutions: Fields<'candidate'>['resolutions'] = []) =>
  command('candidate', { prId, expectedRevision: revisionOf(at, prId) + off, resolutions });
const review = (at: Scene, fields: Partial<Fields<'review'>> = {}) => {
  const { candidateId } = at.state().pullMeta[key('pr-a')];
  const expectedSource = headOf(at.desk, taskRef('a'));
  const base = { prId: 'pr-a', candidateId, expectedSource, decision: 'approve' as const, reason: '' };
  return command('review', { ...base, expectedRevision: 0, ...fields });
};
const dismiss = (fields: Partial<Fields<'dismiss'>> = {}) =>
  command('dismiss', { prId: 'pr-a', reviewerId: reviewer, reason: '误会', expectedRevision: 1, ...fields });
const merge = (at: Scene, fields: Partial<Fields<'merge'>> = {}) =>
  command('merge', { prId: 'pr-a', ...previewOf(at, 'pr-a'), ...fields });
const approveMerge = (at: Scene, fields: Partial<Fields<'approve_merge'>> = {}) =>
  command('approve_merge', { prId: 'pr-a', ...previewOf(at, 'pr-a'), reason: '', expectedRevision: 0, ...fields });
const autoMerge = (at: Scene, enabled: boolean, off = 0) =>
  command('auto_merge', { prId: 'pr-a', enabled, expectedRevision: revisionOf(at, 'pr-a') + off });
const stage = (id: string, reviewers: readonly string[] = [], after: readonly string[] = [], minimum = 1): Stage => ({
  id,
  name: id.toUpperCase(),
  minimum,
  reviewers: [...reviewers],
  after: [...after]
});
const policy = (at: Scene, fields: Partial<Fields<'policy'>> = {}) => {
  const { policyRevision } = at.desk.database.state.workbenches[key()];
  return command('policy', { stages: [stage('one')], expectedVersion: policyRevision, ...fields });
};
const staged = (...stages: Stage[]): TeamMergePolicy => ({ ...reviewPolicy, stages });
/** 一个阶段此刻的进度（没有批准）。 */
const waitingStage = { id: 'review', name: '审核', minimum: 1, approved: 0, approverIds: [], complete: false };
const sourceHead = (at: Scene) => ({ current: headOf(at.desk, taskRef('a')) });

const prRows: Row[] = [
  { name: '所有者建草稿：放行', prepare: async at => [owner, (await branch(at, owner), pr())], refusal: null },
  {
    name: '分支不存在',
    prepare: async () => [owner, pr('ghost')],
    refusal: ['not_found', adminMessages.noBranch]
  },
  {
    name: '没有编辑权',
    prepare: async at => [reviewer, (await branch(at, owner), pr())],
    refusal: ['forbidden', denied]
  },
  {
    name: '同事的分支，同时已归档：先报不是所有者',
    prepare: async at => {
      await branch(at, owner);
      amend(at, 'a', { archivedAt: 1 });
      return [colleague, pr()];
    },
    refusal: ['forbidden', notOwner]
  },
  {
    name: '已被接替，同时已删除：先报接替',
    prepare: async at => {
      await branch(at, owner);
      succeededBy(at, 'a', 'b');
      amend(at, 'a', { deletedAt: 1 });
      return [owner, pr()];
    },
    refusal: ['state', '此分支已被接替，请在更新后的分支上继续', () => ({ successorId: 'b' })]
  },
  {
    name: '已删除，同时已归档：先报删除',
    prepare: async at => {
      await branch(at, owner);
      amend(at, 'a', { archivedAt: 1, deletedAt: 2 });
      return [owner, pr()];
    },
    refusal: ['state', '此分支已删除']
  },
  {
    name: '已归档，同时已合并：先报归档',
    policy: directPolicy,
    prepare: async at => {
      await landOnTrunk(at.desk, 'a', [category('insert', 'c-a', { name: 'a' })]);
      amend(at, 'a', { archivedAt: 1 });
      return [merger, pr()];
    },
    refusal: ['state', '此分支已归档']
  },
  {
    name: '已合并，同时没有版本：先报合并',
    policy: directPolicy,
    prepare: async at => {
      await landOnTrunk(at.desk, 'a', [category('insert', 'c-a', { name: 'a' })]);
      emptied(at, 'a');
      return [merger, pr()];
    },
    refusal: ['state', adminMessages.merged]
  },
  {
    name: '没有推送过版本，同时标识已被占用：先报没有版本',
    prepare: async at => {
      await submitted(at, owner);
      await branch(at, owner, 'b');
      emptied(at, 'b');
      return [owner, pr('b', 'pr-a')];
    },
    refusal: ['empty', '先推送分支的修改再创建变更请求']
  },
  {
    name: '标识已被占用，同时分支上有进行中的：先报标识',
    prepare: async at => [owner, pr('a', await submitted(at, owner))],
    refusal: ['exists', adminMessages.requestIdTaken]
  },
  {
    name: '分支上有进行中的变更请求',
    prepare: async at => (await submitted(at, owner), [owner, pr()]),
    refusal: ['exists', adminMessages.openRequest]
  },
  {
    name: '标题让合并版本的说明超过上限，同时分支不存在：先报字段',
    prepare: async () => [owner, pr('ghost', 'pr-new', 'x'.repeat(9995))],
    refusal: ['invalid', adminMessages.invalidRequest]
  },
  {
    name: '说明里有孤立代理项',
    prepare: async at => (await branch(at, owner), [owner, pr('a', 'pr-new', '标题', '\ud800')]),
    refusal: ['invalid', adminMessages.invalidRequest]
  }
];

const submitRows: Row[] = [
  { name: '一步送审：放行', prepare: async at => (await branch(at, owner), [owner, submit(at)]), refusal: null },
  {
    name: '送审自己打开着的草稿：放行',
    prepare: async at => {
      await branch(at, owner);
      await drafted(at, owner);
      return [owner, submit(at, 'a', 'pr-a')];
    },
    refusal: null
  },
  {
    name: '分支不存在',
    prepare: async at => [owner, submit(at, 'ghost')],
    refusal: ['not_found', adminMessages.noBranch]
  },
  {
    name: '没有编辑权',
    prepare: async at => (await branch(at, owner), [reviewer, submit(at)]),
    refusal: ['forbidden', denied]
  },
  {
    name: '同事的分支，同时版本已变化：先报不是所有者',
    prepare: async at => (await branch(at, owner), [colleague, submit(at, 'a', 'pr-new', { expectedSource: at.root })]),
    refusal: ['forbidden', notOwner]
  },
  {
    name: '同事送审别人的草稿',
    prepare: async at => {
      await branch(at, owner);
      await drafted(at, owner);
      return [colleague, submit(at, 'a', 'pr-a')];
    },
    refusal: ['forbidden', notOwner]
  },
  {
    name: '已被接替，同时版本已变化：先报接替',
    prepare: async at => {
      await branch(at, owner);
      succeededBy(at, 'a', 'b');
      return [owner, submit(at, 'a', 'pr-new', { expectedSource: at.root })];
    },
    refusal: ['state', '此分支已被接替，请在更新后的分支上继续', () => ({ successorId: 'b' })]
  },
  {
    name: '已删除',
    prepare: async at => {
      await branch(at, owner);
      amend(at, 'a', { deletedAt: 1 });
      return [owner, submit(at)];
    },
    refusal: ['state', '此分支已删除']
  },
  {
    name: '已归档，同时版本已变化：先报归档',
    prepare: async at => {
      await branch(at, owner);
      amend(at, 'a', { archivedAt: 1 });
      return [owner, submit(at, 'a', 'pr-new', { expectedSource: at.root })];
    },
    refusal: ['state', '此分支已归档']
  },
  {
    name: '版本已变化，同时已合并：先报版本',
    prepare: async at => {
      await landed(at, 'a', [category('insert', 'c-a', { name: 'a' })]);
      return [merger, submit(at, 'a', 'pr-new', { expectedSource: at.root })];
    },
    refusal: ['stale', moved, sourceHead]
  },
  {
    name: '送审草稿时版本已变化',
    prepare: async at => {
      await branch(at, owner);
      await drafted(at, owner);
      return [owner, submit(at, 'a', 'pr-a', { expectedSource: at.root })];
    },
    refusal: ['stale', moved, sourceHead]
  },
  {
    name: '已合并，同时没有版本：先报合并',
    prepare: async at => {
      await landed(at, 'a', [category('insert', 'c-a', { name: 'a' })]);
      emptied(at, 'a');
      return [merger, submit(at)];
    },
    refusal: ['state', adminMessages.merged]
  },
  {
    name: '分支上有待审核的变更请求，同时没有版本：先报待审核的',
    prepare: async at => {
      await submitted(at, owner);
      emptied(at, 'a');
      return [owner, submit(at)];
    },
    refusal: ['exists', adminMessages.openRequest]
  },
  {
    name: '没有推送过版本',
    prepare: async at => {
      await branch(at, owner);
      emptied(at, 'a');
      return [owner, submit(at)];
    },
    refusal: ['empty', '先推送分支的修改再创建变更请求']
  },
  {
    name: '分支上另有一条草稿',
    prepare: async at => {
      await branch(at, owner);
      await drafted(at, owner);
      return [owner, submit(at, 'a', 'pr-other')];
    },
    refusal: ['exists', adminMessages.openRequest]
  },
  {
    name: '标识已被别的分支占用',
    prepare: async at => {
      await submitted(at, owner, 'b');
      await branch(at, owner);
      return [owner, submit(at, 'a', 'pr-b')];
    },
    refusal: ['exists', adminMessages.requestIdTaken]
  },
  {
    name: '标题让合并版本的说明超过上限，同时版本已变化：先报字段',
    prepare: async at => {
      await branch(at, owner);
      return [owner, submit(at, 'a', 'pr-new', { title: 'x'.repeat(9995), expectedSource: at.root })];
    },
    refusal: ['invalid', adminMessages.invalidRequest]
  },
  {
    name: '标题正好到上限：放行',
    prepare: async at => (await branch(at, owner), [owner, submit(at, 'a', 'pr-new', { title: 'x'.repeat(9994) })]),
    refusal: null
  },
  {
    name: '送审草稿时标题里有孤立代理项',
    prepare: async at => {
      await branch(at, owner);
      await drafted(at, owner);
      return [owner, submit(at, 'a', 'pr-a', { title: '标题\udc00' })];
    },
    refusal: ['invalid', adminMessages.invalidRequest]
  }
];

/** 合并者自己的分支 `a`，名下的变更请求 `pr-a` 已撤回。 */
async function withdrawn(at: Scene, before: () => Promise<unknown> | void = () => undefined): Promise<void> {
  await submitted(at, merger);
  await before();
  await closed(at, 'pr-a');
}
const mergeBranchRows: Row[] = [
  {
    name: '无需审核时合并自己的分支：放行',
    policy: directPolicy,
    prepare: async at => (await branch(at, merger), [merger, mergeBranch(at)]),
    refusal: null
  },
  {
    name: '分支不存在',
    policy: directPolicy,
    prepare: async at => [merger, mergeBranch(at, 'ghost')],
    refusal: ['not_found', adminMessages.noBranch]
  },
  {
    name: '没有编辑权',
    policy: directPolicy,
    prepare: async at => (await branch(at, merger), [reviewer, mergeBranch(at)]),
    refusal: ['forbidden', denied]
  },
  {
    name: '同事的分支',
    policy: directPolicy,
    prepare: async at => (await branch(at, merger), [admin, mergeBranch(at)]),
    refusal: ['forbidden', notOwner]
  },
  {
    name: '没有合并权，同时已归档：先报合并权',
    policy: directPolicy,
    prepare: async at => {
      await branch(at, owner);
      amend(at, 'a', { archivedAt: 1 });
      return [owner, mergeBranch(at)];
    },
    refusal: ['forbidden', adminMessages.noMergePermission]
  },
  {
    name: '已被接替',
    policy: directPolicy,
    prepare: async at => {
      await branch(at, merger);
      succeededBy(at, 'a', 'b');
      return [merger, mergeBranch(at)];
    },
    refusal: ['state', '此分支已被接替，请在更新后的分支上继续', () => ({ successorId: 'b' })]
  },
  {
    name: '已删除',
    policy: directPolicy,
    prepare: async at => {
      await branch(at, merger);
      amend(at, 'a', { deletedAt: 1 });
      return [merger, mergeBranch(at)];
    },
    refusal: ['state', '此分支已删除']
  },
  {
    name: '已归档，同时主干保护需要审核：先报归档',
    prepare: async at => {
      await branch(at, merger);
      amend(at, 'a', { archivedAt: 1 });
      return [merger, mergeBranch(at)];
    },
    refusal: ['state', '此分支已归档']
  },
  {
    name: '主干保护需要审核，同时版本已变化：先报保护',
    prepare: async at => (await branch(at, merger), [merger, mergeBranch(at, 'a', { expectedSource: at.root })]),
    refusal: ['state', adminMessages.reviewRequired]
  },
  {
    name: '版本已变化，同时已合并：先报版本',
    policy: directPolicy,
    prepare: async at => {
      await landOnTrunk(at.desk, 'a', [category('insert', 'c-a', { name: 'a' })]);
      return [merger, mergeBranch(at, 'a', { expectedSource: at.root })];
    },
    refusal: ['stale', moved, sourceHead]
  },
  {
    name: '已合并',
    policy: directPolicy,
    prepare: async at => {
      await landOnTrunk(at.desk, 'a', [category('insert', 'c-a', { name: 'a' })]);
      return [merger, mergeBranch(at)];
    },
    refusal: ['state', adminMessages.merged]
  },
  {
    name: '分支上有进行中的变更请求，它上面还有必须处理的讨论：先报进行中的',
    policy: directPolicy,
    prepare: async at => {
      await submitted(at, merger);
      requiredThread(at, 'pr-a');
      return [merger, mergeBranch(at)];
    },
    refusal: ['exists', adminMessages.openRequest]
  },
  {
    name: '没有推送过版本',
    policy: directPolicy,
    prepare: async at => {
      await branch(at, merger);
      emptied(at, 'a');
      return [merger, mergeBranch(at)];
    },
    refusal: ['empty', '这条分支还没有可合并的修改']
  },
  {
    name: '来源链过长，同时被退回修改：先报来源链',
    policy: directPolicy,
    prepare: async at => {
      await withdrawn(at, () => judge(at, reviewer, 'pr-a', 'request_changes'));
      deepLineage(at, 'a');
      return [merger, mergeBranch(at)];
    },
    refusal: ['limit', '来源链过长（超过 100 层），无法合并', () => ({ limit: 100 })]
  },
  {
    name: '撤回之前被退回修改，另有必须处理的讨论：先报退回修改，详情两类都列',
    policy: directPolicy,
    prepare: async at => {
      await withdrawn(at, () => judge(at, reviewer, 'pr-a', 'request_changes'));
      requiredThread(at, 'pr-a');
      return [merger, mergeBranch(at)];
    },
    refusal: [
      'review',
      '存在未解除的退回修改',
      () => ({ reviews: [{ ...place, reviewerId: reviewer }], threads: [{ ...place, threadId: 'th-1' }] })
    ]
  },
  {
    name: '撤回的变更请求上有必须处理的讨论',
    policy: directPolicy,
    prepare: async at => {
      await withdrawn(at);
      requiredThread(at, 'pr-a');
      return [merger, mergeBranch(at)];
    },
    refusal: ['thread', '必须处理的讨论尚未解决', () => ({ reviews: [], threads: [{ ...place, threadId: 'th-1' }] })]
  },
  {
    name: '标题让合并版本的说明超过上限，同时没有合并权：先报字段',
    policy: directPolicy,
    prepare: async at => (await branch(at, owner), [owner, mergeBranch(at, 'a', { title: 'x'.repeat(9995) })]),
    refusal: ['invalid', adminMessages.invalidRequest]
  }
];

const stateRows: Row[] = [
  {
    name: '撤回：放行',
    prepare: async at => [owner, state(at, await submitted(at, owner), 'draft')],
    refusal: null
  },
  {
    name: '关闭一条已关闭的（同状态）：放行',
    prepare: async at => {
      const prId = await submitted(at, owner);
      await closed(at, prId);
      return [owner, state(at, prId, 'closed')];
    },
    refusal: null
  },
  {
    name: '变更请求不存在',
    prepare: async () => [owner, command('pr_state', { prId: 'pr-ghost', status: 'closed', expectedRevision: 0 })],
    refusal: ['not_found', adminMessages.noRequest]
  },
  {
    name: '同事改状态，同时修订号已变化：先报没有权限',
    prepare: async at => [colleague, state(at, await submitted(at, owner), 'closed', 7)],
    refusal: ['forbidden', adminMessages.notManager]
  },
  {
    name: '审核者改状态',
    prepare: async at => [reviewer, state(at, await submitted(at, owner), 'closed')],
    refusal: ['forbidden', adminMessages.notManager]
  },
  {
    name: '修订号已变化，同时已合并：先报版本',
    prepare: async at => {
      await landed(at, 'a', [category('insert', 'c-a', { name: 'a' })]);
      return [merger, state(at, 'pr-a', 'closed', 1)];
    },
    refusal: ['stale', moved, at => ({ current: revisionOf(at, 'pr-a') })]
  },
  {
    name: '已合并的变更请求',
    prepare: async at => {
      await landed(at, 'a', [category('insert', 'c-a', { name: 'a' })]);
      return [merger, state(at, 'pr-a', 'review')];
    },
    refusal: ['state', '已合并的变更请求不能重开']
  },
  {
    name: '已在审核中，同时已归档：先报审核中',
    prepare: async at => {
      const prId = await submitted(at, owner);
      amend(at, 'a', { archivedAt: 1 });
      return [owner, state(at, prId, 'review')];
    },
    refusal: ['state', '变更请求已在审核中']
  },
  {
    name: '分支经另一条变更请求合并了，同时已归档：先报合并',
    prepare: async at => {
      await submitted(at, merger);
      await closed(at, 'pr-a');
      await at.desk.post(merger, 'pulls/submit', {
        pullId: 'pr-again',
        sourceRef: taskRef('a'),
        title: 'a',
        expectedSourceHead: headOf(at.desk, taskRef('a'))
      });
      await judge(at, second, 'pr-again', 'approve');
      await mergeNow(at, merger, 'pr-again');
      amend(at, 'a', { archivedAt: 1 });
      return [merger, state(at, 'pr-a', 'review')];
    },
    refusal: ['state', adminMessages.merged]
  },
  {
    name: '重开时分支已被接替',
    prepare: async at => {
      const prId = await submitted(at, owner);
      await closed(at, prId);
      succeededBy(at, 'a', 'b');
      return [owner, state(at, prId, 'draft')];
    },
    refusal: ['state', '此分支已被接替，请在更新后的分支上继续', () => ({ successorId: 'b' })]
  },
  {
    name: '重开时分支已删除',
    prepare: async at => {
      const prId = await submitted(at, owner);
      await closed(at, prId);
      amend(at, 'a', { deletedAt: 1 });
      return [owner, state(at, prId, 'review')];
    },
    refusal: ['state', '此分支已删除']
  },
  {
    name: '重开时分支已归档，同时另有进行中的：先报归档',
    prepare: async at => {
      const prId = await submitted(at, owner);
      await closed(at, prId);
      await drafted(at, owner, 'a', 'pr-other');
      amend(at, 'a', { archivedAt: 1 });
      return [owner, state(at, prId, 'review')];
    },
    refusal: ['state', '此分支已归档']
  },
  {
    name: '重开时分支上另有进行中的变更请求',
    prepare: async at => {
      const prId = await submitted(at, owner);
      await closed(at, prId);
      await drafted(at, owner, 'a', 'pr-other');
      return [owner, state(at, prId, 'draft')];
    },
    refusal: ['exists', adminMessages.openRequest]
  }
];

const officeChoice = [{ key: 'office/name', choice: 'source' as const }];
const candidateRows: Row[] = [
  {
    name: '掌舵人带着冲突选择重新生成：放行',
    prepare: async at => [owner, candidate(at, await conflicted(at), 0, officeChoice)],
    refusal: null
  },
  {
    name: '审核者刷新待刷新的预览：放行',
    prepare: async at => {
      const prId = await submitted(at, owner);
      await landed(at, 'trunk', [category('insert', 't', { name: '主干' })]);
      return [reviewer, candidate(at, prId)];
    },
    refusal: null
  },
  {
    name: '变更请求不存在',
    prepare: async () => [owner, command('candidate', { prId: 'pr-ghost', expectedRevision: 0, resolutions: [] })],
    refusal: ['not_found', adminMessages.noRequest]
  },
  {
    name: '已关闭，同时修订号已变化：先报关闭',
    prepare: async at => {
      const prId = await submitted(at, owner);
      await closed(at, prId);
      return [owner, candidate(at, prId, 3)];
    },
    refusal: ['state', adminMessages.closedOrMerged]
  },
  {
    name: '三项权限都没有的成员',
    prepare: async at => [colleague, candidate(at, await submitted(at, owner))],
    refusal: ['forbidden', adminMessages.notManager]
  },
  {
    name: '审核者带着冲突选择',
    prepare: async at => [reviewer, candidate(at, await conflicted(at), 0, officeChoice)],
    refusal: ['forbidden', adminMessages.notManager]
  },
  {
    name: '审核者刷新草稿，同时修订号已变化：先报先送审',
    prepare: async at => {
      await branch(at, owner);
      await drafted(at, owner);
      return [reviewer, candidate(at, 'pr-a', 2)];
    },
    refusal: ['state', adminMessages.submitFirst]
  },
  {
    name: '审核者刷新一份仍是当前的预览，修订号也已变化：先报版本',
    prepare: async at => [reviewer, candidate(at, await submitted(at, owner), 1)],
    refusal: ['stale', moved, at => ({ current: revisionOf(at, 'pr-a') })]
  },
  {
    name: '分支没有版本，同时预览仍是当前的：先报没有版本',
    prepare: async at => {
      const prId = await submitted(at, owner);
      emptied(at, 'a');
      return [reviewer, candidate(at, prId)];
    },
    refusal: ['empty', '分支没有已推送的版本']
  },
  {
    name: '审核者刷新一份仍是当前的预览',
    prepare: async at => [reviewer, candidate(at, await submitted(at, owner))],
    refusal: ['state', adminMessages.previewStillCurrent]
  },
  {
    name: '手动取值超过上限',
    prepare: async at => {
      const prId = await conflicted(at);
      return [owner, candidate(at, prId, 0, [{ key: 'office/name', choice: 'custom', value: 'x'.repeat(10001) }])];
    },
    refusal: ['invalid', adminMessages.invalidRequest]
  }
];

const twoStages = staged(stage('one', [reviewer]), stage('two', [second], ['one']));
const reviewRows: Row[] = [
  {
    name: '批准当前预览：放行',
    prepare: async at => (await submitted(at, owner), [reviewer, review(at)]),
    refusal: null
  },
  {
    name: '没有审核权',
    prepare: async at => (await submitted(at, owner), [colleague, review(at)]),
    refusal: ['forbidden', denied]
  },
  {
    name: '变更请求不存在',
    prepare: async at => {
      await submitted(at, owner);
      return [reviewer, review(at, { prId: 'pr-ghost' })];
    },
    refusal: ['not_found', adminMessages.noRequest]
  },
  {
    name: '已关闭，同时版本已变化：先报关闭',
    prepare: async at => {
      await submitted(at, owner);
      const sent = review(at, { expectedSource: at.root });
      await closed(at, 'pr-a');
      return [reviewer, sent];
    },
    refusal: ['state', adminMessages.closedOrMerged]
  },
  {
    name: '还是草稿，同时预览标识对不上：先报先送审',
    prepare: async at => {
      await branch(at, owner);
      await drafted(at, owner);
      return [reviewer, review(at, { candidateId: 'cand-x' })];
    },
    refusal: ['state', adminMessages.submitFirst]
  },
  {
    name: '不是当前的预览，同时版本已变化：先报预览过期',
    prepare: async at => {
      await submitted(at, owner);
      return [reviewer, review(at, { candidateId: 'cand-x', expectedSource: at.root })];
    },
    refusal: ['stale', expired]
  },
  {
    name: '看到的版本已变化，同时审核修订号也变了：先报版本（请求体里没有它，只在 meta 里）',
    prepare: async at => {
      await submitted(at, owner);
      return [reviewer, review(at, { expectedSource: at.root, expectedRevision: 4 })];
    },
    refusal: ['stale', moved, sourceHead]
  },
  {
    name: '审核修订号已变化，同时是作者：先报修订号',
    prepare: async at => (await submitted(at, merger), [merger, review(at, { expectedRevision: 2 })]),
    refusal: ['stale', moved, () => ({ current: 0 })]
  },
  {
    name: '作者',
    prepare: async at => (await submitted(at, merger), [merger, review(at)]),
    refusal: ['forbidden', adminMessages.ownReview]
  },
  {
    name: '历任所有者，同时写过版本：先报所有者',
    prepare: async at => {
      await submitted(at, owner);
      amend(at, 'a', { pastOwners: [reviewer], versionAuthors: [owner, reviewer] });
      return [reviewer, review(at)];
    },
    refusal: ['forbidden', adminMessages.ownerReview]
  },
  {
    name: '写过分支上的版本，同时不在名单里：先报写过版本',
    policy: staged(stage('one', [second])),
    prepare: async at => {
      await submitted(at, owner);
      amend(at, 'a', { versionAuthors: [owner, reviewer] });
      return [reviewer, review(at)];
    },
    refusal: ['forbidden', adminMessages.authorReview]
  },
  {
    name: '不在任何阶段的名单里，同时退回修改没写原因：先报名单',
    policy: staged(stage('one', [second])),
    prepare: async at => (await submitted(at, owner), [reviewer, review(at, { decision: 'request_changes' })]),
    refusal: ['forbidden', adminMessages.notListed]
  },
  {
    name: '批准没有带预览（平台的解析先以 invalid 拒绝）',
    prepare: async at => (await submitted(at, owner), [reviewer, review(at, { candidateId: null })]),
    refusal: ['candidate', '尚未生成最终合并预览，检查未通过'],
    raw: true
  },
  {
    name: '主干已前进，预览有冲突：先报预览过期',
    prepare: async at => {
      await conflicted(at);
      await landed(at, 'more', [category('insert', 'm', { name: '更多' })]);
      return [reviewer, review(at)];
    },
    refusal: ['stale', expired]
  },
  {
    name: '还有未解决的冲突',
    prepare: async at => (await conflicted(at), [reviewer, review(at)]),
    refusal: ['conflict', '还有未解决的冲突']
  },
  {
    name: '检查没有通过，同时前置阶段没有完成：先报检查',
    prepare: async at => {
      await duplicated(at);
      await protectedBy(at, stage('one', [reviewer]), stage('two', [second], ['one']));
      return [second, review(at)];
    },
    refusal: ['checks', '最终结果检查未通过', () => ({ checks: duplicateChecks })]
  },
  {
    name: '在这份预览上手动填写过取值',
    prepare: async at => {
      await conflicted(at);
      await customised(at, merger);
      return [merger, review(at)];
    },
    refusal: ['forbidden', adminMessages.manualApprove]
  },
  {
    name: '前置阶段尚未完成',
    policy: twoStages,
    prepare: async at => (await submitted(at, owner), [second, review(at)]),
    refusal: ['stage', adminMessages.stageWaiting, () => ({ waiting: [{ id: 'one', name: 'ONE' }] })]
  },
  {
    name: '退回修改时预览已过期，同时没写原因：先报预览',
    prepare: async at => {
      await submitted(at, owner);
      await landed(at, 'trunk', [category('insert', 't', { name: '主干' })]);
      return [reviewer, review(at, { decision: 'request_changes' })];
    },
    refusal: ['stale', expired]
  },
  {
    name: '退回修改没写原因',
    prepare: async at => (await submitted(at, owner), [reviewer, review(at, { decision: 'request_changes' })]),
    refusal: ['invalid', '退回修改必须填写原因']
  },
  {
    name: '原因里有孤立代理项，同时没有审核权：先报字段',
    prepare: async at => {
      await submitted(at, owner);
      return [colleague, review(at, { decision: 'request_changes', reason: '\ud83d' })];
    },
    refusal: ['invalid', adminMessages.invalidRequest]
  }
];

/** 审核者 `reviewer` 退回修改过的 `pr-a`。 */
async function sentBack(at: Scene, author: string = owner): Promise<void> {
  await submitted(at, author);
  await judge(at, reviewer, 'pr-a', 'request_changes');
}
const dismissRows: Row[] = [
  {
    name: '管理者撤销一条退回修改：放行',
    prepare: async at => (await sentBack(at), [admin, dismiss()]),
    refusal: null
  },
  {
    name: '没有管理权',
    prepare: async at => (await sentBack(at), [merger, dismiss()]),
    refusal: ['forbidden', denied]
  },
  {
    name: '有管理权没有审核权，同时变更请求不存在：先报权限',
    prepare: async at => {
      grant(at, admin, ['read', 'manage']);
      return [admin, dismiss({ prId: 'pr-ghost' })];
    },
    refusal: ['forbidden', denied]
  },
  {
    name: '变更请求不存在',
    prepare: async () => [admin, dismiss({ prId: 'pr-ghost' })],
    refusal: ['not_found', adminMessages.noRequest]
  },
  {
    name: '已合并，同时审核修订号已变化：先报合并',
    prepare: async at => {
      await landed(at, 'a', [category('insert', 'c-a', { name: 'a' })]);
      return [admin, dismiss({ expectedRevision: 9 })];
    },
    refusal: ['state', adminMessages.closedOrMerged]
  },
  {
    name: '审核修订号已变化，同时没有可撤销的：先报修订号',
    prepare: async at => (await sentBack(at), [admin, dismiss({ reviewerId: second })]),
    refusal: ['stale', moved, () => ({ current: 0 })]
  },
  {
    name: '没有可撤销的阻塞意见，同时是作者：先报没有可撤销的',
    prepare: async at => (await sentBack(at, admin), [admin, dismiss({ reviewerId: second, expectedRevision: 0 })]),
    refusal: ['state', adminMessages.nothingToDismiss]
  },
  {
    name: '自己变更请求上的',
    prepare: async at => (await sentBack(at, admin), [admin, dismiss()]),
    refusal: ['forbidden', adminMessages.ownDismiss]
  },
  {
    name: '写过这条分支，另在当前预览上手动填写过取值：先报写过分支',
    prepare: async at => {
      await conflicted(at);
      await customised(at, admin);
      await judge(at, reviewer, 'pr-a', 'request_changes');
      amend(at, 'a', { versionAuthors: [owner, admin] });
      return [admin, dismiss()];
    },
    refusal: ['forbidden', adminMessages.branchDismiss]
  },
  {
    name: '在当前预览上手动填写过取值',
    prepare: async at => {
      await conflicted(at);
      await customised(at, admin);
      await judge(at, reviewer, 'pr-a', 'request_changes');
      return [admin, dismiss()];
    },
    refusal: ['forbidden', adminMessages.manualDismiss]
  },
  {
    name: '没写理由（平台的解析也以 invalid 拒绝），同时没有管理权：先报字段',
    prepare: async at => (await sentBack(at), [merger, dismiss({ reason: ' ' })]),
    refusal: ['invalid', adminMessages.invalidRequest],
    raw: true
  }
];

const approvalMissing = () => ({ stages: [waitingStage] });
const mergeRows: Row[] = [
  {
    name: '条件都满足：放行',
    prepare: async at => {
      await submitted(at, owner);
      await judge(at, second, 'pr-a', 'approve');
      return [merger, merge(at)];
    },
    refusal: null
  },
  {
    name: '没有合并权，同时变更请求不存在：先报权限',
    prepare: async at => (await submitted(at, owner), [owner, merge(at, { prId: 'pr-ghost' })]),
    refusal: ['forbidden', denied]
  },
  {
    name: '变更请求不存在',
    prepare: async at => (await submitted(at, owner), [merger, merge(at, { prId: 'pr-ghost' })]),
    refusal: ['not_found', adminMessages.noRequest]
  },
  {
    name: '已关闭，同时预览不对、版本也变了：先报状态',
    prepare: async at => {
      await submitted(at, owner);
      const sent = merge(at, { expectedSource: at.root, candidateId: 'cand-x' });
      await closed(at, 'pr-a');
      return [merger, sent];
    },
    refusal: ['state', '变更请求不在可合并状态']
  },
  {
    name: '已合并',
    prepare: async at => {
      await submitted(at, owner);
      await judge(at, second, 'pr-a', 'approve');
      const sent = merge(at);
      await mergeNow(at, merger, 'pr-a');
      return [merger, sent];
    },
    refusal: ['state', '变更请求不在可合并状态']
  },
  {
    name: '主干已前进，同时有冲突：先报预览过期',
    prepare: async at => {
      await conflicted(at);
      await landed(at, 'more', [category('insert', 'm', { name: '更多' })]);
      return [merger, merge(at)];
    },
    refusal: ['stale', expired]
  },
  {
    name: '指的不是当前预览，同时缺批准：先报预览过期',
    prepare: async at => (await submitted(at, owner), [merger, merge(at, { candidateId: 'cand-x' })]),
    refusal: ['stale', expired]
  },
  {
    name: '有冲突，同时看到的版本不对、缺批准：先报冲突',
    prepare: async at => (await conflicted(at), [merger, merge(at, { expectedSource: at.root })]),
    refusal: ['conflict', '还有未解决的冲突']
  },
  {
    name: '检查没有通过，同时看到的版本不对、缺批准：先报检查',
    prepare: async at => (await duplicated(at), [merger, merge(at, { expectedSource: at.root })]),
    refusal: ['checks', '最终结果检查未通过', () => ({ checks: duplicateChecks })]
  },
  {
    name: '看到的来源不对，主干也不对，没有改动：先报来源',
    prepare: async at => (await unchanged(at), [merger, merge(at, { expectedSource: 'x', expectedTarget: 'y' })]),
    refusal: ['stale', moved, sourceHead]
  },
  {
    name: '看到的主干不对，同时缺批准：先报主干',
    prepare: async at => (await submitted(at, owner), [merger, merge(at, { expectedTarget: 'y' })]),
    refusal: ['stale', moved, at => ({ current: at.root })]
  },
  {
    name: '预览没有改动，同时来源链过长、缺批准：先报没有改动',
    prepare: async at => {
      await unchanged(at);
      deepLineage(at, 'a');
      return [merger, merge(at)];
    },
    refusal: ['empty', '合并预览没有改动：分支上的修改已全部在主干上，可以关闭这条变更请求']
  },
  {
    name: '来源链过长，同时被退回修改：先报来源链',
    prepare: async at => {
      await sentBack(at);
      deepLineage(at, 'a');
      return [merger, merge(at)];
    },
    refusal: ['limit', '来源链过长（超过 100 层），无法合并', () => ({ limit: 100 })]
  },
  {
    name: '被退回修改，另有必须处理的讨论、缺批准：先报退回修改',
    prepare: async at => {
      await sentBack(at);
      requiredThread(at, 'pr-a');
      return [merger, merge(at)];
    },
    refusal: [
      'review',
      '存在未解除的退回修改',
      () => ({ reviews: [{ ...place, reviewerId: reviewer }], threads: [{ ...place, threadId: 'th-1' }] })
    ]
  },
  {
    name: '有必须处理的讨论，同时缺批准：先报讨论',
    prepare: async at => {
      await submitted(at, owner);
      requiredThread(at, 'pr-a');
      return [merger, merge(at)];
    },
    refusal: ['thread', '必须处理的讨论尚未解决', () => ({ reviews: [], threads: [{ ...place, threadId: 'th-1' }] })]
  },
  {
    name: '缺批准',
    prepare: async at => (await submitted(at, owner), [merger, merge(at)]),
    refusal: ['approval', '缺少当前合并预览的有效批准', approvalMissing]
  }
];

const approveMergeRows: Row[] = [
  {
    name: '自己这一票就够：放行',
    prepare: async at => (await submitted(at, owner), [merger, approveMerge(at)]),
    refusal: null
  },
  {
    name: '没有合并权，同时版本已变化：先报权限',
    prepare: async at => (await submitted(at, owner), [reviewer, approveMerge(at, { expectedSource: at.root })]),
    refusal: ['forbidden', denied]
  },
  {
    name: '作者',
    prepare: async at => (await submitted(at, merger), [merger, approveMerge(at)]),
    refusal: ['forbidden', adminMessages.ownReview]
  },
  {
    name: '审核修订号已变化，看到的主干也不对：先报审核的',
    prepare: async at => {
      await submitted(at, owner);
      return [merger, approveMerge(at, { expectedRevision: 3, expectedTarget: 'y' })];
    },
    refusal: ['stale', moved, () => ({ current: 0 })]
  },
  {
    name: '看到的主干不对',
    prepare: async at => (await submitted(at, owner), [merger, approveMerge(at, { expectedTarget: 'y' })]),
    refusal: ['stale', moved, at => ({ current: at.root })]
  },
  {
    name: '被退回修改',
    prepare: async at => (await sentBack(at), [merger, approveMerge(at)]),
    refusal: ['review', '存在未解除的退回修改', () => ({ reviews: [{ ...place, reviewerId: reviewer }], threads: [] })]
  },
  {
    name: '自己这一票还不够：另一个阶段没有批准，自己的已经算上',
    policy: staged(stage('one', [merger]), stage('two', [second])),
    prepare: async at => (await submitted(at, owner), [merger, approveMerge(at)]),
    refusal: [
      'approval',
      '缺少当前合并预览的有效批准',
      () => ({
        stages: [
          { id: 'one', name: 'ONE', minimum: 1, approved: 1, approverIds: [merger], complete: true },
          { id: 'two', name: 'TWO', minimum: 1, approved: 0, approverIds: [], complete: false }
        ]
      })
    ]
  }
];

const autoMergeRows: Row[] = [
  {
    name: '开启：放行',
    prepare: async at => (await submitted(at, owner), [merger, autoMerge(at, true)]),
    refusal: null
  },
  {
    name: '没有合并权，同时修订号已变化：先报权限',
    prepare: async at => (await submitted(at, owner), [owner, autoMerge(at, true, 1)]),
    refusal: ['forbidden', denied]
  },
  {
    name: '变更请求不存在',
    prepare: async () => [merger, command('auto_merge', { prId: 'pr-ghost', enabled: true, expectedRevision: 0 })],
    refusal: ['not_found', adminMessages.noRequest]
  },
  {
    name: '已关闭，同时修订号已变化：先报关闭',
    prepare: async at => {
      await closed(at, await submitted(at, owner));
      return [merger, autoMerge(at, true, 1)];
    },
    refusal: ['state', adminMessages.closedOrMerged]
  },
  {
    name: '修订号已变化，同时没有开启：先报版本',
    prepare: async at => (await submitted(at, owner), [merger, autoMerge(at, false, 1)]),
    refusal: ['stale', moved, at => ({ current: revisionOf(at, 'pr-a') })]
  },
  {
    name: '还是草稿，同时主干保护为无需审核：先报先送审',
    policy: directPolicy,
    prepare: async at => {
      await branch(at, owner);
      await drafted(at, owner);
      return [merger, autoMerge(at, true)];
    },
    refusal: ['state', adminMessages.submitFirst]
  },
  {
    name: '主干保护为无需审核',
    policy: directPolicy,
    prepare: async at => (await submitted(at, owner), [merger, autoMerge(at, true)]),
    refusal: ['state', adminMessages.autoMergeNeedsStages]
  },
  {
    name: '已经开启',
    prepare: async at => {
      await stepOf(at, merger, await submitted(at, owner), 'auto-merge', { enabled: true });
      return [merger, autoMerge(at, true)];
    },
    refusal: ['state', adminMessages.autoMergeOn]
  },
  {
    name: '没有开启时关闭',
    prepare: async at => (await submitted(at, owner), [merger, autoMerge(at, false)]),
    refusal: ['state', adminMessages.autoMergeOff]
  }
];

const policyRows: Row[] = [
  { name: '管理者改主干保护：放行', prepare: async at => [admin, policy(at)], refusal: null },
  {
    name: '没有管理权，同时版本已变化：先报权限',
    prepare: async at => [merger, policy(at, { expectedVersion: 99 })],
    refusal: ['forbidden', denied]
  },
  {
    name: '版本已变化，同时审核人没有审核权：先报版本',
    prepare: async at => [admin, policy(at, { expectedVersion: 99, stages: [stage('one', [owner])] })],
    refusal: ['stale', moved, at => ({ current: at.desk.database.state.workbenches[key()].policyRevision })]
  },
  {
    name: '阶段标识重复（平台的解析先拒绝）',
    prepare: async at => [admin, policy(at, { stages: [stage('one'), stage('one')] })],
    refusal: ['invalid', '审批阶段或人数无效'],
    raw: true
  },
  {
    name: '人数超过上限，同时审核人没有审核权：先报人数（平台的解析先拒绝）',
    prepare: async at => [admin, policy(at, { stages: [stage('one', [owner], [], 101)] })],
    refusal: ['invalid', '审批阶段或人数无效'],
    raw: true
  },
  {
    name: '前置阶段排在后面（平台的解析先拒绝）',
    prepare: async at => [admin, policy(at, { stages: [stage('one', [owner], ['two']), stage('two')] })],
    refusal: ['invalid', '审批前置阶段必须位于当前阶段之前'],
    raw: true
  },
  {
    name: '没有阶段却保留批准（平台的解析先拒绝）',
    prepare: async at => [admin, policy(at, { stages: [], keepApprovals: true })],
    refusal: ['invalid', adminMessages.keepApprovals],
    raw: true
  },
  {
    name: '审核人没有审核权',
    prepare: async at => [admin, policy(at, { stages: [stage('one', [owner])] })],
    refusal: ['invalid', adminMessages.stageReviewers]
  },
  {
    name: '审核人不是成员',
    prepare: async at => [admin, policy(at, { stages: [stage('one', ['u-ghost'])] })],
    refusal: ['invalid', adminMessages.stageReviewers]
  },
  {
    name: '超过 20 个阶段（平台的解析先拒绝），同时没有管理权：先报字段',
    prepare: async at => {
      const stages = Array.from({ length: 21 }, (_, index) => stage(`s-${index}`));
      return [merger, policy(at, { stages })];
    },
    refusal: ['invalid', adminMessages.invalidRequest],
    raw: true
  }
];

const tables: Readonly<Record<FinishedPullCommand['type'], readonly Row[]>> = {
  pr: prRows,
  submit: submitRows,
  merge_branch: mergeBranchRows,
  pr_state: stateRows,
  candidate: candidateRows,
  review: reviewRows,
  dismiss: dismissRows,
  merge: mergeRows,
  approve_merge: approveMergeRows,
  auto_merge: autoMergeRows,
  policy: policyRows
};

describe.each(Object.entries(tables))('%s 的守卫：第一个拒绝与阶段 C 的命令入口逐项相同', (type, rows) => {
  it.each(rows.map(row => [row.name, row] as const))('%s', async (_name, row) => {
    const at = await scene(row.policy);
    const [userId, sent] = await row.prepare(at);
    expect(sent.type).toBe(type);
    const check = await checkIn(at, sent, { raw: row.raw });
    const wanted =
      row.refusal === null ?
        null
      : { error: row.refusal[0], message: row.refusal[1], details: row.refusal[2]?.(at) ?? {} };
    // 到不了钩子的请求：翻译或平台的解析给出的拒绝，用户看到的也是同一句
    if (row.raw) expect(refusalOf(refusedBeforeHook(await caught(() => checkIn(at, sent)), sent.type))).toEqual(wanted);
    expect(await ruleRefusal(at, userId, sent)).toEqual(wanted);
    expect(await hookRefusal(at, userId, check, sent.type)).toEqual(wanted);
  });
});

// ———————————————————————————————————————— 金样 ————————————————————————————————————————

describe('金样', () => {
  it('上移命令的金样里由守卫给出的拒绝，守卫表一条不少；表外的几条各有去处', () => {
    const golden = JSON.parse(readFileSync(new URL('./team-commands.golden.json', import.meta.url), 'utf8')) as Record<
      string,
      { command?: string; status?: number; body?: { error?: string; message?: string } }[]
    >;
    const refused = Object.values(golden)
      .flat()
      .filter(step => step.status !== 200 && step.command !== undefined && Object.hasOwn(tables, step.command))
      .map(step => `${step.command}/${step.body?.error}/${step.body?.message}`);
    const covered = Object.entries(tables).flatMap(([type, rows]) =>
      rows.flatMap(({ refusal }) => (refusal === null ? [] : [`${type}/${refusal[0]}/${refusal[1]}`]))
    );
    const missing = [...new Set(refused)].filter(item => !covered.includes(item));
    expect(missing.toSorted()).toEqual(afterGuards.toSorted());
  });
});

// ———————————————————————————————————————— meta.admin ————————————————————————————————————————

type PlatformName = TeamPullCommandCheck['name'];
const fingerprint = 'f'.repeat(64);
/** 每种 Admin 命令的一份合法 `meta.admin`（送审一条草稿另带修订号）。 */
const metas: Readonly<Record<FinishedPullCommand['type'], TeamJsonObject>> = {
  pr: { type: 'pr', fingerprint, target: 'shared' },
  submit: { type: 'submit', fingerprint, expectedSource: 'c1' },
  merge_branch: { type: 'merge_branch', fingerprint, expectedSource: 'c1' },
  pr_state: { type: 'pr_state', fingerprint, revision: 1 },
  candidate: { type: 'candidate', fingerprint, revision: 1 },
  review: { type: 'review', fingerprint, expectedSource: 'c1' },
  dismiss: { type: 'dismiss', fingerprint },
  merge: { type: 'merge', fingerprint },
  approve_merge: { type: 'approve_merge', fingerprint },
  auto_merge: { type: 'auto_merge', fingerprint, revision: 1 },
  policy: { type: 'policy', fingerprint }
};
/** 一条命令与它的 `meta.admin` 对得上的请求体：核对 meta 要看的几项。 */
const bodies: Readonly<Partial<Record<FinishedPullCommand['type'], TeamJsonObject>>> = {
  submit: { expectedSourceHead: 'c1' },
  merge_branch: { expectedSourceHead: 'c1' },
  pr_state: { to: 'draft' },
  review: { verdict: 'approve' },
  dismiss: { verdict: 'dismiss' }
};
const metaCheck = (name: PlatformName, meta: unknown, body: TeamJsonObject = {}): TeamPullCommandCheck => ({
  name,
  input: { operationId: 'op', ...body, ...(meta === undefined ? {} : { meta }) } as TeamJsonObject,
  pull: null
});
const metaRefusal = (check: TeamPullCommandCheck) => {
  try {
    return adminMetaOf(check).type;
  } catch (error) {
    if (!(error instanceof TeamCommitError)) throw error;
    return { code: error.code, message: error.message, details: error.details };
  }
};
const badMeta = { code: 'invalid', message: adminMessages.adminMeta, details: { problem: 'ext:admin_meta' } };
const badPath = { code: 'forbidden', message: adminMessages.adminPath, details: { problem: 'ext:admin_path' } };
const names = Object.keys(platformMetaTypes) as PlatformName[];
const types = Object.keys(metas) as FinishedPullCommand['type'][];

describe('meta.admin：写明是哪一种 Admin 操作（X6）', () => {
  it('Admin 从不直接发的平台命令一律以 ext:admin_path 拒绝，带着合法的 meta 也一样', () => {
    const refused = names.filter(name => platformMetaTypes[name].length === 0);
    expect(refused.toSorted()).toEqual(['close', 'draft', 'edit', 'reopen', 'retarget', 'schema']);
    for (const name of refused) {
      expect(metaRefusal(metaCheck(name, undefined))).toEqual(badPath);
      for (const type of types) expect(metaRefusal(metaCheck(name, { admin: metas[type] }))).toEqual(badPath);
    }
  });

  it('每种平台命令只收表里的几种 Admin 命令名，别的以 ext:admin_meta 拒绝', () => {
    for (const name of names.filter(item => platformMetaTypes[item].length > 0))
      for (const type of types) {
        const promoting = name === 'transition' && type === 'submit';
        const declared = promoting ? { ...metas.submit, revision: 0 } : metas[type];
        const body = { ...bodies[type], ...(promoting ? { to: 'review' } : {}) };
        const legal = (platformMetaTypes[name] as readonly string[]).includes(type);
        expect([name, type, metaRefusal(metaCheck(name, { admin: declared }, body))]).toEqual([
          name,
          type,
          legal ? type : badMeta
        ]);
      }
  });

  it.each([
    ['没有 meta', undefined],
    ['meta 里没有 admin', {}],
    ['admin 不是对象', { admin: 'merge' }],
    ['admin 是列表', { admin: [metas.merge] }],
    ['admin 是 null', { admin: null }],
    ['没有命令名', { admin: { fingerprint } }],
    ['认不得的命令名', { admin: { type: 'subscribe', fingerprint } }],
    ['没有指纹', { admin: { type: 'merge' } }],
    ['指纹不是 64 位小写十六进制', { admin: { type: 'merge', fingerprint: 'F'.repeat(64) } }],
    ['多出一项', { admin: { ...metas.merge, revision: 1 } }]
  ])('合并：%s', (_name, meta) => {
    expect(metaRefusal(metaCheck('merge', meta))).toEqual(badMeta);
  });

  it.each<[string, PlatformName, FinishedPullCommand['type'], TeamJsonObject, TeamJsonObject?]>([
    ['建草稿没有目标', 'create', 'pr', { target: undefined as never }],
    ['建草稿的目标不是主干', 'create', 'pr', { target: 'other' }],
    ['改状态没有修订号', 'transition', 'pr_state', { revision: undefined as never }],
    ['修订号是负数', 'transition', 'pr_state', { revision: -1 }],
    ['修订号不是整数', 'candidate', 'candidate', { revision: 1.5 }],
    ['修订号是文字', 'auto_merge', 'auto_merge', { revision: '1' }],
    ['审核没有写看到的版本', 'review', 'review', { expectedSource: undefined as never }],
    ['看到的版本不是文字', 'review', 'review', { expectedSource: 3 }],
    ['写的是审核，请求是撤销', 'review', 'review', {}, { verdict: 'dismiss' }],
    ['写的是撤销，请求是批准', 'review', 'dismiss', {}, { verdict: 'approve' }],
    ['送审一条草稿没有修订号', 'transition', 'submit', {}, { to: 'review' }],
    ['写的是送审，请求是撤回', 'transition', 'submit', { revision: 0 }, { to: 'draft' }],
    ['一步送审另带了修订号', 'submit', 'submit', { revision: 0 }],
    ['送审两处写的版本不同', 'submit', 'submit', {}, { expectedSourceHead: 'c2' }],
    ['送审草稿两处写的版本不同', 'transition', 'submit', { revision: 0 }, { to: 'review', expectedSourceHead: 'c2' }],
    ['一键合并两处写的版本不同', 'merge_branch', 'merge_branch', {}, { expectedSourceHead: 'c2' }]
  ])('%s', (_name, name, type, change, body = {}) => {
    const declared = JSON.parse(JSON.stringify({ ...metas[type], ...change })) as TeamJsonObject;
    expect(metaRefusal(metaCheck(name, { admin: declared }, { ...bodies[type], ...body }))).toEqual(badMeta);
  });

  it('meta 先于一切：不是成员能看的工作台、不存在的变更请求都不先报', async () => {
    const at = await scene();
    const { error } = await guarded(at, 'u-ghost', metaCheck('merge', {}));
    expect(error).toMatchObject(badMeta);
    const { error: path, loads } = await guarded(at, 'u-ghost', metaCheck('close', { admin: metas.merge }));
    expect(path).toMatchObject(badPath);
    expect(loads).toBe(0);
  });
});

// ———————————————————————————————————————— 不经翻译直接发的请求 ————————————————————————————————————————

describe('请求体不是翻译出来的样子：以 invalid「请求字段不合法」拒绝', () => {
  const refusedFields = { error: 'invalid', message: adminMessages.invalidRequest, details: {} };
  /** 在翻译好的请求上改几项；`undefined` 是去掉这一项。 */
  const altered = (check: TeamPullCommandCheck, change: Record<string, unknown>): TeamPullCommandCheck => ({
    ...check,
    input: JSON.parse(JSON.stringify({ ...check.input, ...change })) as TeamJsonObject
  });

  it.each<[string, Record<string, unknown>]>([
    ['没有标识', { pullId: undefined }],
    ['没有说明', { description: undefined }],
    ['不写是草稿', { draft: undefined }],
    ['不是草稿', { draft: false }],
    ['来源不是分支', { sourceRef: 'release/a' }]
  ])('建变更请求：%s', async (_name, change) => {
    const at = await scene();
    await branch(at, owner);
    const check = await checkIn(at, pr());
    expect(await hookRefusal(at, owner, altered(check, change), 'pr')).toEqual(refusedFields);
  });

  it.each<[string, Record<string, unknown>]>([
    ['没有标识', { pullId: undefined }],
    ['没有说明', { description: undefined }],
    ['来源不是分支', { sourceRef: 'shared' }]
  ])('一步送审：%s', async (_name, change) => {
    const at = await scene();
    await branch(at, owner);
    const check = await checkIn(at, submit(at));
    expect(await hookRefusal(at, owner, altered(check, change), 'submit')).toEqual(refusedFields);
  });

  it('一键合并没有说明', async () => {
    const at = await scene(directPolicy);
    await branch(at, merger);
    const check = await checkIn(at, mergeBranch(at));
    expect(await hookRefusal(at, merger, altered(check, { description: undefined }), 'merge_branch')).toEqual(
      refusedFields
    );
  });

  it.each<[string, Record<string, unknown>]>([
    ['没有标题', { title: undefined }],
    ['没有说明', { description: undefined }],
    ['带着冲突选择', { resolutions: [] }]
  ])('送审一条草稿：%s', async (_name, change) => {
    const at = await scene();
    await branch(at, owner);
    await drafted(at, owner);
    const check = await checkIn(at, submit(at, 'a', 'pr-a'));
    expect(check.name).toBe('transition');
    expect(await hookRefusal(at, owner, altered(check, change), 'submit')).toEqual(refusedFields);
  });

  it.each<[string, Record<string, unknown>]>([
    ['标题', { title: '新标题' }],
    ['说明', { description: '新说明' }],
    ['冲突选择', { resolutions: [] }],
    ['预期的来源头', { expectedSourceHead: 'c1' }]
  ])('改状态时顺带%s', async (_name, change) => {
    const at = await scene();
    const check = await checkIn(at, state(at, await submitted(at, owner), 'draft'));
    expect(await hookRefusal(at, owner, altered(check, change), 'pr_state')).toEqual(refusedFields);
  });

  it('主干保护：不是压缩合并、没写合并方式、阶段没有标识与前置', async () => {
    const at = await scene();
    const check = await checkIn(at, policy(at));
    const { policy: rules } = check.input as unknown as { policy: TeamMergePolicy };
    const plain = rules.stages.map(({ name, minimum, reviewers }) => ({ name, minimum, reviewers }));
    for (const next of [
      { ...rules, mergeMethod: 'merge' },
      { ...rules, mergeMethod: undefined },
      { ...rules, stages: plain }
    ])
      expect(await hookRefusal(at, admin, altered(check, { policy: next }), 'policy')).toEqual(refusedFields);
  });

  it('主干保护没有阶段却保留批准：守卫照样拒绝，说法同命令入口', async () => {
    const at = await scene();
    const check = await checkIn(at, policy(at, { stages: [] }));
    const { policy: rules } = check.input as unknown as { policy: TeamMergePolicy };
    const sent = altered(check, { policy: { ...rules, keepApprovals: true } });
    const wanted = { error: 'invalid', message: '需要审核时才能开启保留批准', details: {} };
    expect(await hookRefusal(at, admin, sent, 'policy')).toEqual(wanted);
    expect(await ruleRefusal(at, admin, policy(at, { stages: [], keepApprovals: true }))).toEqual(wanted);
  });
});

// ———————————————————————————————————————— 修订号、读取与暂存 ————————————————————————————————————————

describe('Admin 的修订号、读取与暂存', () => {
  it('送审草稿：读到的修订号已变化以 stale 拒绝，排在分支与版本的核对之后（X7）', async () => {
    const at = await scene();
    await branch(at, owner);
    await drafted(at, owner);
    const facts = { draft: { revision: revisionOf(at, 'pr-a') + 1 } };
    const current = { error: 'stale', message: moved, details: { current: revisionOf(at, 'pr-a') } };
    const sent = submit(at, 'a', 'pr-a');
    expect(await hookRefusal(at, owner, await checkIn(at, sent, { facts }), 'submit')).toEqual(current);
    expect(await hookRefusal(at, colleague, await checkIn(at, sent, { facts }), 'submit')).toEqual({
      error: 'forbidden',
      message: notOwner,
      details: {}
    });
  });

  it('送审草稿时它已经不在、已在审核中：与命令入口对已占用标识的说法相同', async () => {
    const at = await scene();
    await branch(at, owner);
    await drafted(at, owner);
    const check = await checkIn(at, submit(at, 'a', 'pr-a'));
    expect(await hookRefusal(at, owner, { ...check, pull: null }, 'submit')).toEqual({
      error: 'not_found',
      message: adminMessages.noRequest,
      details: {}
    });
    await stepOf(at, owner, 'pr-a', 'draft', { draft: false });
    const wanted = { error: 'exists', message: adminMessages.openRequest, details: {} };
    expect(await ruleRefusal(at, owner, submit(at, 'a', 'pr-a'))).toEqual(wanted);
    expect(await hookRefusal(at, owner, { ...check, pull: pullOf(at, 'pr-a') }, 'submit')).toEqual(wanted);
  });

  it('只读一次状态，留在这次尝试的暂存里：执行之前的状态与守卫读的是同一份；下一个事务另起一份', async () => {
    const at = await scene();
    await submitted(at, owner);
    await judge(at, second, 'pr-a', 'approve');
    const sent = merge(at);
    const { error, scratch, loads } = await guarded(at, merger, await checkIn(at, sent));
    expect(error).toBeNull();
    expect(loads).toBe(1);
    expect(scratch.before).not.toBeNull();
    expect(scratch.rules).toBe(scratch.before);
    expect(scratch.before).toEqual(await loadedState(at.desk, loader => rulesOf(loader, sent, identity(merger))));
    const next = await guarded(at, merger, metaCheck('close', { admin: metas.merge }));
    expect(next.scratch).toEqual({ before: null, rules: null });
  });

  it('没有初始化过的工作台以 forbidden 拒绝，同命令入口', async () => {
    const at = await scene();
    const check = await checkIn(at, policy(at));
    Reflect.deleteProperty(at.state().workbenches, key());
    expect(await hookRefusal(at, admin, check, 'policy')).toEqual({ error: 'forbidden', message: denied, details: {} });
  });

  it('不是规则的拒绝原样抛出：附表缺了一行是内部错误，不换成给用户看的说法', async () => {
    const at = await scene();
    const check = await checkIn(at, state(at, await submitted(at, owner), 'draft'));
    Reflect.deleteProperty(at.state().pullMeta, key('pr-a'));
    const { error } = await guarded(at, owner, check);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TeamCommitError);
    expect(error).not.toBeInstanceOf(CollaborationError);
  });
});
