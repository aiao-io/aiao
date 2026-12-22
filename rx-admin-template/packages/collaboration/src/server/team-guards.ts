/**
 * @fileoverview 走平台的变更请求与工作台命令在写之前的 Admin 守卫（ADMIN-US-290 阶段 E2，构建计划 X6、X7、X21、§3.2、T19）：平台的钩子
 * `beforePullCommand` 在自己的锁（团队行 → 调用者的成员行 → 变更请求行）与查回执之后、任何校验与写入之前调用 {@link guardPullCommand}。
 *
 * 一条命令依次核对，在第一个不满足的规则上拒绝：
 * 1. 请求写明了是哪一种 Admin 操作（{@link adminMetaOf}）；Admin 从不直接发的平台命令一律拒绝；
 * 2. 请求体是翻译层（`team-commands/request.ts`）写得出的样子，翻回 Admin 命令之后按 Admin 的字段规则（`input.ts` 的
 *    `parseTeamCommand()`）核对；
 * 3. 一次读好守卫要的状态（{@link rulesOf}），留在这次尝试的暂存里，后面的钩子接着用；
 * 4. `team-rules.ts` 的守卫按 Admin 的先后判，Admin 编号的修订号在平台的锁之下核对。
 *
 * 只读：读状态不取锁，什么都不写。一键合并的冲突、检查与没有改动要等平台在同一步里生成预览之后才知道，不在这里。
 */
import type { TeamPull } from '@aiao/rx-plugin-team';
import {
  teamExtensionError,
  type TeamCommandHookContext,
  type TeamCommitUploadCommand,
  type TeamJsonObject,
  type TeamPullCommandCheck
} from '@aiao/rx-plugin-team/server';
import { demand, type Identity, type Workspace } from '../model.js';
import { platformMetaTypes, type TeamCommand, type TeamCommandType } from '../team-commands/families.js';
import { taskRef } from '../team-commands/request.js';
import { authorize, expected, mayManagePr, prFor } from './access.js';
import { parseTeamCommand } from './input.js';
import type { SnapshotScope } from './pg-snapshot.js';
import { RetryCommand, type WorkspaceLoader } from './store.js';
import type { AdminCommandStore, GuardedRequest } from './team-app-store.js';
import { adminMessages, guarded } from './team-errors.js';
import { adminCommandOf, type AdminPullMeta, type FinishedPullCommand, type PullCommandInput } from './team-finish.js';
import { branchOf } from './team-hook-reads.js';
import { teamGuards } from './team-rules.js';

// ———————————————————————————————————————— 守卫要读的行 ————————————————————————————————————————

/** 守卫用的读取：平台已按它的顺序取好锁（团队行 → 成员行 → 变更请求行；推送在取引用的锁之前），这里一律不加锁。 */
type GuardLoader = Omit<
  WorkspaceLoader,
  'lockTeam' | 'lockMembers' | 'lockPrs' | 'lockTaskPrs' | 'lockPullMeta' | 'receipt'
>;
/** 经平台引擎执行的一种命令要读的行。 */
type Gatherer<K extends TeamCommandType> = (
  loader: GuardLoader,
  command: Extract<TeamCommand, { type: K }>,
  user: { id: string }
) => Promise<void>;

const nothing = () => Promise.resolve();
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/** 读分支名下的全部变更请求，返回它们的标识。 */
async function branchPulls(loader: GuardLoader, taskId: string): Promise<string[]> {
  const ids = await loader.taskPrIds(taskId);
  await loader.prs(ids);
  return ids;
}
/**
 * 确认读其余的行期间分支名下没有多出变更请求：几次读取是几条语句，推送又在平台取引用的锁之前判，期间别人可能建出新的。多出来就整体重来，
 * 守卫不在两个时刻拼成的状态上判。
 */
async function sameBranchPulls(loader: GuardLoader, taskId: string, ids: readonly string[]): Promise<void> {
  if (!sameIds(ids, await loader.taskPrIds(taskId))) throw new RetryCommand('PRs of the task changed');
}
/**
 * 生成合并预览要读的讨论：变更请求的全部讨论线程，以及已解决的必须处理线程所锚定的历史预览（重新打开线程时比较），外加 `also` 里另要读的
 * 预览。
 */
async function discussion(loader: GuardLoader, prId: string, also: readonly string[] = []) {
  await loader.prThreads(prId);
  const anchored = Object.values(loader.state.threads)
    .filter(
      thread => thread.prId === prId && thread.required && thread.resolved && thread.candidateId && thread.recordId
    )
    .map(thread => thread.resolvedCandidateId ?? thread.candidateId!);
  await loader.candidates([...new Set([...anchored, ...also])]);
}
/**
 * 上传：任务名下的全部 PR（上传要让它们的候选过期）→ 主干头 → 任务。有审核中的 PR 时它的预览在同一事务里重新生成（ADMIN-US-262），另读
 * 它的讨论与历史预览（同生成候选），以及它的审核记录（「有新版本」写给批准或退回修改过的审核者）。
 */
async function upload(loader: GuardLoader, command: Extract<TeamCommand, { type: 'upload' }>) {
  const pulls = await branchPulls(loader, command.taskId);
  await loader.sharedRef('none');
  await loader.task(command.taskId, 'none');
  await sameBranchPulls(loader, command.taskId, pulls);
  const reviewing = Object.values(loader.state.prs).find(pr => pr.taskId === command.taskId && pr.status === 'review');
  if (!reviewing) return;
  await discussion(loader, reviewing.id);
  await loader.prReviews(reviewing.id);
}
/**
 * 送审（ADMIN-US-262）：任务名下的全部 PR → 主干头 → 任务 → 请求里的标识（判重）；送审升级前的草稿时另读它的讨论、历史预览与审核记录
 * （「被请求审核」的收件人按审批阶段的进度算）。
 */
async function submit(loader: GuardLoader, command: Extract<TeamCommand, { type: 'submit' }>) {
  const pulls = await branchPulls(loader, command.taskId);
  await loader.sharedRef('none');
  await loader.task(command.taskId, 'none');
  await sameBranchPulls(loader, command.taskId, pulls);
  await loader.prs([command.id]);
  const draft = Object.values(loader.state.prs).find(pr => pr.taskId === command.taskId && pr.status === 'draft');
  if (!draft) return;
  await discussion(loader, draft.id);
  await loader.prReviews(draft.id);
}
/**
 * 一键合并到主干（ADMIN-US-262 步骤四）：分支的来源链（AC#14，`taskLineage()` 一次读完，最多读到深度上限，
 * RV-01a239c809df74599b501219fa5b274d）→ 任务名下的全部 PR → 主干头 → 任务，再按标识一起读来源分支名下的 PR，以及这些分支名下各条 PR 的
 * 审核记录与必须处理的讨论（步骤五，AC#13：退回修改与必须处理的讨论按分支拦截，撤回的那几条上的同样算），往返次数与深度无关。变更请求由
 * 服务端新建，不用读请求里的标识。新的退回修改与必须处理讨论只能记在进行中的 PR 上，这条分支上的由平台锁住；来源分支上与本次并发写下的，
 * 按「在本次提交之后生效」处理。
 */
async function mergeBranch(loader: GuardLoader, command: Extract<TeamCommand, { type: 'merge_branch' }>) {
  const branches = await loader.taskLineage(command.taskId);
  // 分支不存在（在读来源链之后才建出来的，按这条命令在先处理）：守卫以 not_found 拒绝
  if (!branches.length) return;
  const pulls = await branchPulls(loader, command.taskId);
  await loader.sharedRef('none');
  await loader.task(command.taskId, 'none');
  await sameBranchPulls(loader, command.taskId, pulls);
  await loader.taskPrs(branches.slice(1));
  await loader.taskReviews(branches);
  await loader.requiredThreads(branches);
}
/**
 * 改 PR 状态：PR →（改为待审核时）主干头 → 它的任务 → 该任务名下的全部 PR。改为待审核要在同一事务里生成合并预览（ADMIN-US-262），最后
 * 另读讨论、历史预览与审核记录（「被请求审核」的收件人按审批阶段的进度算）。
 */
async function prState(loader: GuardLoader, command: Extract<TeamCommand, { type: 'pr_state' }>) {
  const taskId = await loader.prTask(command.prId);
  await loader.prs([command.prId]);
  if (taskId === undefined) return;
  const reopening = command.status === 'review';
  if (reopening) await loader.sharedRef('none');
  await loader.task(taskId, 'none');
  await loader.taskPrs([taskId]);
  if (!reopening) return;
  await discussion(loader, command.prId);
  await loader.prReviews(command.prId);
}
/**
 * 生成候选：PR → 主干头 → 来源任务、讨论与重新打开线程要比较的历史候选。调用者不能管理这条 PR（只持有 review，只能刷新待刷新的预览）时另读
 * 当前预览，判断它是否仍是当前的；能管理的成员不多读。
 */
async function candidate(
  loader: GuardLoader,
  command: Extract<TeamCommand, { type: 'candidate' }>,
  user: { id: string }
) {
  await loader.prs([command.prId]);
  const pr = loader.state.prs[command.prId];
  if (!pr) return;
  await loader.sharedRef('none');
  await loader.task(pr.taskId, 'none');
  const refresh =
    (!mayManagePr(loader.state, user, pr) || loader.state.policy.keepApprovals === true) && pr.candidateId !== null;
  await discussion(loader, pr.id, refresh ? [pr.candidateId!] : []);
}
/**
 * 审核：PR → 来源任务、该 PR 的审核记录与所审的候选。PR 开启了自动合并（ADMIN-US-263 AC#6）而这是一次批准时，批准可能在同一事务里合并，
 * 另按合并读其余的行（{@link mergeRows}）。
 */
async function review(loader: GuardLoader, command: Extract<TeamCommand, { type: 'review' }>) {
  await loader.prs([command.prId]);
  const pr = loader.state.prs[command.prId];
  if (!pr) return;
  if (pr.autoMerge !== null && command.decision === 'approve') {
    const branches = await loader.taskLineage(pr.taskId);
    await mergeRows(loader, pr.id, pr.taskId, command.candidateId === null ? [] : [command.candidateId], branches);
    return;
  }
  await loader.task(pr.taskId, 'none');
  await loader.prReviews(pr.id);
  if (command.candidateId !== null) await loader.candidates([command.candidateId]);
  await reviewedBases(loader, pr.id);
}
/**
 * 合并在 PR 之后要读的行（合并、批准并合并与批准时的自动合并共用）：主干头 → 来源任务 → 候选与这条 PR 的讨论线程，再按标识一起读来源链上
 * 各条分支名下的全部 PR、各条的审核记录与必须处理的讨论。
 */
async function mergeRows(
  loader: GuardLoader,
  prId: string,
  taskId: string,
  candidates: readonly string[],
  branches: readonly string[]
) {
  await loader.sharedRef('none');
  await loader.task(taskId, 'none');
  await loader.candidates(candidates);
  await loader.prThreads(prId);
  await loader.taskPrs(branches);
  await loader.taskReviews(branches);
  await loader.requiredThreads(branches);
  await reviewedBases(loader, prId);
}
/** 只按当前变更请求各审核者的最近一次批准读历史基准。 */
async function reviewedBases(loader: GuardLoader, prId: string): Promise<void> {
  if (loader.state.policy.keepApprovals !== true) return;
  const latest = new Map<string, (typeof loader.state.reviews)[number]>();
  for (const review of loader.state.reviews)
    if (review.prId === prId && review.decision !== 'dismiss') latest.set(review.reviewerId, review);
  const ids = [
    ...new Set(
      [...latest.values()].flatMap(review =>
        review.decision === 'approve' && review.candidateId ? [review.candidateId] : []
      )
    )
  ];
  if (ids.length) await loader.approvalBases(prId, ids);
}

/**
 * 撤销阻塞意见（ADMIN-US-262 AC#13：退回修改按分支判定，被撤销的要按分支仍生效；已关闭的 PR 上撤销要求分支还没合并）：PR 所在任务名下的
 * 全部 PR → 任务 → 这些 PR 的审核记录。平台让撤销与同一个团队里的其他变更请求命令串行，读到的审核记录因此就是裁决时的那一份
 * （RV-01a2395349f87ff396e9b055e80350a7）。最后读这些 PR（已合并的除外）当前指向的合并预览（ADMIN-US-263：在这条分支任一条的当前预览上
 * 手动填写过取值的人不能撤销阻塞意见，退回修改按分支拦着它们）。
 */
async function dismiss(loader: GuardLoader, command: Extract<TeamCommand, { type: 'dismiss' }>) {
  const taskId = await loader.prTask(command.prId);
  if (taskId === undefined) return;
  const pulls = await branchPulls(loader, taskId);
  await loader.task(taskId, 'none');
  await sameBranchPulls(loader, taskId, pulls);
  await loader.taskReviews([taskId]);
  const previews = Object.values(loader.state.prs)
    .filter(pr => pr.taskId === taskId && pr.status !== 'merged')
    .flatMap(pr => (pr.candidateId === null ? [] : [pr.candidateId]));
  await loader.candidates(previews);
}
/**
 * 合并：PR 所属的任务（不可变）与分支的来源链（AC#14，`taskLineage()` 一次读完、最多读到深度上限，RV-01a239c809df74599b501219fa5b274d）→
 * PR → 合并要读的其余各行（{@link mergeRows}）。退回修改与必须处理的讨论按分支拦截（ADMIN-US-262 AC#13），往返次数与深度无关。PR 不存在时
 * 守卫以 not_found 拒绝。
 */
async function merge(loader: GuardLoader, command: { prId: string; candidateId: string }) {
  const taskId = await loader.prTask(command.prId);
  if (taskId === undefined) return;
  const branches = await loader.taskLineage(taskId);
  await loader.prs([command.prId]);
  const pr = loader.state.prs[command.prId];
  if (!pr) return;
  await mergeRows(loader, pr.id, pr.taskId, [command.candidateId], branches);
}

/** 每种走平台的命令，守卫要读的行。 */
const gatherers: { readonly [K in TeamCommandType]: Gatherer<K> } = {
  policy: nothing,
  schema: nothing,
  upload,
  // 「每个任务至多一个打开的 PR」由平台与守卫各判一次：读任务名下的 PR 与请求里的标识
  pr: async (loader, command) => {
    await loader.task(command.taskId, 'none');
    await loader.taskPrs([command.taskId]);
    await loader.prs([command.id]);
  },
  submit,
  merge_branch: mergeBranch,
  pr_state: prState,
  candidate,
  review,
  dismiss,
  merge,
  // 批准并合并（ADMIN-US-263 AC#5）：批准要的 PR、来源分支、审核记录与所审的预览都在合并要读的行里
  approve_merge: merge,
  // 自动合并的开关：只改 PR 行，另读来源分支（开启时记下来源头）
  auto_merge: async (loader, command) => {
    await loader.prs([command.prId]);
    const pr = loader.state.prs[command.prId];
    if (pr) await loader.task(pr.taskId, 'none');
  }
};

/**
 * 读守卫要的状态：锁由平台取好，这里只读。
 *
 * @param loader - 已读过工作台的加载器
 * @param command - 走平台的命令
 * @param user - 调用者
 * @returns 加载器的局部状态（不是副本）
 */
export async function rulesOf(loader: GuardLoader, command: TeamCommand, user: { id: string }): Promise<Workspace> {
  await (gatherers[command.type] as Gatherer<TeamCommandType>)(loader, command, user);
  return loader.state;
}

// ———————————————————————————————————————— 请求写明的 Admin 操作（X6） ————————————————————————————————————————

type AdminType = FinishedPullCommand['type'];
type MetaKey = Exclude<keyof AdminPullMeta, 'type'>;

/** `meta.admin` 里各项怎么算合法。 */
const metaRules: Readonly<Record<MetaKey, (value: unknown) => boolean>> = {
  fingerprint: value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value),
  revision: value => Number.isSafeInteger(value) && Number(value) >= 0,
  expectedSource: value => typeof value === 'string',
  target: value => value === 'shared'
};
/** 每种命令的 `meta.admin` 在命令名与指纹之外恰好带哪几项；一步转换里送审一条草稿的另带草稿的修订号。 */
const metaKeys: Readonly<Record<AdminType, readonly MetaKey[]>> = {
  pr: ['target'],
  submit: ['expectedSource'],
  merge_branch: ['expectedSource'],
  pr_state: ['revision'],
  candidate: ['revision'],
  review: ['expectedSource'],
  dismiss: [],
  merge: [],
  approve_merge: [],
  auto_merge: ['revision'],
  policy: []
};

/** 用户看到的分支头在 `meta.admin` 与请求体里各写了一份，要相同。 */
const sameSource = (meta: AdminPullMeta, input: TeamJsonObject) => input['expectedSourceHead'] === meta.expectedSource;
/** 写明的命令与请求体对得上：送审不能是撤回或关闭，撤销阻塞意见与批准、退回修改分得开。不在表里的不用核对。 */
const agreements: Readonly<Partial<Record<AdminType, (meta: AdminPullMeta, input: TeamJsonObject) => boolean>>> = {
  submit: (meta, input) => sameSource(meta, input) && (!Object.hasOwn(input, 'to') || input['to'] === 'review'),
  merge_branch: sameSource,
  review: (_meta, input) => input['verdict'] !== 'dismiss',
  dismiss: (_meta, input) => input['verdict'] === 'dismiss'
};

const isObject = (value: unknown): value is TeamJsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `meta.admin` 是不是这种平台命令收的、形状与请求体都对得上的一份。 */
function isLegalMeta({ name, input }: TeamPullCommandCheck, value: unknown): value is AdminPullMeta {
  const legal: readonly unknown[] = platformMetaTypes[name];
  if (!isObject(value) || !legal.includes(value['type'])) return false;
  const meta = value as unknown as AdminPullMeta;
  const promoted: readonly MetaKey[] = name === 'transition' && meta.type === 'submit' ? ['revision'] : [];
  const keys: readonly MetaKey[] = ['fingerprint', ...metaKeys[meta.type], ...promoted];
  return (
    Object.keys(value).length === keys.length + 1 &&
    keys.every(key => metaRules[key](value[key])) &&
    (agreements[meta.type]?.(meta, input) ?? true)
  );
}

/**
 * 取出请求里的 `meta.admin`（构建计划 X6）：平台的命令入口谁都能直接调，不带它、写的不是这种平台命令收的 Admin 命令，或与请求体对不上的
 * 都拒绝；平台的改标题、转草稿、关闭、重开、改指来源与登记数据模式 Admin 从不经命令入口发，一律拒绝。
 *
 * @param check - 平台交来的命令
 * @returns 形状已核对过的 `meta.admin`
 * @throws TeamCommitError `forbidden`（`ext:admin_path`）、`invalid`（`ext:admin_meta`）
 */
export function adminMetaOf(check: TeamPullCommandCheck): AdminPullMeta {
  if (platformMetaTypes[check.name].length === 0)
    throw teamExtensionError('forbidden', 'ext:admin_path', adminMessages.adminPath);
  const { meta } = check.input;
  const declared = isObject(meta) ? meta['admin'] : undefined;
  if (!isLegalMeta(check, declared)) throw teamExtensionError('invalid', 'ext:admin_meta', adminMessages.adminMeta);
  return declared;
}

type UploadMeta = Pick<TeamCommitUploadCommand, 'expectedHead' | 'meta'>;

/** 推送的 `meta.admin`：命令名与指纹；只有登记分支、请求体的预期头是 null 时可以另写命令自己的预期头。 */
function isUploadMeta({ expectedHead, meta }: UploadMeta, value: unknown): value is { readonly fingerprint: string } {
  if (!isObject(value) || value['type'] !== 'upload' || !metaRules.fingerprint(value['fingerprint'])) return false;
  if (!Object.hasOwn(value, 'expectedHead')) return Object.keys(value).length === 2;
  const registering = expectedHead === null && isObject(meta?.['register']);
  return registering && typeof value['expectedHead'] === 'string' && Object.keys(value).length === 3;
}

/**
 * 取出推送里 `meta.admin` 的请求指纹（X6）：推送的平台命令只有一种，`meta.admin` 恰好写明命令名与指纹。登记分支时请求体的预期头是 null，
 * 命令的预期头不是声明的起点就另写在这里（翻译层的 `upload`），`adminUploadOf()` 据它核对；别的时候写了它即拒绝。
 *
 * @param command - 平台解析过的推送
 * @returns Admin 请求的指纹
 * @throws TeamCommitError `invalid`（`ext:admin_meta`）
 */
export function uploadFingerprintOf(command: UploadMeta): string {
  const declared = command.meta?.['admin'];
  if (!isUploadMeta(command, declared)) throw teamExtensionError('invalid', 'ext:admin_meta', adminMessages.adminMeta);
  return declared.fingerprint;
}

// ———————————————————————————————————————— 请求体翻回 Admin 命令 ————————————————————————————————————————

const carries = (input: TeamJsonObject, ...fields: readonly string[]) =>
  fields.every(field => Object.hasOwn(input, field));
/** 来源引用是一条分支；分支标识合不合法由命令的字段规则核对。 */
const fromBranch = ({ sourceRef }: TeamJsonObject) =>
  typeof sourceRef === 'string' && sourceRef.startsWith(taskRef(''));
/** 主干保护写的是压缩合并，每个阶段都带标识与前置。 */
const squashedStages = ({ policy }: TeamJsonObject) => {
  const { mergeMethod, stages } = policy as unknown as PolicyBody;
  return mergeMethod === 'squash' && stages.every(stage => stage.id !== undefined && stage.after !== undefined);
};
type PolicyBody = Extract<PullCommandInput, { policy: unknown }>['policy'];

/**
 * 平台当作可选、或另有取值，而翻译层写死的几项：缺了或写成别的，说明请求不是翻译出来的，翻回去的命令也不是这个请求要做的事（例如不是草稿的
 * 变更请求、改状态时顺带改标题、不压缩的合并方式）。不在表里的命令，平台的必填字段就是全部。
 */
const translated: Readonly<Partial<Record<AdminType, (input: TeamJsonObject) => boolean>>> = {
  pr: input => fromBranch(input) && carries(input, 'pullId', 'description') && input['draft'] === true,
  submit: input =>
    carries(input, 'to') ?
      carries(input, 'title', 'description') && !carries(input, 'resolutions')
    : fromBranch(input) && carries(input, 'pullId', 'description'),
  merge_branch: input => fromBranch(input) && carries(input, 'description'),
  pr_state: input =>
    ['title', 'description', 'resolutions', 'expectedSourceHead'].every(field => !carries(input, field)),
  policy: squashedStages
};

/**
 * 目标变更请求不存在时顶替它的一条：新生成的标识，状态里一定没有。平台的钩子不告诉命令指的是哪个标识，守卫照样按 Admin 的先后判——先报
 * 没有权限，再报「变更请求不存在」。
 */
const absentPull = (app: Pick<AdminCommandStore, 'newId'>) => ({
  pullId: app.newId(),
  sourceRef: taskRef(app.newId())
});

// ———————————————————————————————————————— 守卫要读的范围 ————————————————————————————————————————

/** 合并的几种命令：来源链上各条分支名下的变更请求、审核记录与必须处理的讨论都要读（{@link mergeRows}）。 */
const mergeScope = { lineage: true, reviews: 'with-bases', threads: 'open-and-required' } as const;
/** 重新生成预览：讨论与它们锚定的预览（{@link discussion}），连同审核记录。 */
const previewScope = { reviews: true, threads: 'open' } as const;

/**
 * 每种命令的守卫读哪些行（{@link gatherers}），在来源分支与命令写明的变更请求之外还有什么：PostgreSQL 上随工作台一条语句读好。只为少几次
 * 往返，写少了照旧逐条去读，写多了多读几行，都不改判定。
 */
const guardScopes: {
  readonly [K in AdminType]: (input: TeamJsonObject, pull: TeamPull | null) => Omit<SnapshotScope, 'taskId' | 'prIds'>;
} = {
  pr: () => ({}),
  // 送审一条草稿时另读它的讨论与审核记录；新建的还没有
  submit: (_input, pull) => (pull === null ? {} : previewScope),
  merge_branch: () => mergeScope,
  pr_state: input => (input['to'] === 'review' ? previewScope : {}),
  candidate: () => ({ threads: 'open', previews: true }),
  review: (input, pull) => ({
    ...(pull?.autoMerge != null && input['verdict'] === 'approve' ? mergeScope : { reviews: 'with-bases' as const }),
    ...previewsIn(input)
  }),
  dismiss: () => ({ reviews: true, previews: true }),
  merge: input => ({ ...mergeScope, ...previewsIn(input) }),
  approve_merge: input => ({ ...mergeScope, ...previewsIn(input) }),
  auto_merge: () => ({}),
  policy: () => ({})
};

/** 请求写明的预览。 */
const previewsIn = ({ candidateId }: TeamJsonObject): Pick<SnapshotScope, 'candidateIds'> =>
  typeof candidateId === 'string' ? { candidateIds: [candidateId] } : {};

/** 一条命令的守卫要读的范围：来源分支取自平台锁住的变更请求，新建时取自请求。 */
function guardScopeOf({ type }: AdminPullMeta, { pull, input }: TeamPullCommandCheck): SnapshotScope {
  const sourceRef = pull?.sourceRef ?? input['sourceRef'];
  const prId = pull?.pullId ?? input['pullId'];
  return {
    ...(typeof sourceRef === 'string' && fromBranch({ sourceRef }) ? { taskId: branchOf(sourceRef) } : {}),
    ...(typeof prId === 'string' ? { prIds: [prId] } : {}),
    ...guardScopes[type](input, pull)
  };
}

// ———————————————————————————————————————— 守卫 ————————————————————————————————————————

/** 钩子的上下文里守卫要用的：这次尝试的 Admin 存储（只读的即可）、分区与调用者。 */
export type GuardContext = Pick<TeamCommandHookContext<AdminCommandStore>, 'app' | 'partition' | 'userId'>;

/**
 * 守卫与修订号（X7）。改状态、生成预览与自动合并的开关按 Admin 编号的预期修订号判，已在各自的守卫里；送审一条草稿的 Admin 命令不带修订号，
 * 翻译时读到的那个写在 `meta.admin.revision`，排在送审的守卫之后核对。
 */
function runGuards(state: Workspace, user: Identity, command: FinishedPullCommand, { revision }: AdminPullMeta): void {
  if (command.type !== 'submit' || revision === undefined) return teamGuards(state, user, command, {});
  const draft = prFor(state, command.id);
  teamGuards(state, user, command, {});
  expected(draft.revision, revision);
}

/**
 * 平台写之前的 Admin 守卫（`beforePullCommand` 调它，见文件说明）。只读；状态只读一次，留在这次尝试的暂存里（`before` 与 `rules` 是同一份，
 * 后面的钩子不得改它），翻回的命令、请求指纹与写明的修订号也留在那里（`request`），写附表与收尾接着用。
 *
 * @param context - 钩子的上下文
 * @param check - 平台交来的命令
 * @throws TeamCommitError 第一个不满足的规则（`ext:<Admin 错误码>`），或 {@link adminMetaOf} 的两种
 *
 * @example
 * ```ts
 * const extension: TeamServerExtension<AdminCommandStore> = { beforePullCommand: guardPullCommand };
 * ```
 */
export async function guardPullCommand(context: GuardContext, check: TeamPullCommandCheck): Promise<void> {
  const { app, partition, userId } = context;
  const { input } = check;
  const meta = adminMetaOf(check);
  guarded(() => demand(translated[meta.type]?.(input) ?? true, 'invalid', adminMessages.invalidRequest));
  const user: Identity = { id: userId, email: '', verified: true };
  const scope = guardScopeOf(meta, check);
  const loader = app.loader(partition, scope);
  const initialised = await loader.workbench();
  const command = guarded(() => {
    demand(initialised, 'forbidden', adminMessages.noPermission);
    const target = { pull: check.pull ?? absentPull(app), policy: loader.state.policy };
    // 命令名就是 `meta.admin.type`，字段规则核对的是同一种命令
    const parsed = parseTeamCommand(adminCommandOf(meta, input as unknown as PullCommandInput, target));
    authorize(loader.state, user, 'read');
    return parsed as FinishedPullCommand;
  });
  const state = await rulesOf(loader, command, user);
  const request: GuardedRequest = { command, fingerprint: meta.fingerprint, revision: meta.revision ?? null };
  Object.assign(app.scratch(), { before: state, rules: state, request, lineage: scope.lineage === true });
  guarded(() => runGuards(state, user, command, meta));
}
