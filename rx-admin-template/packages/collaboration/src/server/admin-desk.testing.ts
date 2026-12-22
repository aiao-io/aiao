/**
 * @fileoverview 装了 Admin 存储的平台内存命令入口（ADMIN-US-290 阶段 E2）：在 `team-server.testing.ts` 的 {@link TeamDesk} 上建一个初始化好的
 * Admin 工作台，单测据此在同一段历史上比对两条路径——平台的钩子读到的（{@link AdminCommandStore} 与 `TeamHookReads`），与阶段 C 的命令入口
 * 照引擎的写法算的（{@link commitStoreOf} 把同一批版本与主干内容装进引擎的存储，{@link loadedState} 读出引擎的局部状态）。
 */
import type { TeamMergePolicy, TeamPull, TeamSubmitResult } from '@aiao/rx-plugin-team';
import type {
  TeamCommandEffects,
  TeamCommandEvent,
  TeamCommandHookContext,
  TeamRecordDelta,
  TeamServerExtension
} from '@aiao/rx-plugin-team/server';
import { MemoryTeamDatabase } from '@aiao/rx-plugin-team/testing';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { Commit, Member, Workspace } from '../model.js';
import { recordKeys } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import { MemoryCommitStore } from './memory.testing.js';
import type { HookWorkspaceLoader } from './pg-workspace.js';
import { defaultQuota } from './quota.js';
import {
  adminKey,
  emptyAdminState,
  memoryAdminExtension,
  type AdminAppState,
  type AdminAppStore,
  type AdminCommandStore
} from './team-app-store.js';
import { candidatesOf } from './team-events.js';
import { adminTeamExtension } from './team-extension.js';
import { previewHistoryOf, type HistoryReads, type PreviewHistory } from './team-history.js';
import { adminRecordsOf } from './team-keys.js';
import { teamSchemaOf } from './team-schema.js';
import { deskMembers, deskPartition, TeamDesk, trunkRef, type TeamUnit } from './team-server.testing.js';

/** 主干保护为无需审核：预览一通过检查就能合并。 */
export const directPolicy: TeamMergePolicy = { stages: [], keepApprovals: false, mergeMethod: 'squash' };
/** 主干保护为需要审核：一个阶段一人批准，不限审核人。 */
export const reviewPolicy: TeamMergePolicy = {
  stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
  keepApprovals: false,
  mergeMethod: 'squash'
};

/** 装了 Admin 存储的驾驶。 */
export type AdminDesk = TeamDesk<AdminCommandStore, AdminAppState>;

/** 常设扩展写完附表之后还做什么（{@link historyExtension}）。 */
export interface HistorySteps {
  /**
   * 附表写完之后：这条事件里各份新预览的历史部分已算好。
   *
   * @param context - `afterCommand` 的上下文
   * @param event - 平台的事件
   * @param histories - 各份新预览的历史部分，按 PR 标识
   */
  after(
    context: TeamCommandHookContext<AdminCommandStore>,
    event: TeamCommandEvent,
    histories: ReadonlyMap<string, PreviewHistory>
  ): Promise<TeamCommandEffects | void>;
  /** 常设扩展写附表时用的存储；不给时就是事务里的那一个 */
  side?(app: AdminCommandStore): AdminAppStore;
}

/**
 * 常设扩展，新预览的历史部分在 `afterCommand` 里用 `team-history.ts` 算好再交给它：平台后续 P-E3 之前 `TeamHookReads` 没有
 * `readCandidateDelta`，这里用事件里带的增量作答（与它是同一个重算），已经生成过的预览都答得出。
 *
 * @param steps - 附表写完之后还做什么
 * @returns 扩展，与已经算过的历史部分（按候选标识）
 */
export function historyExtension(steps: HistorySteps) {
  const deltas = new Map<string, TeamRecordDelta>();
  const made = new Map<string, PreviewHistory>();
  const historyOf = (candidateId: string) => {
    const history = made.get(candidateId);
    if (history === undefined) throw new Error(`no history of ${candidateId}`);
    return history;
  };
  const permanent = adminTeamExtension({
    quota: defaultQuota,
    history: ({ candidate }) => historyOf(candidate.candidateId),
    pendingChecks: () => []
  });
  /** 一条事件里各份新预览的历史部分，按 PR 标识。 */
  const compute = async (
    { app, partition, ...context }: TeamCommandHookContext<AdminCommandStore>,
    event: TeamCommandEvent
  ) => {
    const reads: HistoryReads = {
      ...context.reads,
      readCandidateDelta: async (_partition, _pullId, candidateId) => {
        const delta = deltas.get(candidateId);
        if (delta === undefined) throw new Error(`no candidate ${candidateId}`);
        return delta;
      }
    };
    const histories = new Map<string, PreviewHistory>();
    for (const item of candidatesOf(event)) {
      deltas.set(item.candidate.candidateId, item.delta);
      const pull = await reads.readPull(partition, item.pullId);
      const [task] = await app.tasks(partition, [pull?.sourceRef.slice('tasks/'.length) ?? '']);
      const threads = await app.threads(partition, [item.pullId]);
      const history = await previewHistoryOf({ reads, partition }, { task, threads, schema: assetSchema }, item);
      histories.set(item.pullId, history);
      made.set(item.candidate.candidateId, history);
    }
    return histories;
  };
  const extension: TeamServerExtension<AdminCommandStore> = {
    ...permanent,
    afterCommand: async (context, event) => {
      const histories = await compute(context, event);
      await permanent.afterCommand?.({ ...context, app: steps.side?.(context.app) ?? context.app }, event);
      return steps.after(context, event, histories);
    }
  };
  return { extension, historyOf };
}

/** 平台内存库里的成员（有效的）翻成 Admin 的成员行：PostgreSQL 上是平台成员表上的视图。 */
const membersOf = (desk: AdminDesk): Member[] =>
  Object.values(deskMembers).map(id => {
    const { permissions, generation } = desk.database.state.members[`${deskPartition.teamId}|${id}`];
    return {
      id,
      email: `${id}@example.test`,
      permissions: [...permissions] as Member['permissions'],
      generation,
      active: true
    };
  });

/**
 * 一个初始化好的 Admin 工作台：部署资产清单、设合并规则、上传主干的根，再写好 Admin 的行（根、配额、第一版 `schema_meta`、成员）。
 *
 * @param extension - 挂在命令入口上的扩展
 * @param policy - 合并规则，缺省为需要审核
 * @returns 驾驶、主干的根与 Admin 此刻的状态
 */
export async function adminDesk(
  extension: TeamServerExtension<AdminCommandStore>,
  policy: TeamMergePolicy = reviewPolicy
): Promise<{ desk: AdminDesk; root: string; admin: () => AdminAppState }> {
  const database = new MemoryTeamDatabase<AdminCommandStore, AdminAppState>({
    extension: memoryAdminExtension(emptyAdminState())
  });
  const desk: AdminDesk = new TeamDesk<AdminCommandStore, AdminAppState>({
    database,
    extension,
    regenerateOnPush: true,
    schema: teamSchemaOf(assetSchema)
  });
  const root = await desk.open(policy);
  const state = desk.database.state.extension;
  state.workbenches[adminKey(deskPartition)] = {
    root,
    quota: { versions: null, storage: null },
    usage: { versions: 0, storage: 0 }
  };
  state.schemas[adminKey(deskPartition, 1)] = assetSchema;
  for (const member of membersOf(desk)) state.members[adminKey(deskPartition, member.id)] = member;
  return { desk, root, admin: () => desk.database.state.extension };
}

/**
 * 一条分类（`AssetCategory`）的变更单元。
 *
 * @param operation - 操作
 * @param entityId - 记录标识
 * @param patch - 改后的取值；删除为 `null`
 * @param inversePatch - 改前的取值；新增为 `null`
 * @returns 变更单元
 */
export const category = (
  operation: TeamUnit['operation'],
  entityId: string,
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null = null
): TeamUnit => ({
  unitId: `${entityId}-${operation}-${JSON.stringify(patch)}`,
  transactionId: null,
  namespace: 'assets',
  entity: 'AssetCategory',
  entityId,
  operation,
  patch,
  inversePatch,
  origin: 'local'
});

/**
 * 首次推送一条分支并登记它，起点是主干头。
 *
 * @param desk - 驾驶
 * @param userId - 所有者
 * @param branch - 分支标识（也是名称）
 * @param units - 唯一一个版本的变更单元
 * @param originBase - 声明的原起点（更新过的分支）；没有为 `null`
 * @returns 分支头
 */
export async function registerBranch(
  desk: AdminDesk,
  userId: string,
  branch: string,
  units: readonly TeamUnit[],
  originBase: string | null = null
): Promise<string> {
  const base = headOf(desk, trunkRef);
  const commit = desk.draft(userId, branch, base, units);
  await desk.push(userId, `tasks/${branch}`, null, [commit], { register: { name: branch, base, originBase } });
  return commit.commitId;
}

/**
 * 在已登记的分支上接着推送一个版本。
 *
 * @returns 新的分支头
 */
export async function pushBranch(
  desk: AdminDesk,
  userId: string,
  branch: string,
  units: readonly TeamUnit[]
): Promise<string> {
  const head = headOf(desk, `tasks/${branch}`);
  const commit = desk.draft(userId, branch, head, units);
  await desk.push(userId, `tasks/${branch}`, head, [commit]);
  return commit.commitId;
}

/**
 * 一步送审，变更请求标识是 `pr-<分支>`。
 *
 * @returns 平台的回答
 */
export const submitBranch = (desk: AdminDesk, userId: string, branch: string): Promise<TeamSubmitResult> =>
  desk.post<TeamSubmitResult>(userId, 'pulls/submit', {
    pullId: `pr-${branch}`,
    sourceRef: `tasks/${branch}`,
    title: branch,
    expectedSourceHead: headOf(desk, `tasks/${branch}`)
  });

/**
 * 掌舵人重新生成预览（不带冲突选择）。
 *
 * @returns 新候选的标识
 */
export async function regenerate(desk: AdminDesk, userId: string, pullId: string): Promise<string> {
  const { pull } = await desk.get<{ pull: TeamPull }>(userId, `pulls/${pullId}`);
  const candidate = await desk.post<{ candidateId: string }>(userId, `pulls/${pullId}/candidates`, {
    expectedRevision: pull.revision,
    resolutions: []
  });
  return candidate.candidateId;
}

/**
 * 一键把一条新分支合进主干（主干保护为无需审核时）：主干上多一个版本。
 *
 * @param desk - 驾驶
 * @param branch - 新分支的标识，也是变更请求的标题
 * @param units - 分支上的变更单元
 * @returns 新的主干头
 */
export async function landOnTrunk(desk: AdminDesk, branch: string, units: readonly TeamUnit[]): Promise<string> {
  const expectedSourceHead = await registerBranch(desk, deskMembers.merger, branch, units);
  await desk.post(deskMembers.merger, 'pulls/merge-branch', {
    sourceRef: `tasks/${branch}`,
    title: branch,
    expectedSourceHead
  });
  return headOf(desk, trunkRef);
}

/** 引用此刻的头；用例里它一定在。 */
export function headOf(desk: AdminDesk, ref: string): string {
  const head = desk.head(ref);
  if (head === null) throw new Error(`${ref} has no head`);
  return head;
}

/**
 * 按 `load` 读出引擎的局部状态（工作台先读好）：阶段 C 的命令入口在调平台之前读到的那一份。
 *
 * @param desk - 驾驶
 * @param load - 另读哪些行；只读的存储不给锁，取锁的读法要换成不加锁的（`team-guards.ts` 的 `rulesOf()`）
 * @returns 局部状态
 */
export function loadedState(
  desk: AdminDesk,
  load: (loader: HookWorkspaceLoader) => Promise<unknown>
): Promise<Workspace> {
  return desk.database.transaction(async (_store, app) => {
    const loader = app.read().loader(deskPartition);
    await loader.workbench();
    await load(loader);
    return loader.state;
  });
}

/**
 * 引擎的提交存储，装着内存库里同一批版本与主干内容：在它上面照引擎的写法预读与生成预览，读到的就是平台的那段历史。
 *
 * @param desk - 驾驶
 * @returns 内存的提交存储
 */
export async function commitStoreOf(desk: AdminDesk): Promise<MemoryCommitStore> {
  const { commits, trunk, records } = desk.database.state;
  const store = new MemoryCommitStore();
  for (const [key, { record }] of Object.entries(commits))
    store.add({
      record: serializeCommitExchangeRecord(record) as Commit,
      candidateId: trunk[key]?.candidateId ?? null
    });
  const upsert = adminRecordsOf(Object.values(records));
  const keys = Object.entries(upsert).flatMap(([recordId, row]) =>
    recordKeys(assetSchema, row).map(key => ({ ...key, recordId }))
  );
  await store.apply({ upsert, remove: [], keys });
  return store;
}
