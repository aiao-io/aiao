import { AiaoRxUniqueViolationError } from '@aiao/rx';
import type { CommitChangeUnitContent } from '@aiao/rx-plugin-working-tree';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import {
  CollaborationError,
  type Notice,
  type Permission,
  type PullRequest,
  type QuotaSettings,
  type Records,
  type Resolution,
  type Stage,
  type Task
} from '../model.js';
import { stagesFor } from '../protection.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { askTabs, leaveTabs, pageId } from './account-channel.js';
import type { AttentionItem } from './attention.js';
import {
  mergeUpdate,
  threeWayOf,
  type BranchUpdateResult,
  type UpdateCopyInput,
  type UpdatePlan
} from './branch-update.js';
import type { CollaborationController } from './controller.js';
import { subscribeWorkbenchLeaver } from './leave-workbench-entry.js';
import { localCopyItem } from './local-copy-item.js';
import type { LocalCopyReport } from './local-copy-repair.js';
import type { MergedBranch, MergedMovePlan } from './merged-branch.js';
import type { PendingRequest } from './pending-requests.js';
import { summarizePull, type PulledVersion, type PullSummary } from './pull-summary.js';
import type { SchemaDirection, SchemaTabChannel } from './schema-gate.js';
import type { AuthSession } from './session.js';
import { ShellLocationSignal } from './shell-location.js';
import type { SubmitDialogInput } from './submit-dialog.js';
import type { SucceededBranch, SuccessorMovePlan } from './succeeded-branch.js';
import {
  retryFirstMs,
  retryLimitMs,
  syncActionOf,
  SyncWorkbench,
  syncWorkbenchKeys,
  type MergedConflictRequest,
  type MoveConflictRequest,
  type PushDialogOpener,
  type SyncPushRequest,
  type SyncWorkbenchDependencies,
  type UpdateConflictRequest
} from './sync-workbench.js';
import type { MergedMove, TaskEntry } from './task-ledger.js';
import { copySchemaKey, TaskLedger, type SpaceScope } from './task-ledger.js';
import type { TeamOpener } from './team-tasks.js';
import { accountHub, exchangeRecordOf, memoryStorage, MemoryTeamDatabase } from './team.testing.js';

const unit = (entityId: string): CommitChangeUnitContent => ({
  unitId: crypto.randomUUID(),
  transactionId: null,
  namespace: 'public',
  entity: 'Asset',
  entityId,
  operation: 'update',
  origin: 'local',
  patch: { name: entityId },
  inversePatch: { name: 'old' }
});

class FakeSession extends EventTarget {
  user: { id: string } | null = { id: 'u1' };
  online = true;
  expiresAt = Date.now() + 3_600_000;
  readonly guards = new Set<() => void>();
  readonly signOut = vi.fn();
  guardLogout(check: () => void) {
    this.guards.add(check);
    return () => this.guards.delete(check);
  }
  databaseIdentityFor(subject: string) {
    return { subject };
  }
  switchTo(id: string | null) {
    this.user = id ? { id } : null;
    this.dispatchEvent(new Event('identity'));
  }
}

/**
 * 拉取摘要的替身：n 个合并版本（新的在前），作者是当前账号；`kind` 默认是升级前的双父合并版本，
 * `normal` 是压缩合并写下的单父版本，合并预览标识由下载的页带上（ADMIN-US-275）。
 */
function pulled(count: number, kind: PulledVersion['kind'] = 'merge'): PullSummary {
  const versions = Array.from({ length: count }, (_, index) => ({
    id: `v${index}`,
    parentId: index ? `v${index - 1}` : null,
    kind,
    message: `Merge 标题 v${index}`,
    authorId: 'u1',
    createdAt: Date.UTC(2026, 11, 1, 10, index),
    ...(kind === 'normal' && { candidateId: `c${index}` })
  })).reverse();
  return { versions, added: count ? 2 : 0, modified: count ? 1 : 0, removed: 0, updated: new Map() };
}

/** 一条分类记录（ADMIN-US-256 的更新计划替身用）。 */
const category = (name: string, description: string) => ({ entity: 'AssetCategory', fields: { name, description } });

/**
 * 更新分支第一段的计划替身（ADMIN-US-256）：主干把「办公」的说明改成「主干的说明」；`conflict` 时分支也改了说明（一处同字段冲突），
 * 否则分支只改了名称（没有冲突）。三方与冲突由真实的 {@link threeWayOf} / {@link mergeUpdate} 算出。
 */
function updatePlan(options: { conflict?: boolean; kind?: UpdatePlan['kind']; mainHead?: string } = {}): UpdatePlan {
  const conflict = options.conflict ?? true;
  const mainHead = options.mainHead ?? 'main-2';
  const base: Records = { office: category('办公', '旧说明') };
  const current: Records = { office: conflict ? category('办公', '我的说明') : category('办公室', '旧说明') };
  const records = threeWayOf(assetSchema, {
    current,
    main: { office: category('办公', '主干的说明') },
    branchUnits: diffAssets(base, current)
  });
  const merge = mergeUpdate(assetSchema, records, current, []);
  return {
    kind: options.kind ?? 'local',
    taskId: 'task-1',
    name: '调价',
    base: 'base-1',
    newBase: mainHead,
    expectedHead: 'remote-head',
    mainVersions: 2,
    fetched: null,
    offline: false,
    records,
    current,
    touched: ['office'],
    mine: ['office'],
    conflicts: merge.conflicts,
    empty: !merge.conflicts.length && !merge.changes.length,
    signature: { branchHead: 'remote-head', workingTree: 1, mainHead },
    unpushed: 1,
    pushedVersions: 0
  };
}

/** 第二段完成的结果替身（ADMIN-US-256）。 */
const updateDone = (plan: UpdatePlan): BranchUpdateResult => ({
  outcome: 'done',
  kind: plan.kind,
  branch: plan.name,
  versions: plan.mainVersions,
  empty: false,
  offline: plan.offline,
  priorTaskId: null,
  fetched: 0,
  problems: []
});

/**
 * 搬到更新后的分支的计划替身（ADMIN-US-256 AC#4）：此设备在「调价」上把办公的说明改成「我的说明」；`conflict` 时更新后的分支也改了说明
 * （一处同字段冲突），否则没动。三方与冲突由真实的 {@link threeWayOf} / {@link mergeUpdate} 算出。
 */
function movePlan(options: { conflict?: boolean; successorHead?: string } = {}): SuccessorMovePlan {
  const conflict = options.conflict ?? true;
  const successorHead = options.successorHead ?? 's1-head';
  const base: Records = { office: category('办公', '旧说明') };
  const current: Records = { office: category('办公', '我的说明') };
  const records = threeWayOf(assetSchema, {
    current,
    main: { office: category('办公', conflict ? '更新后的说明' : '旧说明') },
    branchUnits: diffAssets(base, current)
  });
  return {
    taskId: 'task-1',
    name: '调价',
    successor: {
      id: 's1',
      name: '调价',
      base: 'main-2',
      head: successorHead,
      succeededFrom: 'task-1',
      originBase: 'base-1'
    },
    records,
    current,
    touched: ['office'],
    conflicts: mergeUpdate(assetSchema, records, current, []).conflicts,
    count: 2,
    signature: { branchHead: 'remote-head', workingTree: 1, successorHead }
  };
}

/**
 * 逐项选择后搬到新分支的计划替身（ADMIN-US-256 AC#7）：此设备在已合并的「调价」上把办公的说明改成「我的说明」；`conflict` 时本机主干也改了
 * 说明（一处同字段冲突），否则没动。三方与冲突由真实的 {@link threeWayOf} / {@link mergeUpdate} 算出。
 */
function mergedPlan(options: { conflict?: boolean; mainHead?: string } = {}): MergedMovePlan {
  const conflict = options.conflict ?? true;
  const base: Records = { office: category('办公', '旧说明') };
  const current: Records = { office: category('办公', '我的说明') };
  const records = threeWayOf(assetSchema, {
    current,
    main: { office: category('办公', conflict ? '主干的说明' : '旧说明') },
    branchUnits: diffAssets(base, current)
  });
  return {
    taskId: 'task-1',
    name: '调价',
    records,
    current,
    touched: ['office'],
    conflicts: mergeUpdate(assetSchema, records, current, []).conflicts,
    count: 2,
    signature: { branchHead: 'remote-head', workingTree: 1, mainHead: options.mainHead ?? 'local-main' }
  };
}

/** 团队页替身：分支（云端头）、变更请求、成员与主干保护（缺省需要审核）。 */
interface FakeSnapshot {
  tasks: { id: string; head: string; succeededBy?: string | null; ownerId?: string; deletedAt?: number }[];
  prs: (Pick<PullRequest, 'taskId' | 'status'> & Partial<Pick<PullRequest, 'id' | 'title' | 'description'>>)[];
  members?: { id: string; email: string; permissions?: string[]; active?: boolean }[];
  notifications?: Notice[];
  /** 工作台的用量与配额覆盖值（ADMIN-US-248） */
  usage?: { versions: number; storage: number };
  quota?: { versions: number | null; storage: number | null };
  head?: string;
  policy?: { version: number; stages: Stage[] };
}

class FakeController extends EventTarget {
  #snapshot: FakeSnapshot | null = null;
  online = true;
  user: { id: string; email: string } | null = { id: 'u1', email: 'u1@example.com' };
  workspace: { teamId: string; appId: string; name: string } | null = null;
  heldNotices: ReadonlySet<string> = new Set();
  readonly holdNotices = vi.fn((ids: Iterable<string>) => {
    this.heldNotices = new Set(ids);
  });
  uploadProgress: { readonly done: number; readonly total: number } | null = null;
  task: {
    context: { taskId: string };
    name: string;
    remoteHead: string;
    unpushed: number;
    nameSource?: 'unnamed' | 'system' | 'user';
    registered?: boolean;
    behind?: number;
    commits?: { id: string; synced?: boolean }[];
    uploads?: { operationId: string; head?: string }[];
    base?: string;
  } | null = null;
  database: MemoryTeamDatabase | undefined;
  /** 空间遮罩（只用到原因） */
  gate: { readonly reason: string; readonly remote?: boolean } | null = null;
  /** 本机的待确认请求（ADMIN-US-232） */
  requests: PendingRequest[] = [];
  expired = false;
  /** 部署级的配额设置（ADMIN-US-248）：缺省还没读到 */
  quota: QuotaSettings | null = null;
  /** 云端分支上的新版本（分叉条目写明它的作者与时间） */
  readonly reader = {
    history: vi.fn(async () => ({
      commits: [
        {
          id: 'newer-head',
          parentIds: ['remote-head'],
          kind: 'normal',
          authorId: 'u2',
          message: '另一台设备的版本',
          createdAt: '2026-12-01T10:00:00.000Z'
        }
      ],
      nextBefore: null
    }))
  };
  readonly fork = vi.fn<(name: string) => Promise<void>>(async () => undefined);
  readonly discardAndFollow = vi.fn(async () => undefined);
  readonly discardUnpushed = vi.fn(async () => undefined);
  readonly forkedFrom = vi.fn<(taskId: string) => 'followed' | 'later' | 'kept' | 'unsaid'>(() => 'followed');
  /** 已合并的本机分支（ADMIN-US-235）：缺省没有 */
  readonly mergedBranches = vi.fn((): MergedBranch[] => []);
  readonly moveMerged = vi.fn(async (): Promise<MergedMove> => ({
    state: 'moved',
    taskId: 't2',
    name: '调价（合并后的修改）',
    count: 2
  }));
  readonly dismissMerged = vi.fn();
  readonly discardMerged = vi.fn(async () => undefined);
  /** 逐项选择后搬到新分支（ADMIN-US-256 AC#7）：准备交回的计划（缺省一处同字段冲突）与完成后的去向（已搬走且已关闭） */
  readonly prepareMergedMove = vi.fn(async (): Promise<MergedMovePlan> => mergedPlan());
  readonly applyMergedMove = vi.fn<
    (plan: MergedMovePlan, resolutions: readonly Resolution[]) => Promise<Extract<MergedMove, { state: 'moved' }>>
  >(async plan => ({ state: 'moved', taskId: 't3', name: '调价（合并后的修改）', count: plan.count, dismissed: true }));
  /** 已被接替的本机分支（ADMIN-US-256 AC#4）：缺省没有 */
  readonly succeededBranches = vi.fn((): SucceededBranch[] => []);
  /** 搬到更新后的分支（ADMIN-US-256 AC#4）：准备交回的计划（缺省一处同字段冲突）与完成后的去向 */
  readonly prepareMoveToSuccessor = vi.fn(async (): Promise<SuccessorMovePlan> => movePlan());
  readonly applyMoveToSuccessor = vi.fn<
    (plan: SuccessorMovePlan, resolutions: readonly Resolution[]) => Promise<{ count: number; name: string }>
  >(async plan => ({ count: plan.count, name: plan.name }));
  /** 待内核取走的「本机副本需要修复」登记（ADMIN-US-236）：同控制器，取走即清空 */
  localCopyReports: LocalCopyReport[] = [];
  readonly takeLocalCopyReports = vi.fn((): LocalCopyReport[] => this.localCopyReports.splice(0));
  /** 「搬到新分支」此刻被拦下的原因（词条原文）；可用时为 null */
  mirrorMoveBlocked: string | null = null;
  reloadBlocked: string | null = null;
  /** 轻修复（同控制器）：搬完登记误写条目已解决，停回打开着的分支 */
  readonly moveMirror = vi.fn(async (name: string) => {
    this.localCopyReports.push({ type: 'resolved', id: 'local-copy:mirror' });
    this.changed();
    return { view: this.task, count: 2, name };
  });
  /** 更新分支（ADMIN-US-256）：第一段交回的计划（缺省一处同字段冲突）、第二段的结果（缺省完成）与数据模式清单 */
  readonly prepareUpdate = vi.fn(async (): Promise<UpdatePlan> => updatePlan());
  readonly applyUpdate = vi.fn<(plan: UpdatePlan, resolutions: readonly Resolution[]) => Promise<BranchUpdateResult>>(
    async plan => updateDone(plan)
  );
  readonly loadSchema = vi.fn(async () => assetSchema);
  readonly recordUnpushed = vi.fn<(count: number, saved: number) => void>();
  /** 读 ↑N 期间分支没换过；真实的判定由 `controller.spec.ts` 覆盖。 */
  readonly stillAt = vi.fn<(view: unknown, readFrom: string | undefined) => boolean>(() => true);
  /** 编辑界面里有未保存的输入（账号通道的回执，ADMIN-US-234） */
  unsavedInput = false;
  readonly leaveRemoved = vi.fn(async () => undefined);
  /** 切换位置：团队库的激活分支随之换（`task-1` 是 {@link enterWithEdits} 打开的「调价」，承载在 `main` 上） */
  readonly switchBranch = vi.fn(async (id: string | null) => {
    const opened = id === null || id === 'task-1';
    this.database!.active = opened ? 'main' : id;
    this.task =
      id === null ? null : (
        {
          context: { taskId: id },
          name: opened ? '调价' : `分支${id}`,
          remoteHead: 'remote-head',
          unpushed: 0,
          commits: [],
          uploads: []
        }
      );
    this.changed();
  });
  readonly openTask = vi.fn<(id: string) => Promise<void>>(async () => undefined);
  spaceLoading = false;
  /** 首次载入的状态（同控制器）：停下的载入（暂停、失败）仍挂在这里，直到重试成功或离开工作台。 */
  spaceLoad: { state: 'running' | 'paused' | 'failed' } | null = null;
  readonly confirmRequest = vi.fn<(operationId: string) => Promise<'accepted' | 'missing'>>(async () => 'accepted');
  readonly retryRequest = vi.fn<(operationId: string) => Promise<void>>(async () => undefined);
  readonly resendRequest = vi.fn<(operationId: string) => Promise<void>>(async () => undefined);
  readonly abandonRequest = vi.fn<(operationId: string) => Promise<void>>(async () => undefined);
  readonly commitConfirmed = vi.fn<(message: string, captured: unknown) => Promise<string>>(async () => 'committed');
  readonly uploadVersions = vi.fn<(confirmExpired?: boolean) => Promise<number | void>>(async () => {
    if (this.task) this.task = { ...this.task, remoteHead: 'pushed-head', unpushed: 0 };
  });
  /** 推送段里的一整轮（同控制器）：先存版本，捕获位过期就交回 `stale`、不上传，否则上传 */
  readonly pushConfirmed = vi.fn<
    (message: string, captured: unknown, confirmExpired?: boolean, checked?: boolean) => Promise<string>
  >(async (message, captured, confirmExpired = false) => {
    if ((await this.commitConfirmed(message, captured)) === 'stale') return 'stale';
    await this.uploadVersions(confirmExpired);
    return 'pushed';
  });
  readonly refresh = vi.fn(async () => undefined);
  readonly fetchRemote = vi.fn(async (): Promise<void> => undefined);
  readonly remoteAhead = vi.fn(async () => 1);
  readonly pullMain = vi.fn(async (): Promise<PullSummary> => pulled(0));
  readonly pendingPull = vi.fn(async (): Promise<number | null> => null);
  readonly cloudBehind = vi.fn(async (): Promise<{ taskId: string; behind: number } | null> => null);
  readonly localMainHead = vi.fn(() => 'local-main');
  readonly failure = vi.fn(async () => undefined);
  readonly initialize = vi.fn(async () => undefined);
  readonly reconnect = vi.fn(async () => undefined);
  readonly dispose = vi.fn();
  readonly ensureSaved = vi.fn();
  readonly settleName = vi.fn(async () => undefined);
  /** 云端命令（ADMIN-US-262 的送审）：缺省成功并带回冲突数与检查数；第二个参数是调用方给的幂等键 */
  readonly run = vi.fn<(command: Record<string, unknown>, operationId?: string) => Promise<Record<string, unknown>>>(
    async command => ({
      prId: command['id'],
      conflictCount: 0,
      checkCount: 0
    })
  );
  readonly notify = vi.fn<(message: string, tone?: string) => void>();
  /** 芯片下拉的分支清单（离线时据它取已登记分支上次在线的状态，ADMIN-US-252） */
  branches: { id: string; state: 'local' | 'pushed' | 'in-review' | 'merged' }[] = [];
  /** 应用与工作台的数据模式比对（ADMIN-US-246）：缺省一致 */
  direction: SchemaDirection = 'ok';
  /** 内核交进来的应用内置编号（ADMIN-US-246） */
  appSchemaVersion: number | null = null;
  /** 副本已由更新的应用打开过（ADMIN-US-292 AC#8）：缺省没有 */
  superseded = false;
  /** 打开副本之前记下应用的编号（ADMIN-US-292 AC#8） */
  readonly claimCopy = vi.fn<(scope: SpaceScope) => void>();
  /** 按比对结果重开工作台副本（ADMIN-US-246 AC#6） */
  readonly reopenSpace = vi.fn(async () => undefined);
  /** 团队页：没写主干保护时按需要审核（真实团队页总带着策略）。 */
  get snapshot(): FakeSnapshot | null {
    return this.#snapshot;
  }
  set snapshot(value: FakeSnapshot | null) {
    // 分支缺省归我（ADMIN-US-254：团队页里所有者不是我的分支按已移交处理）
    this.#snapshot = value && {
      policy: { version: 1, stages: stagesFor('review') },
      notifications: [],
      ...value,
      tasks: value.tasks.map(task => ({ ownerId: this.user?.id, ...task }))
    };
  }
  changed() {
    this.dispatchEvent(new Event('change'));
  }
  pendingRequests() {
    return this.requests;
  }
  uploadExpired() {
    return this.expired;
  }
  branchMenu() {
    return this.branches;
  }
  schema() {
    return undefined;
  }
  teamDatabase() {
    return this.database;
  }
  databaseOpen() {
    return !!this.database;
  }
  schemaDirection(): SchemaDirection {
    return this.direction;
  }
  copySuperseded() {
    return this.superseded;
  }
  copyReadOnly() {
    return this.superseded || this.direction === 'app-newer';
  }
  quotaSettings(): QuotaSettings | null {
    return this.quota;
  }
}

function setup(overrides: Partial<SyncWorkbenchDependencies> = {}) {
  const session = new FakeSession();
  const confirmSubmit = vi.fn<(input: SubmitDialogInput) => Promise<{ title: string; description: string } | null>>(
    async input => ({ title: input.title, description: '按季度调整' })
  );
  const controllers: FakeController[] = [];
  const storage = new Map<string, string>();
  const deps: SyncWorkbenchDependencies = {
    session: session as unknown as AuthSession,
    createController: () => {
      const controller = new FakeController();
      controllers.push(controller);
      return controller as unknown as CollaborationController;
    },
    storage: {
      get length() {
        return storage.size;
      },
      key: index => [...storage.keys()][index] ?? null,
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
      removeItem: key => void storage.delete(key)
    },
    events: new EventTarget(),
    schedule: callback => callback(),
    location: new ShellLocationSignal(),
    confirmSubmit,
    ...overrides
  };
  const workbench = new SyncWorkbench(deps);
  workbench.registerTeamDatabaseFactory((() => undefined) as never);
  return { session, controllers, workbench, location: deps.location!, confirmSubmit };
}

/**
 * 经「我的修改」页底的推送入口（`pushWith`，顶栏的推送去的就是那一页）推一轮：说明默认「调整报价」，捕获位取此刻工作树的状态（页面渲染
 * 清单时记下的那个）。还没打开团队库时用空捕获位——这时推送一定被停用原因拦下，捕获位不会被读。
 */
async function pushNow(workbench: SyncWorkbench, message = '调整报价') {
  const controller = workbench.controller() as unknown as FakeController;
  const captured = controller.database ? await controller.database.tree.status() : ({ entryCount: 0 } as never);
  return workbench.pushWith({ message, captured });
}

/** 一个没有未上传版本的团队库：替身控制器手上的云端头是写死的，库里没有那个版本，读它之后的版本时交回空的。 */
function emptyDatabase(): MemoryTeamDatabase {
  const database = new MemoryTeamDatabase({ userId: 'u1', teamId: 't1', appId: 'assets' });
  vi.spyOn(database.tree, 'exportCommits').mockResolvedValue({
    branchId: 'main',
    headCommitId: 'remote-head',
    commits: []
  });
  return database;
}

/** 进入一个空间并打开一个有 `entries` 条已保存修改的分支。 */
async function enterWithEdits(controller: FakeController, entries: string[], unpushed = 0) {
  controller.workspace = { teamId: 't1', appId: 'assets', name: '资产团队' };
  controller.database = emptyDatabase();
  controller.database.branches.get('main')!.entries.push(...entries.map(unit));
  controller.task = {
    context: { taskId: 'task-1' },
    name: '调价',
    remoteHead: 'remote-head',
    unpushed,
    commits: [],
    uploads: []
  };
  controller.changed();
  await new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * 进入空间并停在已登记的分支「调价」上（ADMIN-US-262）：已推送 2 个版本、云端分支头 `remote-head`，`entries` 条未推送的修改；
 * 团队页带上主干保护与这条分支的变更请求。`pushed` 为 false 时分支头还等于起点（没有已推送的版本）。
 */
async function onPushedBranch(
  controller: FakeController,
  entries: string[],
  options: { protection?: 'review' | 'none'; prs?: FakeSnapshot['prs']; pushed?: boolean } = {}
) {
  await enterWithEdits(controller, entries);
  const pushed = options.pushed ?? true;
  controller.task = {
    ...controller.task!,
    nameSource: 'user',
    registered: true,
    base: pushed ? 'base-1' : 'remote-head',
    commits:
      pushed ?
        [
          { id: 'remote-head', synced: true },
          { id: 'v1', synced: true }
        ]
      : []
  };
  controller.snapshot = {
    tasks: [{ id: 'task-1', head: 'remote-head' }],
    prs: options.prs ?? [],
    policy: { version: 1, stages: stagesFor(options.protection ?? 'review') }
  };
  controller.changed();
  await new Promise(resolve => setTimeout(resolve, 0));
}

/** 一条待确认请求（ADMIN-US-232）。 */
function request(operationId: string, type: string, branchId: string | null, createdAt = Date.now()): PendingRequest {
  return {
    operationId,
    type,
    branchId,
    branchName: branchId ? '调价' : null,
    createdAt,
    command: type === 'upload' ? null : { type },
    range: type === 'upload' ? { expectedHead: 'remote-head', head: 'local-1' } : null,
    code: 'unavailable',
    missing: false
  };
}

describe('同步工作台内核（ADMIN-US-227）', () => {
  it('快照的键就是键清单，快照不可变', () => {
    const { workbench } = setup();
    expect(Object.keys(workbench.state)).toEqual([...syncWorkbenchKeys]);
    expect(Object.isFrozen(workbench.state)).toBe(true);
  });

  it('控制器只建一次、初始化一次，并接上退出拦截', () => {
    const { workbench, controllers, session } = setup();
    expect(workbench.controller()).toBe(workbench.controller());
    expect(controllers).toHaveLength(1);
    expect(controllers[0].initialize).toHaveBeenCalledOnce();
    expect(session.guards.size).toBe(1);
  });

  it('没有登记团队库工厂时取控制器报错', () => {
    const session = new FakeSession();
    const workbench = new SyncWorkbench({
      session: session as unknown as AuthSession,
      createController: vi.fn(),
      storage: memoryStorage(),
      events: new EventTarget()
    });
    expect(() => workbench.controller()).toThrow(/factory/);
  });

  it('没有可推送的修改时推送被停用原因拦下：不发请求，轮次不变', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    expect(workbench.state.pushDisabledReason?.code).toBe('nothing-to-push');
    await pushNow(workbench);
    expect(controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(workbench.state.round).toBe(0);
  });

  it('↑N 取工作树条目数；有未上传版本时与这些版本改的记录合并去重', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a', 'b', 'c']);
    expect(workbench.state.pushable).toBe(3);
    const database = controllers[0].database!;
    vi.spyOn(database.tree, 'exportCommits').mockResolvedValue({
      branchId: 'main',
      headCommitId: 'x',
      commits: [{ units: [unit('c'), unit('d')] } as never]
    });
    controllers[0].task = { ...controllers[0].task!, unpushed: 1 };
    controllers[0].changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(workbench.state.pushable).toBe(4);
  });

  it('已登记分支的落后数按云端算（ADMIN-US-252 AC#4）：不先拉取就推送之后，本机记录的落后数是 0，芯片写云端的 2；读不出来时保留上一次的值；仅在此设备的分支仍取本机记录', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    controller.cloudBehind.mockResolvedValue({ taskId: 'task-1', behind: 2 });
    controller.task = { ...controller.task!, name: '盘点', nameSource: 'user', registered: true, behind: 0 };
    controller.snapshot = { tasks: [], prs: [], head: 'cloud-1' } as never;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.branch).toMatchObject({ state: 'pushed', behind: 2 }));
    controller.cloudBehind.mockRejectedValueOnce(new Error('unavailable'));
    controller.snapshot = { tasks: [], prs: [], head: 'cloud-2' } as never;
    controller.changed();
    await vi.waitFor(() => expect(controller.cloudBehind).toHaveBeenCalledTimes(2));
    expect(workbench.state.branch?.behind).toBe(2);
    controller.task = { ...controller.task!, registered: false, behind: 1 };
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.branch).toMatchObject({ state: 'local', behind: 1 }));
  });

  it('↓N：空间里云端主干头或本机主干头变了才重算一次；读不出来时保留上一次的值（ADMIN-US-230 AC#1）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    controller.pendingPull.mockResolvedValue(2);
    controller.workspace = { teamId: 't1', appId: 'assets', name: '资产团队' };
    controller.snapshot = { tasks: [], prs: [], head: 'cloud-1' } as never;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pullable).toBe(2));
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(controller.pendingPull).toHaveBeenCalledOnce();
    controller.pendingPull.mockRejectedValueOnce(new Error('offline'));
    controller.snapshot = { tasks: [], prs: [], head: 'cloud-2' } as never;
    controller.changed();
    await vi.waitFor(() => expect(controller.pendingPull).toHaveBeenCalledTimes(2));
    expect(workbench.state.pullable).toBe(2);
  });

  it('↓N：当前分支的云端头变了（另一台设备推送了这条分支）也重算一次（ADMIN-US-230 AC#5、AC#10）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    controller.pendingPull.mockResolvedValue(0);
    controller.workspace = { teamId: 't1', appId: 'assets', name: '资产团队' };
    controller.task = {
      context: { taskId: 'task-1' },
      name: '调价',
      remoteHead: 'branch-1',
      unpushed: 0,
      commits: [],
      uploads: []
    };
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'branch-1' }], prs: [], head: 'cloud-1' } as never;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pullable).toBe(0));
    controller.pendingPull.mockResolvedValue(1);
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'branch-2' }], prs: [], head: 'cloud-1' } as never;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pullable).toBe(1));
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
  });

  it('↓N：当前分支在另一台设备被更新（团队页里只多了接替分支，主干头与这条分支的头都没变）、接替分支前进或合并、此设备上这条分支有了内容，都重算一次（ADMIN-US-256 AC#4）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    controller.pendingPull.mockResolvedValue(0);
    controller.workspace = { teamId: 't1', appId: 'assets', name: '资产团队' };
    controller.task = {
      context: { taskId: 'task-1' },
      name: '调价',
      remoteHead: 'branch-1',
      unpushed: 0,
      commits: [],
      uploads: []
    };
    const succeeded = (head: string, prs: FakeSnapshot['prs'] = []) =>
      ({
        tasks: [
          { id: 'task-1', head: 'branch-1', succeededBy: 's1' },
          { id: 's1', head }
        ],
        prs,
        head: 'cloud-1'
      }) as never;
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'branch-1' }], prs: [], head: 'cloud-1' } as never;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pullable).toBe(0));
    // 设备二不刷新：实时重读的团队页里这条分支已被接替，↓N 不等检查更新就加上接替分支的版本
    controller.pendingPull.mockResolvedValue(2);
    controller.snapshot = succeeded('s1-head');
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pullable).toBe(2));
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
    // 接替分支在云端又前进了
    controller.pendingPull.mockResolvedValue(3);
    controller.snapshot = succeeded('s1-head-2');
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pullable).toBe(3));
    // 接替分支合并了（拉取回到主干，只计主干）
    controller.pendingPull.mockResolvedValue(1);
    controller.snapshot = succeeded('s1-head-2', [{ taskId: 's1', status: 'merged' }]);
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pullable).toBe(1));
    // 此设备上这条分支有了内容：拉取不再跟过去
    controller.pendingPull.mockResolvedValue(0);
    controller.task = { ...controller.task, unpushed: 1 };
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pullable).toBe(0));
    expect(controller.pendingPull).toHaveBeenCalledTimes(5);
  });

  it('↓N 的上次检查时间：取得时记下；离线时不去服务端、保留上次的数值与时间；换空间时清掉；拉取本身也算一次检查（ADMIN-US-230 AC#6、AC#12）', async () => {
    let now = 1000;
    const { workbench, controllers } = setup({ now: () => now });
    workbench.controller();
    const controller = controllers[0];
    controller.pendingPull.mockResolvedValue(2);
    controller.workspace = { teamId: 't1', appId: 'assets', name: '资产团队' };
    controller.snapshot = { tasks: [], prs: [], head: 'cloud-1' } as never;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state).toMatchObject({ pullable: 2, checkedAt: 1000 }));
    now = 2000;
    controller.online = false;
    controller.snapshot = { tasks: [], prs: [], head: 'cloud-2' } as never;
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(controller.pendingPull).toHaveBeenCalledOnce();
    expect(workbench.state).toMatchObject({ pullable: 2, checkedAt: 1000 });
    // 换到另一个空间：上一个空间的数值不留，等新空间算出来
    controller.online = true;
    controller.pendingPull.mockResolvedValue(0);
    controller.workspace = { teamId: 't2', appId: 'assets', name: '另一个空间' };
    controller.changed();
    await vi.waitFor(() => expect(workbench.state).toMatchObject({ pullable: 0, checkedAt: 2000 }));
    now = 3000;
    await enterWithEdits(controller, []);
    await workbench.state.pull();
    expect(workbench.state.checkedAt).toBe(3000);
  });

  it('快照的 branch：未命名是主干；已命名未登记是仅在此设备；已登记的按变更请求是已推送、审核中或已合并；未推送与 ↑N 同口径（ADMIN-US-249）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    const base = { context: { taskId: 'task-1' }, name: '调价', remoteHead: 'r', unpushed: 0, behind: 1, uploads: [] };
    const branch = async (task: NonNullable<FakeController['task']>, prs: { status: PullRequest['status'] }[] = []) => {
      controller.task = task;
      controller.snapshot = { tasks: [], prs: prs.map(pr => ({ taskId: 'task-1', status: pr.status })) };
      controller.changed();
      await new Promise(resolve => setTimeout(resolve, 0));
      return workbench.state.branch;
    };
    expect(await branch({ ...base, name: '', nameSource: 'unnamed', registered: false })).toEqual({
      id: 'task-1',
      name: '',
      state: 'trunk',
      unpushed: 0,
      behind: 0
    });
    expect(await branch({ ...base, nameSource: 'system', registered: false })).toEqual({
      id: 'task-1',
      name: '调价',
      state: 'local',
      unpushed: 2,
      behind: 1,
      update: { disabledReason: null }
    });
    expect((await branch({ ...base, nameSource: 'user', registered: true }))?.state).toBe('pushed');
    expect((await branch({ ...base, nameSource: 'user', registered: true }, [{ status: 'draft' }]))?.state).toBe(
      'pushed'
    );
    expect((await branch({ ...base, nameSource: 'user', registered: true }, [{ status: 'review' }]))?.state).toBe(
      'in-review'
    );
    expect((await branch({ ...base, nameSource: 'user', registered: true }, [{ status: 'merged' }]))?.state).toBe(
      'merged'
    );
    // 分支已合并：推送按「分支已合并」停用并写明出路（ADMIN-US-249 AC#17），拉取不受影响
    expect(workbench.state.pushDisabledReason?.code).toBe('branch-closed');
    expect(workbench.state.pullDisabledReason).toBeNull();
    expect((await branch({ ...base, nameSource: 'user', registered: true }, [{ status: 'review' }]))?.state).toBe(
      'in-review'
    );
    expect(workbench.state.pushDisabledReason).toBeNull();
  });

  it('推送一轮：按页面渲染清单时的捕获位存版本再上传；进行中两个命令都不可用；成功后清撤销栈、轮次加一并写明下一步', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a', 'b']);
    let release!: () => void;
    controllers[0].uploadVersions.mockImplementation(
      () =>
        new Promise<undefined>(resolve => {
          release = () => {
            controllers[0].task = { ...controllers[0].task!, remoteHead: 'pushed-head', unpushed: 0 };
            resolve(undefined);
          };
        })
    );
    const pushing = pushNow(workbench);
    await vi.waitFor(() => expect(workbench.state.running).toBe('push'));
    expect(controllers[0].commitConfirmed).toHaveBeenCalledWith('调整报价', expect.objectContaining({ entryCount: 2 }));
    expect(workbench.state.pullDisabledReason?.code).toBe('running');
    expect(workbench.state.pushDisabledReason?.code).toBe('running');
    release();
    await pushing;
    expect(workbench.state.round).toBe(1);
    expect(workbench.state.running).toBeNull();
    expect(workbench.state.lastResult).toMatchObject({
      round: 1,
      command: 'push',
      kind: 'success',
      branchHead: 'pushed-head'
    });
    expect(workbench.state.lastResult?.message).toBe('已推送 2 项到分支「调价」，主干未变。下一步：送审');
    expect(controllers[0].database!.sessionResets).toBe(1);
  });

  it('分支有审核中的变更请求：结果写明变更请求与合并预览已随这次推送更新（AC#5，推送之前页面推送框上的那句另见 my-changes.spec）；无需审核时下一步是请求合并（ADMIN-US-262）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].snapshot = { tasks: [], prs: [{ taskId: 'task-1', status: 'review' }] };
    await pushNow(workbench);
    expect(workbench.state.lastResult?.message).toBe(
      '已推送 1 项到分支「调价」，主干未变。审核中的变更请求与合并预览已随这次推送更新'
    );
    await enterWithEdits(controllers[0], ['b']);
    controllers[0].snapshot = { tasks: [], prs: [], policy: { version: 2, stages: stagesFor('none') } };
    await pushNow(workbench);
    expect(workbench.state.lastResult?.message).toBe('已推送 1 项到分支「调价」，主干未变。下一步：请求合并');
  });

  it('推送时捕获位已过期（别处保存过）：这一轮不算、交回 stale、不上传；页面重读清单、用户核对后再推送一次才推出去', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].commitConfirmed.mockImplementationOnce(async () => {
      controllers[0].database!.branches.get('main')!.entries.push(unit('b'));
      return 'stale';
    });
    await expect(pushNow(workbench)).resolves.toBe('stale');
    expect(controllers[0].uploadVersions).not.toHaveBeenCalled();
    expect(workbench.state.round).toBe(0);
    await expect(pushNow(workbench)).resolves.toBe('done');
    expect(controllers[0].uploadVersions).toHaveBeenCalledOnce();
    expect(workbench.state.round).toBe(1);
    expect(workbench.state.lastResult?.message).toContain('已推送 2 项');
  });

  it('存版本与上传在同一个推送段里（ADMIN-US-250 AC#5）：另一个标签页正在推送时这一轮失败、写明原因，不先存成版本', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.pushConfirmed.mockRejectedValueOnce(new CollaborationError('running', '另一个标签页正在推送'));
    await pushNow(workbench);
    expect(controller.pushConfirmed).toHaveBeenCalledExactlyOnceWith(
      '调整报价',
      expect.objectContaining({ entryCount: 1 }),
      false,
      true
    );
    expect(controller.commitConfirmed).not.toHaveBeenCalled();
    expect(controller.uploadVersions).not.toHaveBeenCalled();
    expect(workbench.state.lastResult).toMatchObject({ round: 1, command: 'push', kind: 'failure' });
    expect(workbench.state.lastResult?.message).toContain('另一个标签页正在推送');
    expect(workbench.state.pushable).toBe(1);
  });

  it('有未保存的输入：不推送，交给控制器的 failure() 提示，不计一轮', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].ensureSaved.mockImplementation(() => {
      throw new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入');
    });
    await expect(pushNow(workbench)).resolves.toBe('blocked');
    expect(controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(controllers[0].failure).toHaveBeenCalledOnce();
    expect(workbench.state.round).toBe(0);
  });

  it('单条修改超过字节上限而拆不开时，存版本之前拦下并写明原因（ADMIN-US-229 AC#7；将分几批的提示在页面推送框上，另见 my-changes.spec）', async () => {
    const tiny = setup({ limits: { changes: 100, bytes: 4096 + 10 } });
    tiny.workbench.controller();
    await enterWithEdits(tiny.controllers[0], ['a']);
    await pushNow(tiny.workbench);
    expect(tiny.controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(tiny.workbench.state.lastResult).toMatchObject({ round: 1, kind: 'failure' });
    expect(tiny.workbench.state.lastResult?.message).toContain('有一条修改超过单次推送的上限');
  });

  it('字段超过服务端收的长度：存版本之前拦下，写明是哪条记录的哪个字段（ADMIN-US-229 AC#7）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    const patch = { name: '显示器', note: 'x'.repeat(10_001) };
    Object.assign(controllers[0].database!.branches.get('main')!.entries[0]!, { patch });
    await pushNow(workbench);
    expect(controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(workbench.state.lastResult).toMatchObject({ kind: 'failure' });
    expect(workbench.state.lastResult?.message).toContain('「Asset 显示器」的「note」有 10001 个字符，最多 10000 个');
  });

  it('版本的说明也占单次推送的上限：说明很长、加上它就装不下时同样在存版本之前拦下；换成短的照常推送', async () => {
    const { workbench, controllers } = setup({ limits: { changes: 100, bytes: 4096 + 512 + 100 + 2000 } });
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    await pushNow(workbench, 'x'.repeat(1990));
    expect(controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(workbench.state.lastResult?.message).toContain('有一条修改超过单次推送的上限');
    await pushNow(workbench, '短的');
    expect(controllers[0].commitConfirmed).toHaveBeenCalledOnce();
  });

  it('只剩上次没传完的版本：过期的上传在页面上看到提示之后再推送，按原请求发送', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], []);
    controllers[0].task = { ...controllers[0].task!, unpushed: 1 };
    controllers[0].expired = true;
    vi.spyOn(controllers[0].database!.tree, 'exportCommits').mockResolvedValue({
      branchId: 'main',
      commits: [{ units: [unit('a')] }]
    } as never);
    controllers[0].changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    controllers[0].commitConfirmed.mockResolvedValueOnce('empty');
    await pushNow(workbench);
    expect(controllers[0].uploadVersions).toHaveBeenCalledWith(true);
    expect(workbench.state.lastResult?.kind).toBe('success');
  });

  it('失败的提示按原因写明下一步：结果未确认指向需要处理里的确认与重试；分叉指向需要处理里的两条出路（ADMIN-US-232 改写）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].uploadVersions.mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用'));
    await pushNow(workbench);
    expect(workbench.state.lastResult?.message).toBe(
      '推送结果未确认：服务暂时不可用。修改都在此设备；在「我的修改」页的需要处理里确认结果或重试'
    );
    controllers[0].uploadVersions.mockRejectedValueOnce(new CollaborationError('diverged', '此分支已分叉'));
    await pushNow(workbench);
    expect(workbench.state.lastResult).toMatchObject({ round: 2, kind: 'failure', branchHead: null });
    expect(workbench.state.lastResult?.message).toContain('另存为新分支，或放弃本机修改并跟上');
    expect(controllers[0].database!.sessionResets).toBe(0);
    // 发出之前的核对连不上服务端（D-29，ADMIN-US-232 AC#15 第三种）：这次没有发出，按网络失败写明，不说结果未确认
    controllers[0].uploadVersions.mockRejectedValueOnce(
      new CollaborationError('unreachable', '核对上次请求的结果时连不上服务端：这次没有发出，本机什么都没改')
    );
    await pushNow(workbench);
    expect(workbench.state.lastResult?.message).toBe(
      '推送没有完成：核对上次请求的结果时连不上服务端：这次没有发出，本机什么都没改。修改仍保留在此设备，可以再推送一次'
    );
  });

  it('分批推送推到一半停下：断网写明联网后继续；后面的版本里有云端收不下的内容，不说联网，写明再推送一次（ADMIN-US-229 AC#7）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    const stopped = async (error: Error) => {
      controller.pushConfirmed.mockImplementationOnce(async () => {
        controller.uploadProgress = { done: 1, total: 3 };
        throw error;
      });
      await pushNow(workbench);
      return workbench.state.lastResult?.message;
    };
    expect(await stopped(new TypeError('network'))).toContain('联网后再点推送从剩下的批次继续');
    // 过长的字段是 limit，存不下的字符与过长的版本说明是 invalid
    for (const code of ['limit', 'invalid'])
      expect(await stopped(new CollaborationError(code, '字段内容过长'))).toBe(
        '推送没有完成：已推送 1 批，还剩 2 批（字段内容过长）。修改都在此设备，核对之后再推送一次'
      );
  });

  it('上一次分批推送停在一半，换到别的分支之后推送在上传之前就被拒：不说这条分支已推送了几批（ADMIN-US-229 AC#7）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.uploadProgress = { done: 1, total: 2 };
    controller.pushConfirmed.mockRejectedValueOnce(new CollaborationError('running', '另一个标签页正在推送'));
    await pushNow(workbench);
    expect(workbench.state.lastResult?.message).toBe(
      '推送没有完成：另一个标签页正在推送。修改仍保留在此设备，可以再推送一次'
    );
  });

  it('放回推不上去的版本之后没有要推送的（过长的新记录又删掉了、改回了原来的内容）：不说已推送，最近活动记 0 项；推送并送审停在这里，不发送审（ADMIN-US-229 AC#7）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a']);
    await vi.waitFor(() => expect(workbench.state.mainAction?.action).toBe('push-and-submit'));
    controller.pushConfirmed.mockResolvedValue('empty');
    const nothing = { kind: 'success', message: '这些修改已互相抵消，没有要推送的内容', branchHead: null };
    await pushNow(workbench);
    expect(workbench.state.lastResult).toMatchObject(nothing);
    expect(workbench.activity()[0]).toMatchObject({ command: 'push', count: 0 });
    controller.notify.mockClear();
    const repainted = vi.spyOn(controller, 'changed');
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(workbench.state.lastResult).toMatchObject({ round: 2, ...nothing });
    // 成功的推送不弹结果，对话框也已经关上：不写明就像送出去了
    expect(controller.notify).toHaveBeenCalledExactlyOnceWith(`没有送审：${nothing.message}`, 'warning');
    expect(repainted.mock.invocationCallOrder.at(-1)).toBeGreaterThan(controller.notify.mock.invocationCallOrder[0]!);
    expect(controller.run).not.toHaveBeenCalled();
  });

  it('推送因超过工作台的配额被拒（ADMIN-US-248 AC#5）：结果写明哪一项超限、用量与配额，联系对象是管理员名单；需要处理里登记一条可导出修改清单、不拦命令的条目；配额提高后条目移除', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b', 'c']);
    controller.quota = { versions: 10, storage: 1024 ** 3, share: 20, historyHint: 10_000 };
    controller.snapshot = {
      tasks: [],
      prs: [],
      members: [
        { id: 'admin', email: 'admin@example.com', permissions: ['read', 'manage'], active: true },
        { id: 'gone', email: 'gone@example.com', permissions: ['read', 'manage'], active: false },
        { id: 'u1', email: 'u1@example.com', permissions: ['read', 'edit'], active: true }
      ],
      usage: { versions: 10, storage: 100 },
      quota: { versions: null, storage: null }
    };
    controller.pushConfirmed.mockRejectedValueOnce(
      new CollaborationError('limit', '超过工作台的配额', { item: 'versions', used: 10, quota: 10 })
    );
    await pushNow(workbench);
    expect(workbench.state.lastResult).toMatchObject({
      command: 'push',
      kind: 'failure',
      message:
        '推送被拒：工作台的主干版本数已达配额（已用 10 个版本，配额 10 个版本）。修改都在此设备，可以导出修改清单',
      quota: { scope: 'workbench', contact: { kind: 'admins', names: ['admin@example.com'] } }
    });
    expect(workbench.state.attention).toEqual([
      expect.objectContaining({
        id: 'quota:task-1',
        kind: 'quota-exceeded',
        branchId: 'task-1',
        scope: 'workbench',
        blocks: false,
        actions: [expect.objectContaining({ id: 'export' })],
        contact: { kind: 'admins', names: ['admin@example.com'] }
      })
    ]);
    expect(workbench.state.pushable).toBe(3);
    // 部署者提高配额：投影显示主干版本数已低于配额，不刷新、不必再推送即移除
    controller.snapshot = { ...controller.snapshot, quota: { versions: 20, storage: null } };
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.attention).toEqual([]));
  });

  it('超过本人份额被拒（ADMIN-US-248 AC#7）：持有 manage 的成员看到配额由部署方设置、不列管理员名单；条目范围是 member，推送成功后移除', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.database!.grants = [...rolePresets.admin];
    controller.changed();
    controller.pushConfirmed.mockRejectedValueOnce(
      new CollaborationError('limit', '超过工作台的配额', { item: 'member-bytes', used: 2048, quota: 2048 })
    );
    await pushNow(workbench);
    expect(workbench.state.lastResult).toMatchObject({
      message:
        '推送被拒：已达你在工作台的分支用量份额（分支存储：已用 2.0 KiB，份额 2.0 KiB）。修改都在此设备，可以导出修改清单',
      quota: { scope: 'member', contact: { kind: 'deployer' } }
    });
    expect(workbench.state.attention).toEqual([
      expect.objectContaining({ kind: 'quota-exceeded', scope: 'member', contact: { kind: 'deployer' } })
    ]);
    controller.uploadVersions.mockImplementationOnce(async () => {
      controller.task = { ...controller.task!, remoteHead: 'pushed-head', unpushed: 0 };
    });
    await pushNow(workbench);
    expect(workbench.state.lastResult).toMatchObject({ kind: 'success' });
    expect(workbench.state.attention).toEqual([]);
  });

  it('单个版本超过字节上限之类不带用量的 limit 不是超过配额：照旧只写原因，不登记条目（ADMIN-US-248）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.pushConfirmed.mockRejectedValueOnce(new CollaborationError('limit', '请求不能超过 4 MiB'));
    await pushNow(workbench);
    expect(workbench.state.lastResult).toMatchObject({ kind: 'failure', message: '请求不能超过 4 MiB' });
    expect(workbench.state.lastResult).not.toHaveProperty('quota');
    expect(workbench.state.attention).toEqual([]);
  });

  it('工作台已达配额 80% 的项（ADMIN-US-248 AC#4）：快照的 quotaNearLimit 列出主干版本数（「我的修改」页推送框上的提示读它）；没读到配额设置时为空', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.snapshot = {
      tasks: [],
      prs: [],
      usage: { versions: 8, storage: 10 },
      quota: { versions: 10, storage: null }
    };
    controller.changed();
    expect(workbench.state.quotaNearLimit).toEqual([]);
    controller.quota = { versions: 50_000, storage: 1024 ** 3, share: 20, historyHint: 10_000 };
    controller.changed();
    await vi.waitFor(() =>
      expect(workbench.state.quotaNearLimit).toEqual([
        { item: 'versions', used: 8, quota: 10, percent: 80, nearLimit: true }
      ])
    );
  });

  it('失败的一轮：先交给控制器的 failure()，轮次照样加一，结果写明原因与下一步', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].refresh.mockRejectedValue(new CollaborationError('internal', '服务端出错'));
    await workbench.state.pull();
    expect(controllers[0].failure).toHaveBeenCalledOnce();
    expect(workbench.state.round).toBe(1);
    expect(workbench.state.lastResult).toMatchObject({ round: 1, command: 'pull', kind: 'failure' });
    expect(workbench.state.lastResult?.message).toContain('服务端出错');
    expect(workbench.state.pushable).toBe(1);
  });

  it('拉取先拦未保存的输入：不计一轮、不落地任何版本，交给控制器提示（ADMIN-US-230 AC#7）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    controller.ensureSaved.mockImplementationOnce(() => {
      throw new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入');
    });
    await workbench.state.pull();
    expect(controller.failure).toHaveBeenCalledWith(expect.objectContaining({ code: 'unsaved' }));
    expect(controller.pullMain).not.toHaveBeenCalled();
    expect(workbench.state.round).toBe(0);
    expect(workbench.state.lastResult).toBeNull();
  });

  it('拉取时当前分支快进不了（本机有修改或未上传的版本）：不覆盖，登记一条分叉条目，再拉一次不重复；跟上之后撤下（ADMIN-US-230 AC#5、AC#10）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'newer-head' }], prs: [] };
    controller.fetchRemote.mockRejectedValue(new CollaborationError('dirty', '本机有修改，请先保留或另存为新分支'));
    await workbench.state.pull();
    expect(workbench.state.lastResult).toMatchObject({ kind: 'success' });
    expect(workbench.state.attention).toEqual([
      expect.objectContaining({
        id: 'diverged:task-1',
        kind: 'diverged',
        branchId: 'task-1',
        branchName: '调价',
        values: { v0: 1, v1: 2 },
        actions: [expect.objectContaining({ id: 'fork' }), expect.objectContaining({ id: 'discard-follow' })],
        blocks: true
      })
    ]);
    const first = workbench.state.attention[0].createdAt;
    await workbench.state.pull();
    expect(workbench.state.attention).toHaveLength(1);
    expect(workbench.state.attention[0].createdAt).toBe(first);
    // 别的失败照常是失败
    controller.fetchRemote.mockRejectedValueOnce(new CollaborationError('internal', '服务端出错'));
    await workbench.state.pull();
    expect(workbench.state.lastResult).toMatchObject({ kind: 'failure' });
    // 另存之后再拉取：原分支跟上云端，条目撤下
    controller.fetchRemote.mockResolvedValue(undefined);
    await workbench.state.pull();
    expect(workbench.state.attention).toEqual([]);
  });

  it('拉取：重读团队页，主干落地到本机；云端分支头与本机记录不同时再取远端版本', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], []);
    controllers[0].snapshot = { tasks: [{ id: 'task-1', head: 'remote-head' }], prs: [] };
    await workbench.state.pull();
    expect(controllers[0].refresh).toHaveBeenCalledWith(true);
    expect(controllers[0].fetchRemote).not.toHaveBeenCalled();
    controllers[0].snapshot = { tasks: [{ id: 'task-1', head: 'newer-head' }], prs: [] };
    await workbench.state.pull();
    expect(controllers[0].fetchRemote).toHaveBeenCalledOnce();
    expect(workbench.state.round).toBe(2);
    // 主干落地到本机（ADMIN-US-230）：结果写明拉取了几个主干版本，没有新版本时写「已是最新」
    expect(controllers[0].pullMain).toHaveBeenCalledTimes(2);
    expect(workbench.state.lastResult?.message).toBe('已是最新');
    expect(workbench.state.lastResult).toMatchObject({ mainHead: 'local-main' });
    expect(workbench.state.lastResult?.pull).toBeUndefined();
    controllers[0].pullMain.mockResolvedValueOnce(pulled(2));
    await workbench.state.pull();
    expect(workbench.state.lastResult?.message).toBe('已拉取 2 个主干版本');
    const pull = workbench.state.lastResult?.pull;
    expect(pull?.versions.map(version => version.label.text)).toEqual(['合并：标题 v1', '合并：标题 v0']);
    expect(pull?.versions[0]).toMatchObject({ id: 'v1', parentId: 'v0', authorId: 'u1' });
    expect(pull?.versions[0].label).toMatchObject({ role: '合并人', person: 'u1@example.com' });
    expect(pull).toMatchObject({ more: 0, added: 2, modified: 1, removed: 0 });
  });

  it('合并之后的本机落地（ADMIN-US-235 AC#1）：控制器记下落地后给出结果提示，一并落地的版本不含这次合并；不改轮次、不进最近活动，下一轮开始时不再显示', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], []);
    const fake = controllers[0] as unknown as { landing: unknown };
    fake.landing = { head: 'v2', summary: pulled(3) };
    controllers[0].changed();
    const landing = workbench.state.landing;
    expect(landing).toMatchObject({
      mainHead: 'v2',
      message: '已合并到主干，本机已在这次合并上；一并落地了之前没拉取的 2 个主干版本',
      pull: { added: 2, modified: 1, removed: 0, more: 0 }
    });
    expect(landing?.pull.versions.map(version => version.id)).toEqual(['v1', 'v0']);
    expect(workbench.state.round).toBe(0);
    expect(workbench.activity()).toEqual([]);
    // 同一次落地只读一次：之后的变化不换掉提示
    controllers[0].changed();
    expect(workbench.state.landing).toBe(landing);
    await workbench.state.pull();
    expect(workbench.state.landing).toBeNull();
    expect(workbench.state.round).toBe(1);
    // 没有一并落地的版本
    fake.landing = { head: 'v0', summary: pulled(1) };
    controllers[0].changed();
    expect(workbench.state.landing).toMatchObject({
      message: '已合并到主干，本机已在这次合并上',
      pull: { versions: [] }
    });
  });

  it('拉取到压缩合并写下的单父 normal 版本：交换记录不带合并预览标识，按主干位置同样写「合并：〈标题〉」与合并人（ADMIN-US-275）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], []);
    controllers[0].pullMain.mockResolvedValueOnce(pulled(2, 'normal'));
    await workbench.state.pull();
    const pull = workbench.state.lastResult?.pull;
    expect(pull?.versions.map(version => version.label.text)).toEqual(['合并：标题 v1', '合并：标题 v0']);
    expect(pull?.versions[0].label).toMatchObject({ merged: true, role: '合并人', person: 'u1@example.com' });
  });

  it('拉取结果里压缩合并版本的说明取自下载的页带的合并预览标识：带着标识的写「合并：〈标题〉」与合并人，不按位置一律当成合并版本（ADMIN-US-275，ADMIN-US-290 阶段 E2）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], []);
    const commits = ['调价', '补货'].map((title, index) =>
      exchangeRecordOf(
        taskCommit({
          id: `v${index + 1}`,
          parent: `v${index}`,
          authorId: 'u1',
          message: `Merge ${title}`,
          changes: diffAssets({}, { [title]: category(title, '') })
        })
      )
    );
    // 真实的主干上每个压缩合并都有标识；这里少给一个，证明说法来自标识
    const squash = { commitId: 'v2', pullId: 'pr', candidateId: 'c2', sourceRef: 'tasks/t', sourceHead: 's1' };
    controllers[0].pullMain.mockResolvedValueOnce(summarizePull(commits, 'v2', 'v0', [squash]));
    await workbench.state.pull();
    const labels = workbench.state.lastResult?.pull?.versions.map(version => version.label);
    expect(labels).toEqual([
      { merged: true, title: '补货', text: '合并：补货', role: '合并人', person: 'u1@example.com' },
      { merged: false, title: 'Merge 调价', text: 'Merge 调价', role: '作者', person: 'u1@example.com' }
    ]);
  });

  it('一次拉取超过 20 个版本时逐条列最近 20 个并写明其余数量；记录条数按全部版本统计（ADMIN-US-230 AC#11）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], []);
    controllers[0].pullMain.mockResolvedValueOnce(pulled(25));
    await workbench.state.pull();
    const pull = workbench.state.lastResult?.pull;
    expect(pull?.versions).toHaveLength(20);
    expect(pull?.versions[0].id).toBe('v24');
    expect(pull).toMatchObject({ more: 5, added: 2 });
  });

  it('离线时推送与拉取按「离线」停用；结果不确定的请求不停用任何一个（D-29）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].requests = [request('op-1', 'upload', 'task-1')];
    controllers[0].changed();
    expect(workbench.state.pushDisabledReason).toBeNull();
    expect(workbench.state.pullDisabledReason).toBeNull();
    controllers[0].online = false;
    controllers[0].changed();
    expect(workbench.state.pushDisabledReason?.code).toBe('offline');
    expect(workbench.state.pullDisabledReason?.code).toBe('offline');
  });

  it('授权：未知时所有权限为否；已知时按快照给出权限与角色', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].database!.grants = null;
    controllers[0].changed();
    expect(workbench.access).toMatchObject({ status: 'unknown', permissions: [], role: null });
    expect(workbench.state.pushDisabledReason?.code).toBe('grants-unknown');
    controllers[0].database!.grants = ['read', 'comment', 'review'];
    controllers[0].changed();
    expect(workbench.access).toMatchObject({ status: 'known', role: 'reviewer' });
    expect(workbench.access.can('review')).toBe(true);
    expect(workbench.state.pushDisabledReason?.code).toBe('no-edit');
  });

  it('没有编辑权的成员直接调用推送命令（相当于去掉入口的不可用标记后点击）：被 no-edit 拦下，不存版本、不上传，轮次不变（ADMIN-US-227 AC#8）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].database!.grants = ['read', 'comment'];
    controllers[0].changed();
    expect(workbench.state.pushDisabledReason?.code).toBe('no-edit');
    await pushNow(workbench);
    expect(controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(controllers[0].pushConfirmed).not.toHaveBeenCalled();
    expect(workbench.state.round).toBe(0);
    expect(workbench.state.lastResult).toBeNull();
  });

  it('按功能判定的键（ADMIN-US-242）：读同一份授权快照，经功能权限表给出可用、停用或隐藏及原因码；推送的停用原因跟「推送」行', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].database!.grants = null;
    controllers[0].changed();
    expect(workbench.access.feature('push')).toEqual({ state: 'disabled', reason: 'grants-unknown' });
    expect(workbench.access.feature('members')).toEqual({ state: 'hidden', reason: 'grants-unknown' });
    // 浏览不受授权未知影响
    expect(workbench.access.feature('browse-changes')).toEqual({ state: 'available' });
    controllers[0].database!.grants = ['read', 'comment', 'review'];
    controllers[0].changed();
    expect(workbench.access.feature('push')).toEqual({ state: 'disabled', reason: 'no-edit' });
    expect(workbench.access.feature('review')).toEqual({ state: 'available' });
    expect(workbench.access.feature('merge')).toEqual({ state: 'hidden', reason: 'missing-permission' });
    controllers[0].database!.grants = ['read', 'edit'];
    controllers[0].changed();
    expect(workbench.access.feature('push')).toEqual({ state: 'available' });
    expect(workbench.state.pushDisabledReason).toBeNull();
  });

  it('同步按钮的动作先拉取：有 ↓N 时为拉取，否则有 ↑N 时为推送，都没有（含 ↓N 尚未检查）时为检查更新（ADMIN-US-227 AC#11）', () => {
    expect(syncActionOf(2, 0)).toBe('pull');
    expect(syncActionOf(2, 3)).toBe('pull');
    expect(syncActionOf(0, 3)).toBe('push');
    expect(syncActionOf(null, 3)).toBe('push');
    expect(syncActionOf(0, 0)).toBe('check');
    expect(syncActionOf(null, 0)).toBe('check');
    const { workbench } = setup();
    expect(workbench.state.action).toBe('check');
  });

  it('检查更新：只重读元数据与 ↓N，不导入版本、不推送；计一轮，结果写明待拉取的版本数并更新上次检查时间（ADMIN-US-227 AC#12）', async () => {
    let now = 1000;
    const { workbench, controllers } = setup({ now: () => now });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b', 'c']);
    controller.pendingPull.mockResolvedValue(1);
    now = 5000;
    await workbench.state.check();
    expect(controller.refresh).toHaveBeenCalledWith(true);
    expect(controller.pullMain).not.toHaveBeenCalled();
    expect(controller.fetchRemote).not.toHaveBeenCalled();
    expect(workbench.state).toMatchObject({ round: 1, pullable: 1, checkedAt: 5000, action: 'pull', pushable: 3 });
    expect(workbench.state.lastResult).toMatchObject({
      command: 'check',
      kind: 'success',
      message: '有 1 个待拉取的版本'
    });
    controller.pendingPull.mockResolvedValue(0);
    await workbench.state.check();
    expect(workbench.state.lastResult?.message).toBe('已是最新');
    expect(workbench.state.action).toBe('push');
    controller.pendingPull.mockRejectedValueOnce(new CollaborationError('internal', '服务端出错'));
    await workbench.state.check();
    expect(workbench.state.lastResult).toMatchObject({
      round: 3,
      kind: 'failure',
      message: '检查更新没有完成：服务端出错。可以再检查一次'
    });
  });

  it('检查更新与拉取同一组停用原因：离线时被拦下，不发请求、不计一轮', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    controller.online = false;
    controller.changed();
    await workbench.state.check();
    expect(controller.refresh).not.toHaveBeenCalled();
    expect(workbench.state.round).toBe(0);
  });

  it('外壳的位置信号跟随当前空间与角色，离开空间与换账号后回到本机数据', async () => {
    const { workbench, controllers, location, session } = setup();
    workbench.controller();
    expect(location.value).toEqual({ kind: 'local' });
    await enterWithEdits(controllers[0], []);
    expect(location.value).toEqual({
      kind: 'space',
      teamId: 't1',
      appId: 'assets',
      name: '资产团队',
      role: 'custom',
      permissions: ['read', 'edit'],
      loading: false,
      databaseConnected: true
    });
    controllers[0].database!.grants = ['read', 'edit', 'comment'];
    controllers[0].changed();
    expect(location.value).toMatchObject({ kind: 'space', role: 'editor' });
    session.switchTo('u2');
    expect(location.value).toEqual({ kind: 'local' });
  });

  it('首次载入停下（暂停或失败）时位置仍带「载入中」：同步组不挂到载入页旁边；载入状态清掉后才去掉（ADMIN-US-239 AC#2、AC#11）', async () => {
    const { workbench, controllers, location } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    expect(location.value).toMatchObject({ kind: 'space', loading: false });
    controller.spaceLoad = { state: 'failed' };
    controller.changed();
    expect(location.value).toMatchObject({ kind: 'space', loading: true });
    controller.spaceLoad = { state: 'paused' };
    controller.changed();
    expect(location.value).toMatchObject({ kind: 'space', loading: true });
    controller.spaceLoad = null;
    controller.changed();
    expect(location.value).toMatchObject({ kind: 'space', loading: false });
  });

  it('需要处理条目跟随当前空间，按 用户 × 空间 读出', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], []);
    expect(workbench.state.attention).toEqual([]);
  });

  it('换账号：关闭控制器、清空快照（轮次与结果归零），迟到的结果不改新账号的状态', async () => {
    const { workbench, controllers, session } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    let release!: () => void;
    controllers[0].uploadVersions.mockImplementation(
      () => new Promise<undefined>(resolve => (release = () => resolve(undefined)))
    );
    const pushing = pushNow(workbench);
    await vi.waitFor(() => expect(workbench.state.running).toBe('push'));
    session.switchTo('u2');
    // 换账号：释放控制器并锁定原账号的本机任务（控制器自己的身份监听在内核之后，来不及锁）
    expect(controllers[0].dispose).toHaveBeenCalledExactlyOnceWith({ lockTasks: true });
    expect(workbench.state).toMatchObject({ space: null, round: 0, running: null, lastResult: null, pushable: 0 });
    release();
    await pushing;
    expect(workbench.state).toMatchObject({ round: 0, lastResult: null });
    expect(session.guards.size).toBe(0);
    workbench.controller();
    expect(controllers).toHaveLength(2);
  });

  it('当前空间的本机库与有没有打开着的分支（ADMIN-US-238）：不建立控制器；进空间并打开分支后交出库', async () => {
    const { workbench, controllers } = setup();
    expect(workbench.spaceDatabase).toBeUndefined();
    expect(workbench.branchOpen).toBe(false);
    expect(controllers).toHaveLength(0);
    workbench.controller();
    await enterWithEdits(controllers[0], []);
    expect(workbench.spaceDatabase).toBe(controllers[0].database!.rx);
    expect(workbench.branchOpen).toBe(true);
  });
});

describe('↓N 与落后数没读成之后按周期核对的间隔再读（ADMIN-US-230）', () => {
  /** 与控制器周期核对修订号同一个间隔 */
  const interval = 10_000;
  const settle = () => vi.advanceTimersByTimeAsync(0);
  /** 云端主干前进：依据变了，触发新的一轮读取 */
  const advance = (controller: FakeController, head: string) => {
    controller.snapshot = { tasks: [], prs: [], head } as never;
    controller.changed();
  };

  /** 停在已推送的分支上，第一轮读成：↓N 为 2、落后 1，检查时间 1000。 */
  async function counted() {
    const clock = { now: 1000 };
    const { workbench, controllers, session } = setup({ now: () => clock.now });
    workbench.controller();
    const controller = controllers[0];
    controller.pendingPull.mockResolvedValue(2);
    controller.cloudBehind.mockResolvedValue({ taskId: 'task-1', behind: 1 });
    controller.workspace = { teamId: 't1', appId: 'assets', name: '资产团队' };
    controller.task = {
      context: { taskId: 'task-1' },
      name: '调价',
      nameSource: 'user',
      registered: true,
      behind: 0,
      remoteHead: 'branch-1',
      unpushed: 0,
      commits: [],
      uploads: []
    };
    advance(controller, 'cloud-1');
    await settle();
    expect(workbench.state).toMatchObject({ pullable: 2, checkedAt: 1000, branch: { behind: 1 } });
    controller.pendingPull.mockClear();
    controller.cloudBehind.mockClear();
    clock.now = 2000;
    return { workbench, controller, session, clock };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('↓N 读不成一次：旧值与检查时间留着；此后什么都没变、也没有重绘，到点照样再读一次并更新，读成之后不再重复', async () => {
    const { workbench, controller, clock } = await counted();
    controller.pendingPull.mockRejectedValueOnce(new Error('502')).mockResolvedValue(3);
    const shown: (number | null)[] = [];
    workbench.subscribe(() => shown.push(workbench.state.pullable));
    advance(controller, 'cloud-2');
    await settle();
    expect(controller.pendingPull).toHaveBeenCalledOnce();
    expect(workbench.state).toMatchObject({ pullable: 2, checkedAt: 1000 });
    await vi.advanceTimersByTimeAsync(interval - 1);
    expect(controller.pendingPull).toHaveBeenCalledOnce();
    clock.now = 12_000;
    await vi.advanceTimersByTimeAsync(1);
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
    expect(workbench.state).toMatchObject({ pullable: 3, checkedAt: 12_000 });
    expect(new Set(shown)).toEqual(new Set([2, 3]));
    controller.changed();
    await vi.advanceTimersByTimeAsync(interval * 3);
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
  });

  it('只有落后数读不成：↓N 照常更新，芯片先留着上次的落后数，到点再读并更新', async () => {
    const { workbench, controller } = await counted();
    controller.pendingPull.mockResolvedValue(3);
    controller.cloudBehind.mockRejectedValueOnce(new Error('502')).mockResolvedValue({ taskId: 'task-1', behind: 2 });
    advance(controller, 'cloud-2');
    await settle();
    expect(workbench.state).toMatchObject({ pullable: 3, checkedAt: 2000, branch: { behind: 1 } });
    await vi.advanceTimersByTimeAsync(interval);
    expect(controller.cloudBehind).toHaveBeenCalledTimes(2);
    expect(workbench.state.branch?.behind).toBe(2);
    await vi.advanceTimersByTimeAsync(interval * 3);
    expect(controller.cloudBehind).toHaveBeenCalledTimes(2);
  });

  it('只有 ↓N 读不成：读成的落后数照常更新，↓N 与检查时间留着上次的', async () => {
    const { workbench, controller } = await counted();
    controller.pendingPull.mockRejectedValue(new Error('502'));
    controller.cloudBehind.mockResolvedValue({ taskId: 'task-1', behind: 2 });
    advance(controller, 'cloud-2');
    await settle();
    expect(workbench.state).toMatchObject({ pullable: 2, checkedAt: 1000, branch: { behind: 2 } });
  });

  it('服务端一直出错：每个间隔至多读一次，其间依据没变的重绘不加读', async () => {
    const { workbench, controller } = await counted();
    controller.pendingPull.mockRejectedValue(new Error('502'));
    advance(controller, 'cloud-2');
    await settle();
    for (let round = 2; round <= 4; round++) {
      for (let redraw = 0; redraw < 5; redraw++) controller.changed();
      await vi.advanceTimersByTimeAsync(interval - 1);
      expect(controller.pendingPull).toHaveBeenCalledTimes(round - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(controller.pendingPull).toHaveBeenCalledTimes(round);
    }
    expect(workbench.state).toMatchObject({ pullable: 2, checkedAt: 1000 });
  });

  it('等着再读时依据变了：立即按新依据读，原来那次再读作废', async () => {
    const { workbench, controller } = await counted();
    controller.pendingPull.mockRejectedValueOnce(new Error('502')).mockResolvedValue(3);
    advance(controller, 'cloud-2');
    await vi.advanceTimersByTimeAsync(interval / 2);
    advance(controller, 'cloud-3');
    await settle();
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
    expect(workbench.state.pullable).toBe(3);
    await vi.advanceTimersByTimeAsync(interval * 3);
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
  });

  it('读的途中依据变了，旧的一轮后来才读不成：不影响新的一轮，新的一轮在途时不重复读、读成之后也不再读', async () => {
    const { workbench, controller } = await counted();
    const old = Promise.withResolvers<number | null>();
    const fresh = Promise.withResolvers<number | null>();
    controller.pendingPull.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    advance(controller, 'cloud-2');
    advance(controller, 'cloud-3');
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
    old.reject(new Error('502'));
    await settle();
    controller.changed();
    await vi.advanceTimersByTimeAsync(interval);
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
    fresh.resolve(3);
    await settle();
    expect(workbench.state.pullable).toBe(3);
    await vi.advanceTimersByTimeAsync(interval * 3);
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
  });

  it('依据变过去又变回来：最早那一轮与最近一轮依据相同，它迟到的失败也不算数，最近一轮读成之后不再读', async () => {
    const { workbench, controller } = await counted();
    const first = Promise.withResolvers<number | null>();
    controller.pendingPull.mockReturnValueOnce(first.promise).mockResolvedValue(3);
    advance(controller, 'cloud-2');
    advance(controller, 'cloud-3');
    advance(controller, 'cloud-2');
    await settle();
    expect(controller.pendingPull).toHaveBeenCalledTimes(3);
    first.reject(new Error('502'));
    await vi.advanceTimersByTimeAsync(interval * 3);
    expect(controller.pendingPull).toHaveBeenCalledTimes(3);
    expect(workbench.state.pullable).toBe(3);
  });

  it('没读成之后断网：离线期间不读，旧值与检查时间留着；恢复联网立即读', async () => {
    const { workbench, controller } = await counted();
    controller.pendingPull.mockRejectedValueOnce(new Error('502')).mockResolvedValue(3);
    advance(controller, 'cloud-2');
    await settle();
    controller.online = false;
    controller.changed();
    await vi.advanceTimersByTimeAsync(interval * 3);
    expect(controller.pendingPull).toHaveBeenCalledOnce();
    expect(controller.cloudBehind).toHaveBeenCalledOnce();
    expect(workbench.state).toMatchObject({ pullable: 2, checkedAt: 1000 });
    controller.online = true;
    controller.changed();
    await settle();
    expect(controller.pendingPull).toHaveBeenCalledTimes(2);
    expect(workbench.state.pullable).toBe(3);
  });

  it('读的途中退出或释放内核，之后才读不成：不再读', async () => {
    for (const end of ['sign-out', 'dispose'] as const) {
      const { workbench, controller, session } = await counted();
      const late = Promise.withResolvers<number | null>();
      controller.pendingPull.mockReturnValueOnce(late.promise);
      advance(controller, 'cloud-2');
      if (end === 'dispose') workbench.dispose();
      else {
        session.user = null;
        session.dispatchEvent(new Event('identity'));
      }
      late.reject(new Error('502'));
      await vi.advanceTimersByTimeAsync(interval * 3);
      expect(controller.pendingPull, end).toHaveBeenCalledOnce();
    }
  });

  it('没读成之后退出或释放内核：不再读', async () => {
    for (const end of ['sign-out', 'dispose'] as const) {
      const { workbench, controller, session } = await counted();
      controller.pendingPull.mockRejectedValue(new Error('502'));
      advance(controller, 'cloud-2');
      await settle();
      if (end === 'dispose') workbench.dispose();
      else {
        session.user = null;
        session.dispatchEvent(new Event('identity'));
      }
      await vi.advanceTimersByTimeAsync(interval * 3);
      expect(controller.pendingPull, end).toHaveBeenCalledOnce();
    }
  });
});

describe('「我的修改」页用到的内核成员（ADMIN-US-231）', () => {
  /** 另一个实体上的一处修改。 */
  const categoryUnit = (entityId: string): CommitChangeUnitContent => ({ ...unit(entityId), entity: 'AssetCategory' });
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  it('按实体的未推送数与 ↑N 同一次读取：键是「命名空间/实体名」，各项之和等于 ↑N；未上传的版本里的记录一并去重（AC#3）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a', 'b']);
    expect(workbench.state.pushableByEntity).toEqual({ 'public/Asset': 2 });
    const exported = vi.spyOn(controllers[0].database!.tree, 'exportCommits').mockResolvedValue({
      branchId: 'main',
      headCommitId: 'x',
      commits: [{ units: [unit('b'), categoryUnit('c1')] } as never]
    });
    controllers[0].task = { ...controllers[0].task!, unpushed: 1 };
    controllers[0].changed();
    await flush();
    expect(workbench.state.pushable).toBe(3);
    expect(workbench.state.pushableByEntity).toEqual({ 'public/Asset': 2, 'public/AssetCategory': 1 });
    expect(Object.isFrozen(workbench.state.pushableByEntity)).toBe(true);
    controllers[0].database!.branches.get('main')!.entries.length = 0;
    exported.mockResolvedValue({ branchId: 'main', headCommitId: 'x', commits: [] });
    controllers[0].task = { ...controllers[0].task!, remoteHead: 'x', unpushed: 0 };
    controllers[0].changed();
    await flush();
    expect(workbench.state).toMatchObject({ pushable: 0, pushableByEntity: {} });
  });

  it('页底推送（顶栏的推送去的就是这一页）：用页底的说明与渲染清单时的捕获位存成一个版本再上传，计一轮，结果写明推了几项到哪条分支（AC#17）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a', 'b', 'c']);
    const captured = await controllers[0].database!.tree.status();
    await expect(workbench.pushWith({ message: '调整报价', captured })).resolves.toBe('done');
    expect(controllers[0].commitConfirmed).toHaveBeenCalledWith('调整报价', captured);
    expect(controllers[0].uploadVersions).toHaveBeenCalledWith(false);
    expect(workbench.state.round).toBe(1);
    expect(workbench.state.lastResult?.message).toBe('已推送 3 项到分支「调价」，主干未变。下一步：送审');
    expect(controllers[0].database!.sessionResets).toBe(1);
  });

  it('页底的说明清空时落回自动摘要', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a', 'b']);
    const captured = await controllers[0].database!.tree.status();
    await workbench.pushWith({ message: '  ', captured });
    expect(controllers[0].commitConfirmed).toHaveBeenCalledWith('Asset：修改 2', captured);
  });

  it('捕获位过期（期间别处保存过）：这一轮不算、不上传，交回 stale 由页面重读清单（AC#17）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].commitConfirmed.mockResolvedValueOnce('stale');
    const captured = await controllers[0].database!.tree.status();
    await expect(workbench.pushWith({ message: '调整报价', captured })).resolves.toBe('stale');
    expect(controllers[0].uploadVersions).not.toHaveBeenCalled();
    expect(workbench.state).toMatchObject({ round: 0, lastResult: null });
    expect(workbench.activity()).toEqual([]);
  });

  it('页底推送被停用原因或未保存的输入拦下：交回 blocked，不发请求、不计一轮（AC#2、AC#14）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const captured = await new MemoryTeamDatabase({ userId: 'u1', teamId: 't1', appId: 'assets' }).tree.status();
    await expect(workbench.pushWith({ message: '', captured })).resolves.toBe('blocked');
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].ensureSaved.mockImplementationOnce(() => {
      throw new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入');
    });
    await expect(workbench.pushWith({ message: '', captured })).resolves.toBe('blocked');
    expect(controllers[0].failure).toHaveBeenCalledOnce();
    expect(controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(workbench.state.round).toBe(0);
  });

  it('重试上次未完成上传的版本：只重发已存成的版本、不存新版本；计一轮推送，数量是这些版本里的记录数（AC#4）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['x']);
    vi.spyOn(controllers[0].database!.tree, 'exportCommits').mockResolvedValue({
      branchId: 'main',
      headCommitId: 'v1',
      commits: [{ units: [unit('a'), unit('b')] } as never]
    });
    controllers[0].task = { ...controllers[0].task!, unpushed: 1 };
    controllers[0].changed();
    await flush();
    controllers[0].uploadVersions.mockResolvedValueOnce(2);
    await workbench.retryUpload();
    expect(controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(controllers[0].uploadVersions).toHaveBeenCalledOnce();
    expect(workbench.state.lastResult?.message).toBe('已推送 2 项到分支「调价」，主干未变。下一步：送审');
    expect(workbench.activity()[0]).toMatchObject({ command: 'push', kind: 'success', count: 2, branch: '调价' });
  });

  it('最近活动：每轮结束、轮次加一的同一时刻追加一条，新的在前；推送按记录条数、拉取按版本个数、失败写明原因；刷新后仍在（AC#5、AC#7）', async () => {
    const values = new Map<string, string>();
    const storage = {
      get length() {
        return values.size;
      },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key)
    };
    const { workbench, controllers } = setup({ storage, now: () => Date.UTC(2026, 11, 2, 9, 0) });
    workbench.controller();
    await enterWithEdits(controllers[0], ['a', 'b']);
    const captured = await controllers[0].database!.tree.status();
    await workbench.pushWith({ message: '调整报价', captured });
    controllers[0].pullMain.mockResolvedValueOnce(pulled(2));
    await workbench.state.pull();
    controllers[0].refresh.mockRejectedValueOnce(new CollaborationError('internal', '服务端出错'));
    await workbench.state.pull();
    const rounds = workbench.activity();
    expect(rounds.map(item => [item.command, item.kind, item.count])).toEqual([
      ['pull', 'failure', null],
      ['pull', 'success', 2],
      ['push', 'success', 2]
    ]);
    expect(rounds[0].message).toContain('服务端出错');
    expect(rounds.every(item => item.branch === '调价' && item.at === Date.UTC(2026, 11, 2, 9, 0))).toBe(true);
    expect(workbench.state.round).toBe(3);
    // 刷新：新的内核读同一份存储
    const reopened = setup({ storage });
    reopened.workbench.controller();
    await enterWithEdits(reopened.controllers[0], []);
    expect(reopened.workbench.activity()).toHaveLength(3);
  });
});

describe('推送弹窗：顶栏的推送在任何页面上弹在原地、不跳转（ADMIN-US-229，2026-12-10）', () => {
  /** 页面宿主登记的打开函数的替身：每次打开都挂起，直到 `answer()` 交回说明与捕获位或 `null`（取消）。 */
  function dialog() {
    const waiting: ((request: SyncPushRequest | null) => void)[] = [];
    const open = vi.fn<PushDialogOpener>(
      () =>
        new Promise<SyncPushRequest | null>(resolve => {
          waiting.push(resolve);
        })
    );
    return { open, answer: (request: SyncPushRequest | null) => waiting.shift()!(request) };
  }
  const requestOf = async (controller: FakeController, message = '调整报价') => ({
    message,
    captured: await controller.database!.tree.status()
  });

  it('点推送打开登记的弹窗并把 restoreFocus 交给它；用户点推送按钮（交回请求）后按弹窗里的说明与捕获位推送、计一轮；弹窗开着时再点不叠第二个', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a', 'b']);
    const shown = dialog();
    workbench.registerPushDialog(shown.open);
    const restoreFocus = vi.fn();
    const pushing = workbench.state.push(restoreFocus);
    await vi.waitFor(() => expect(shown.open).toHaveBeenCalledOnce());
    expect(shown.open).toHaveBeenCalledWith({ restoreFocus });
    await workbench.state.push();
    expect(shown.open).toHaveBeenCalledOnce();
    expect(controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(workbench.state.round).toBe(0);
    shown.answer(await requestOf(controllers[0], '调整报价'));
    await pushing;
    expect(controllers[0].commitConfirmed).toHaveBeenCalledWith('调整报价', expect.objectContaining({ entryCount: 2 }));
    expect(controllers[0].uploadVersions).toHaveBeenCalledOnce();
    expect(workbench.state.round).toBe(1);
    expect(workbench.state.lastResult).toMatchObject({ kind: 'success', command: 'push' });
  });

  it('取消（交回 null）：不存版本、不上传，轮次与 ↑N 不变；之后可以再开', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a', 'b', 'c']);
    const shown = dialog();
    workbench.registerPushDialog(shown.open);
    const first = workbench.state.push();
    await vi.waitFor(() => expect(shown.open).toHaveBeenCalledOnce());
    shown.answer(null);
    await first;
    expect(controllers[0].commitConfirmed).not.toHaveBeenCalled();
    expect(controllers[0].uploadVersions).not.toHaveBeenCalled();
    expect(workbench.state).toMatchObject({ round: 0, lastResult: null, pushable: 3 });
    const second = workbench.state.push();
    await vi.waitFor(() => expect(shown.open).toHaveBeenCalledTimes(2));
    shown.answer(null);
    await second;
  });

  it('弹窗关闭之后才推送：推送进行中顶栏的推送按钮停用（running），弹窗里没有占着 #confirming', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    const shown = dialog();
    workbench.registerPushDialog(shown.open);
    let release!: () => void;
    controllers[0].uploadVersions.mockImplementation(
      () =>
        new Promise<undefined>(resolve => {
          release = () => {
            controllers[0].task = { ...controllers[0].task!, remoteHead: 'pushed-head', unpushed: 0 };
            resolve(undefined);
          };
        })
    );
    const pushing = workbench.state.push();
    await vi.waitFor(() => expect(shown.open).toHaveBeenCalledOnce());
    shown.answer(await requestOf(controllers[0]));
    await vi.waitFor(() => expect(workbench.state.running).toBe('push'));
    expect(workbench.state.pushDisabledReason?.code).toBe('running');
    release();
    await pushing;
    expect(workbench.state.round).toBe(1);
  });

  it('捕获位已过期（弹窗开着期间别处保存过）：这一轮不算，重新打开弹窗让用户核对新的清单，再确认才推出去', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    const shown = dialog();
    workbench.registerPushDialog(shown.open);
    controllers[0].commitConfirmed.mockImplementationOnce(async () => {
      controllers[0].database!.branches.get('main')!.entries.push(unit('b'));
      return 'stale';
    });
    const pushing = workbench.state.push();
    await vi.waitFor(() => expect(shown.open).toHaveBeenCalledOnce());
    shown.answer(await requestOf(controllers[0]));
    // 过期：不上传、不计一轮，弹窗再开一次
    await vi.waitFor(() => expect(shown.open).toHaveBeenCalledTimes(2));
    expect(controllers[0].uploadVersions).not.toHaveBeenCalled();
    expect(workbench.state.round).toBe(0);
    shown.answer(await requestOf(controllers[0]));
    await pushing;
    expect(controllers[0].uploadVersions).toHaveBeenCalledOnce();
    expect(workbench.state.round).toBe(1);
    expect(workbench.state.lastResult?.message).toContain('已推送 2 项');
  });

  it('有停用原因（没有可推送的修改、没有编辑权）时不打开；有未保存的输入时不打开，交给控制器的 failure() 提示', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const shown = dialog();
    workbench.registerPushDialog(shown.open);
    expect(workbench.state.pushDisabledReason?.code).toBe('nothing-to-push');
    await workbench.state.push();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].database!.grants = ['read', 'comment'];
    controllers[0].changed();
    expect(workbench.state.pushDisabledReason?.code).toBe('no-edit');
    await workbench.state.push();
    controllers[0].database!.grants = [...rolePresets.editor];
    controllers[0].changed();
    expect(workbench.state.pushDisabledReason).toBeNull();
    controllers[0].ensureSaved.mockImplementationOnce(() => {
      throw new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入');
    });
    await workbench.state.push();
    expect(shown.open).not.toHaveBeenCalled();
    expect(controllers[0].failure).toHaveBeenCalledOnce();
    expect(workbench.state.round).toBe(0);
  });

  it('另有对话框开着（送审对话框等）时不打开推送弹窗；弹窗开着时送审等也被拦下', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    await onPushedBranch(controllers[0], ['a']);
    await vi.waitFor(() => expect(workbench.state.mainAction?.action).toBe('push-and-submit'));
    const shown = dialog();
    workbench.registerPushDialog(shown.open);
    let release!: (answer: null) => void;
    confirmSubmit.mockImplementationOnce(() => new Promise(resolve => (release = resolve)));
    const submitting = workbench.submit();
    await vi.waitFor(() => expect(confirmSubmit).toHaveBeenCalledOnce());
    await workbench.state.push();
    expect(shown.open).not.toHaveBeenCalled();
    release(null);
    await submitting;
    // 反过来：推送弹窗开着时，送审被拦下（同旧确认条）
    const pushing = workbench.state.push();
    await vi.waitFor(() => expect(shown.open).toHaveBeenCalledOnce());
    await expect(workbench.submit()).resolves.toMatchObject({ kind: 'stopped' });
    expect(confirmSubmit).toHaveBeenCalledOnce();
    shown.answer(null);
    await pushing;
  });

  it('没有登记打开函数是接线错误：直接抛出，不静默吞掉；登记可以取消，且只取消自己登记的那一个', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    await expect(workbench.state.push()).rejects.toThrow('registerPushDialog');
    const first = dialog();
    const second = dialog();
    const unregisterFirst = workbench.registerPushDialog(first.open);
    workbench.registerPushDialog(second.open);
    // 先挂的后卸（宿主重挂时的顺序）：不清掉后登记的
    unregisterFirst();
    const opened = workbench.state.push();
    await vi.waitFor(() => expect(second.open).toHaveBeenCalledOnce());
    expect(first.open).not.toHaveBeenCalled();
    second.answer(null);
    await opened;
  });
});

describe('需要处理：分叉、结果不确定与会话（ADMIN-US-232）', () => {
  it('推送被服务端以 diverged 拒绝：登记一条分叉条目（分支名、云端新版本的作者与时间、两条出路），之后推送按 diverged 停用；切到别的分支推送照常（AC#1）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    controller.snapshot = {
      tasks: [{ id: 'task-1', head: 'remote-head' }],
      prs: [],
      members: [{ id: 'u2', email: 'u2@example.com' }]
    };
    controller.uploadVersions.mockRejectedValueOnce(
      new CollaborationError('diverged', '此分支已分叉，请另存为新分支', { remoteHead: 'newer-head' })
    );
    await pushNow(workbench);
    expect(workbench.state.lastResult).toMatchObject({ kind: 'failure' });
    expect(workbench.state.lastResult?.message).toContain('在「我的修改」页的需要处理里另存为新分支');
    const [item] = workbench.state.attention;
    expect(item).toMatchObject({
      id: 'diverged:task-1',
      kind: 'diverged',
      branchId: 'task-1',
      branchName: '调价',
      remote: { author: 'u2@example.com', at: Date.parse('2026-12-01T10:00:00.000Z') },
      blocks: true
    });
    expect(item.actions.map(action => action.id)).toEqual(['fork', 'discard-follow']);
    expect(item.details).toContainEqual({ label: '云端版本', value: 'newer-head' });
    expect(controller.reader.history).toHaveBeenCalledWith(
      controller.workspace,
      { head: 'newer-head', until: 'remote-head' },
      { limit: 100 }
    );
    // 之后同步按钮停在推送态并按 diverged 停用；再推送不发请求
    expect(workbench.state.action).toBe('push');
    expect(workbench.state.pushDisabledReason?.code).toBe('diverged');
    const sent = controller.uploadVersions.mock.calls.length;
    await pushNow(workbench);
    expect(controller.uploadVersions.mock.calls.length).toBe(sent);
    // 切到另一条分支：那条分支没有分叉，推送照常
    controller.task = { ...controller.task!, context: { taskId: 'task-2' }, name: '另一条' };
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(workbench.state.pushDisabledReason).toBeNull();
    expect(workbench.state.attention).toHaveLength(1);
  });

  it('推送前比对内核已知的云端分支头：已不同且不是本机的版本时不存版本、不发请求，直接登记分叉条目（AC#10）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'newer-head' }], prs: [] };
    await pushNow(workbench);
    expect(controller.commitConfirmed).not.toHaveBeenCalled();
    expect(controller.uploadVersions).not.toHaveBeenCalled();
    expect(workbench.state.attention.map(item => item.id)).toEqual(['diverged:task-1']);
    expect(workbench.state.lastResult).toMatchObject({ kind: 'failure' });
    // 云端头是本机自己的版本（上次推送已被接受、回执还没确认）：不是分叉
    const second = setup();
    second.workbench.controller();
    const own = second.controllers[0];
    await enterWithEdits(own, ['a']);
    own.task = { ...own.task!, commits: [{ id: 'own-version' }] };
    own.snapshot = { tasks: [{ id: 'task-1', head: 'own-version' }], prs: [] };
    await pushNow(second.workbench);
    expect(own.commitConfirmed).toHaveBeenCalled();
    expect(second.workbench.state.attention).toEqual([]);
  });

  it('同步按钮的判定：当前分支分叉时停在推送态（拉取不越过它），没有分叉时照旧先拉取', () => {
    expect(syncActionOf(2, 3, true)).toBe('push');
    expect(syncActionOf(null, 0, true)).toBe('push');
    expect(syncActionOf(2, 3, false)).toBe('pull');
  });

  it('条目上的两条出路：另存为新分支带上名称另存、撤下分叉条目；放弃本机修改并跟上撤下条目；名称为空时拒绝，不另存（AC#2、AC#3）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'newer-head' }], prs: [] };
    await pushNow(workbench);
    const item = workbench.state.attention[0];
    expect(await workbench.attend(item, 'fork', { name: '  ' })).toMatchObject({ kind: 'failure' });
    expect(controller.fork).not.toHaveBeenCalled();
    // 之后又存的修改还留在原分支上：分叉还在，条目不撤
    controller.forkedFrom.mockReturnValueOnce('kept');
    expect((await workbench.attend(item, 'fork', { name: '先另存' })).message).toContain('仍留在原分支');
    expect(workbench.state.attention).toHaveLength(1);
    const forked = await workbench.attend(item, 'fork', { name: '保留本机' });
    expect(controller.fork).toHaveBeenCalledWith('保留本机');
    expect(forked).toMatchObject({ kind: 'success' });
    expect(forked.message).toContain('已另存为新分支「保留本机」');
    expect(forked.message).toContain('原变更请求仍对应原分支');
    expect(workbench.state.attention).toEqual([]);
    // 再分叉一次，这回放弃并跟上
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'newest-head' }], prs: [] };
    await pushNow(workbench);
    const again = workbench.state.attention[0];
    expect(await workbench.attend(again, 'discard-follow')).toMatchObject({ kind: 'success' });
    expect(controller.discardAndFollow).toHaveBeenCalledOnce();
    expect(workbench.state.attention).toEqual([]);
    // 控制器拒绝（例如离线、未保存的输入）：条目留着，结果写明可读原因
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'third-head' }], prs: [] };
    await pushNow(workbench);
    controller.discardAndFollow.mockRejectedValueOnce(
      new CollaborationError('offline', '当前离线：联网后再试，离线时不会发出请求')
    );
    const failed = await workbench.attend(workbench.state.attention[0], 'discard-follow');
    expect(failed).toMatchObject({ kind: 'failure', message: '没有完成：当前离线：联网后再试，离线时不会发出请求' });
    expect(workbench.state.attention).toHaveLength(1);
  });

  it('条目上另存之后按原分支的去处写结果：已跟上云端；应用较旧时等更新之后再拉取（ADMIN-US-292 AC#5）；已删除或移交、打不开的不提它', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    const forked = async (kind: 'branch-deleted' | 'branch-transferred') => {
      const item = { id: `${kind}:task-1`, kind, branchId: 'task-1', actions: [] } as unknown as AttentionItem;
      return (await workbench.attend(item, 'fork', { name: '救回来' })).message;
    };
    const results = {
      followed: '已另存为新分支「救回来」，原分支已跟上云端，原变更请求仍对应原分支。下一步：为新分支创建变更请求',
      later:
        '已另存为新分支「救回来」，原变更请求仍对应原分支；应用更新之后在原分支点「拉取」跟上云端。下一步：为新分支创建变更请求',
      kept: '已另存为新分支「救回来」；之后在原分支上保存的修改没有带走，仍留在原分支。下一步：为新分支创建变更请求',
      unsaid: '已另存为新分支「救回来」。下一步：为新分支创建变更请求'
    };
    for (const [outcome, message] of Object.entries(results)) {
      controller.forkedFrom.mockReturnValue(outcome as keyof typeof results);
      expect(await forked('branch-deleted')).toBe(message);
      expect(await forked('branch-transferred')).toBe(message);
    }
    expect(controller.forkedFrom).toHaveBeenCalledWith('task-1');
  });

  it('失去编辑权且当前分支还有未推送修改：需要处理现算一条权限变化条目（不拦命令），写明新角色与 ↑N；恢复编辑权或修改清零即消失；「放弃修改」交给控制器（ADMIN-US-233 AC#1、AC#3）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b', 'c']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(3));
    expect(workbench.state.attention).toEqual([]);
    controller.database!.grants = ['read'];
    controller.changed();
    const [item] = workbench.state.attention;
    expect(item).toMatchObject({ kind: 'permission', branchId: null, blocks: false, values: { v1: 3 } });
    expect(item.terms).toEqual({ v0: '只读成员' });
    expect(workbench.state.pushDisabledReason?.code).toBe('no-edit');
    // 重算不换产生时间
    controller.changed();
    expect(workbench.state.attention[0].createdAt).toBe(item.createdAt);
    // 恢复编辑权：条目自动消失
    controller.database!.grants = ['read', 'edit', 'comment'];
    controller.changed();
    expect(workbench.state.attention).toEqual([]);
    // 再次降权，在条目上放弃修改
    controller.database!.grants = ['read'];
    controller.changed();
    expect(await workbench.attend(workbench.state.attention[0], 'discard')).toMatchObject({ kind: 'success' });
    expect(controller.discardUnpushed).toHaveBeenCalledOnce();
  });

  it('已合并的分支（ADMIN-US-235 步骤三）：需要处理里现算 merged 条目，这次合并的通知不列出；搬到新分支、查看搬到的分支交给控制器；关闭之后通知标为已读', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    const merged = {
      id: 'n1',
      userId: 'u1',
      prId: 'pr-1',
      threadId: null,
      candidateId: 'c1',
      read: false,
      at: 1,
      kind: 'change-request' as const,
      details: {}
    };
    controller.snapshot = { tasks: [], prs: [], members: [], notifications: [merged] };
    const entry = {
      context: { userId: 'u1', teamId: 'team-1', appId: 'app-1', taskId: 'task-1' },
      name: '调价',
      createdAt: 3,
      unpushed: 0
    } as TaskEntry;
    const pr = { id: 'pr-1', taskId: 'task-1', status: 'merged' } as PullRequest;
    controller.mergedBranches.mockReturnValue([{ entry, pr }]);
    controller.changed();
    const [item] = workbench.state.attention;
    expect(item).toMatchObject({ kind: 'merged', subkind: 'pending', relatesTo: 'pr-1', values: { v0: 2 } });
    expect([...controller.heldNotices]).toEqual(['n1']);
    // 搬的时候要切到已合并的分支再切回来：做完之前不自动清理已在别处删除的分支
    const uninterrupted = vi.spyOn(workbench.branchManagement(), 'uninterrupted');
    expect(await workbench.attend(item, 'move')).toEqual({
      kind: 'success',
      message: '已把 2 项修改搬到分支「调价（合并后的修改）」'
    });
    expect(controller.moveMerged).toHaveBeenCalledWith('task-1');
    expect(uninterrupted).toHaveBeenCalledOnce();
    const moved = {
      ...entry,
      mergedMove: { state: 'moved' as const, taskId: 't2', name: '调价（合并后的修改）', count: 2 }
    };
    controller.mergedBranches.mockReturnValue([{ entry: moved, pr }]);
    controller.changed();
    const [after] = workbench.state.attention;
    expect(after.actions.map(action => action.id)).toEqual(['open-branch', 'dismiss']);
    await workbench.attend(after, 'open-branch');
    expect(controller.switchBranch).toHaveBeenCalledWith('t2');
    expect(await workbench.attend(after, 'dismiss')).toMatchObject({ kind: 'success' });
    expect(controller.dismissMerged).toHaveBeenCalledWith('task-1');
    controller.mergedBranches.mockReturnValue([
      { entry: { ...moved, mergedMove: { ...moved.mergedMove, dismissed: true } }, pr }
    ]);
    controller.changed();
    expect(workbench.state.attention).toEqual([]);
    await vi.waitFor(() => expect(controller.run).toHaveBeenCalledWith({ type: 'read_notice', id: 'n1' }));
  });

  it('已合并分支上搬不动的修改（ADMIN-US-256 AC#7）：逐项选择后搬到新分支先开冲突处理（目标是主干），取消零变化、不交第二段；确认后交第二段并写明搬到哪条分支，条目随之消失、承接的通知标为已读；第二段 changed 时重算、带着选择回到冲突处理；没有冲突时直接搬', async () => {
    const chosen = [{ key: 'office/description', choice: 'source' as const }];
    const resolveMergedConflicts = vi.fn<(request: MergedConflictRequest) => Promise<Resolution[] | null>>(
      async () => null
    );
    const { workbench, controllers } = setup({ resolveMergedConflicts });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    const notice = {
      id: 'n1',
      userId: 'u1',
      prId: 'pr-1',
      threadId: null,
      candidateId: 'c1',
      read: false,
      at: 1,
      kind: 'change-request' as const,
      details: {}
    };
    controller.snapshot = { tasks: [], prs: [], members: [], notifications: [notice] };
    const blocked: MergedMove = {
      state: 'blocked',
      problems: [{ kind: 'field', entity: 'AssetCategory', recordId: 'office', name: '办公', label: '说明' }]
    };
    const entry = {
      context: { userId: 'u1', teamId: 'team-1', appId: 'app-1', taskId: 'task-1' },
      name: '调价',
      createdAt: 3,
      unpushed: 2,
      mergedMove: blocked
    } as TaskEntry;
    const pr = { id: 'pr-1', taskId: 'task-1', status: 'merged' } as PullRequest;
    controller.mergedBranches.mockReturnValue([{ entry, pr }]);
    controller.changed();
    const [item] = workbench.state.attention;
    expect(item.actions.map(action => action.id)).toEqual(['move-resolve', 'export', 'discard']);
    expect([...controller.heldNotices]).toEqual(['n1']);
    // 取消：零变化，不交第二段，也不走整批搬的那条
    expect(await workbench.attend(item, 'move-resolve')).toEqual({
      kind: 'success',
      message: '已取消：修改原样留在这条分支上'
    });
    expect(controller.prepareMergedMove).toHaveBeenCalledWith('task-1');
    expect(resolveMergedConflicts).toHaveBeenCalledWith(
      expect.objectContaining({ resolutions: [], current: true, plan: expect.objectContaining({ taskId: 'task-1' }) })
    );
    expect(controller.applyMergedMove).not.toHaveBeenCalled();
    expect(controller.moveMerged).not.toHaveBeenCalled();
    expect(workbench.state.attention).toEqual([item]);
    // 确认：交第二段；第一次被以 changed 拒绝（本机主干此间又前进了），重算之后带着选择回到冲突处理、标待重新确认
    resolveMergedConflicts.mockResolvedValue(chosen);
    controller.applyMergedMove.mockRejectedValueOnce(new CollaborationError('changed', '已重新计算'));
    controller.prepareMergedMove
      .mockResolvedValueOnce(mergedPlan())
      .mockResolvedValueOnce(mergedPlan({ mainHead: 'local-main-2' }));
    expect(await workbench.attend(item, 'move-resolve')).toEqual({
      kind: 'success',
      message: '已把 2 项修改搬到分支「调价（合并后的修改）」'
    });
    expect(resolveMergedConflicts).toHaveBeenLastCalledWith(
      expect.objectContaining({ resolutions: chosen, current: false })
    );
    expect(controller.applyMergedMove).toHaveBeenCalledTimes(2);
    expect(controller.applyMergedMove).toHaveBeenLastCalledWith(
      expect.objectContaining({ signature: expect.objectContaining({ mainHead: 'local-main-2' }) }),
      chosen
    );
    // 搬完：已合并分支记为已搬走且已关闭，条目随之消失（不出现「已搬走」那一种）
    const moved: MergedMove = { state: 'moved', taskId: 't3', name: '调价（合并后的修改）', count: 2, dismissed: true };
    controller.mergedBranches.mockReturnValue([{ entry: { ...entry, unpushed: 0, mergedMove: moved }, pr }]);
    controller.changed();
    expect(workbench.state.attention).toEqual([]);
    // 同一事件只进一个入口：条目承接的那条合并通知不再回到未读，随条目消失标为已读
    await vi.waitFor(() => expect(controller.run).toHaveBeenCalledWith({ type: 'read_notice', id: 'n1' }));
    // 没有冲突：不开冲突处理，直接搬
    resolveMergedConflicts.mockClear();
    controller.prepareMergedMove.mockResolvedValueOnce(mergedPlan({ conflict: false }));
    expect(await workbench.attend(item, 'move-resolve')).toMatchObject({ kind: 'success' });
    expect(resolveMergedConflicts).not.toHaveBeenCalled();
    expect(controller.applyMergedMove).toHaveBeenLastCalledWith(expect.anything(), []);
    // 其余失败交回说法
    controller.prepareMergedMove.mockRejectedValueOnce(
      new CollaborationError('behind', '先拉取主干的新版本，再搬到新分支')
    );
    expect(await workbench.attend(item, 'move-resolve')).toEqual({
      kind: 'failure',
      message: '没有完成：先拉取主干的新版本，再搬到新分支'
    });
  });

  it('当前分支在云端被接替时状态为 succeeded、推送以 branch-closed 停用、没有更新分支入口；有未推送修改时需要处理里现算一条 succeeded 条目，重复重算不重复（ADMIN-US-256 AC#4）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a', 'b']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    controller.task = { ...controller.task!, behind: 2 };
    controller.snapshot = {
      tasks: [
        { id: 'task-1', head: 'remote-head', succeededBy: 's1' },
        { id: 's1', head: 's1-head', succeededBy: null }
      ],
      prs: []
    };
    const entry = {
      context: { userId: 'u1', teamId: 't1', appId: 'assets', taskId: 'task-1' },
      name: '调价',
      createdAt: 3,
      unpushed: 0,
      uploads: []
    } as unknown as TaskEntry;
    controller.succeededBranches.mockReturnValue([{ entry, successor: { id: 's1' } as Task, merged: false }]);
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(workbench.state.branch).toEqual({ id: 'task-1', name: '调价', state: 'succeeded', unpushed: 2, behind: 2 });
    expect(workbench.state.pushDisabledReason).toMatchObject({
      code: 'branch-closed',
      reason: '此分支已在另一台设备更新',
      next: '在「我的修改」页的需要处理里把修改搬到更新后的分支，或另存为新分支'
    });
    expect(workbench.state.pullDisabledReason).toBeNull();
    expect(workbench.state.mainAction).toBeNull();
    const succeeded = () => workbench.state.attention.filter(item => item.kind === 'succeeded');
    expect(succeeded()).toEqual([
      expect.objectContaining({ id: 'succeeded:task-1', branchId: 'task-1', values: { v0: 2 } })
    ]);
    controller.changed();
    controller.changed();
    expect(succeeded()).toHaveLength(1);
    // 云端没有被接替：照常按已推送
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'remote-head', succeededBy: null }], prs: [] };
    controller.succeededBranches.mockReturnValue([]);
    controller.changed();
    expect(workbench.state.branch?.state).toBe('pushed');
    expect(succeeded()).toEqual([]);
  });

  it('当前分支被接替、最后那条接替分支也已合并：位置带 successorMerged，推送的停用原因按已合并规则写（没有修改时拉取后回到主干，有修改时另存）；需要处理只给另存（ADMIN-US-256 AC#4）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a', 'b']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    controller.snapshot = {
      tasks: [
        { id: 'task-1', head: 'remote-head', succeededBy: 's1' },
        { id: 's1', head: 's1-head', succeededBy: null }
      ],
      prs: [{ taskId: 's1', status: 'merged' }]
    };
    const entry = {
      context: { userId: 'u1', teamId: 't1', appId: 'assets', taskId: 'task-1' },
      name: '调价',
      createdAt: 3,
      unpushed: 0,
      uploads: []
    } as unknown as TaskEntry;
    controller.succeededBranches.mockReturnValue([{ entry, successor: { id: 's1' } as Task, merged: true }]);
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(workbench.state.branch).toMatchObject({ id: 'task-1', state: 'succeeded', successorMerged: true });
    expect(workbench.state.pushDisabledReason).toMatchObject({
      code: 'branch-closed',
      reason: '此分支已在另一台设备更新',
      next: '在「我的修改」页的需要处理里把修改另存为新分支'
    });
    const item = workbench.state.attention.find(value => value.kind === 'succeeded')!;
    expect(item.actions.map(action => action.id)).toEqual(['fork']);
    // 最后那条没有合并：位置上没有这个键
    controller.succeededBranches.mockReturnValue([{ entry, successor: { id: 's1' } as Task, merged: false }]);
    controller.changed();
    expect(workbench.state.branch).toMatchObject({ id: 'task-1', state: 'succeeded' });
    expect(workbench.state.branch).not.toHaveProperty('successorMerged');
    expect(workbench.state.pushDisabledReason?.next).toBe(
      '在「我的修改」页的需要处理里把修改搬到更新后的分支，或另存为新分支'
    );
  });

  it('已被接替的分支（ADMIN-US-256 AC#4）：搬到更新后的分支先开冲突处理（目标是更新后的分支），取消零变化、不交第二段；确认后交第二段并写明搬了几项；第二段 changed 时重算、带着选择回到冲突处理；没有冲突时直接搬；另存沿用另存为新分支', async () => {
    const chosen = [{ key: 'office/description', choice: 'source' as const }];
    const resolveMoveConflicts = vi.fn<(request: MoveConflictRequest) => Promise<Resolution[] | null>>(
      async () => null
    );
    const { workbench, controllers } = setup({ resolveMoveConflicts });
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a', 'b']);
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'remote-head', succeededBy: 's1' }], prs: [] };
    const entry = {
      context: { userId: 'u1', teamId: 't1', appId: 'assets', taskId: 'task-1' },
      name: '调价',
      createdAt: 3,
      unpushed: 2,
      uploads: []
    } as unknown as TaskEntry;
    controller.succeededBranches.mockReturnValue([{ entry, successor: { id: 's1' } as Task, merged: false }]);
    controller.changed();
    const item = workbench.state.attention.find(value => value.kind === 'succeeded')!;
    // 取消：零变化，不交第二段
    expect(await workbench.attend(item, 'move-successor')).toEqual({
      kind: 'success',
      message: '已取消：修改原样留在这条分支上'
    });
    expect(controller.prepareMoveToSuccessor).toHaveBeenCalledWith('task-1');
    expect(resolveMoveConflicts).toHaveBeenCalledWith(
      expect.objectContaining({ resolutions: [], current: true, plan: expect.objectContaining({ taskId: 'task-1' }) })
    );
    expect(controller.applyMoveToSuccessor).not.toHaveBeenCalled();
    // 确认：交第二段；第一次被以 changed 拒绝（更新后的分支此间又前进了），重算之后带着选择回到冲突处理、标待重新确认
    resolveMoveConflicts.mockResolvedValue(chosen);
    controller.applyMoveToSuccessor.mockRejectedValueOnce(new CollaborationError('changed', '已重新计算'));
    controller.prepareMoveToSuccessor
      .mockResolvedValueOnce(movePlan())
      .mockResolvedValueOnce(movePlan({ successorHead: 's1-head-2' }));
    expect(await workbench.attend(item, 'move-successor')).toEqual({
      kind: 'success',
      message: '已把 2 项修改搬到更新后的分支「调价」，还没有推送'
    });
    expect(resolveMoveConflicts).toHaveBeenLastCalledWith(
      expect.objectContaining({ resolutions: chosen, current: false })
    );
    expect(controller.applyMoveToSuccessor).toHaveBeenCalledTimes(2);
    expect(controller.applyMoveToSuccessor).toHaveBeenLastCalledWith(
      expect.objectContaining({ signature: expect.objectContaining({ successorHead: 's1-head-2' }) }),
      chosen
    );
    // 没有冲突：不开冲突处理，直接搬
    resolveMoveConflicts.mockClear();
    controller.prepareMoveToSuccessor.mockResolvedValueOnce(movePlan({ conflict: false }));
    expect(await workbench.attend(item, 'move-successor')).toMatchObject({ kind: 'success' });
    expect(resolveMoveConflicts).not.toHaveBeenCalled();
    expect(controller.applyMoveToSuccessor).toHaveBeenLastCalledWith(expect.anything(), []);
    // 其余失败交回说法，条目原样
    controller.prepareMoveToSuccessor.mockRejectedValueOnce(
      new CollaborationError('behind', '先拉取主干的新版本，再把修改搬到更新后的分支')
    );
    expect(await workbench.attend(item, 'move-successor')).toEqual({
      kind: 'failure',
      message: '没有完成：先拉取主干的新版本，再把修改搬到更新后的分支'
    });
    // 另存为新分支：沿用 ADMIN-US-232 的另存
    expect(await workbench.attend(item, 'fork', { name: '调价（分叉）' })).toMatchObject({ kind: 'success' });
    expect(controller.fork).toHaveBeenCalledWith('调价（分叉）');
  });

  it('权限变化条目承接这次降权的角色变更通知：写明调整人、通知页不单列；恢复编辑权条目消失时把它标为已读（账号级），之后的通知照常列出（ADMIN-US-233 AC#1、AC#3）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b', 'c']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(3));
    const demoted = {
      id: 'n1',
      userId: 'u1',
      prId: null,
      threadId: null,
      candidateId: null,
      read: false,
      at: 1,
      kind: 'role-changed' as const,
      details: { actorId: 'admin-1', from: 'editor' as const, to: 'viewer' as const, permissions: ['read' as const] }
    };
    controller.snapshot = {
      tasks: [],
      prs: [],
      members: [{ id: 'admin-1', email: 'admin@example.com' }],
      notifications: [demoted]
    };
    controller.database!.grants = ['read'];
    controller.changed();
    const [item] = workbench.state.attention;
    expect(item).toMatchObject({ relatesTo: 'n1', values: { v1: 3, v2: 'admin@example.com' } });
    expect([...controller.heldNotices]).toEqual(['n1']);
    expect(controller.run).not.toHaveBeenCalledWith({ type: 'read_notice', id: 'n1' });
    controller.database!.grants = ['read', 'edit', 'comment'];
    controller.changed();
    expect(workbench.state.attention).toEqual([]);
    expect(controller.run).toHaveBeenCalledWith({ type: 'read_notice', id: 'n1' });
    await vi.waitFor(() => expect(controller.run).toHaveReturned());
    // 云端回来的通知已标为已读：不再扣除
    controller.snapshot = { ...controller.snapshot!, notifications: [{ ...demoted, read: true }] };
    controller.changed();
    expect([...controller.heldNotices]).toEqual([]);
  });

  it('连续两次降权的两条通知都被同一个条目覆盖；离线时放弃修改：两条记进本机记录、继续扣除，联网后补发（ADMIN-US-233 AC#3）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    const notice = (id: string, permissions: Permission[]) => ({
      id,
      userId: 'u1',
      prId: null,
      threadId: null,
      candidateId: null,
      read: false,
      at: 1,
      kind: 'role-changed' as const,
      details: { actorId: 'admin-1', from: 'editor' as const, to: 'custom' as const, permissions }
    });
    controller.snapshot = {
      tasks: [],
      prs: [],
      members: [{ id: 'admin-1', email: 'admin@example.com' }],
      notifications: [notice('n1', ['read', 'comment']), notice('n2', ['read'])]
    };
    controller.database!.grants = ['read'];
    controller.changed();
    expect(workbench.state.attention[0]).toMatchObject({ relatesTo: 'n2' });
    expect([...controller.heldNotices]).toEqual(['n1', 'n2']);
    // 离线时修改清零（放弃修改）：条目消失，两条记进本机记录、继续扣除，不发请求
    controller.online = false;
    controller.database!.branches.get('main')!.entries.length = 0;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(0));
    expect(workbench.state.attention).toEqual([]);
    expect([...controller.heldNotices]).toEqual(['n1', 'n2']);
    expect(controller.run).not.toHaveBeenCalledWith({ type: 'read_notice', id: 'n1' });
    // 联网：补发两条已读
    controller.online = true;
    controller.changed();
    await vi.waitFor(() => expect(controller.run).toHaveBeenCalledWith({ type: 'read_notice', id: 'n2' }));
    expect(controller.run).toHaveBeenCalledWith({ type: 'read_notice', id: 'n1' });
  });

  it('每次重算 ↑N 都把它记进当前分支的本机记录，供退出确认只读本机记录（ADMIN-US-234 AC#1）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(2, 2));
  });

  it('读不出来时不采用：↑N 与本机记录留着上一次的数，不记成 0（ADMIN-US-234）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(2, 2));
    const failed = vi
      .spyOn(controller.database!.tree, 'exportCommits')
      .mockRejectedValueOnce(new Error('disk I/O error'));
    const reads = failed.mock.calls.length;
    controller.changed();
    await vi.waitFor(() => expect(failed.mock.calls.length).toBeGreaterThan(reads));
    await new Promise(resolve => setTimeout(resolve));
    expect(controller.recordUnpushed).toHaveBeenCalledTimes(1);
    expect(workbench.state.pushable).toBe(2);
  });

  it('重算 ↑N 的两次读库之间，另一个标签页把工作树存成了版本：修改至少在一次里读得到，不读成 0（ADMIN-US-234、ADMIN-US-250）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(2, 2));
    const { tree, branches } = controller.database!;
    let commits: readonly unknown[] = [];
    // 哪一次先读完，就在它读完之后存成版本
    const store = () => {
      const units = branches.get('main')!.entries.splice(0);
      if (units.length) commits = [{ commitId: 'stored', units }];
    };
    const diff = vi.spyOn(tree, 'diff').mockImplementation(async () => {
      const entries = [...branches.get('main')!.entries];
      store();
      return { branchId: 'main', entries };
    });
    const exported = vi.spyOn(tree, 'exportCommits').mockImplementation(async () => {
      const page = { branchId: 'main', headCommitId: 'stored', commits: commits as never };
      store();
      return page;
    });
    controller.changed();
    await vi.waitFor(() => expect(Math.min(diff.mock.calls.length, exported.mock.calls.length)).toBeGreaterThan(0));
    await new Promise(resolve => setTimeout(resolve));
    expect(workbench.state.pushable).toBe(2);
    expect(controller.recordUnpushed).toHaveBeenLastCalledWith(2, 2);
  });

  it('重算 ↑N 的两次读库之间，另一个标签页切走了：读到的是两条分支的，不采用、不记进本机记录（ADMIN-US-250）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(2, 2));
    controller.stillAt.mockImplementation((_view, readFrom) => readFrom === 'main');
    vi.spyOn(controller.database!.tree, 'diff').mockResolvedValue({ branchId: 'main', entries: [] });
    const exported = vi.spyOn(controller.database!.tree, 'exportCommits').mockResolvedValue({
      branchId: 'other',
      headCommitId: 'x',
      commits: []
    });
    controller.changed();
    await vi.waitFor(() => expect(exported).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve));
    expect(controller.recordUnpushed).toHaveBeenCalledTimes(1);
    expect(workbench.state.pushable).toBe(2);
  });

  it('重算 ↑N 读到一半，另一个标签页换起分支（两页共用一个库）：读到的可能是别的分支，不采用、不记进本机记录；它结束后照常重算（ADMIN-US-250）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(2, 2));
    const elsewhere = Promise.withResolvers<{ branchId: string; entries: never[] }>();
    vi.spyOn(controller.database!.tree, 'diff').mockReturnValueOnce(elsewhere.promise);
    controller.changed();
    controller.gate = { reason: 'busy', remote: true };
    elsewhere.resolve({ branchId: 'other', entries: [] });
    await new Promise(resolve => setTimeout(resolve));
    expect(controller.recordUnpushed).toHaveBeenCalledTimes(1);
    expect(workbench.state.pushable).toBe(2);
    controller.gate = null;
    controller.database!.branches.get('main')!.entries.push(unit('c'));
    controller.changed();
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(3, 3));
  });

  it('读完时控制器说不作数（换了分支、改指了，或读的是别的分支）：不采用、不记进本机记录；判定用的是开始读时的分支与实际读到的那条（ADMIN-US-232 AC#11）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(2, 2));
    const before = controller.task;
    controller.stillAt.mockClear().mockReturnValueOnce(false);
    controller.database!.branches.get('main')!.entries.push(unit('c'));
    controller.changed();
    controller.task = { ...before!, remoteHead: 'newer' };
    await vi.waitFor(() => expect(controller.stillAt).toHaveBeenCalledExactlyOnceWith(before, 'main'));
    expect(controller.stillAt.mock.calls[0][0]).toBe(before);
    expect(controller.recordUnpushed).toHaveBeenCalledTimes(1);
    expect(workbench.state.pushable).toBe(2);
    controller.changed();
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(3, 3));
  });

  it('推送回执未到期间又保存：↑N 不变、不在这次上传里的条数变了也记一次，回执查到已被接受时只剩这几条（ADMIN-US-272 AC#4）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(2, 2));
    // 'a'、'b' 已存成版本、回执未到；之后又改了 'a'：↑N 仍是 2，不在这次上传里的是 1 条
    vi.spyOn(controller.database!.tree, 'exportCommits').mockResolvedValue({
      branchId: 'main',
      headCommitId: 'x',
      commits: [{ commitId: 'x', units: [unit('a'), unit('b')] } as never]
    });
    controller.database!.branches.get('main')!.entries.splice(0, 2, unit('a'));
    controller.task = { ...controller.task!, unpushed: 1, uploads: [{ operationId: 'op', head: 'x' }] };
    controller.changed();
    await vi.waitFor(() => expect(controller.recordUnpushed).toHaveBeenLastCalledWith(2, 1));
    expect(workbench.state.pushable).toBe(2);
  });

  it('首次进入工作台完成载入时申请一次持久存储，↑N 从 0 变为正数时再申请，结果按账号记下；申请不挡进入与保存（ADMIN-US-234 AC#10）', async () => {
    const persisted = vi.fn(async () => false);
    const persist = vi.fn(async () => false);
    const { workbench, controllers } = setup({ persistence: { persisted, persist } });
    workbench.controller();
    const controller = controllers[0];
    controller.spaceLoading = true;
    controller.snapshot = { tasks: [], prs: [] };
    await enterWithEdits(controller, []);
    expect(persist).not.toHaveBeenCalled();
    expect(workbench.persisted).toBeNull();
    controller.spaceLoading = false;
    controller.changed();
    await vi.waitFor(() => expect(workbench.persisted).toBe(false));
    expect(persist).toHaveBeenCalledOnce();
    const main = controller.database!.branches.get('main')!;
    // 第一条修改：↑N 从 0 变为 1，再申请一次
    main.entries.push(unit('a'));
    controller.changed();
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(2));
    // 第二条修改（1 → 2）不申请；推送归零之后再保存，再申请一次
    main.entries.push(unit('b'));
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    main.entries.length = 0;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(0));
    main.entries.push(unit('c'));
    controller.changed();
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(3));
    expect(workbench.state.pushable).toBe(1);
  });

  it('按账号的标签页通道应答询问：开着工作台、未保存的输入与页面地址；收到离开时交给控制器离开，离开之后回执（ADMIN-US-234 AC#2、AC#6）', async () => {
    const channels = accountHub();
    const { workbench, controllers } = setup({
      accountChannel: () => channels.open(),
      path: () => '/workbench/entities'
    });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    controller.unsavedInput = true;
    await expect(askTabs(channels.open(), 20)).resolves.toEqual([
      { from: pageId, workbench: true, unsaved: true, path: '/workbench/entities' }
    ]);
    await expect(leaveTabs(channels.open(), [pageId], 50)).resolves.toEqual([]);
    expect(controller.leaveRemoved).toHaveBeenCalledOnce();
  });

  it('首次载入期间库已打开（还没交给编辑界面）也应答开着工作台，收到离开时照样关库：否则退出时删库一直等不到「库开着」锁（ADMIN-US-234 AC#6）', async () => {
    const channels = accountHub();
    const { workbench, controllers } = setup({ accountChannel: () => channels.open(), path: () => '/dashboard' });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    controller.spaceLoading = true;
    vi.spyOn(controller, 'teamDatabase').mockReturnValue(undefined);
    await expect(askTabs(channels.open(), 20)).resolves.toEqual([
      { from: pageId, workbench: true, unsaved: false, path: '/dashboard' }
    ]);
    await expect(leaveTabs(channels.open(), [pageId], 50)).resolves.toEqual([]);
    expect(controller.leaveRemoved).toHaveBeenCalledOnce();
  });

  it('进入工作台、载入完成时记下此设备上次打开它的时间，「此设备上的数据」读它（ADMIN-US-234 AC#5）', async () => {
    const storage = memoryStorage();
    const { workbench, controllers } = setup({ storage, now: () => 4242 });
    workbench.controller();
    const controller = controllers[0];
    controller.snapshot = { tasks: [], prs: [] };
    await enterWithEdits(controller, []);
    expect(new TaskLedger(storage).opened({ userId: 'u1', teamId: 't1', appId: 'assets' })).toBe(4242);
  });

  /** 本机记录里的一条分支，平台分支同名。 */
  const notedBranch = (taskId: string, patch: Partial<TaskEntry> = {}): TaskEntry => ({
    context: { userId: 'u1', teamId: 't1', appId: 'assets', taskId },
    name: `分支${taskId}`,
    nameSource: 'user',
    base: 'root',
    branchId: taskId,
    remoteHead: 'remote-head',
    registered: false,
    createdAt: 1,
    unpushed: 0,
    behind: 0,
    uploads: [],
    locked: false,
    verifiedAt: 1,
    ...patch
  });
  /** 点「导出修改清单」：入口按钮是原生 DOM，给它一个文档。 */
  async function clickExport(
    download: ReturnType<typeof vi.fn>,
    failed: (message: string) => void = vi.fn()
  ): Promise<{ name: string; rows: unknown[] }[]> {
    const { Window } = await import('happy-dom');
    const window = new Window();
    for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
    const { unpushedExportButton } = await import('./unpushed-exporter.js');
    const button = unpushedExportButton(failed) as HTMLButtonElement;
    button.click();
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
    vi.unstubAllGlobals();
    return download.mock.calls[0][0];
  }

  it('导出修改清单：逐条切到有未推送修改的分支读清单、一个文件覆盖全部分支，读完切回原分支（ADMIN-US-234 AC#1、AC#4）', async () => {
    const storage = memoryStorage();
    const download = vi.fn();
    const { workbench, controllers } = setup({ storage, download });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    // 另一条分支「task-2」上有 1 项未推送（本机记录里记着），团队库里有它的平台分支
    const main = controller.database!.branches.get('main')!;
    controller.database!.branches.set('task-2', { ...main, entries: [unit('c')] });
    const ledger = new TaskLedger(storage);
    const other = notedBranch('task-2', { unpushed: 1 });
    ledger.write(other.context, () => other);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    const branches = await clickExport(download);
    expect(branches.map(branch => [branch.name, branch.rows.length])).toEqual([
      ['调价', 2],
      ['分支task-2', 1]
    ]);
    expect(controller.task?.context.taskId).toBe('task-1');
    expect(controller.database!.active).toBe('main');
  });

  it('导出修改清单：从已在别处删除、没有修改的分支开始，切走读别的分支时自动清理不清它，读完照样切得回来（ADMIN-US-234 AC#4、ADMIN-US-253 AC#17）', async () => {
    const storage = memoryStorage();
    const download = vi.fn();
    const { workbench, controllers } = setup({ storage, download });
    workbench.controller();
    const controller = controllers[0];
    const ledger = new TaskLedger(storage);
    const removeLocal = vi.fn(async () => true);
    Object.assign(controller, { tasks: { ledger, removeLocal } });
    await enterWithEdits(controller, []);
    const main = controller.database!.branches.get('main')!;
    controller.database!.branches.set('task-2', { ...main, entries: [unit('c')] });
    for (const entry of [notedBranch('task-1', { registered: true }), notedBranch('task-2', { unpushed: 1 })])
      ledger.write(entry.context, () => entry);
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'remote-head', deletedAt: 1 }], prs: [] };
    const management = workbench.branchManagement();
    controller.addEventListener('change', () => void management.sweep());
    const branches = await clickExport(download);
    expect(branches.map(branch => branch.name)).toEqual(['分支task-2']);
    expect(controller.task?.context.taskId).toBe('task-1');
    expect(removeLocal).not.toHaveBeenCalled();
  });

  it('导出修改清单：有一条分支的版本图损坏、切不过去，别的照样导出，并写明哪一条没有导出、登记需要修复（ADMIN-US-234 AC#4、ADMIN-US-236）', async () => {
    const storage = memoryStorage();
    const download = vi.fn();
    const { workbench, controllers } = setup({ storage, download });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    const ledger = new TaskLedger(storage);
    const damaged = notedBranch('task-0', { unpushed: 1, name: '损坏的' });
    ledger.write(damaged.context, () => damaged);
    const switching = controller.switchBranch.getMockImplementation()!;
    controller.switchBranch.mockImplementation(async id => {
      if (id === 'task-0') throw Object.assign(new Error('graph'), { code: 'commit_graph_corrupted' });
      await switching(id);
    });
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    controller.notify.mockClear();
    const branches = await clickExport(download);
    expect(branches.map(branch => branch.name)).toEqual(['调价']);
    expect(controller.notify).toHaveBeenCalledExactlyOnceWith(
      '分支「损坏的」没有导出：它的本机副本已损坏，读不出来。先修复本机副本，再导出一次',
      'warning'
    );
    expect(controller.failure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: 'commit_graph_corrupted' })
    );
    expect(controller.task?.context.taskId).toBe('task-1');
  });

  it('导出修改清单：当前分支自己的版本图损坏时整次失败、写明原因，不切走——切走就回不来了（ADMIN-US-234 AC#4、ADMIN-US-236）', async () => {
    const storage = memoryStorage();
    const failed = vi.fn();
    const { workbench, controllers } = setup({ storage, download: vi.fn() });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    const other = notedBranch('task-2', { unpushed: 1 });
    new TaskLedger(storage).write(other.context, () => other);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    controller.task = { ...controller.task!, unpushed: 1 };
    vi.spyOn(controller.database!.tree, 'exportCommits').mockRejectedValue(
      Object.assign(new Error('graph'), { code: 'commit_graph_corrupted', branchId: 'main', commitId: null })
    );
    await clickExport(failed, failed);
    expect(failed).toHaveBeenCalledExactlyOnceWith('本机副本与云端对不上，需要重新载入');
    expect(controller.switchBranch).not.toHaveBeenCalled();
  });

  it('库已打开、位置还没确定（载入结束到打开分支之间）时拉取按进行中停用：没有位置可以落回（ADMIN-US-230，pull.spec 刷新后立即拉取的竞态）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    controller.task = null;
    controller.changed();
    expect(workbench.state.pullDisabledReason?.code).toBe('running');
    controller.task = {
      context: { taskId: 'task-1' },
      name: '',
      remoteHead: 'remote-head',
      unpushed: 0,
      commits: [],
      uploads: []
    };
    controller.changed();
    expect(workbench.state.pullDisabledReason).toBeNull();
  });

  it('推送进行中 ↑N 保持推送前的数：存成版本、上传与确认之间的中间读数（先归零、再回升）既不发布、也不算「从 0 变为正数」，不重复申请持久存储；这一轮结束的同一次发布里「进行中」清掉、↑N 换成最终的；推送结束之后再保存才再申请一次（ADMIN-US-234 AC#10，2026-12-11 推送时界面闪烁）', async () => {
    const persisted = vi.fn(async () => false);
    const persist = vi.fn(async () => false);
    const { workbench, controllers } = setup({ persistence: { persisted, persist } });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    await vi.waitFor(() => expect(workbench.persisted).toBe(false));
    const base = persist.mock.calls.length;
    const main = controller.database!.branches.get('main')!;
    let release!: () => void;
    controller.uploadVersions.mockImplementation(
      () =>
        new Promise<undefined>(resolve => {
          release = () => {
            controller.task = { ...controller.task!, remoteHead: 'pushed-head', unpushed: 0 };
            resolve(undefined);
          };
        })
    );
    const published: { running: string | null; pushable: number }[] = [];
    workbench.subscribe(() => published.push({ running: workbench.state.running, pushable: workbench.state.pushable }));
    const pushing = pushNow(workbench);
    await vi.waitFor(() => expect(workbench.state.running).toBe('push'));
    // 中间读数：归零、回升、又归零；每次让重算有机会读完，↑N 仍是推送前的 1
    for (const entries of [[], [unit('a')], []]) {
      main.entries.length = 0;
      main.entries.push(...entries);
      controller.changed();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(workbench.state.pushable).toBe(1);
    }
    release();
    await pushing;
    expect(workbench.state).toMatchObject({ running: null, pushable: 0 });
    // 发布出去的状态：进行中的都是 ↑1，结束的那一次已是最终的 ↑0，没有「已结束而 ↑N 还是旧值」的一帧
    expect(published.filter(item => item.running === 'push').every(item => item.pushable === 1)).toBe(true);
    expect(published.filter(item => item.running === null).every(item => item.pushable === 0)).toBe(true);
    expect(published.some(item => item.running === null)).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(persist).toHaveBeenCalledTimes(base);
    main.entries.push(unit('b'));
    controller.changed();
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(base + 1));
  });

  it('库停在主干镜像上（拉取进行中、误写被拦在镜像上起了 mirror-dirty 遮罩）：读到的是镜像的工作树，不算这条分支的 ↑N，沿用上一次的值；遮罩撤掉后照常重算（ADMIN-US-236 AC#1）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    const main = controller.database!.branches.get('main')!;
    controller.gate = { reason: 'mirror-dirty' };
    main.entries.push(unit('mirror-1'), unit('mirror-2'));
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(workbench.state.pushable).toBe(1);
    controller.gate = null;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(3));
  });

  it('推送之前开始的一次重算慢于推送、在推送结束之后才读完：过时的读数不覆盖较新的、不算「从 0 变为正数」，不多申请持久存储（ADMIN-US-234 AC#10）', async () => {
    const persisted = vi.fn(async () => false);
    const persist = vi.fn(async () => false);
    const { workbench, controllers } = setup({ persistence: { persisted, persist } });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    await vi.waitFor(() => expect(workbench.persisted).toBe(false));
    const base = persist.mock.calls.length;
    const main = controller.database!.branches.get('main')!;
    const tree = controller.database!.tree;
    const fastDiff = tree.diff.bind(tree);
    let release!: () => void;
    controller.uploadVersions.mockImplementation(
      () =>
        new Promise<undefined>(resolve => {
          release = () => {
            controller.task = { ...controller.task!, remoteHead: 'pushed-head', unpushed: 0 };
            resolve(undefined);
          };
        })
    );
    // 推送之前的一次重算读到旧读数（1 项）却迟迟不读完
    let finishSlow!: () => void;
    const slow = new Promise<void>(resolve => (finishSlow = resolve));
    tree.diff = vi.fn(async () => {
      const entries = [unit('a')];
      await slow;
      return { branchId: 'main', entries };
    });
    controller.changed();
    await vi.waitFor(() => expect(tree.diff).toHaveBeenCalled());
    tree.diff = fastDiff;
    const pushing = pushNow(workbench);
    await vi.waitFor(() => expect(workbench.state.running).toBe('push'));
    main.entries.length = 0;
    release();
    await pushing;
    expect(workbench.state.pushable).toBe(0);
    finishSlow();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(workbench.state.pushable).toBe(0);
    expect(persist).toHaveBeenCalledTimes(base);
    main.entries.push(unit('b'));
    controller.changed();
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(base + 1));
  });

  it('推送之前开始的一次重算在推送进行中才读完：读到的可能是存成版本前后的中间读数，不采用，↑N 仍是推送前的数；这一轮结束时读的才算（2026-12-11 推送时界面闪烁）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    const main = controller.database!.branches.get('main')!;
    const tree = controller.database!.tree;
    const fastDiff = tree.diff.bind(tree);
    let release!: () => void;
    controller.uploadVersions.mockImplementation(
      () =>
        new Promise<undefined>(resolve => {
          release = () => {
            controller.task = { ...controller.task!, remoteHead: 'pushed-head', unpushed: 0 };
            resolve(undefined);
          };
        })
    );
    // 推送之前的一次重算读到 2 项，却等到推送开始之后才读完
    let finishSlow!: () => void;
    const slow = new Promise<void>(resolve => (finishSlow = resolve));
    tree.diff = vi.fn(async () => {
      const entries = [unit('a'), unit('b')];
      await slow;
      return { branchId: 'main', entries };
    });
    controller.changed();
    await vi.waitFor(() => expect(tree.diff).toHaveBeenCalled());
    tree.diff = fastDiff;
    const pushing = pushNow(workbench);
    await vi.waitFor(() => expect(workbench.state.running).toBe('push'));
    finishSlow();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(workbench.state.pushable).toBe(1);
    main.entries.length = 0;
    release();
    await pushing;
    expect(workbench.state).toMatchObject({ running: null, pushable: 0 });
  });

  it('推送失败时也在同一次发布里清掉「进行中」并换成最终的 ↑N：存成了版本、上传失败，修改仍都算未推送（2026-12-11 推送时界面闪烁）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    controller.uploadVersions.mockRejectedValueOnce(new Error('upload failed'));
    const published: { running: string | null; pushable: number }[] = [];
    workbench.subscribe(() => published.push({ running: workbench.state.running, pushable: workbench.state.pushable }));
    await pushNow(workbench);
    expect(workbench.state).toMatchObject({ running: null, pushable: 2 });
    expect(workbench.state.lastResult).toMatchObject({ command: 'push', kind: 'failure' });
    expect(published.every(item => item.pushable === 2)).toBe(true);
  });

  it('已获准持久存储时不再申请（ADMIN-US-234 AC#10）', async () => {
    const persisted = vi.fn(async () => true);
    const persist = vi.fn(async () => false);
    const { workbench, controllers } = setup({ persistence: { persisted, persist } });
    workbench.controller();
    const controller = controllers[0];
    controller.snapshot = { tasks: [], prs: [] };
    await enterWithEdits(controller, ['a']);
    await vi.waitFor(() => expect(workbench.persisted).toBe(true));
    expect(persisted).toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });

  it('退出确认里点了「先去推送」：进入工作台、首次载入结束之后切到记下的分支，读一次即清（ADMIN-US-234 AC#1）', async () => {
    const intents = new Map<string, string>([['admin-collaboration-goto-push:u1', 'task-2']]);
    const { workbench, controllers } = setup({
      intents: { getItem: key => intents.get(key) ?? null, removeItem: key => void intents.delete(key) }
    });
    workbench.controller();
    const controller = controllers[0];
    controller.spaceLoading = true;
    controller.snapshot = { tasks: [], prs: [] };
    await enterWithEdits(controller, []);
    expect(controller.openTask).not.toHaveBeenCalled();
    controller.spaceLoading = false;
    controller.changed();
    expect(controller.openTask).toHaveBeenCalledWith('task-2');
    expect(intents.size).toBe(0);
    controller.changed();
    expect(controller.openTask).toHaveBeenCalledOnce();
  });

  it('「先去推送」的意图等进入工作台时的定位置结束（打开着分支或主干）才读：载入刚结束、位置还没定时不切，免得两次切换在本页的独占段里互相拒绝（ADMIN-US-234 AC#1、AC#8）', async () => {
    const intents = new Map<string, string>([['admin-collaboration-goto-push:u1', 'task-2']]);
    const { workbench, controllers } = setup({
      intents: { getItem: key => intents.get(key) ?? null, removeItem: key => void intents.delete(key) }
    });
    workbench.controller();
    const controller = controllers[0];
    controller.spaceLoading = true;
    controller.snapshot = { tasks: [], prs: [] };
    await enterWithEdits(controller, []);
    const located = controller.task;
    controller.task = null;
    controller.spaceLoading = false;
    controller.changed();
    expect(controller.openTask).not.toHaveBeenCalled();
    expect(intents.size).toBe(1);
    controller.task = located;
    controller.changed();
    expect(controller.openTask).toHaveBeenCalledWith('task-2');
    expect(intents.size).toBe(0);
  });

  it('结果不确定的条目由待确认请求现算，都计入需要处理；D-29 起都只作提示，同一条分支上的推送也不拦推送（AC#4）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    const now = Date.now();
    controller.requests = [
      request('comment-op', 'thread', null, now + 1),
      request('other-op', 'upload', 'task-9', now + 2)
    ];
    controller.changed();
    expect(workbench.state.attention.map(item => item.id)).toEqual(['uncertain:comment-op', 'uncertain:other-op']);
    expect(workbench.state.attention.map(item => item.kind)).toEqual(['uncertain', 'uncertain']);
    expect(workbench.state.pushDisabledReason).toBeNull();
    controller.requests = [...controller.requests, request('mine-op', 'upload', 'task-1', now + 3)];
    controller.changed();
    expect(workbench.state.pushDisabledReason).toBeNull();
    const mine = workbench.state.attention.find(item => item.id === 'uncertain:mine-op')!;
    expect(mine.actions.map(action => action.id)).toEqual(['confirm', 'retry']);
    expect(mine.blocks).toBe(false);
    expect(workbench.state.attention.find(item => item.id === 'uncertain:comment-op')!.blocks).toBe(false);
  });

  it('条目上的确认结果、重试、重新发送与放弃交给控制器；确认查不到时写明服务端没有收到；另存被确认后撤下原分支的分叉条目（AC#5、AC#12、AC#13）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.requests = [request('up-op', 'upload', 'task-1')];
    controller.changed();
    const item = workbench.state.attention[0];
    controller.confirmRequest.mockResolvedValueOnce('missing');
    expect(await workbench.attend(item, 'confirm')).toEqual({
      kind: 'success',
      message: '服务端没有收到这次推送：可以按原请求重试'
    });
    expect(controller.confirmRequest).toHaveBeenCalledWith('up-op');
    await workbench.attend(item, 'retry');
    expect(controller.retryRequest).toHaveBeenCalledWith('up-op');
    await workbench.attend(item, 'resend');
    expect(controller.resendRequest).toHaveBeenCalledWith('up-op');
    expect(await workbench.attend(item, 'abandon')).toMatchObject({ kind: 'success' });
    expect(controller.abandonRequest).toHaveBeenCalledWith('up-op');
    // 另存的那条确认为已接受：原分支的分叉条目一并撤下
    controller.requests = [];
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'newer-head' }], prs: [] };
    controller.changed();
    await pushNow(workbench);
    expect(workbench.state.attention.some(value => value.id === 'diverged:task-1')).toBe(true);
    controller.requests = [request('fork-op', 'fork', 'task-1')];
    controller.changed();
    const fork = workbench.state.attention.find(value => value.id === 'uncertain:fork-op')!;
    expect(await workbench.attend(fork, 'confirm')).toMatchObject({ kind: 'success' });
    controller.requests = [];
    controller.changed();
    expect(workbench.state.attention).toEqual([]);
  });

  it('重试或重新发送结果不确定的上传：进行中占推送（running 为 push），推送按「正在推送」停用；结束后（成败都）恢复、不计一轮（AC#8）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.requests = [request('up-op', 'upload', 'task-1')];
    controller.changed();
    const item = workbench.state.attention[0];
    const round = workbench.state.round;
    const reply = Promise.withResolvers<void>();
    controller.retryRequest.mockReturnValueOnce(reply.promise);
    const retrying = workbench.attend(item, 'retry');
    await vi.waitFor(() => expect(controller.retryRequest).toHaveBeenCalledWith('up-op'));
    expect(workbench.state.running).toBe('push');
    expect(workbench.state.pushDisabledReason).toMatchObject({ code: 'running', reason: '正在推送' });
    reply.resolve();
    expect(await retrying).toMatchObject({ kind: 'success' });
    expect(workbench.state.running).toBeNull();
    expect(workbench.state.pushDisabledReason).toBeNull();
    expect(workbench.state.round).toBe(round);
    // 重新发送失败：同样占着推送，失败之后照样恢复
    const failed = Promise.withResolvers<void>();
    controller.resendRequest.mockReturnValueOnce(failed.promise);
    const resending = workbench.attend(item, 'resend');
    await vi.waitFor(() => expect(controller.resendRequest).toHaveBeenCalledWith('up-op'));
    expect(workbench.state.pushDisabledReason).toMatchObject({ code: 'running' });
    failed.reject(new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试'));
    expect(await resending).toMatchObject({ kind: 'failure' });
    expect(workbench.state.running).toBeNull();
    expect(workbench.state.pushDisabledReason).toBeNull();
    expect(workbench.state.round).toBe(round);
    // 不是上传的请求（评论）不占推送
    controller.requests = [request('comment-op', 'thread', null)];
    controller.changed();
    const comment = Promise.withResolvers<void>();
    controller.retryRequest.mockReturnValueOnce(comment.promise);
    const commenting = workbench.attend(workbench.state.attention[0], 'retry');
    await vi.waitFor(() => expect(controller.retryRequest).toHaveBeenCalledWith('comment-op'));
    expect(workbench.state.running).toBeNull();
    comment.resolve();
    await commenting;
  });

  it('派生来源：登记后它现算的条目与落盘条目并列进快照，变化时重算；取消登记后消失', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], []);
    const listeners = new Set<() => void>();
    let items = [
      {
        id: 'permission:u1',
        kind: 'uncertain' as const,
        branchId: null,
        branchName: null,
        createdAt: 5,
        reason: '原因',
        actions: [{ id: 'confirm', label: '确认结果', online: true }],
        details: [],
        blocks: false,
        relatesTo: 'notice-1'
      }
    ];
    const unregister = workbench.registerAttentionSource({
      list: () => items,
      subscribe: listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }
    });
    expect(workbench.state.attention.map(item => item.id)).toEqual(['permission:u1']);
    items = [];
    for (const listener of listeners) listener();
    expect(workbench.state.attention).toEqual([]);
    unregister();
    expect(listeners.size).toBe(0);
  });

  it('离线期间会话到期的那一刻快照换成会话已过期，推送与拉取按 session-expired 停用；「重新登录」清除本机会话', async () => {
    const { workbench, controllers, session } = setup({ now: () => Date.now() });
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    vi.useFakeTimers();
    try {
      session.expiresAt = Date.now() + 60_000;
      controllers[0].online = false;
      controllers[0].changed();
      expect(workbench.state.session).toBe('active');
      vi.advanceTimersByTime(60_001);
      expect(workbench.state.session).toBe('expired');
      expect(workbench.state.pushDisabledReason?.code).toBe('session-expired');
      expect(workbench.state.pullDisabledReason?.code).toBe('session-expired');
      workbench.relogin();
      expect(session.signOut).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('失败的原因一律是可读的说法：浏览器的网络异常写「网络中断」，不出现原始消息（AC#8）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    await enterWithEdits(controllers[0], ['a']);
    controllers[0].refresh.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await workbench.state.pull();
    expect(workbench.state.lastResult?.message).toBe(
      '拉取没有完成：网络中断：请求没有送到，联网后可以重试。可以再拉取一次'
    );
    expect(workbench.state.lastResult?.message).not.toContain('Failed to fetch');
    controllers[0].uploadVersions.mockRejectedValueOnce(
      new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试')
    );
    await pushNow(workbench);
    expect(workbench.state.lastResult?.message).toBe(
      '推送结果未确认：服务暂时不可用，请稍后按原请求重试。修改都在此设备；在「我的修改」页的需要处理里确认结果或重试'
    );
  });

  it('重新登录（或刷新）回到原页面、当前分支有上次没完成的上传：出一条结果提示，写明上次推送没有完成、可以在「我的修改」页重试；结果不确定的那种不提示（AC#6）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    expect(workbench.state.lastResult).toBeNull();
    const fresh = setup();
    fresh.workbench.controller();
    const reopened = fresh.controllers[0];
    reopened.workspace = { teamId: 't1', appId: 'assets', name: '资产团队' };
    reopened.database = emptyDatabase();
    reopened.task = {
      context: { taskId: 'task-1' },
      name: '调价',
      remoteHead: 'remote-head',
      unpushed: 1,
      commits: [],
      uploads: [{ operationId: 'up-op' }]
    };
    reopened.changed();
    expect(fresh.workbench.state.lastResult).toMatchObject({ round: 1, command: 'push', kind: 'failure' });
    expect(fresh.workbench.state.lastResult?.message).toContain('上次推送没有完成');
    reopened.changed();
    expect(fresh.workbench.state.round).toBe(1);
    // 结果不确定的上传在需要处理里，不另出提示
    const uncertain = setup();
    uncertain.workbench.controller();
    const third = uncertain.controllers[0];
    third.workspace = reopened.workspace;
    third.database = reopened.database;
    third.requests = [request('up-op', 'upload', 'task-1')];
    third.task = { ...reopened.task };
    third.changed();
    expect(uncertain.workbench.state.lastResult).toBeNull();
  });
});

describe('本页自己的推送被拒、上传留下（ADMIN-US-232 AC#6）', () => {
  it('推送进行中控制器派发变化时上传已记下、请求已结束：不当作「上次没完成的上传」另计一轮，只有这一轮推送的结果', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.uploadVersions.mockImplementationOnce(async () => {
      const task = controller.task as NonNullable<typeof controller.task>;
      controller.task = { ...task, uploads: [{ operationId: 'up-op' }] };
      controller.changed();
      throw new CollaborationError('forbidden', '你在工作台是只读成员，没有编辑权。需要修改时联系管理员');
    });

    await pushNow(workbench);

    expect(workbench.state.round).toBe(1);
    expect(workbench.state.lastResult?.message).not.toContain('上次推送没有完成');
  });
});

describe('本机副本需要修复（ADMIN-US-236）', () => {
  const mirror = (count: number, at: number) => localCopyItem({ subkind: 'mirror', cause: 'mirror-write', at, count });
  /** 需要重新载入：`current` 给出时是当前分支的版本图损坏（挂在它上面、拦它的命令），否则是导入被拒（零写入）。 */
  const reload = (current: { taskId: string; name: string } | null, at = 200) =>
    localCopyItem({
      subkind: 'reload',
      unfinished: false,
      cause: current ? 'commit_graph_corrupted' : 'precondition_mismatch',
      at,
      unpushed: 2,
      branches: ['调价'],
      current,
      branchId: current ? 'task/task-1' : null,
      commitId: null
    });
  /** 进入工作台、停在「调价」上（`entries` 条未推送的修改），↓N 读出来是 `pullable`。 */
  async function entered(
    entries: string[],
    pullable: number | null,
    overrides: Partial<SyncWorkbenchDependencies> = {}
  ) {
    const harness = setup(overrides);
    harness.workbench.controller();
    const controller = harness.controllers[0];
    controller.pendingPull.mockResolvedValue(pullable);
    await enterWithEdits(controller, entries);
    return { ...harness, controller };
  }
  /** 控制器登记一次（同控制器的失败处理与轻修复），随之派发变化。 */
  const report = (controller: FakeController, ...reports: LocalCopyReport[]) => {
    controller.localCopyReports.push(...reports);
    controller.changed();
  };

  it('控制器的登记随变化取走、写进需要处理一次：同一子类再登记时合并（产生时间不变、条数取新的）；有条目时拉取与检查更新停用，已解决的移除、拉取恢复；刷新后仍在（AC#1）', async () => {
    const backing = new Map<string, string>();
    const writes: string[] = [];
    const storage = {
      get length() {
        return backing.size;
      },
      key: (index: number) => [...backing.keys()][index] ?? null,
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        writes.push(key);
        backing.set(key, value);
      },
      removeItem: (key: string) => void backing.delete(key)
    };
    const { workbench, controller } = await entered([], 0, { storage });
    const registered = () => writes.filter(key => key.endsWith(':local-copy:mirror')).length;
    report(controller, { type: 'found', item: mirror(2, 100) });
    controller.changed();
    controller.changed();
    expect(registered()).toBe(1);
    expect(controller.localCopyReports).toEqual([]);
    expect(workbench.state.attention).toEqual([
      expect.objectContaining({ id: 'local-copy:mirror', kind: 'local-copy', subkind: 'mirror', values: { v0: 2 } })
    ]);
    expect(workbench.state.pullDisabledReason?.code).toBe('local-copy');
    expect(workbench.state.action).toBe('check');
    report(controller, { type: 'found', item: mirror(3, 500) });
    expect(registered()).toBe(2);
    expect(workbench.state.attention).toEqual([expect.objectContaining({ createdAt: 100, values: { v0: 3 } })]);
    // 刷新：同一存储上的新内核读回这一条
    const reopened = setup({ storage });
    reopened.workbench.controller();
    await enterWithEdits(reopened.controllers[0], []);
    expect(reopened.workbench.state.attention.map(item => item.id)).toEqual(['local-copy:mirror']);
    report(controller, { type: 'resolved', id: 'local-copy:mirror' });
    expect(workbench.state.attention).toEqual([]);
    expect(workbench.state.pullDisabledReason).toBeNull();
  });

  it('同步按钮的判定：拉取因本机副本停用时，有未推送的修改停在推送态（不停在用不了的拉取上）；没有时照旧，由停用原因写明', () => {
    expect(syncActionOf(2, 3, false, true)).toBe('push');
    expect(syncActionOf(null, 3, false, true)).toBe('push');
    expect(syncActionOf(2, 0, false, true)).toBe('pull');
    expect(syncActionOf(0, 0, false, true)).toBe('check');
    expect(syncActionOf(2, 3, false, false)).toBe('pull');
  });

  it('拉取因本机副本停用、推送另被只拦写命令的原因停用（没有编辑权、分支已合并）时同步按钮不让位：停在拉取或检查更新上读出「本机副本需要修复」；离线时两边同样受拦，仍停在推送态', async () => {
    expect(syncActionOf(2, 3, false, true, true)).toBe('pull');
    expect(syncActionOf(0, 3, false, true, true)).toBe('check');
    expect(syncActionOf(null, 3, false, true, true)).toBe('check');
    // 拉取没有因本机副本停用时这一项不参与判定
    expect(syncActionOf(2, 3, false, false, true)).toBe('pull');
    expect(syncActionOf(0, 3, false, false, true)).toBe('push');
    const { workbench, controller } = await entered(['a', 'b', 'c'], 2);
    await vi.waitFor(() => expect(workbench.state).toMatchObject({ pullable: 2, pushable: 3 }));
    report(controller, { type: 'found', item: reload(null) });
    expect(workbench.state.action).toBe('push');
    // 没有编辑权：推送点不了，按钮回到拉取上，读出的是本机副本的原因而不是「没有编辑权」
    controller.database!.grants = ['read'];
    controller.changed();
    expect(workbench.state.pushDisabledReason?.code).toBe('no-edit');
    expect(workbench.state.action).toBe('pull');
    expect(workbench.state.pullDisabledReason?.code).toBe('local-copy');
    // 分支已合并：「拉取后这些修改搬到一条新分支」指向的拉取正被本机副本停用，按钮同样回到拉取上
    controller.database!.grants = ['read', 'edit', 'comment'];
    controller.task = { ...controller.task!, nameSource: 'user', registered: true };
    controller.snapshot = { tasks: [], prs: [{ taskId: 'task-1', status: 'merged' }] } as never;
    controller.changed();
    expect(workbench.state.pushDisabledReason?.code).toBe('branch-closed');
    expect(workbench.state.action).toBe('pull');
    // 离线：拉取与推送同样因离线停用，推送仍是按钮该停的动作
    controller.snapshot = { tasks: [], prs: [] } as never;
    controller.online = false;
    controller.changed();
    expect(workbench.state.pushDisabledReason?.code).toBe('offline');
    expect(workbench.state.action).toBe('push');
  });

  it('导入被拒（不拦当前分支）：拉取与检查更新停用并读出原因，有未推送的修改时同步按钮停在推送态、推送照常（AC#3 前两种）', async () => {
    const { workbench, controller } = await entered(['a', 'b'], 3);
    await vi.waitFor(() => expect(workbench.state.pullable).toBe(3));
    expect(workbench.state.action).toBe('pull');
    report(controller, { type: 'found', item: reload(null) });
    expect(workbench.state.pullDisabledReason).toEqual({
      code: 'local-copy',
      reason: '本机副本需要修复',
      next: '在「我的修改」页的需要处理里修复本机副本'
    });
    expect(workbench.state.pushDisabledReason).toBeNull();
    expect(workbench.state.action).toBe('push');
    await workbench.state.pull();
    await workbench.state.check();
    expect(controller.pullMain).not.toHaveBeenCalled();
    expect(controller.refresh).not.toHaveBeenCalled();
    await pushNow(workbench);
    expect(controller.pushConfirmed).toHaveBeenCalledOnce();
  });

  it('拉取时本机拒绝导入（ADMIN-US-230 AC#7）：结果写明本机副本与云端对不上、拉取已停止、修改仍可继续编辑与推送，不写「再拉取一次」；其他失败照旧', async () => {
    const { workbench, controller } = await entered(['a'], 1);
    await vi.waitFor(() => expect(workbench.state.action).toBe('pull'));
    controller.pullMain.mockRejectedValueOnce(
      new CollaborationError('local-copy', '本机副本与云端对不上，需要重新载入', {
        subkind: 'reload',
        cause: 'precondition_mismatch'
      })
    );
    await workbench.state.pull();
    expect(workbench.state.lastResult).toMatchObject({
      kind: 'failure',
      message:
        '拉取已停止：本机副本与云端对不上，需要重新载入。修改都在此设备，仍可继续编辑与推送；在「我的修改」页的需要处理里修复本机副本'
    });
    // 误写（主干镜像被写入）不是这一句：它另有遮罩，修改不能照常推送
    controller.pullMain.mockRejectedValueOnce(
      new CollaborationError('local-copy', '本机副本与云端对不上，需要重新载入', { subkind: 'mirror' })
    );
    await workbench.state.pull();
    expect(workbench.state.lastResult?.message).toBe(
      '拉取没有完成：本机副本与云端对不上，需要重新载入。可以再拉取一次'
    );
  });

  it('拉取的内容里有两条记录在唯一字段上重复：写明是哪种记录的哪个字段、修改还在与下一步，不说可以再拉取一次（ADMIN-US-232）', async () => {
    const { workbench, controller } = await entered(['a'], 1);
    await vi.waitFor(() => expect(workbench.state.action).toBe('pull'));
    controller.pullMain.mockRejectedValueOnce(
      new AiaoRxUniqueViolationError('assets', 'Asset', 'name', new Error('duplicate key value'))
    );
    await workbench.state.pull();
    const message = workbench.state.lastResult?.message;
    expect(message).toMatch(/^拉取没有完成：有两条「.+」的「.+」重复，没有写进此设备，再试一次也没有用/);
    expect(message).toMatch(/此设备上的修改都还在$/);
    expect(message).not.toContain('duplicate key');
  });

  it('版本图损坏的就是当前分支：推送也停用并读出同一条原因，点了不推送；之后一次不拦分支的登记合并进来仍拦；切到别的分支推送不受它拦（AC#3 第三种）', async () => {
    const { workbench, controller } = await entered(['a'], 0);
    report(controller, { type: 'found', item: reload({ taskId: 'task-1', name: '调价' }) });
    expect(workbench.state.pullDisabledReason?.code).toBe('local-copy');
    expect(workbench.state.pushDisabledReason).toEqual({
      code: 'local-copy',
      reason: '本机副本需要修复',
      next: '在「我的修改」页的需要处理里修复本机副本'
    });
    expect(workbench.state.action).toBe('push');
    await pushNow(workbench);
    expect(controller.pushConfirmed).not.toHaveBeenCalled();
    report(controller, { type: 'found', item: reload(null, 300) });
    expect(workbench.state.attention).toEqual([expect.objectContaining({ branchId: 'task-1', blocks: true })]);
    expect(workbench.state.pushDisabledReason?.code).toBe('local-copy');
    await controller.switchBranch('task-2');
    expect(workbench.state.pushDisabledReason?.code).not.toBe('local-copy');
    expect(workbench.state.pullDisabledReason?.code).toBe('local-copy');
  });

  it('条目上的「搬到新分支」：名称取确认框里的交给控制器；搬完条目随控制器的已解决登记消失、拉取恢复，结果写明搬了几项与新分支；离线照样可做；名称为空或控制器拒绝时条目留着', async () => {
    const { workbench, controller } = await entered([], 0);
    report(controller, { type: 'found', item: mirror(2, 100) });
    const item = workbench.state.attention[0];
    expect(await workbench.attend(item, 'move-mirror', { name: '  ' })).toEqual({
      kind: 'failure',
      message: '没有完成：名称不能为空'
    });
    controller.moveMirror.mockRejectedValueOnce(
      new CollaborationError('stale', '其他页面已改动这条分支，请保留输入后重新打开')
    );
    expect(await workbench.attend(item, 'move-mirror', { name: '找回' })).toEqual({
      kind: 'failure',
      message: '没有完成：其他页面已改动这条分支，请保留输入后重新打开'
    });
    expect(workbench.state.attention.map(value => value.id)).toEqual(['local-copy:mirror']);
    controller.online = false;
    controller.changed();
    expect(workbench.localCopyBlocked(item, 'move-mirror')).toBeNull();
    const moved = await workbench.attend(item, 'move-mirror', { name: '找回 2026/12/3 10:00' });
    expect(controller.moveMirror).toHaveBeenLastCalledWith('找回 2026/12/3 10:00');
    expect(moved).toEqual({ kind: 'success', message: '已把 2 项修改搬到分支「找回 2026/12/3 10:00」' });
    expect(workbench.state.attention).toEqual([]);
    expect(workbench.state.pullDisabledReason?.code).toBe('offline');
    controller.online = true;
    controller.changed();
    expect(workbench.state.pullDisabledReason).toBeNull();
  });

  it('条目上的「搬到新分支」被拒、主干镜像上已没有要搬的修改（上次中断的搬动在进入时已续做完）：条目过时，撤下、拉取恢复；结果仍写明没有完成', async () => {
    const { workbench, controller } = await entered([], 0);
    report(controller, { type: 'found', item: mirror(2, 100) });
    expect(workbench.state.pullDisabledReason?.code).toBe('local-copy');
    controller.moveMirror.mockRejectedValueOnce(new CollaborationError('stale', '主干镜像上已没有要搬的修改'));
    expect(await workbench.attend(workbench.state.attention[0], 'move-mirror', { name: '找回' })).toEqual({
      kind: 'failure',
      message: '没有完成：主干镜像上已没有要搬的修改'
    });
    expect(workbench.state.attention).toEqual([]);
    expect(workbench.state.pullDisabledReason).toBeNull();
  });

  it('条目上动作的停用原因：搬到新分支按控制器的判定（此浏览器不能保存修复进度、没有编辑权）；重新载入与继续修复按控制器的 reloadBlocked；被拦下的动作交给内核也不执行；其他类型的条目不经这里', async () => {
    const { workbench, controller } = await entered([], 0);
    report(controller, { type: 'found', item: mirror(2, 100) }, { type: 'found', item: reload(null) });
    const [moving, reloading] = workbench.state.attention;
    expect(workbench.localCopyBlocked(moving, 'move-mirror')).toBeNull();
    controller.mirrorMoveBlocked = '此浏览器不能保存修复进度，无法修复本机副本';
    expect(workbench.localCopyBlocked(moving, 'move-mirror')).toBe('此浏览器不能保存修复进度，无法修复本机副本');
    controller.mirrorMoveBlocked = '没有编辑权，修改放不回分支：重新载入本机副本时可以先导出再放弃';
    expect(await workbench.attend(moving, 'move-mirror', { name: '找回' })).toEqual({
      kind: 'failure',
      message: '没有完成：没有编辑权，修改放不回分支：重新载入本机副本时可以先导出再放弃'
    });
    expect(controller.moveMirror).not.toHaveBeenCalled();
    for (const action of ['reload', 'resume']) expect(workbench.localCopyBlocked(reloading, action), action).toBeNull();
    controller.reloadBlocked = '此页面不能移除工作台副本，无法重新载入本机副本';
    for (const action of ['reload', 'resume']) {
      expect(workbench.localCopyBlocked(reloading, action), action).toBe(
        '此页面不能移除工作台副本，无法重新载入本机副本'
      );
      expect(await workbench.attend(reloading, action), action).toEqual({
        kind: 'failure',
        message: '没有完成：此页面不能移除工作台副本，无法重新载入本机副本'
      });
    }
    expect(workbench.state.attention.map(item => item.id)).toEqual(['local-copy:mirror', 'local-copy:reload']);
    const diverged = { ...moving, id: 'diverged:task-1', kind: 'diverged' as const };
    expect(workbench.localCopyBlocked(diverged, 'fork')).toBeNull();
  });
});

describe('主动作与送审（ADMIN-US-262 步骤二）', () => {
  it('快照的 mainAction：需要审核时送审、推送并送审，无需审核时请求合并、推送并请求合并；有审核中的变更请求时查看它；主干位置与已合并的分支没有主动作', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, []);
    expect(workbench.state.mainAction).toEqual({ action: 'submit', prId: null, disabledReason: null });
    await onPushedBranch(controller, ['a']);
    await vi.waitFor(() => expect(workbench.state.mainAction?.action).toBe('push-and-submit'));
    await onPushedBranch(controller, [], { protection: 'none' });
    await vi.waitFor(() => expect(workbench.state.mainAction?.action).toBe('request-merge'));
    await onPushedBranch(controller, ['a'], { protection: 'none' });
    await vi.waitFor(() => expect(workbench.state.mainAction?.action).toBe('push-and-request-merge'));
    await onPushedBranch(controller, ['a'], { prs: [{ id: 'cr-1', taskId: 'task-1', status: 'review' }] });
    await vi.waitFor(() =>
      expect(workbench.state.mainAction).toEqual({ action: 'view-change-request', prId: 'cr-1', disabledReason: null })
    );
    await onPushedBranch(controller, [], { prs: [{ id: 'cr-1', taskId: 'task-1', status: 'merged' }] });
    expect(workbench.state.mainAction).toBeNull();
    controller.task = { ...controller.task!, nameSource: 'unnamed' };
    controller.changed();
    expect(workbench.state.mainAction).toBeNull();
  });

  it('没有编辑权（审核者、只读成员）或授权还没取到时没有主动作；有编辑权时出现（AC#7 的第五种）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, []);
    const without: (Permission[] | null)[] = [['read', 'comment', 'review'], ['read'], null];
    for (const grants of without) {
      controller.database!.grants = grants;
      controller.changed();
      expect(workbench.state.mainAction).toBeNull();
    }
    controller.database!.grants = ['read', 'edit'];
    controller.changed();
    expect(workbench.state.mainAction).toEqual({ action: 'submit', prId: null, disabledReason: null });
  });

  it('送审的响应丢失、实时已送来审核中的那一条（AC#2）：确认之前主动作（查看变更请求）与推送都不停用（D-29）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, [], { prs: [{ id: 'cr-1', taskId: 'task-1', status: 'review' }] });
    controller.requests = [request('op-submit', 'submit', 'task-1')];
    controller.changed();
    expect(workbench.state.mainAction).toEqual({ action: 'view-change-request', prId: 'cr-1', disabledReason: null });
    expect(workbench.state.pushDisabledReason?.code).not.toBe('pending-request');
    controller.requests = [];
    controller.changed();
    expect(workbench.state.mainAction).toEqual({ action: 'view-change-request', prId: 'cr-1', disabledReason: null });
  });

  it('主动作的停用原因沿用停用原因表：离线时停用而查看变更请求照常；这条分支有结果待确认的请求时不停用（D-29）；没有已推送的版本也没有修改时写明没有可送审的修改（AC#7）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, [], { pushed: false });
    expect(workbench.state.mainAction).toMatchObject({
      action: 'submit',
      disabledReason: { code: 'nothing-to-submit', reason: '没有可送审的修改', next: '保存修改后可送审' }
    });
    await onPushedBranch(controller, ['a']);
    controller.online = false;
    controller.changed();
    await vi.waitFor(() =>
      expect(workbench.state.mainAction).toMatchObject({
        action: 'push-and-submit',
        disabledReason: { code: 'offline' }
      })
    );
    await onPushedBranch(controller, [], { prs: [{ id: 'cr-1', taskId: 'task-1', status: 'review' }] });
    controller.online = false;
    controller.changed();
    expect(workbench.state.mainAction).toEqual({ action: 'view-change-request', prId: 'cr-1', disabledReason: null });
    await onPushedBranch(controller, []);
    controller.online = true;
    controller.requests = [request('op-submit', 'submit', 'task-1')];
    controller.changed();
    expect(workbench.state.mainAction?.disabledReason).toBeNull();
    // 送审结果待确认时，这条分支的推送同样不停用（AC#2 的响应丢失，D-29：发出之前先核对）
    expect(workbench.state.pushDisabledReason?.code).not.toBe('pending-request');
  });

  it('送审（AC#1）：对话框预填分支名并写明已推送的版本数与云端版本；确认后发 submit（expectedSource 是云端分支头），提示写明进入审核中；不计同步轮次', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, []);
    const outcome = await workbench.submit();
    expect(confirmSubmit).toHaveBeenCalledOnce();
    expect(confirmSubmit.mock.calls[0][0]).toMatchObject({
      mode: 'submit',
      branchName: '调价',
      title: '调价',
      description: '',
      versions: 2,
      head: 'remote-head',
      rows: [],
      unpushed: 0,
      notice: null
    });
    expect(controller.run).toHaveBeenCalledOnce();
    const command = controller.run.mock.calls[0][0];
    expect(command).toMatchObject({
      type: 'submit',
      taskId: 'task-1',
      title: '调价',
      description: '按季度调整',
      expectedSource: 'remote-head'
    });
    expect(outcome).toEqual({ kind: 'submitted', prId: command['id'], conflictCount: 0, checkCount: 0 });
    expect(controller.notify).toHaveBeenCalledWith('已送审，变更请求进入审核中', 'success', 'toast');
    expect(workbench.state.round).toBe(0);
    expect(controller.commitConfirmed).not.toHaveBeenCalled();
  });

  it('推送并送审时对话框开着，另一个标签页的新应用打开了同一份副本：推送与送审都做完才以只读重开，不会把已送达的推送报成没确认（ADMIN-US-292 AC#8）', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a']);
    await vi.waitFor(() => expect(workbench.state.mainAction?.action).toBe('push-and-submit'));
    confirmSubmit.mockImplementationOnce(async () => {
      controller.superseded = true;
      controller.changed();
      return { title: '调价', description: '' };
    });
    controller.uploadVersions.mockImplementationOnce(async () => controller.changed());
    await expect(workbench.submit()).resolves.toMatchObject({ kind: 'submitted' });
    expect(controller.run).toHaveBeenCalledOnce();
    expect(controller.reopenSpace).toHaveBeenCalledOnce();
    expect(controller.run.mock.invocationCallOrder[0]).toBeLessThan(controller.reopenSpace.mock.invocationCallOrder[0]);
  });

  it('握着副本的事还没结束就换了账号：不算到下一个账号头上，它的副本照常转为只读；迟到的结束也不多减（ADMIN-US-292 AC#8）', async () => {
    const { workbench, controllers, session } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a']);
    let answer: () => void = () => undefined;
    workbench.registerPushDialog(() => new Promise(resolve => (answer = () => resolve(null))));
    const pushing = workbench.state.push();
    await vi.waitFor(() => expect(workbench.state.mainAction).not.toBeNull());
    session.switchTo('u2');
    workbench.controller();
    const next = controllers[1];
    await onPushedBranch(next, ['b']);
    next.superseded = true;
    next.changed();
    expect(next.reopenSpace).toHaveBeenCalledOnce();
    next.superseded = false;
    answer();
    await pushing;
    // 之后的推送照样握得住：迟到的结束没有把计数减成负数
    workbench.registerPushDialog(() => new Promise(resolve => (answer = () => resolve(null))));
    const again = workbench.state.push();
    await vi.waitFor(() => expect(workbench.state.mainAction).not.toBeNull());
    next.superseded = true;
    next.changed();
    expect(next.reopenSpace).toHaveBeenCalledOnce();
    answer();
    await again;
    expect(next.reopenSpace).toHaveBeenCalledTimes(2);
  });

  it('推送弹窗开着、或直接推送的途中，副本由更新的应用打开过：这一步结束才重开；取消也一样（ADMIN-US-292 AC#8）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a']);
    let answer: () => void = () => undefined;
    workbench.registerPushDialog(() => new Promise(resolve => (answer = () => resolve(null))));
    const pushing = workbench.state.push();
    await vi.waitFor(() => expect(workbench.state.mainAction).not.toBeNull());
    controller.superseded = true;
    controller.changed();
    expect(controller.reopenSpace).not.toHaveBeenCalled();
    answer();
    await pushing;
    expect(controller.reopenSpace).toHaveBeenCalledOnce();
  });

  it('送审时对话框打开期间团队页里这条分支的头变了（别处推送了）：发出的 expectedSource 仍是对话框写明的版本，交给服务端按 stale 拒绝（RV-01a238dd36927ab68efaeef2740a6f3b）', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, []);
    confirmSubmit.mockImplementationOnce(async () => {
      controller.snapshot = { ...controller.snapshot!, tasks: [{ id: 'task-1', head: 'other-tab-head' }] };
      controller.changed();
      return { title: '调价', description: '' };
    });
    await workbench.submit();
    expect(confirmSubmit.mock.calls[0][0].head).toBe('remote-head');
    expect(controller.run.mock.calls[0][0]).toMatchObject({ type: 'submit', expectedSource: 'remote-head' });
  });

  it('推送并送审：送审的 expectedSource 是这一轮推送确认的分支头，推送之后团队页又被别处的推送改了也不换（RV-01a238dd36927ab68efaeef2740a6f3b）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a', 'b', 'c']);
    await vi.waitFor(() => expect(workbench.state.mainAction?.action).toBe('push-and-submit'));
    controller.uploadVersions.mockImplementationOnce(async () => {
      controller.task = { ...controller.task!, remoteHead: 'pushed-head', unpushed: 0 };
      controller.snapshot = { ...controller.snapshot!, tasks: [{ id: 'task-1', head: 'other-tab-head' }] };
    });
    await workbench.submit();
    expect(workbench.state.lastResult).toMatchObject({ command: 'push', kind: 'success', branchHead: 'pushed-head' });
    expect(controller.run.mock.calls[0][0]).toMatchObject({ type: 'submit', expectedSource: 'pushed-head' });
  });

  it('请求合并成功时只发一次短提示，不在页头留下审核中状态', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, [], { protection: 'none' });
    expect(await workbench.submit()).toMatchObject({ kind: 'submitted' });
    expect(controller.notify).toHaveBeenCalledExactlyOnceWith('已请求合并，变更请求进入审核中', 'success', 'toast');
  });

  it('有冲突或检查不通过照样送审成功：提示写明合并预览里的冲突数与检查数（AC#3）；无需审核时说法是请求合并（AC#4）', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, [], { protection: 'none' });
    controller.run.mockImplementationOnce(async command => ({ prId: command['id'], conflictCount: 1, checkCount: 2 }));
    const outcome = await workbench.submit();
    expect(confirmSubmit.mock.calls[0][0].mode).toBe('request-merge');
    expect(outcome).toMatchObject({ kind: 'submitted', conflictCount: 1, checkCount: 2 });
    expect(controller.notify).toHaveBeenCalledWith(
      '已请求合并，变更请求进入审核中。合并预览有 1 处冲突、2 项检查不通过：可以先讨论，处理完才能批准与合并',
      'warning',
      'toast'
    );
  });

  it('升级前未送审的那一条（AC#8）：对话框预填原来的标题与说明，确认后带它的标识原地送审，不新建', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, [], {
      prs: [{ id: 'legacy', taskId: 'task-1', status: 'draft', title: '旧标题', description: '旧说明' }]
    });
    expect(workbench.state.mainAction).toEqual({ action: 'submit', prId: 'legacy', disabledReason: null });
    confirmSubmit.mockImplementationOnce(async input => ({ title: input.title, description: input.description }));
    const outcome = await workbench.submit();
    expect(confirmSubmit.mock.calls[0][0]).toMatchObject({ title: '旧标题', description: '旧说明' });
    expect(controller.run.mock.calls[0][0]).toMatchObject({ type: 'submit', id: 'legacy', title: '旧标题' });
    expect(outcome).toMatchObject({ kind: 'submitted', prId: 'legacy' });
  });

  it('推送并送审（AC#2）：对话框先列出将推送的记录，一次确认后先推送（计一轮）再送审，送审的是推送之后的云端分支头', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a', 'b', 'c']);
    await vi.waitFor(() => expect(workbench.state.mainAction?.action).toBe('push-and-submit'));
    controller.uploadVersions.mockImplementationOnce(async () => {
      controller.task = { ...controller.task!, remoteHead: 'pushed-head', unpushed: 0 };
      controller.snapshot = { ...controller.snapshot!, tasks: [{ id: 'task-1', head: 'pushed-head' }] };
    });
    const outcome = await workbench.submit();
    expect(confirmSubmit.mock.calls[0][0].rows.map(row => row.recordId)).toEqual(['a', 'b', 'c']);
    expect(controller.commitConfirmed).toHaveBeenCalledOnce();
    expect(controller.run.mock.calls[0][0]).toMatchObject({ type: 'submit', expectedSource: 'pushed-head' });
    expect(outcome).toMatchObject({ kind: 'submitted' });
    expect(workbench.state.round).toBe(1);
    expect(workbench.state.lastResult).toMatchObject({ command: 'push', kind: 'success', branchHead: 'pushed-head' });
  });

  it('推送完成、送审发出之前断网（AC#2）：推送保留并计一轮，提示写明送审没有完成；主动作变为送审、离线停用，联网后再点不重复推送', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a', 'b', 'c']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(3));
    controller.uploadVersions.mockImplementationOnce(async () => {
      controller.task = { ...controller.task!, remoteHead: 'pushed-head', unpushed: 0 };
      controller.snapshot = { ...controller.snapshot!, tasks: [{ id: 'task-1', head: 'pushed-head' }] };
      controller.database!.branches.get('main')!.entries.length = 0;
      controller.online = false;
    });
    controller.run.mockRejectedValueOnce(new CollaborationError('offline', '当前离线：联网后再试，离线时不会发出请求'));
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(workbench.state.lastResult).toMatchObject({ round: 1, command: 'push', kind: 'success' });
    expect(controller.notify).toHaveBeenCalledWith(expect.stringContaining('送审没有完成'), 'error');
    await vi.waitFor(() =>
      expect(workbench.state.mainAction).toMatchObject({ action: 'submit', disabledReason: { code: 'offline' } })
    );
    controller.online = true;
    controller.changed();
    expect(workbench.state.mainAction).toMatchObject({ action: 'submit', disabledReason: null });
    await workbench.submit();
    expect(controller.commitConfirmed).toHaveBeenCalledOnce();
    expect(controller.uploadVersions).toHaveBeenCalledOnce();
    expect(controller.run).toHaveBeenCalledTimes(2);
  });

  it('收到 stale：重读之后再开对话框并写明分支有了新的版本，再确认才发送，这次带上云端最新的分支头', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, []);
    controller.run.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    controller.refresh.mockImplementationOnce(async () => {
      controller.snapshot = { ...controller.snapshot!, tasks: [{ id: 'task-1', head: 'newer-head' }] };
    });
    const outcome = await workbench.submit();
    expect(confirmSubmit).toHaveBeenCalledTimes(2);
    expect(confirmSubmit.mock.calls[1][0]).toMatchObject({ head: 'newer-head' });
    expect(confirmSubmit.mock.calls[1][0].notice).toContain('新的版本');
    expect(controller.run.mock.calls.map(([command]) => command['expectedSource'])).toEqual([
      'remote-head',
      'newer-head'
    ]);
    expect(outcome).toMatchObject({ kind: 'submitted' });
  });

  it('收到 exists（另一个标签页已经送审）：重读之后交回已有的那一条，界面直接打开它，不新建', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, []);
    controller.run.mockRejectedValueOnce(new CollaborationError('exists', '分支已有打开的变更请求'));
    controller.refresh.mockImplementationOnce(async () => {
      controller.snapshot = { ...controller.snapshot!, prs: [{ id: 'live', taskId: 'task-1', status: 'review' }] };
    });
    expect(await workbench.submit()).toEqual({ kind: 'exists', prId: 'live' });
    expect(controller.run).toHaveBeenCalledOnce();
    expect(controller.notify).toHaveBeenCalledWith('这条分支已有审核中的变更请求，已为你打开它', 'info');
  });

  it('取消对话框：不推送、不发送；停用时与查看变更请求不打开对话框', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a']);
    await vi.waitFor(() => expect(workbench.state.mainAction?.action).toBe('push-and-submit'));
    confirmSubmit.mockResolvedValueOnce(null);
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.commitConfirmed).not.toHaveBeenCalled();
    expect(controller.run).not.toHaveBeenCalled();
    controller.online = false;
    controller.changed();
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    await onPushedBranch(controller, [], { prs: [{ id: 'cr-1', taskId: 'task-1', status: 'review' }] });
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(confirmSubmit).toHaveBeenCalledOnce();
  });

  it('送审的响应丢失（AC#2）：不显示已送审，提示写明结果未确认、去需要处理里确认；控制器已记下待确认记录', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, []);
    controller.run.mockImplementationOnce(async (_command, operationId) => {
      controller.requests = [request(String(operationId), 'submit', 'task-1')];
      throw new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试');
    });
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenCalledWith(expect.stringContaining('送审结果未确认'), 'error');
    expect(workbench.state.mainAction?.disabledReason).toBeNull();
    expect(workbench.state.attention.map(item => item.kind)).toContain('uncertain');
  });

  it('送审已被接受、之后的重读失败（两个标签页同时打开时出现过）：控制器记下了这次的待确认记录，抛出的是未预期的错误；提示写明结果未确认，不说送审没有完成', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, []);
    controller.run.mockImplementationOnce(async (_command, operationId) => {
      controller.requests = [request(String(operationId), 'submit', 'task-1')];
      throw new Error('database is locked');
    });
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenCalledWith(expect.stringContaining('送审结果未确认'), 'error');
    expect(controller.notify).not.toHaveBeenCalledWith(expect.stringContaining('送审没有完成'), 'error');
    expect(workbench.state.mainAction?.disabledReason).toBeNull();
  });

  it('送审被明确拒绝、控制器没有留下待确认记录：提示写明送审没有完成，已推送的版本留在分支上', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, []);
    controller.run.mockRejectedValueOnce(new CollaborationError('invalid', '标题不能为空'));
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenCalledWith(expect.stringContaining('送审没有完成'), 'error');
    expect(workbench.state.mainAction?.disabledReason).toBeNull();
  });
});

/**
 * 合并到主干用到的版本导出（ADMIN-US-262 步骤四）：分支起点之后的版本，父先于子；第一个版本改了 `a`，第二个改了 `b` 与 `a`，
 * 之后的版本不带修改。照平台只交回所给版本之后的；所给的不在里面（分支起点）时整段都交回。
 */
function exportBranch(controller: FakeController, heads: string[] = ['v1', 'remote-head']) {
  const units = [[unit('a')], [unit('b'), unit('a')]];
  const chain = heads.map((commitId, index) => ({ commitId, units: units[index] ?? [] }));
  const exportCommits = vi.fn(async (options: { readonly afterCommitId?: string }) => ({
    branchId: 'main',
    headCommitId: heads.at(-1)!,
    commits: chain.slice(chain.findIndex(commit => commit.commitId === options.afterCommitId) + 1)
  }));
  Object.assign(controller.database!.tree, { exportCommits });
  return exportCommits;
}

/** 停在无需审核档的已推送分支「调价」上（同 {@link onPushedBranch}），调用者是合并者（编辑与合并）。 */
async function asMerger(
  controller: FakeController,
  entries: string[] = [],
  options: Parameters<typeof onPushedBranch>[2] = {}
) {
  await onPushedBranch(controller, entries, { protection: 'none', ...options });
  controller.database!.grants = ['read', 'edit', 'merge'];
  controller.changed();
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('合并到主干（ADMIN-US-262 步骤四）', () => {
  it('判定（AC#10）：无需审核、有合并权的分支所有者，主动作是合并到主干；有未推送的修改时保留、停用并写明先推送；没有已推送的版本时写明没有可合并的修改；需要审核、有进行中的变更请求或没有合并权时照旧', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    expect(workbench.state.mainAction).toEqual({ action: 'merge-to-main', prId: null, disabledReason: null });
    await asMerger(controller, ['a']);
    await vi.waitFor(() =>
      expect(workbench.state.mainAction).toMatchObject({
        action: 'merge-to-main',
        disabledReason: { code: 'push-first', reason: '还有未推送的修改', next: '先推送，再合并到主干' }
      })
    );
    await asMerger(controller, [], { pushed: false });
    await vi.waitFor(() =>
      expect(workbench.state.mainAction).toMatchObject({
        action: 'merge-to-main',
        disabledReason: { code: 'nothing-to-merge', reason: '这条分支还没有可合并的修改' }
      })
    );
    await asMerger(controller, [], { protection: 'review' });
    expect(workbench.state.mainAction).toEqual({ action: 'submit', prId: null, disabledReason: null });
    await asMerger(controller, [], { prs: [{ id: 'cr-1', taskId: 'task-1', status: 'review' }] });
    expect(workbench.state.mainAction).toEqual({ action: 'view-change-request', prId: 'cr-1', disabledReason: null });
    await onPushedBranch(controller, [], { protection: 'none' });
    expect(workbench.state.mainAction).toEqual({ action: 'request-merge', prId: null, disabledReason: null });
  });

  it('推送成功的结果提示：无需审核且有合并权时下一步是合并到主干（AC#10）', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller, ['a']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    await pushNow(workbench);
    expect(workbench.state.lastResult?.message).toBe('已推送 1 项到分支「调价」，主干未变。下一步：合并到主干');
  });

  it('合并到主干（AC#10）：对话框是合并模式，列出分支起点之后、截至云端分支头的版本里将进入主干的记录；确认后带幂等键发 merge_branch（expectedSource 是云端分支头），提示写明已合并到主干、拉取之后在本机看到；不导航、不计同步轮次', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    const exported = exportBranch(controller);
    controller.run.mockImplementationOnce(async () => ({ prId: 'cr-9', head: 'main-2' }));
    const outcome = await workbench.submit();
    expect(exported).toHaveBeenCalledWith({ afterCommitId: 'base-1' });
    expect(confirmSubmit).toHaveBeenCalledOnce();
    const input = confirmSubmit.mock.calls[0][0];
    expect(input).toMatchObject({
      mode: 'merge-to-main',
      branchName: '调价',
      title: '调价',
      description: '',
      versions: 2,
      head: 'remote-head',
      unpushed: 0,
      notice: null
    });
    expect(input.rows.map(row => row.recordId)).toEqual(['a', 'b']);
    expect(controller.run).toHaveBeenCalledOnce();
    expect(controller.run).toHaveBeenCalledWith(
      {
        type: 'merge_branch',
        taskId: 'task-1',
        title: '调价',
        description: '按季度调整',
        expectedSource: 'remote-head'
      },
      expect.any(String)
    );
    expect(outcome).toEqual({ kind: 'merged', prId: 'cr-9' });
    expect(controller.notify).toHaveBeenCalledWith(
      '已将分支「调价」合并到主干。拉取之后在本机主干看到这个版本',
      'success'
    );
    expect(workbench.state.round).toBe(0);
    expect(controller.commitConfirmed).not.toHaveBeenCalled();
  });

  it('一键合并之后本机已落地到这次合并（ADMIN-US-235 AC#10）：结果提示交给落地提示，不再写「拉取之后看到」', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller);
    controller.run.mockImplementationOnce(async () => {
      (controller as unknown as { landing: unknown }).landing = { head: 'main-2', summary: pulled(1) };
      return { prId: 'cr-9', head: 'main-2' };
    });
    expect(await workbench.submit()).toEqual({ kind: 'merged', prId: 'cr-9' });
    expect(controller.notify).not.toHaveBeenCalledWith(expect.stringContaining('合并到主干'), 'success');
    expect(workbench.state.landing).toMatchObject({ mainHead: 'main-2' });
  });

  it('云端分支头不在此设备上（别的设备推送过新的版本）：不打开对话框、不发送，提示先拉取', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller);
    controller.snapshot = { ...controller.snapshot!, tasks: [{ id: 'task-1', head: 'newer-head' }] };
    controller.changed();
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(confirmSubmit).not.toHaveBeenCalled();
    expect(controller.run).not.toHaveBeenCalled();
    expect(controller.notify).toHaveBeenCalledWith('分支在云端有此设备还没有的版本：先拉取，再合并到主干', 'warning');
  });

  it('同字段冲突与检查不通过整笔被拒（AC#11）：提示用记录显示名与字段标签写明在哪，并指向更新分支；不重读，主动作不变', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller);
    controller.run.mockRejectedValueOnce(
      new CollaborationError('conflict', '与主干有同字段冲突：先更新分支，再合并到主干', {
        conflictCount: 4,
        conflicts: [
          { recordId: 'c', field: 'description', entity: 'AssetCategory', title: '电脑' },
          { recordId: 'd', field: null, entity: 'AssetCategory', title: null },
          { recordId: 'e', field: 'name', entity: 'AssetCategory', title: '耗材' },
          { recordId: 'f', field: 'name', entity: 'AssetCategory', title: '家具' }
        ]
      })
    );
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenCalledWith(
      '合并到主干没有完成：与主干有 4 处同字段冲突（电脑 · description、d · 整条记录、耗材 · name 等）。先更新分支，再合并到主干',
      'error'
    );
    controller.run.mockRejectedValueOnce(
      new CollaborationError('checks', '合并之后有检查不通过：修改后再推送，或先更新分支', {
        checkCount: 1,
        checks: [{ recordId: 't', field: 'name', message: '名称不能重复', entity: 'AssetCategory', title: '电脑' }]
      })
    );
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenCalledWith(
      '合并到主干没有完成：合并之后有 1 项检查不通过（电脑 · name：名称不能重复）。修改后再推送，或先更新分支',
      'error'
    );
    // 使用方注入的检查（ADMIN-US-291）：条数是全部的；读不到的记录只有标识，整条记录的检查不写内部的写法
    controller.run.mockRejectedValueOnce(
      new CollaborationError('checks', '合并之后有检查不通过：修改后再推送，或先更新分支', {
        checkCount: 30,
        checks: [
          { recordId: 't', field: '$record', message: '缺少封面', entity: 'AssetCategory', title: '电脑' },
          { recordId: 'gone', field: '$record', message: '缺少封面', entity: null, title: null },
          { recordId: 'gone', field: 'cover', message: '缺少封面', entity: null, title: null },
          { recordId: 'u', field: 'cover', message: '缺少封面', entity: null, title: null }
        ]
      })
    );
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenLastCalledWith(
      '合并到主干没有完成：合并之后有 30 项检查不通过（电脑 · 整条记录：缺少封面、gone · 整条记录：缺少封面、gone · cover：缺少封面 等）。修改后再推送，或先更新分支',
      'error'
    );
    expect(confirmSubmit).toHaveBeenCalledTimes(3);
    expect(controller.refresh).not.toHaveBeenCalled();
    expect(controller.failure).not.toHaveBeenCalled();
    expect(workbench.state.mainAction).toEqual({ action: 'merge-to-main', prId: null, disabledReason: null });
  });

  it('退回修改与必须处理的讨论按分支拦下（ADMIN-US-262 步骤五，AC#13）：提示按变更请求写明拦在哪一条（标题）的哪几项上；不重读，主动作不预先停用、照旧是合并到主干', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller);
    const a = { prId: 'cr-a', title: '调价 A', taskId: 'task-1', branch: '调价' };
    const c = { prId: 'cr-c', title: '调价 C', taskId: 'task-1', branch: '调价' };
    controller.run.mockRejectedValueOnce(
      new CollaborationError('review', '存在未解除的退回修改', {
        reviews: [{ ...a, reviewerId: 'yi' }],
        threads: [{ ...a, threadId: 't-a' }]
      })
    );
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenLastCalledWith(
      '合并到主干没有完成：拦在变更请求「调价 A」的退回修改与必须处理的讨论上。处理之后再合并',
      'error'
    );
    controller.run.mockRejectedValueOnce(
      new CollaborationError('review', '存在未解除的退回修改', {
        reviews: [
          { ...a, reviewerId: 'yi' },
          { ...a, reviewerId: 'geng' }
        ],
        threads: [{ ...c, threadId: 't-c' }]
      })
    );
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenLastCalledWith(
      '合并到主干没有完成：拦在变更请求「调价 A」的退回修改、变更请求「调价 C」的必须处理的讨论上。处理之后再合并',
      'error'
    );
    controller.run.mockRejectedValueOnce(
      new CollaborationError('thread', '必须处理的讨论尚未解决', { reviews: [], threads: [{ ...a, threadId: 't-a' }] })
    );
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenLastCalledWith(
      '合并到主干没有完成：拦在变更请求「调价 A」的必须处理的讨论上。处理之后再合并',
      'error'
    );
    expect(controller.refresh).not.toHaveBeenCalled();
    expect(controller.failure).not.toHaveBeenCalled();
    expect(workbench.state.mainAction).toEqual({ action: 'merge-to-main', prId: null, disabledReason: null });
  });

  it('另存出的分支被来源分支上的拦截项拦下（ADMIN-US-262 AC#14）：拦截项在另一条分支上时提示连分支名一起写明；同一条分支上的照旧只写变更请求', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller);
    const a = { prId: 'cr-a', title: '调价 A', taskId: 'origin', branch: '调价' };
    const c = { prId: 'cr-c', title: '调价二 C', taskId: 'task-1', branch: '调价二' };
    controller.run.mockRejectedValueOnce(
      new CollaborationError('review', '存在未解除的退回修改', {
        reviews: [{ ...a, reviewerId: 'yi' }],
        threads: [{ ...a, threadId: 't-a' }]
      })
    );
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenLastCalledWith(
      '合并到主干没有完成：拦在分支「调价」的变更请求「调价 A」的退回修改与必须处理的讨论上。处理之后再合并',
      'error'
    );
    controller.run.mockRejectedValueOnce(
      new CollaborationError('review', '存在未解除的退回修改', {
        reviews: [
          { ...c, reviewerId: 'geng' },
          { ...a, reviewerId: 'yi' }
        ],
        threads: []
      })
    );
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenLastCalledWith(
      '合并到主干没有完成：拦在变更请求「调价二 C」的退回修改、分支「调价」的变更请求「调价 A」的退回修改上。处理之后再合并',
      'error'
    );
    controller.run.mockRejectedValueOnce(
      new CollaborationError('thread', '必须处理的讨论尚未解决', { reviews: [], threads: [{ ...a, threadId: 't-a' }] })
    );
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenLastCalledWith(
      '合并到主干没有完成：拦在分支「调价」的变更请求「调价 A」的必须处理的讨论上。处理之后再合并',
      'error'
    );
  });

  it('打开对话框之后改档或改角色再确认（AC#11）：被服务端拒绝后先重读，提示写明原因；主动作随判定表变为送审或请求合并；无权不交给控制器的统一失败处理', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller);
    controller.run.mockRejectedValueOnce(new CollaborationError('state', '主干保护需要审核，请先送审'));
    controller.refresh.mockImplementationOnce(async () => {
      controller.snapshot = { ...controller.snapshot!, policy: { version: 2, stages: stagesFor('review') } };
    });
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.refresh).toHaveBeenCalledWith(true);
    expect(controller.notify).toHaveBeenCalledWith('合并到主干没有完成：主干保护需要审核，请先送审', 'error');
    expect(workbench.state.mainAction).toEqual({ action: 'submit', prId: null, disabledReason: null });
    await asMerger(controller);
    exportBranch(controller);
    controller.run.mockRejectedValueOnce(
      new CollaborationError('forbidden', '没有合并权，不能直接合并到主干：请求合并，由有合并权的成员合并')
    );
    controller.refresh.mockImplementationOnce(async () => {
      controller.database!.grants = ['read', 'edit'];
    });
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.failure).not.toHaveBeenCalled();
    expect(controller.notify).toHaveBeenCalledWith(
      '合并到主干没有完成：没有合并权，不能直接合并到主干：请求合并，由有合并权的成员合并',
      'error'
    );
    expect(workbench.state.mainAction).toEqual({ action: 'request-merge', prId: null, disabledReason: null });
  });

  it('重读本身被拒（已无权进入工作台）：交给控制器的统一失败处理', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller);
    controller.run.mockRejectedValueOnce(
      new CollaborationError('forbidden', '没有合并权，不能直接合并到主干：请求合并，由有合并权的成员合并')
    );
    const revoked = new CollaborationError('revoked', '你已不是这个工作台的成员');
    controller.refresh.mockRejectedValueOnce(revoked);
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.failure).toHaveBeenCalledWith(revoked);
  });

  it('收到 stale（分支在确认之前有了新的版本）：重读之后再开对话框并写明原因，再确认才发送，这次带上云端最新的分支头', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller, ['v1', 'remote-head', 'newer-head']);
    controller.run.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    controller.refresh.mockImplementationOnce(async () => {
      controller.snapshot = { ...controller.snapshot!, tasks: [{ id: 'task-1', head: 'newer-head' }] };
    });
    controller.run.mockImplementationOnce(async () => ({ prId: 'cr-9', head: 'main-2' }));
    const outcome = await workbench.submit();
    expect(confirmSubmit).toHaveBeenCalledTimes(2);
    expect(confirmSubmit.mock.calls[0][0]).toMatchObject({ head: 'remote-head', notice: null });
    expect(confirmSubmit.mock.calls[1][0]).toMatchObject({ head: 'newer-head' });
    expect(confirmSubmit.mock.calls[1][0].notice).toContain('新的版本');
    expect(controller.run.mock.calls.map(([command]) => command['expectedSource'])).toEqual([
      'remote-head',
      'newer-head'
    ]);
    expect(outcome).toEqual({ kind: 'merged', prId: 'cr-9' });
  });

  it('取消对话框：不发送；停用时不打开对话框', async () => {
    const { workbench, controllers, confirmSubmit } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller);
    confirmSubmit.mockResolvedValueOnce(null);
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.run).not.toHaveBeenCalled();
    await asMerger(controller, ['a']);
    await vi.waitFor(() => expect(workbench.state.mainAction?.disabledReason?.code).toBe('push-first'));
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(confirmSubmit).toHaveBeenCalledOnce();
  });

  it('合并到主干的响应丢失（AC#12）：不显示已合并，提示写明结果未确认、去需要处理里确认；确认之前推送与合并到主干都不停用（D-29）；确认之后按云端显示已合并、没有主动作', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await asMerger(controller);
    exportBranch(controller);
    controller.run.mockImplementationOnce(async (command, operationId) => {
      controller.requests = [{ ...request(String(operationId), 'merge_branch', 'task-1'), command }];
      // 实时已送来云端的结果：这条分支多了一条已合并的变更请求
      controller.snapshot = { ...controller.snapshot!, prs: [{ id: 'cr-9', taskId: 'task-1', status: 'merged' }] };
      throw new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试');
    });
    expect(await workbench.submit()).toEqual({ kind: 'stopped' });
    expect(controller.notify).toHaveBeenCalledWith(
      '合并到主干的结果未确认：服务暂时不可用，请稍后按原请求重试。在「我的修改」页的需要处理里确认结果或重试',
      'error'
    );
    expect(workbench.state.branch?.state).toBe('pushed');
    expect(workbench.state.mainAction).toMatchObject({ action: 'merge-to-main', disabledReason: null });
    expect(workbench.state.pushDisabledReason?.code).not.toBe('pending-request');
    expect(workbench.state.attention.find(item => item.kind === 'uncertain')).toMatchObject({
      branchId: 'task-1',
      blocks: false
    });
    controller.requests = [];
    controller.changed();
    expect(workbench.state.branch?.state).toBe('merged');
    expect(workbench.state.mainAction).toBeNull();
  });
});

/** 一次本机写入（ADMIN-US-240）：当前分支多一条修改，团队库发出写入事件；`own` 为 false 是另一个标签页转发来的写入。 */
function writeLocally(controller: FakeController, id: string, own = true) {
  const database = controller.database!;
  database.branches.get(database.active ?? 'main')!.entries.push(unit(id));
  const listeners = (database as unknown as { listeners: Set<(write: unknown) => void> }).listeners;
  for (const listener of listeners) listener({ own, entity: 'Asset', id });
}

describe('首次使用的说明（ADMIN-US-240）', () => {
  it('首次保存（AC#3、AC#6）：本页写入让 ↑N 从 0 变为正数时出现，再保存仍在；关闭后记下，此后都不再出现；别的标签页的写入与切换引起的变化不触发；换账号各自独立', async () => {
    const storage = memoryStorage();
    const { workbench, controllers, session } = setup({ storage });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    expect(workbench.state.hint).toBeNull();
    // 另一个标签页的写入：本页 ↑N 也变了，但说明归写入的那一页
    writeLocally(controller, 'x', false);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    expect(workbench.state.hint).toBeNull();
    // 没有写入事件的变化（切换、拉取）也不触发
    controller.database!.branches.get('main')!.entries.length = 0;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(0));
    controller.database!.branches.get('main')!.entries.push(unit('y'));
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    expect(workbench.state.hint).toBeNull();
    controller.database!.branches.get('main')!.entries.length = 0;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(0));
    writeLocally(controller, 'a');
    await vi.waitFor(() => expect(workbench.state.hint?.id).toBe('first-save'));
    expect(workbench.state.hint?.message).toContain('推送之前只有你能看到');
    writeLocally(controller, 'b');
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    expect(workbench.state.hint?.id).toBe('first-save');
    workbench.state.dismissHint('first-save');
    expect(workbench.state.hint).toBeNull();
    controller.database!.branches.get('main')!.entries.length = 0;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(0));
    writeLocally(controller, 'c');
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    expect(workbench.state.hint).toBeNull();
    // 换账号乙：乙没有关闭过，仍会看到一次
    void session;
    controller.user = { id: 'u2', email: 'u2@example.com' };
    controller.database!.branches.get('main')!.entries.length = 0;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(0));
    writeLocally(controller, 'd');
    await vi.waitFor(() => expect(workbench.state.hint?.id).toBe('first-save'));
  });

  it('首次保存：另一个标签页关闭过的说明，本页之后也不再出现（每次显示前现读）', async () => {
    const storage = memoryStorage();
    const { workbench, controllers } = setup({ storage });
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    storage.setItem('aiao.collaboration.hints:u1', JSON.stringify(['first-save']));
    writeLocally(controller, 'a');
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    expect(workbench.state.hint).toBeNull();
  });

  it('首次推送（AC#4）：失败的那次没有说明、也不算看过；成功的那次结果里多一句，后半句按主干保护与合并权；关闭后不再出现', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await onPushedBranch(controller, ['a']);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    controller.uploadVersions.mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用'));
    await pushNow(workbench);
    expect(workbench.state.lastResult?.kind).toBe('failure');
    expect(workbench.state.lastResult?.hint).toBeUndefined();
    await pushNow(workbench);
    expect(workbench.state.lastResult?.kind).toBe('success');
    expect(workbench.state.lastResult?.hint).toEqual({
      id: 'first-push',
      message: '已推送到云端的同一条分支，工作台的成员现在可以看到；送审并合并进主干后才成为正式数据'
    });
    const round = workbench.state.lastResult!.round;
    workbench.state.dismissHint('first-push');
    // 关闭的只是说明：结果提示本身还在
    expect(workbench.state.lastResult).toMatchObject({ round, kind: 'success' });
    expect(workbench.state.lastResult?.hint).toBeUndefined();
    controller.database!.branches.get('main')!.entries.push(unit('b'));
    controller.changed();
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    await pushNow(workbench);
    expect(workbench.state.lastResult?.kind).toBe('success');
    expect(workbench.state.lastResult?.hint).toBeUndefined();
  });

  it('首次推送：无需审核时，有合并权写合并到主干，没有合并权写请求合并', async () => {
    const merger = setup();
    merger.workbench.controller();
    await asMerger(merger.controllers[0], ['a']);
    await vi.waitFor(() => expect(merger.workbench.state.pushable).toBe(1));
    await pushNow(merger.workbench);
    expect(merger.workbench.state.lastResult?.hint?.message).toBe(
      '已推送到云端的同一条分支，工作台的成员现在可以看到；合并到主干后才成为正式数据'
    );
    const editor = setup();
    editor.workbench.controller();
    await onPushedBranch(editor.controllers[0], ['a'], { protection: 'none' });
    await vi.waitFor(() => expect(editor.workbench.state.pushable).toBe(1));
    await pushNow(editor.workbench);
    expect(editor.workbench.state.lastResult?.hint?.message).toBe(
      '已推送到云端的同一条分支，工作台的成员现在可以看到；请求合并、由有合并权的成员合并进主干后才成为正式数据'
    );
  });

  it('首次拉取（AC#5）：↓0 的那次没有说明；在主干位置、主干新版本进了列表的那次多一句；停在分支上、主干版本没有并进列表的那次没有、也不算看过；关闭后不再出现', async () => {
    const { workbench, controllers } = setup();
    workbench.controller();
    const controller = controllers[0];
    await enterWithEdits(controller, []);
    // 停在已命名的分支上：主干版本落到主干、分支只记落后数（常驻提示）
    controller.task = { ...controller.task!, nameSource: 'user' };
    controller.changed();
    await workbench.state.pull();
    expect(workbench.state.lastResult?.hint).toBeUndefined();
    controller.pullMain.mockResolvedValueOnce(pulled(2));
    await workbench.state.pull();
    expect(workbench.state.lastResult?.message).toBe('已拉取 2 个主干版本');
    expect(workbench.state.lastResult?.hint).toBeUndefined();
    // 主干位置
    controller.task = { ...controller.task!, nameSource: 'unnamed' };
    controller.changed();
    await workbench.state.pull();
    expect(workbench.state.lastResult?.message).toBe('已是最新');
    expect(workbench.state.lastResult?.hint).toBeUndefined();
    controller.pullMain.mockResolvedValueOnce(pulled(2));
    await workbench.state.pull();
    expect(workbench.state.lastResult?.hint).toEqual({
      id: 'first-pull',
      message: '这些是已进入主干的修改，拉取不会覆盖你未推送的修改'
    });
    workbench.state.dismissHint('first-pull');
    expect(workbench.state.lastResult?.hint).toBeUndefined();
    controller.pullMain.mockResolvedValueOnce(pulled(1));
    await workbench.state.pull();
    expect(workbench.state.lastResult?.message).toBe('已拉取 1 个主干版本');
    expect(workbench.state.lastResult?.hint).toBeUndefined();
  });
});

describe('联网提示（ADMIN-US-252）', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  /** 浏览器的 `storage` 事件替身（Node 里没有 StorageEvent）。 */
  const storageEvent = (key: string | null) => Object.assign(new Event('storage'), { key });
  const flush = async () => {
    for (let index = 0; index < 5; index++) await new Promise(resolve => setTimeout(resolve, 0));
  };
  /** 离线进入工作台、停在仅在此设备的「盘点」上，有 `entries` 条修改；浏览器与控制器都是离线。 */
  async function offlineOnLocal(entries: string[], storage = memoryStorage()) {
    vi.stubGlobal('navigator', { onLine: false });
    const events = new EventTarget();
    const { workbench, controllers } = setup({ events, storage });
    workbench.controller();
    const controller = controllers[0];
    controller.online = false;
    await enterWithEdits(controller, entries);
    controller.task = { ...controller.task!, name: '盘点', nameSource: 'user', registered: false };
    controller.snapshot = { tasks: [], prs: [] };
    controller.changed();
    await flush();
    return { workbench, controller, events, storage };
  }
  /**
   * 浏览器报告在线：控制器的重连在 `confirmed` 时把自己标为在线（云端确认），否则保持离线（会话层没连上）。
   * @returns 重连被调用时控制器是否已被标为在线（内核不能先标）
   */
  async function goOnline(controller: FakeController, events: EventTarget, confirmed = true) {
    vi.stubGlobal('navigator', { onLine: true });
    let onlineBefore: boolean | undefined;
    controller.reconnect.mockImplementationOnce(async () => {
      onlineBefore = controller.online;
      controller.online = confirmed;
      controller.changed();
    });
    events.dispatchEvent(new Event('online'));
    await flush();
    return onlineBefore;
  }
  const goOffline = async (controller: FakeController, events: EventTarget) => {
    vi.stubGlobal('navigator', { onLine: false });
    events.dispatchEvent(new Event('offline'));
    await flush();
    expect(controller.online).toBe(false);
  };

  it('离线时没有提示、推送按离线停用；恢复联网以云端确认为准，确认之后出一次，写明当前分支待推送的项数与主干待拉取的版本数；不自动推送、不自动拉取、不计一轮（AC#1、AC#3、AC#4）', async () => {
    const { workbench, controller, events } = await offlineOnLocal(['a', 'b']);
    expect(workbench.state.pushable).toBe(2);
    expect(workbench.state.pushDisabledReason?.code).toBe('offline');
    expect(workbench.reconnect).toBeNull();
    controller.pendingPull.mockResolvedValue(2);
    // 浏览器报告在线之后，内核不先把控制器标为在线：交给控制器的重连，云端确认之后才是在线
    expect(await goOnline(controller, events)).toBe(false);
    expect(workbench.state.online).toBe(true);
    await vi.waitFor(() => expect(workbench.reconnect?.pullable).toBe(2));
    expect(workbench.reconnect).toEqual({ branch: '盘点', local: true, pushable: 2, pullable: 2 });
    expect(controller.commitConfirmed).not.toHaveBeenCalled();
    expect(controller.uploadVersions).not.toHaveBeenCalled();
    expect(controller.pullMain).not.toHaveBeenCalled();
    expect(workbench.state.round).toBe(0);
    expect(workbench.state.lastResult).toBeNull();
    expect(workbench.activity()).toEqual([]);
  });

  it('关闭之后不再出，下一次离线到在线才再出；没关闭时网络抖动只有一条，数字是最新的（AC#3、AC#9）', async () => {
    const { workbench, controller, events, storage } = await offlineOnLocal(['a', 'b']);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
    // 抖动：断开再联网，提示没关闭——离线期间不显示（它写的是「已恢复联网」），再联网仍是同一条，离线期间又存了一条，数字跟上
    await goOffline(controller, events);
    expect(workbench.reconnect).toBeNull();
    expect(
      [...storage.keys()]
        .filter(key => key.startsWith('admin-collaboration-reconnect-v1:'))
        .map(key => storage.getItem(key))
    ).toEqual(['open']);
    controller.database!.branches.get('main')!.entries.push(unit('c'));
    controller.changed();
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(3);
    workbench.dismissReconnect();
    expect(workbench.reconnect).toBeNull();
    expect([...storage.keys()].filter(key => key.startsWith('admin-collaboration-reconnect-v1:'))).toHaveLength(1);
    // 关闭之后再保存、刷新状态都不再出
    controller.changed();
    await flush();
    expect(workbench.reconnect).toBeNull();
    await goOffline(controller, events);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(3);
  });

  it('同一次恢复联网里有两次重连在途（浏览器连发 online 事件）：先完成的那次出提示，关闭之后后完成的那次不再把它弹回来；下一次离线到在线照常再出（AC#9）', async () => {
    const { workbench, controller, events } = await offlineOnLocal(['a', 'b']);
    vi.stubGlobal('navigator', { onLine: true });
    const confirms: (() => void)[] = [];
    controller.reconnect.mockImplementation(
      () =>
        new Promise<undefined>(resolve => {
          confirms.push(() => {
            controller.online = true;
            controller.changed();
            resolve(undefined);
          });
        })
    );
    events.dispatchEvent(new Event('online'));
    events.dispatchEvent(new Event('online'));
    await flush();
    expect(confirms).toHaveLength(2);
    confirms[0]();
    await vi.waitFor(() => expect(workbench.reconnect?.pushable).toBe(2));
    workbench.dismissReconnect();
    expect(workbench.reconnect).toBeNull();
    confirms[1]();
    await flush();
    expect(workbench.reconnect).toBeNull();
    controller.reconnect.mockImplementation(async () => undefined);
    await goOffline(controller, events);
    await goOnline(controller, events);
    await vi.waitFor(() => expect(workbench.reconnect?.pushable).toBe(2));
  });

  it('关闭发生在一次重连收尾之前：界面上已是上一条没关闭的提示，关掉之后这次重连收尾不把它开回来（AC#3、AC#9）', async () => {
    const { workbench, controller, events, storage } = await offlineOnLocal(['a', 'b']);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
    await goOffline(controller, events);
    // 再联网：云端确认（控制器标为在线）之后、重连还没收尾（还要重算 ↑N）时，界面上已经是上一条没关闭的提示
    vi.stubGlobal('navigator', { onLine: true });
    let finish!: () => void;
    controller.reconnect.mockImplementationOnce(async () => {
      controller.online = true;
      controller.changed();
      await new Promise<void>(resolve => (finish = resolve));
    });
    events.dispatchEvent(new Event('online'));
    await flush();
    expect(workbench.state.online).toBe(true);
    expect(workbench.reconnect?.pushable).toBe(2);
    // 这时关闭它：之后重连收尾，不该再出一次（网络抖动用例在慢机器上红过：点关闭后提示又回来）
    workbench.dismissReconnect();
    expect(workbench.reconnect).toBeNull();
    finish();
    await flush();
    expect(workbench.reconnect).toBeNull();
    expect(
      [...storage.keys()]
        .filter(key => key.startsWith('admin-collaboration-reconnect-v1:'))
        .map(key => storage.getItem(key))
    ).toEqual(['dismissed']);
    // 下一次离线到在线才再出
    await goOffline(controller, events);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
  });

  /**
   * 网络抖动：第一条提示没关闭就断网，离线期间又存了一条，再恢复联网。云端一确认在线（控制器标为在线并发布），没关闭的旧提示就回来，
   * 而这次转换的重连还没收尾（之后还要重算 ↑N 才走到出提示）。返回放行收尾的函数；此时旧提示已经显示、数字是最新的。
   */
  async function jitterWithRaisePending(storage = memoryStorage()) {
    const opened = await offlineOnLocal(['a', 'b'], storage);
    const { workbench, controller, events } = opened;
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
    await goOffline(controller, events);
    controller.database!.branches.get('main')!.entries.push(unit('c'));
    controller.changed();
    await flush();
    vi.stubGlobal('navigator', { onLine: true });
    let finish!: () => void;
    controller.reconnect.mockImplementationOnce(async () => {
      controller.online = true;
      controller.changed();
      await new Promise<void>(resolve => (finish = resolve));
    });
    events.dispatchEvent(new Event('online'));
    await flush();
    expect(workbench.reconnect?.pushable).toBe(3);
    return { ...opened, finish: () => finish() };
  }

  const reconnectKeys = (storage: ReturnType<typeof memoryStorage>) =>
    [...storage.keys()].filter(key => key.startsWith('admin-collaboration-reconnect-v1:'));
  const reconnectValues = (storage: ReturnType<typeof memoryStorage>) =>
    reconnectKeys(storage).map(key => storage.getItem(key));

  it('抖动之后没关闭的旧提示随云端确认先回来，这次转换的出提示还在途时被关闭：在途的那次不把它弹回来；下一次离线到在线照常再出（AC#9）', async () => {
    const storage = memoryStorage();
    const { workbench, controller, events, finish } = await jitterWithRaisePending(storage);
    workbench.dismissReconnect();
    expect(workbench.reconnect).toBeNull();
    finish();
    await flush();
    expect(workbench.reconnect).toBeNull();
    expect(reconnectValues(storage)).toEqual(['dismissed']);
    await goOffline(controller, events);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(3);
  });

  it('同上，但关闭的是同一工作台的另一个标签页（storage 事件）：本页在途的出提示也不把它弹回来；下一次离线到在线照常再出（AC#3、AC#9）', async () => {
    const storage = memoryStorage();
    const { workbench, controller, events, finish } = await jitterWithRaisePending(storage);
    const [key] = reconnectKeys(storage);
    storage.setItem(key, 'dismissed');
    events.dispatchEvent(storageEvent(key));
    expect(workbench.reconnect).toBeNull();
    finish();
    await flush();
    expect(workbench.reconnect).toBeNull();
    expect(reconnectValues(storage)).toEqual(['dismissed']);
    await goOffline(controller, events);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(3);
  });

  it('本页云端不通、按退避重试时，同一工作台的另一个标签页先连上并关闭了提示；本页之后又失败一次才连上：不再出；下一次离线到在线照常再出（AC#3、AC#9）', async () => {
    const storage = memoryStorage();
    const { workbench, controller, events } = await offlineOnLocal(['a', 'b'], storage);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
    const [key] = reconnectKeys(storage);
    await goOffline(controller, events);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('navigator', { onLine: true });
    const cloudReachable = (reachable: boolean) =>
      controller.reconnect.mockImplementation(async () => {
        controller.online = reachable;
        controller.changed();
      });
    cloudReachable(false);
    events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(workbench.state.online).toBe(false);
    storage.setItem(key, 'dismissed');
    events.dispatchEvent(storageEvent(key));
    const attempts = controller.reconnect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(retryFirstMs);
    expect(controller.reconnect).toHaveBeenCalledTimes(attempts + 1);
    expect(workbench.state.online).toBe(false);
    cloudReachable(true);
    await vi.advanceTimersByTimeAsync(retryFirstMs * 2);
    for (let index = 0; index < 5; index++) await vi.advanceTimersByTimeAsync(0);
    expect(workbench.state.online).toBe(true);
    expect(workbench.reconnect).toBeNull();
    expect(reconnectValues(storage)).toEqual(['dismissed']);
    vi.useRealTimers();
    controller.reconnect.mockImplementation(async () => undefined);
    await goOffline(controller, events);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
  });

  it('关闭之后，同一次离线到在线里迟到完成的重连不把提示重新打开；下一次离线到在线照常再出（AC#3、AC#9）', async () => {
    const { workbench, controller, events } = await offlineOnLocal(['a', 'b']);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
    // 断网事件触发的那次重连迟迟不回；联网事件的重连先由云端确认、出提示
    let settle!: () => void;
    controller.reconnect.mockImplementationOnce(
      () => new Promise<undefined>(resolve => (settle = () => resolve(undefined)))
    );
    await goOffline(controller, events);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
    workbench.dismissReconnect();
    expect(workbench.reconnect).toBeNull();
    // 迟到的那次重连这才回来：仍是同一次离线到在线，已关闭的提示不再出
    settle();
    await flush();
    expect(workbench.reconnect).toBeNull();
    await goOffline(controller, events);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
  });

  it('第一条提示没关闭就断网，恢复联网后授权快照里已没有编辑权：没关闭的旧提示不回来，推送按没有编辑权停用（AC#6、AC#9）', async () => {
    const { workbench, controller, events } = await offlineOnLocal(['a', 'b']);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
    await goOffline(controller, events);
    vi.stubGlobal('navigator', { onLine: true });
    controller.reconnect.mockImplementationOnce(async () => {
      controller.database!.grants = ['read', 'comment'];
      controller.online = true;
      controller.changed();
    });
    events.dispatchEvent(new Event('online'));
    await flush();
    expect(workbench.state.pushDisabledReason?.code).toBe('no-edit');
    expect(workbench.reconnect).toBeNull();
  });

  it('同一工作台的另一个标签页关闭了提示：经 storage 事件一并收起，不各弹一次（AC#3）', async () => {
    const storage = memoryStorage();
    const { workbench, controller, events } = await offlineOnLocal(['a'], storage);
    await goOnline(controller, events);
    const key = [...storage.keys()].find(item => item.startsWith('admin-collaboration-reconnect-v1:'))!;
    expect(storage.getItem(key)).toBe('open');
    const published = vi.fn();
    workbench.subscribe(published);
    // 另一个标签页点了关闭
    storage.setItem(key, 'dismissed');
    events.dispatchEvent(storageEvent(key));
    expect(published).toHaveBeenCalled();
    expect(workbench.reconnect).toBeNull();
  });

  it('浏览器报告在线、而云端请求不通（会话层仍离线）：状态仍是离线、推送按离线停用、不出提示；隔一段时间再试，逐次加长间隔，通了才在线并出提示（AC#9）', async () => {
    const { workbench, controller, events } = await offlineOnLocal(['a', 'b']);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('navigator', { onLine: true });
    controller.reconnect.mockImplementation(async () => {
      controller.online = false;
      controller.changed();
    });
    events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.reconnect).toHaveBeenCalledTimes(1);
    expect(workbench.state.online).toBe(false);
    expect(workbench.state.pushDisabledReason?.code).toBe('offline');
    expect(workbench.reconnect).toBeNull();
    await vi.advanceTimersByTimeAsync(retryFirstMs);
    expect(controller.reconnect).toHaveBeenCalledTimes(2);
    // 第二次间隔翻倍：只过第一次的时长不再试
    await vi.advanceTimersByTimeAsync(retryFirstMs);
    expect(controller.reconnect).toHaveBeenCalledTimes(2);
    // 撤掉拦截：下一次重连云端确认
    controller.reconnect.mockImplementation(async () => {
      controller.online = true;
      controller.changed();
    });
    await vi.advanceTimersByTimeAsync(retryFirstMs * 2);
    expect(controller.reconnect).toHaveBeenCalledTimes(3);
    expect(workbench.state.online).toBe(true);
    await vi.waitFor(() => expect(workbench.reconnect?.pushable).toBe(2));
    // 间隔有上限：一直不通时至多每 15 秒试一次
    expect(retryLimitMs).toBe(15_000);
  });

  it('断网时不再重试；联网之前已经在线的（没有离线过）不出提示', async () => {
    const { workbench, controller, events } = await offlineOnLocal(['a']);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('navigator', { onLine: true });
    controller.reconnect.mockImplementation(async () => undefined);
    events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    vi.stubGlobal('navigator', { onLine: false });
    events.dispatchEvent(new Event('offline'));
    await vi.advanceTimersByTimeAsync(retryLimitMs * 4);
    expect(controller.reconnect).toHaveBeenCalledTimes(2);
    // 一直在线的页面收到一次 online 事件：没有离线过，不出提示
    vi.stubGlobal('navigator', { onLine: true });
    controller.online = true;
    controller.reconnect.mockImplementation(async () => undefined);
    events.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(workbench.reconnect).toBeNull();
  });

  it('联网后授权快照里没有编辑权：不出提示，推送按没有编辑权停用，修改仍计入 ↑N（AC#6）', async () => {
    const { workbench, controller, events } = await offlineOnLocal(['a', 'b']);
    controller.reconnect.mockImplementationOnce(async () => {
      controller.database!.grants = ['read'];
      controller.online = true;
      controller.changed();
    });
    vi.stubGlobal('navigator', { onLine: true });
    events.dispatchEvent(new Event('online'));
    await flush();
    expect(workbench.state.online).toBe(true);
    expect(workbench.state.pushDisabledReason?.code).toBe('no-edit');
    expect(workbench.state.pushable).toBe(2);
    expect(workbench.reconnect).toBeNull();
  });

  it('离线冷启动没有团队页：已登记分支的状态沿用上次在线记下的，仅在此设备的分支照旧是仅在此设备（AC#1、AC#2）', async () => {
    const { workbench, controller } = await offlineOnLocal(['a']);
    expect(workbench.state.branch?.state).toBe('local');
    controller.snapshot = null;
    controller.task = { ...controller.task!, registered: true };
    controller.branches = [{ id: 'task-1', state: 'in-review' }];
    controller.changed();
    await flush();
    expect(workbench.state.branch?.state).toBe('in-review');
    controller.branches = [];
    controller.changed();
    await flush();
    expect(workbench.state.branch?.state).toBe('pushed');
  });

  it('↑N 为 0 时不出提示；推送成功、↑N 归零之后提示随之结束，之后再保存也不再出（AC#3）', async () => {
    const empty = await offlineOnLocal([]);
    await goOnline(empty.controller, empty.events);
    expect(empty.workbench.reconnect).toBeNull();
    const { workbench, controller, events } = await offlineOnLocal(['a', 'b']);
    await goOnline(controller, events);
    expect(workbench.reconnect?.pushable).toBe(2);
    controller.database!.branches.get('main')!.entries.splice(0);
    controller.changed();
    await flush();
    expect(workbench.state.pushable).toBe(0);
    expect(workbench.reconnect).toBeNull();
    controller.database!.branches.get('main')!.entries.push(unit('later'));
    controller.changed();
    await flush();
    expect(workbench.state.pushable).toBe(1);
    expect(workbench.reconnect).toBeNull();
  });

  it('断网与恢复联网时通知账号菜单重绘「退出工作台」：离线时停用、恢复联网后不刷新即可用（ADMIN-US-272 AC#8）', async () => {
    const { controller, events } = await offlineOnLocal([]);
    const heard = vi.fn();
    const unsubscribe = subscribeWorkbenchLeaver(heard);
    await goOnline(controller, events);
    expect(heard).toHaveBeenCalled();
    heard.mockClear();
    await goOffline(controller, events);
    expect(heard).toHaveBeenCalled();
    unsubscribe();
  });
});

describe('更新分支（ADMIN-US-256 步骤二、三）', () => {
  const flush = async () => {
    for (let index = 0; index < 3; index++) await new Promise(resolve => setTimeout(resolve, 0));
  };
  /**
   * 停在落后主干 `behind` 个版本的分支「调价」上（缺省仅在此设备、1 条未推送的修改）；冲突处理缺省全选「用我的」，确认框缺省确认。
   */
  async function behindBranch(options: { behind?: number; deps?: Partial<SyncWorkbenchDependencies> } = {}) {
    const resolveConflicts = vi.fn<(request: UpdateConflictRequest) => Promise<Resolution[] | null>>(async request =>
      request.plan.conflicts.map(conflict => ({ key: conflict.key, choice: 'source' as const }))
    );
    const confirmUpdate = vi.fn<(input: UpdateCopyInput) => Promise<boolean>>(async () => true);
    const context = setup({ resolveConflicts, confirmUpdate, ...options.deps });
    context.workbench.controller();
    const controller = context.controllers[0];
    await enterWithEdits(controller, ['a']);
    controller.task = { ...controller.task!, nameSource: 'system', registered: false, behind: options.behind ?? 2 };
    controller.snapshot = { tasks: [], prs: [] };
    controller.changed();
    await flush();
    return { ...context, controller, resolveConflicts, confirmUpdate };
  }

  it('已推送的分支净变更超过单个版本的上限：确认框按这一轮的选择写明拆成几个版本；仅在此设备的分支不推送、不算批数（C02 修订第 ④ 项）', async () => {
    const { workbench, controller, confirmUpdate } = await behindBranch({
      deps: { limits: { changes: 1, bytes: 1024 * 1024 } }
    });
    const current: Records = { a: category('甲', ''), b: category('乙', ''), c: category('丙', '') };
    const records = threeWayOf(assetSchema, { current, main: {}, branchUnits: diffAssets({}, current) });
    const pushed: UpdatePlan = {
      ...updatePlan({ kind: 'pushed' }),
      records,
      current,
      touched: ['a', 'b', 'c'],
      mine: ['a', 'b', 'c'],
      conflicts: [],
      empty: false
    };
    controller.prepareUpdate.mockResolvedValue(pushed);
    await workbench.updateBranch();
    expect(confirmUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'pushed', batches: 3 }));
    controller.prepareUpdate.mockResolvedValue({ ...pushed, kind: 'local' });
    await workbench.updateBranch();
    expect(confirmUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'local', batches: 0 }));
  });

  it('入口：有编辑权、落后主干的分支才有；仅在此设备的离线照常可用、已推送的离线停用；审核中与带未送审变更请求的已推送照常可用（ADMIN-US-257）；没有编辑权时不出现（AC#6、AC#8）', async () => {
    const { workbench, controller } = await behindBranch({ behind: 0 });
    expect(workbench.state.branch?.state).toBe('local');
    expect(workbench.state.branch).not.toHaveProperty('update');
    const show = async (
      task: Partial<NonNullable<FakeController['task']>>,
      prs: FakeSnapshot['prs'] = [],
      online = true
    ) => {
      controller.task = { ...controller.task!, behind: 2, ...task };
      controller.online = online;
      controller.snapshot = { tasks: [{ id: 'task-1', head: 'remote-head' }], prs };
      controller.changed();
      await flush();
      return workbench.state.branch?.update;
    };
    const pushed = { nameSource: 'user' as const, registered: true };
    expect(await show({})).toEqual({ disabledReason: null });
    expect(await show({}, [], false)).toEqual({ disabledReason: null });
    expect((await show(pushed, [], false))?.disabledReason).toMatchObject({
      code: 'offline',
      next: '联网后再试：更新已推送的分支要一并推送'
    });
    expect(await show(pushed)).toEqual({ disabledReason: null });
    const review = await show(pushed, [{ taskId: 'task-1', status: 'review' }]);
    expect(workbench.state.branch?.state).toBe('in-review');
    expect(review).toEqual({ disabledReason: null });
    const draft = await show(pushed, [{ taskId: 'task-1', status: 'draft' }]);
    expect(workbench.state.branch?.state).toBe('pushed');
    expect(draft).toEqual({ disabledReason: null });
    controller.database!.grants = ['read', 'comment', 'review'];
    expect(await show(pushed)).toBeUndefined();
    expect(workbench.state.branch).not.toHaveProperty('update');
  });

  it('冲突处理在确认框之前：所选交给第二段，确认框的「为空」按这一轮的选择算；结果进 branchUpdate，不改轮次、不进最近活动，下一轮开始时清除（AC#1、AC#2）', async () => {
    const { workbench, controller, resolveConflicts, confirmUpdate } = await behindBranch();
    const plan = updatePlan();
    controller.prepareUpdate.mockResolvedValue(plan);
    expect(plan.conflicts).toHaveLength(1);
    // 选「用主干的」：分支唯一的修改与主干取同一值，重放为空
    resolveConflicts.mockResolvedValueOnce([{ key: plan.conflicts[0].key, choice: 'target' }]);
    await workbench.updateBranch();
    expect(resolveConflicts).toHaveBeenCalledWith({ plan, resolutions: [], current: true });
    expect(confirmUpdate).toHaveBeenCalledWith({
      kind: 'local',
      name: '调价',
      mainVersions: 2,
      empty: true,
      offline: false,
      unpushed: 1,
      pushedVersions: 0,
      batches: 0,
      request: false
    });
    expect(controller.applyUpdate).toHaveBeenLastCalledWith(plan, [{ key: plan.conflicts[0].key, choice: 'target' }]);
    expect(confirmUpdate.mock.invocationCallOrder[0]).toBeGreaterThan(resolveConflicts.mock.invocationCallOrder[0]);
    expect(workbench.state.branchUpdate).toEqual(updateDone(plan));
    expect(workbench.state.round).toBe(0);
    expect(workbench.state.lastResult).toBeNull();
    expect(workbench.activity()).toEqual([]);
    // 选「用我的」：确认框写明不为空
    await workbench.updateBranch();
    expect(confirmUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ empty: false }));
    // 下一轮开始时清除
    await workbench.state.pull();
    expect(workbench.state.branchUpdate).toBeNull();
    expect(workbench.state.round).toBe(1);
  });

  it('没有冲突时不打开冲突处理，直接开确认框；被定向检查拦下时结果提示是 refused、列出不通过的项（AC#6）', async () => {
    const { workbench, controller, resolveConflicts, confirmUpdate } = await behindBranch();
    const plan = updatePlan({ conflict: false });
    controller.prepareUpdate.mockResolvedValue(plan);
    const problem = {
      recordId: 'office',
      namespace: 'assets',
      entity: 'AssetCategory',
      name: '办公室',
      field: 'name',
      label: '分类名',
      message: '名称必须唯一',
      other: { recordId: 'other', name: '办公室' }
    };
    controller.applyUpdate.mockResolvedValueOnce({ ...updateDone(plan), outcome: 'refused', problems: [problem] });
    await workbench.updateBranch();
    expect(resolveConflicts).not.toHaveBeenCalled();
    expect(confirmUpdate).toHaveBeenCalledWith(expect.objectContaining({ empty: false }));
    expect(controller.applyUpdate).toHaveBeenCalledWith(plan, []);
    expect(workbench.state.branchUpdate).toMatchObject({ outcome: 'refused', problems: [problem] });
    expect(workbench.state.round).toBe(0);
  });

  it('取消冲突处理或确认框都零变化：不交第二段、没有结果提示（AC#1、AC#2）', async () => {
    const { workbench, controller, resolveConflicts, confirmUpdate } = await behindBranch();
    resolveConflicts.mockResolvedValueOnce(null);
    await workbench.updateBranch();
    expect(confirmUpdate).not.toHaveBeenCalled();
    expect(controller.applyUpdate).not.toHaveBeenCalled();
    expect(workbench.state.branchUpdate).toBeNull();
    confirmUpdate.mockResolvedValueOnce(false);
    await workbench.updateBranch();
    expect(confirmUpdate).toHaveBeenCalledTimes(1);
    expect(controller.applyUpdate).not.toHaveBeenCalled();
    expect(workbench.state.branchUpdate).toBeNull();
    expect(controller.failure).not.toHaveBeenCalled();
  });

  it('确认之前分支或主干变了（changed）：重算之后带着上一轮的选择回到冲突处理、标待重新确认，再确认才交第二段（AC#2）', async () => {
    const { workbench, controller, resolveConflicts, confirmUpdate } = await behindBranch();
    const first = updatePlan();
    const again = updatePlan({ mainHead: 'main-3' });
    controller.prepareUpdate.mockResolvedValueOnce(first).mockResolvedValueOnce(again);
    controller.applyUpdate.mockRejectedValueOnce(new CollaborationError('changed', '分支或主干在确认之前有了变化'));
    await workbench.updateBranch();
    const chosen = first.conflicts.map(conflict => ({ key: conflict.key, choice: 'source' }));
    expect(controller.prepareUpdate).toHaveBeenCalledTimes(2);
    expect(resolveConflicts.mock.calls.map(([request]) => request)).toEqual([
      { plan: first, resolutions: [], current: true },
      { plan: again, resolutions: chosen, current: false }
    ]);
    expect(confirmUpdate).toHaveBeenCalledTimes(2);
    expect(controller.applyUpdate.mock.calls.map(([plan]) => plan.newBase)).toEqual(['main-2', 'main-3']);
    expect(workbench.state.branchUpdate).toEqual(updateDone(again));
    expect(controller.failure).not.toHaveBeenCalled();
  });

  it('接替登记被以 diverged 拒绝（另一台设备此间推送过）：登记这条分支的分叉条目、失败交给控制器提示，入口随之按 diverged 停用（AC#6）', async () => {
    const { workbench, controller } = await behindBranch();
    controller.task = { ...controller.task!, nameSource: 'user', registered: true };
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'remote-head' }], prs: [] };
    controller.changed();
    await flush();
    controller.prepareUpdate.mockResolvedValue(updatePlan({ kind: 'pushed' }));
    const error = new CollaborationError('diverged', '此分支已分叉，请另存为新分支', { remoteHead: 'newer-head' });
    controller.applyUpdate.mockRejectedValueOnce(error);
    await workbench.updateBranch();
    expect(workbench.state.attention).toContainEqual(
      expect.objectContaining({ id: 'diverged:task-1', kind: 'diverged', branchId: 'task-1' })
    );
    expect(controller.failure).toHaveBeenLastCalledWith(error);
    expect(workbench.state.branchUpdate).toBeNull();
    expect(workbench.state.branch?.update?.disabledReason?.code).toBe('diverged');
  });

  it('更新分支以 diverged 被拒、同时副本换了更新的应用：先登记分叉条目再以只读重开，条目不丢（ADMIN-US-292 AC#8）', async () => {
    const { workbench, controller } = await behindBranch();
    controller.task = { ...controller.task!, nameSource: 'user', registered: true };
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'remote-head' }], prs: [] };
    controller.changed();
    await flush();
    controller.prepareUpdate.mockResolvedValue(updatePlan({ kind: 'pushed' }));
    // 真实控制器重开时先关掉打开着的分支
    controller.reopenSpace.mockImplementation(async () => void (controller.task = null));
    controller.applyUpdate.mockImplementationOnce(async () => {
      controller.superseded = true;
      controller.changed();
      throw new CollaborationError('diverged', '此分支已分叉，请另存为新分支', { remoteHead: 'newer-head' });
    });
    await workbench.updateBranch();
    expect(controller.reopenSpace).toHaveBeenCalledOnce();
    expect(workbench.state.attention.map(item => item.id)).toContain('diverged:task-1');
  });

  it('接替登记以 diverged 被拒、云端头却是这条分支自己的版本（另一个标签页此间把它推送上去了）：不登记分叉条目，重算之后回到冲突处理（AC#2）', async () => {
    const { workbench, controller, resolveConflicts } = await behindBranch();
    controller.task = {
      ...controller.task!,
      nameSource: 'user',
      registered: true,
      commits: [{ id: 'own-head', synced: false }]
    };
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'remote-head' }], prs: [] };
    controller.changed();
    await flush();
    const first = updatePlan({ kind: 'pushed' });
    const again = updatePlan({ kind: 'pushed', mainHead: 'main-3' });
    controller.prepareUpdate.mockResolvedValueOnce(first).mockResolvedValueOnce(again);
    controller.applyUpdate.mockRejectedValueOnce(
      new CollaborationError('diverged', '此分支已分叉，请另存为新分支', { remoteHead: 'own-head' })
    );
    await workbench.updateBranch();
    expect(controller.prepareUpdate).toHaveBeenCalledTimes(2);
    expect(resolveConflicts).toHaveBeenLastCalledWith(expect.objectContaining({ plan: again, current: false }));
    expect(workbench.state.attention.some(item => item.kind === 'diverged')).toBe(false);
    expect(workbench.state.branchUpdate).toEqual(updateDone(again));
    expect(controller.failure).not.toHaveBeenCalled();
  });

  it('本机记录里有一批版本记下了待上传、却没有结果待确认的条目：入口以 push-first 停用、写明先推送（AC#6）', async () => {
    const { workbench, controller } = await behindBranch();
    controller.task = {
      ...controller.task!,
      nameSource: 'user',
      registered: true,
      uploads: [{ operationId: 'up-op' }]
    };
    controller.snapshot = { tasks: [{ id: 'task-1', head: 'remote-head' }], prs: [] };
    controller.changed();
    await flush();
    expect(workbench.state.branch?.update?.disabledReason).toEqual({
      code: 'push-first',
      reason: '这条分支有一批版本还没推送完',
      next: '先推送，再更新分支'
    });
    await workbench.updateBranch();
    expect(controller.prepareUpdate).not.toHaveBeenCalled();
  });

  it('换账号之后不留上一个账号的更新结果：退出或换账号时 branchUpdate 随轮次与上一轮结果一起清掉', async () => {
    const { workbench, session } = await behindBranch();
    await workbench.updateBranch();
    expect(workbench.state.branchUpdate).toMatchObject({ outcome: 'done', branch: '调价' });
    session.switchTo('u2');
    expect(workbench.state.branchUpdate).toBeNull();
    expect(workbench.state.lastResult).toBeNull();
  });

  it('有未保存的输入、入口停用或不在时什么都不做；其余失败交给控制器的统一失败处理，不出结果提示', async () => {
    const { workbench, controller, resolveConflicts } = await behindBranch();
    controller.ensureSaved.mockImplementationOnce(() => {
      throw new CollaborationError('unsaved', '先保存或放弃表单里的修改');
    });
    await workbench.updateBranch();
    expect(controller.prepareUpdate).not.toHaveBeenCalled();
    controller.task = { ...controller.task!, nameSource: 'user', registered: true };
    controller.online = false;
    controller.changed();
    await flush();
    expect(workbench.state.branch?.update?.disabledReason?.code).toBe('offline');
    await workbench.updateBranch();
    expect(controller.prepareUpdate).not.toHaveBeenCalled();
    controller.online = true;
    controller.task = { ...controller.task!, behind: 0 };
    controller.changed();
    await flush();
    await workbench.updateBranch();
    expect(controller.prepareUpdate).not.toHaveBeenCalled();
    controller.task = { ...controller.task!, behind: 2 };
    controller.changed();
    await flush();
    const error = new CollaborationError('nothing', '这条分支已在最新的主干上，不需要更新');
    controller.prepareUpdate.mockRejectedValueOnce(error);
    await workbench.updateBranch();
    expect(controller.failure).toHaveBeenLastCalledWith(error);
    expect(resolveConflicts).not.toHaveBeenCalled();
    expect(workbench.state.branchUpdate).toBeNull();
  });
});

describe('应用与工作台的数据模式比对接入内核（ADMIN-US-246 步骤二，AC#6、AC#7）', () => {
  /** 进入工作台、分支上有两条未推送的修改，再按给定方向重算。 */
  async function entered(direction: SchemaDirection, overrides: Partial<SyncWorkbenchDependencies> = {}) {
    const context = setup(overrides);
    context.workbench.controller();
    const controller = context.controllers[0];
    await enterWithEdits(controller, ['a', 'b']);
    controller.direction = direction;
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    return { ...context, controller };
  }

  it('应用较新：推送停用并写明「等部署方升级工作台，完成后自动恢复」，拉取与检查更新不因它停用，2 条修改仍计入 ↑N；快照给出方向（AC#6）', async () => {
    const { workbench } = await entered('app-newer');
    expect(workbench.state.pushDisabledReason).toMatchObject({
      code: 'schema-mismatch',
      next: '等部署方升级工作台，完成后自动恢复'
    });
    expect(workbench.state.pullDisabledReason?.code).not.toBe('schema-mismatch');
    expect(workbench.state.pushable).toBe(2);
    expect(workbench.schema).toEqual({ direction: 'app-newer', newer: null, superseded: false });
  });

  it('应用较旧：拉取停用并写明「应用有更新，刷新页面后可用」，推送不因它停用，本机修改与 ↑N 不变（AC#7）', async () => {
    const { workbench } = await entered('app-older');
    expect(workbench.state.pullDisabledReason).toMatchObject({
      code: 'schema-mismatch',
      next: '应用有更新，刷新页面后可用'
    });
    expect(workbench.state.pushDisabledReason).toBeNull();
    expect(workbench.state.pushable).toBe(2);
    expect(workbench.schema.direction).toBe('app-older');
  });

  it('应用较旧、云端又有待拉取的版本：同步按钮停在推送，不停在用不了的拉取上；推送也用不了时不让位，读出「应用有更新，刷新页面后可用」；刷新成新应用后回到先拉取（AC#7、ADMIN-US-292 AC#8）', async () => {
    const { workbench, controller } = await entered('app-older');
    controller.pendingPull.mockResolvedValue(1);
    controller.snapshot = { head: 'main-2', tasks: [], prs: [] } as never;
    controller.changed();
    await vi.waitFor(() => expect(workbench.state).toMatchObject({ pullable: 1, pushable: 2 }));
    expect(workbench.state.pullDisabledReason?.code).toBe('schema-mismatch');
    expect(workbench.state.pushDisabledReason).toBeNull();
    expect(workbench.state.action).toBe('push');
    // 没有编辑权：推送点不了，按钮回到拉取上，读出的是刷新页面
    controller.database!.grants = ['read'];
    controller.changed();
    expect(workbench.state.pushDisabledReason?.code).toBe('no-edit');
    expect(workbench.state.action).toBe('pull');
    // 离线：拉取与推送同样停用，仍停在推送
    controller.database!.grants = ['read', 'edit', 'comment'];
    controller.online = false;
    controller.changed();
    expect(workbench.state.pushDisabledReason?.code).toBe('offline');
    expect(workbench.state.action).toBe('push');
    // 应用与工作台一致：照旧先拉取
    controller.online = true;
    controller.direction = 'ok';
    controller.changed();
    expect(workbench.state.pullDisabledReason).toBeNull();
    expect(workbench.state.action).toBe('pull');
  });

  it('部署方登记完成（方向回到一致）：不刷新即恢复推送', async () => {
    const { workbench, controller } = await entered('app-newer');
    controller.direction = 'ok';
    controller.changed();
    expect(workbench.state.pushDisabledReason).toBeNull();
    expect(workbench.schema.direction).toBe('ok');
  });

  it('登记应用内置的编号：交给控制器（它据此比对），重复登记同一编号不重建广播', () => {
    const channels: SchemaTabChannel[] = [];
    const channel = (): SchemaTabChannel => {
      const made = {
        postMessage: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        close: vi.fn()
      };
      channels.push(made);
      return made;
    };
    const { workbench, controllers } = setup({ schemaTabChannel: channel });
    workbench.registerAppSchemaVersion(3);
    workbench.controller();
    expect(controllers[0].appSchemaVersion).toBe(3);
    workbench.registerAppSchemaVersion(3);
    expect(channels).toHaveLength(1);
    expect(channels[0].postMessage).toHaveBeenCalledWith({ type: 'schema-version', version: 3 });
  });

  it('另一个标签页载入了内置编号更高的应用：快照带上它，订阅者收到通知（旧标签页的刷新提示，AC#7）', () => {
    const listeners = new Set<(event: MessageEvent) => void>();
    const channel = (): SchemaTabChannel => ({
      postMessage: vi.fn(),
      addEventListener: (_type, listener) => void listeners.add(listener),
      removeEventListener: (_type, listener) => void listeners.delete(listener),
      close: vi.fn()
    });
    const { workbench } = setup({ schemaTabChannel: channel });
    workbench.registerAppSchemaVersion(2);
    workbench.controller();
    const heard = vi.fn();
    workbench.subscribe(heard);
    for (const listener of listeners) listener({ data: { type: 'schema-version', version: 3 } } as MessageEvent);
    expect(workbench.schema.newer).toBe(3);
    expect(heard).toHaveBeenCalled();
  });

  it('工作台副本的只读与比对结果不符时重开一次：只读打开之后方向回到一致（登记完成）即以可写方式重开，重开进行中不重复发起（AC#6）', async () => {
    const { controller } = await entered('app-newer');
    const rx = controller.database!.rx as unknown as { readOnly?: boolean };
    // 进入时副本还是可写的：内核已重开过一次为只读（下一条用例核对），这里换成只读的副本
    rx.readOnly = true;
    controller.reopenSpace.mockClear();
    controller.changed();
    expect(controller.reopenSpace).not.toHaveBeenCalled();
    let finish: () => void = () => undefined;
    controller.reopenSpace.mockImplementationOnce(
      () => new Promise<undefined>(resolve => (finish = () => resolve(undefined)))
    );
    controller.direction = 'ok';
    controller.changed();
    controller.changed();
    expect(controller.reopenSpace).toHaveBeenCalledOnce();
    rx.readOnly = false;
    finish();
    await new Promise(resolve => setTimeout(resolve, 0));
    controller.changed();
    expect(controller.reopenSpace).toHaveBeenCalledOnce();
  });

  it('可写打开着、比对结果却是应用较新（离线进入之后才读到工作台的编号）：同样重开为只读；没进工作台时不重开', async () => {
    const { controller } = await entered('ok');
    controller.direction = 'app-newer';
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(controller.reopenSpace).toHaveBeenCalledOnce();
    controller.reopenSpace.mockClear();
    controller.workspace = null;
    controller.changed();
    expect(controller.reopenSpace).not.toHaveBeenCalled();
  });

  it('打开工作台副本时按比对结果交出只读开关：应用较新时只读，其余可写', async () => {
    const opens: TeamOpener[] = [];
    const fake = new FakeController();
    const { workbench, session } = setup({
      createController: open => {
        opens.push(open);
        return fake as unknown as CollaborationController;
      }
    });
    Object.assign(session, { auth: {} });
    const factory = vi.fn(() => {
      throw new Error('stop');
    });
    workbench.registerTeamDatabaseFactory(factory as never);
    workbench.controller();
    const scope = { userId: 'u1', teamId: 't1', appId: 'assets' };
    fake.direction = 'app-newer';
    await expect(opens[0](scope)).rejects.toThrow('stop');
    expect(factory).toHaveBeenLastCalledWith(scope, { subject: 'u1' }, { readOnly: true });
    fake.direction = 'app-older';
    await expect(opens[0](scope)).rejects.toThrow('stop');
    expect(factory).toHaveBeenLastCalledWith(scope, { subject: 'u1' }, { readOnly: false });
    // 工作台副本由更新的应用打开过：同样只读（ADMIN-US-292 AC#8）
    fake.superseded = true;
    await expect(opens[0](scope)).rejects.toThrow('stop');
    expect(factory).toHaveBeenLastCalledWith(scope, { subject: 'u1' }, { readOnly: true });
  });

  it('打开副本之前先记下本应用的编号：新列加进表里时，别的标签页已经知道（ADMIN-US-292 AC#8）', async () => {
    const opens: TeamOpener[] = [];
    const fake = new FakeController();
    const { workbench, session } = setup({
      createController: open => {
        opens.push(open);
        return fake as unknown as CollaborationController;
      }
    });
    Object.assign(session, { auth: {} });
    const factory = vi.fn(() => {
      throw new Error('stop');
    });
    workbench.registerTeamDatabaseFactory(factory as never);
    workbench.controller();
    const scope = { userId: 'u1', teamId: 't1', appId: 'assets' };
    await expect(opens[0](scope)).rejects.toThrow('stop');
    expect(fake.claimCopy).toHaveBeenCalledExactlyOnceWith(scope);
    expect(fake.claimCopy.mock.invocationCallOrder[0]).toBeLessThan(factory.mock.invocationCallOrder[0]);
  });

  it('另一个标签页的新应用打开了同一份副本：收到 storage 事件即以只读重开，快照写明；别的键不触发（ADMIN-US-292 AC#8）', async () => {
    const events = new EventTarget();
    const { controller, workbench } = await entered('ok', { events });
    const heard = (key: string) => events.dispatchEvent(Object.assign(new Event('storage'), { key }));
    controller.superseded = true;
    heard('admin-collaboration-other-v1:x');
    expect(controller.reopenSpace).not.toHaveBeenCalled();
    heard(copySchemaKey({ userId: 'alice', teamId: 'team', appId: 'assets' }));
    expect(controller.reopenSpace).toHaveBeenCalledOnce();
    expect(workbench.schema.superseded).toBe(true);
  });

  it('旧应用的表单里还有未保存的输入：先不重开、不丢输入，保存或取消之后再转为只读（ADMIN-US-292 AC#8）', async () => {
    const { controller } = await entered('ok');
    controller.superseded = true;
    controller.unsavedInput = true;
    controller.changed();
    expect(controller.reopenSpace).not.toHaveBeenCalled();
    controller.unsavedInput = false;
    controller.changed();
    expect(controller.reopenSpace).toHaveBeenCalledOnce();
  });
});
