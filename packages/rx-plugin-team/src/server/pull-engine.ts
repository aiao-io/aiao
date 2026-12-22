/**
 * @fileoverview 数据 PR 的领域引擎（US-322，epic-017 决策 1）：工作台（schema 清单与合并规则）、PR 生命周期、候选、审核与合并。
 * Edge Function 与 Node 两个入口共用。
 *
 * @remarks
 * 每条命令一个事务，骨架沿用上传（US-321）：锁团队行 → 调用者的成员资格（锁成员行）→ 同一操作 ID 的回执（有就原样返回）
 * → 锁 PR 行 → 锁引用 → 核对 → 写入 → 回执与团队频道通知。锁顺序与成员命令一致（团队行 → 成员行），撤权与批准、合并按同一
 * 把锁裁决：要么撤权先提交、这次命令看到的是撤权之后的权限与代次，要么这次命令先提交、撤权等它。
 *
 * 合并（Admin 协作契约 C06）在一个事务里重新确认身份、权限、PR 状态、候选仍是当前的、预期的来源头与主干头，重算候选并与
 * 生成时的摘要指纹比对（不一致即拒绝，不在事务里偷偷换用新的结果），聚合审核；然后写合并提交、改主干内容、推进主干、改 PR、
 * 记审计与回执、发通知。任何一步失败整笔回滚。
 *
 * 装了扩展（US-334）时，钩子都在回执查找之后（只在新请求上）运行：建与重开之前的检查、掌舵人、回避名单与合并阻塞拿只读的
 * 应用存储；`afterCommand` 在命令的最后一次写入之后、团队频道通知与回执之前运行，交回的 `output` 进结果与回执，`announce`
 * 并进这条命令唯一的一次通知。不装扩展时语句与之前逐条相同。
 *
 * schema 还有一条不经成员会话的部署登记（US-340，{@link deployTeamSchema}）：部署脚本在服务端连接上调用，操作者记为部署身份，
 * 同编号同内容重跑无变化；{@link previewTeamSchema} 是它不写库的预演。
 */
import { computeCommitExchangeRecordFingerprint } from '@aiao/rx-plugin-working-tree/exchange';
import {
  demandCommit,
  isTeamCommitPartition,
  isTeamCommitRef,
  teamCommitReceiptRetentionMs,
  type TeamCommitPartition,
  type TeamJsonObject,
  type TeamWithExtension
} from '../commit-protocol.js';
import {
  assertTeamSchema,
  checkTeamRecords,
  demandNoFindings,
  teamRecordLookupOf,
  teamViolationsOf
} from '../pull-checks.js';
import {
  teamDefaultMergePolicy,
  teamMergeMethodOf,
  teamProtectionOf,
  type TeamApproveMergeResult,
  type TeamAutoMerge,
  type TeamAutoMergeLapse,
  type TeamCandidate,
  type TeamCheckFinding,
  type TeamExtensionBlocker,
  type TeamMergeBlocker,
  type TeamMergeBranchResult,
  type TeamMergePolicy,
  type TeamMergeReceipt,
  type TeamPull,
  type TeamPullTransitionResult,
  type TeamPullTransitionTarget,
  type TeamPullView,
  type TeamReview,
  type TeamReviewResult,
  type TeamSchemaManifest,
  type TeamSquashMerge,
  type TeamSubmitResult,
  type TeamWorkbench
} from '../pull-protocol.js';
import {
  applyTeamUnits,
  canonicalJson,
  teamRecordKeyText,
  teamUnitsOf,
  type TeamRecordDelta
} from '../pull-records.js';
import { teamListedInStages, teamReviewRevision, teamStageWaiting, type TeamMemberState } from '../pull-rules.js';
import { demandSourceOpen } from './commit-engine.js';
import {
  blockersFrom,
  callHook,
  effectsFrom,
  excludedFrom,
  hookReadsOf,
  mergeAnnounce,
  mergeMessageOf,
  runExtended,
  stewardFrom,
  teamMetaPrint,
  type TeamAnnounce,
  type TeamCommandEffects,
  type TeamCommandEvent,
  type TeamGeneratedDelta,
  type TeamPullCommandName,
  type TeamPullHookContext,
  type TeamPullOpening,
  type TeamPullStatusView,
  type TeamReplayEvent,
  type TeamServerExtension
} from './extension.js';
import {
  computeTeamCandidate,
  teamCandidateOf,
  teamDeltaSize,
  type TeamCandidateComputation,
  type TeamCandidateHeads
} from './pull-candidate.js';
import {
  parseTeamMergePolicy,
  type TeamApproveMergeCommand,
  type TeamAutoMergeCommand,
  type TeamCandidateCommand,
  type TeamMergeCommand,
  type TeamPolicyCommand,
  type TeamPullCreateCommand,
  type TeamPullDraftCommand,
  type TeamPullEditCommand,
  type TeamPullRetargetCommand,
  type TeamPullStateCommand,
  type TeamPullTransitionCommand,
  type TeamReviewCommand,
  type TeamSchemaCommand,
  type TeamSubmitCommand
} from './pull-parse.js';
import type { TeamAppBinding, TeamPullDatabase, TeamPullStore, TeamStoredWorkbench } from './pull-store.js';
import {
  aggregateWith,
  approvable,
  authoredBy,
  resolvedPolicy,
  teamCandidateCurrent,
  teamPullStatus,
  teamPullViewOf,
  type TeamPullDerivations,
  type TeamPullStatus
} from './pull-view.js';

/**
 * 一次数据 PR 命令的上下文。
 *
 * @public
 */
export interface TeamPullContext<X = void> {
  readonly database: TeamPullDatabase<X>;
  /** 事务内扩展（US-334）；不给时行为与之前相同，带 `meta` 的命令以 `invalid`（`field: meta`）拒绝 */
  readonly extension?: TeamServerExtension<X>;
  /** 调用者（本地验签得到的 `sub`） */
  readonly userId: string;
  readonly partition: TeamCommitPartition;
  /** 当前时刻（毫秒），默认 `Date.now()` */
  readonly now?: number;
  /** 第一次登记工作台时用的合并规则，默认 {@link teamDefaultMergePolicy} */
  readonly defaultPolicy?: TeamMergePolicy;
  /**
   * 只有此刻还能审核的人的要求修改阻塞合并，默认关：打开后，审核者不再是带 review 的有效成员期间，他的要求修改不再阻塞
   * （见 `teamCommitHandler()` 的同名选项）
   */
  readonly onlyActiveReviewersBlock?: boolean;
}

/** 一次 PR 列表至多交回的条数。 */
const listLimit = 100;

const workbenchOf = (stored: TeamStoredWorkbench): TeamWorkbench => ({
  ...stored,
  protection: teamProtectionOf(stored.policy)
});

/**
 * 调用者的有效成员状态（锁住成员行）；不是有效成员即 `forbidden`。只读查询（US-342，`read-engine.ts`）共用。
 *
 * @internal
 */
export async function callerOf<X>(store: TeamPullStore, context: TeamPullContext<X>): Promise<TeamMemberState> {
  const [caller] = await store.members(context.partition.teamId, [context.userId]);
  demandCommit(caller, 'forbidden', '不是这个团队的有效成员');
  return caller;
}

function demandPermission(caller: TeamMemberState, permission: string, message: string): void {
  demandCommit(caller.permissions.includes(permission), 'forbidden', message, { problem: `needs_${permission}` });
}

async function workbenchIn(store: TeamPullStore, partition: TeamCommitPartition): Promise<TeamStoredWorkbench> {
  const workbench = await store.readWorkbench(partition);
  demandCommit(workbench, 'state', '这个分区还没有登记工作台', { problem: 'no_workbench' });
  return workbench;
}

async function pullIn(store: TeamPullStore, partition: TeamCommitPartition, pullId: string): Promise<TeamPull> {
  const pull = await store.readPull(partition, pullId, true);
  demandCommit(pull, 'not_found', '数据 PR 不存在', { pullId });
  return pull;
}

/**
 * 请求指纹：命令名、目标与去掉操作 ID 和 `meta` 的请求，带 `meta` 时再加它的规范化 JSON，SHA-256。
 * 不带 `meta` 的指纹与 US-334 之前逐字节相同。
 */
async function fingerprintOf(
  command: string,
  target: string,
  body: { readonly operationId: string; readonly meta?: TeamJsonObject }
): Promise<string> {
  const rest = Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'operationId' && key !== 'meta'));
  const text = JSON.stringify([command, target, rest, ...teamMetaPrint(body.meta ?? null)]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * 一条命令在事务里的身份：调用者、当前时刻与操作 ID（读 PR 没有操作 ID）。
 *
 * @internal
 */
export interface CommandIdentity {
  readonly caller: TeamMemberState;
  readonly now: number;
  readonly operationId: string | null;
}

/**
 * 一条 PR 命令在事务里调扩展钩子的入口：工作台在一个事务里只读一次；不装扩展（或没有对应的钩子）时什么都不做、不读存储。
 * 只读查询（US-342）的列表与收件箱也用它推导入口，与读 PR 同一份推导。
 *
 * @internal
 */
export class PullHooks<X> {
  readonly #context: TeamPullContext<X>;
  readonly #store: TeamPullStore;
  readonly #app: TeamAppBinding<X>;
  readonly #identity: CommandIdentity;
  #workbench: Promise<TeamStoredWorkbench> | null = null;
  #generated: TeamGeneratedDelta | null = null;

  constructor(context: TeamPullContext<X>, store: TeamPullStore, app: TeamAppBinding<X>, identity: CommandIdentity) {
    this.#context = context;
    this.#store = store;
    this.#app = app;
    this.#identity = identity;
  }

  /** 工作台；没登记即 `state`（`no_workbench`）。 */
  workbench(): Promise<TeamStoredWorkbench> {
    this.#workbench ??= workbenchIn(this.#store, this.#context.partition);
    return this.#workbench;
  }

  /** 记下这个事务里刚生成的候选：钩子的 `readCandidateDelta` 直接用它的结果增量，不按历史重算。 */
  generated(candidate: TeamCandidate, delta: TeamRecordDelta): void {
    const { partition } = this.#context;
    this.#generated = { partition, pullId: candidate.pullId, candidateId: candidate.candidateId, delta };
  }

  /** 掌舵人：扩展给的，或 PR 作者。 */
  async steward(pull: TeamPull): Promise<string> {
    const hook = this.#context.extension?.pullSteward;
    if (hook === undefined) return pull.authorId;
    const context = await this.#hookContext();
    return callHook('pullSteward', async () => stewardFrom(await hook(context, pull)));
  }

  /** 开 PR（新建与重开）之前的扩展检查。 */
  async opening(opening: TeamPullOpening): Promise<void> {
    const hook = this.#context.extension?.beforeOpenPull;
    if (hook === undefined) return;
    const context = await this.#hookContext();
    await callHook('beforeOpenPull', () => hook(context, opening));
  }

  /**
   * 交给 {@link teamPullStatus} 的推导；不装扩展为 `undefined`（推导与之前相同）。
   *
   * @param blockers - 是否求扩展的合并阻塞（合并与读 PR 求，审核不求）
   */
  derive(blockers: boolean): TeamPullDerivations | undefined {
    if (this.#context.extension === undefined) return undefined;
    return {
      steward: pull => this.steward(pull),
      excluded: (pull, candidate) => this.#excluded(pull, candidate),
      blockers: blockers ? (pull, status) => this.#blockers(pull, status) : null
    };
  }

  /**
   * 平台的锁与回执查找之后、平台的任何校验与写入之前（ADMIN-US-290 P-E2）。目标 PR 按命令自己读它的写法先锁住再交给钩子，
   * 不存在时是 `null`（钩子放行之后平台以 `not_found` 拒绝）。
   *
   * @param name - 外层的命令名
   * @param target - 目标 PR；工作台与建 PR 的命令为空串
   * @param command - 解析过的请求
   */
  async beforeCommand(
    name: TeamPullCommandName,
    target: string,
    command: { readonly operationId: string }
  ): Promise<void> {
    const hook = this.#context.extension?.beforePullCommand;
    if (hook === undefined) return;
    const pull = target === '' ? null : await this.#store.readPull(this.#context.partition, target, true);
    // 请求都由 JSON.parse 的结果解析而来，类型上只是没有索引签名
    const input = structuredClone(command) as unknown as TeamJsonObject;
    const { operationId } = command;
    const context = { ...this.#base(), app: this.#app.read(), operationId, caller: this.#identity.caller };
    await callHook('beforePullCommand', () => hook(context, { name, input, pull: structuredClone(pull) }));
  }

  /** 重放之前：平台的调用者与指纹核对已通过。 */
  async replay(operationId: string, replay: TeamReplayEvent): Promise<void> {
    const hook = this.#context.extension?.beforeReplay;
    if (hook === undefined) return;
    const context = { ...this.#base(), app: this.#app.read(), operationId, caller: this.#identity.caller };
    await callHook('beforeReplay', () => hook(context, replay));
  }

  /** 平台写完之后、通知与回执之前：唯一写应用存储的钩子。 */
  async afterCommand(operationId: string, event: TeamCommandEvent): Promise<TeamCommandEffects> {
    const hook = this.#context.extension?.afterCommand;
    if (hook === undefined) return {};
    const context = { ...this.#base(), app: this.#app.write(), operationId, caller: this.#identity.caller };
    return effectsFrom(await callHook('afterCommand', () => hook(context, event)), false);
  }

  async #excluded(pull: TeamPull, candidate: TeamCandidate | null): Promise<readonly string[]> {
    const hook = this.#context.extension?.excludedReviewers;
    if (hook === undefined) return [];
    const context = await this.#hookContext();
    return callHook('excludedReviewers', async () => excludedFrom(await hook(context, pull, candidate)));
  }

  async #blockers(pull: TeamPull, status: TeamPullStatusView): Promise<readonly TeamExtensionBlocker[]> {
    const hook = this.#context.extension?.mergeBlockers;
    if (hook === undefined) return [];
    const context = await this.#hookContext();
    return callHook('mergeBlockers', async () => blockersFrom(await hook(context, pull, status)));
  }

  #base() {
    const { partition, userId } = this.#context;
    return { reads: hookReadsOf(this.#store, this.#generated), partition, userId, now: this.#identity.now };
  }

  /** PR 钩子的上下文：在调钩子之前建好（读工作台出的平台错误不算扩展的错误）。 */
  async #hookContext(): Promise<TeamPullHookContext<X>> {
    const store = this.#store;
    const { teamId } = this.#context.partition;
    return {
      ...this.#base(),
      app: this.#app.read(),
      operationId: this.#identity.operationId,
      caller: this.#identity.caller,
      workbench: await this.workbench(),
      members: async userIds => {
        const found = await store.members(teamId, [...new Set(userIds)].sort());
        return new Map(found.map(member => [member.userId, member] as const));
      }
    };
  }
}

/** 一条写命令在事务里的现场。 */
interface CommandScope<X> {
  readonly store: TeamPullStore;
  readonly caller: TeamMemberState;
  readonly now: number;
  readonly hooks: PullHooks<X>;
}

/** 一条写命令的结果：交回的结果、给扩展的事件与平台自己的通知。 */
interface CommandOutcome<T> {
  readonly result: T;
  readonly event: TeamCommandEvent;
  readonly announce: TeamAnnounce;
}

/** 交给扩展的 `meta` 只在装了扩展时接受（每条命令相同）。 */
function demandMetaAllowed<X>(context: TeamPullContext<X>, meta: TeamJsonObject | undefined): void {
  demandCommit(context.extension !== undefined || meta === undefined, 'invalid', '请求字段不合法', {
    problem: 'invalid_request',
    field: 'meta'
  });
}

/**
 * 一条有回执的命令：锁团队行、确认调用者是有效成员；同一调用者以同一操作 ID 发同一请求时原样返回回执
 * （先确认他此刻仍能读，Admin 协作契约 C06；装了扩展时再经 `beforeReplay`），换了请求即 `idempotency`；否则先问
 * `beforePullCommand`（ADMIN-US-290 P-E2），再执行 `work`，调 `afterCommand`，发这条命令唯一的一次团队频道通知，记下回执。
 * 平台没有改动、扩展也没有要通知的（同状态的 `transition`，P-E5）时不发：通知要加团队行的修订号。
 * 不装扩展时带 `meta` 即 `invalid`，不开事务。
 * 回执按调用者区分：别人用过同一个操作 ID 不算数（合并的操作 ID 团队里谁都推得出，不能让别人抢先占住）。
 */
async function withReceipt<X, T extends object>(
  context: TeamPullContext<X>,
  command: TeamPullCommandName,
  target: string,
  body: { readonly operationId: string; readonly meta?: TeamJsonObject },
  work: (scope: CommandScope<X>) => Promise<CommandOutcome<T>>
): Promise<TeamWithExtension<T>> {
  demandMetaAllowed(context, body.meta);
  const now = context.now ?? Date.now();
  const expired = new Date(now - teamCommitReceiptRetentionMs);
  const fingerprint = await fingerprintOf(command, target, body);
  return runExtended(context.database, context.extension, async (store, app) => {
    const { partition, userId } = context;
    demandCommit(await store.lockTeam(partition.teamId), 'forbidden', '不是这个团队的有效成员');
    const caller = await callerOf(store, context);
    const hooks = new PullHooks(context, store, app, { caller, now, operationId: body.operationId });
    const previous = await store.readPullReceipt(partition, userId, body.operationId, expired);
    if (previous) {
      demandCommit(
        previous.actorId === userId && previous.requestFingerprint === fingerprint,
        'idempotency',
        '这个操作 ID 已经用于另一个请求'
      );
      await hooks.replay(body.operationId, { command, target, input: body, stored: previous.receipt });
      return previous.receipt as TeamWithExtension<T>;
    }
    await hooks.beforeCommand(command, target, body);
    const outcome = await work({ store, caller, now, hooks });
    const effects = await hooks.afterCommand(body.operationId, outcome.event);
    const announce = mergeAnnounce(outcome.announce, effects.announce);
    if (announce.kinds.length > 0 || announce.ids.length > 0)
      await store.announce(partition.teamId, announce.kinds, announce.ids);
    const result = effects.output === undefined ? outcome.result : { ...outcome.result, extension: effects.output };
    const stored = { actorId: userId, requestFingerprint: fingerprint, receipt: result };
    await store.writePullReceipt(partition, body.operationId, stored, new Date(now), expired);
    return result;
  });
}

/** 主干头（`null` 即主干还不存在）是一个空的根，或主干还不存在：登记工作台之前主干上不能有业务数据。 */
async function assertEmptyHead(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  head: string | null
): Promise<void> {
  if (head === null) return;
  const [commit] = await store.readCommitRecords(partition, [head]);
  const empty = commit !== undefined && commit.parentIds.length === 0 && commit.units.length === 0;
  demandCommit(empty, 'state', '主干上已有不经合并写下的提交', { problem: 'trunk_not_empty', head });
}

/** 锁住主干（与上传同一把引用锁）并确认它还不存在，或只有一个空的根。 */
async function assertTrunkEmpty(store: TeamPullStore, partition: TeamCommitPartition, trunk: string): Promise<void> {
  const state = await store.lockRef(partition, trunk);
  await assertEmptyHead(store, partition, state?.head ?? null);
}

/**
 * 登记 schema 清单的一个新版本（第一次登记即建工作台）：只有 manage 成员能登记；版本号必须大于当前版本；
 * 现有共享数据必须全部通过新版本的检查，否则拒绝并列出不合法的记录。新版本让进行中的候选全部过期。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param command - 解析过的请求
 * @returns 登记之后的工作台（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`、`state`（`schema_version_not_newer`、`trunk_not_empty`）、
 *   `invalid`（`schema_violations`：`details.violations` 列出不合法的记录，`details.total` 是总数）
 *
 * @public
 */
export function registerTeamSchema<X = void>(
  context: TeamPullContext<X>,
  command: TeamSchemaCommand
): Promise<TeamWithExtension<TeamWorkbench>> {
  return withReceipt(context, 'schema', '', command, async ({ store, caller }) => {
    const { partition } = context;
    demandPermission(caller, 'manage', '只有带 manage 的成员能登记 schema');
    const current = await store.readWorkbench(partition);
    const trunk = current?.trunk ?? command.trunk ?? 'main';
    demandCommit(command.trunk === null || command.trunk === trunk, 'invalid', '工作台的主干名不能改', {
      problem: 'trunk_fixed',
      trunk
    });
    demandCommit(
      !current || command.schema.version > current.schema.version,
      'state',
      'schema 版本号必须大于当前版本',
      {
        problem: 'schema_version_not_newer',
        version: current?.schema.version
      }
    );
    if (!current) await assertTrunkEmpty(store, partition, trunk);
    const records = await store.allRecords(partition);
    const findings = await checkTeamRecords(command.schema, records, [], teamRecordLookupOf(records));
    demandNoFindings(findings, '现有共享数据不满足新的 schema 版本');
    const workbench: TeamStoredWorkbench = {
      trunk,
      schema: command.schema,
      policy: current?.policy ?? context.defaultPolicy ?? teamDefaultMergePolicy,
      policyRevision: current?.policyRevision ?? 1
    };
    await store.writeWorkbench(partition, workbench, context.userId, true);
    await store.insertAudit(partition, {
      kind: 'schema',
      pullId: null,
      candidateId: null,
      commitId: null,
      actorId: context.userId,
      details: { version: command.schema.version, previous: current?.schema.version ?? null }
    });
    const result = workbenchOf(workbench);
    return {
      result,
      event: { command: 'schema', before: current, input: command, result },
      announce: { kinds: ['workbench'], ids: [partition.appId] }
    };
  });
}

/**
 * 部署登记 schema 的输入（US-340）：不经成员会话，部署脚本在服务端连接上调用（与 `rx_team.ensure_team()` 同一类可信操作）。
 *
 * @public
 */
export interface TeamSchemaDeployment<X = void> {
  /** 存储：与命令入口同一种（`pgCommitDatabase()` / `pgTeamDatabase()`，连接以 `rx_team_commands` 的成员登录） */
  readonly database: TeamPullDatabase<X>;
  readonly partition: TeamCommitPartition;
  /**
   * 部署身份：`deploy:` 加发布号（字母或数字开头，至多 120 位字母、数字与 `._:@+/-`，如 `deploy:r1`），记进审计、schema 历史与
   * 工作台的修改者；前缀保证它与任何成员的用户标识都不相同
   */
  readonly deployId: string;
  /** schema 清单：按 {@link assertTeamSchema} 校验 */
  readonly schema: TeamSchemaManifest;
  /** 主干名：第一次登记时缺省 `main`，之后给了就必须与工作台的相同 */
  readonly trunk?: string;
  /** 第一次登记时采用的合并规则，默认 {@link teamDefaultMergePolicy}；按设规则的同一套解析校验 */
  readonly defaultPolicy?: TeamMergePolicy;
}

/**
 * 部署登记的结果（US-340）。
 *
 * @public
 */
export interface TeamSchemaDeployResult {
  /** 是否写了：`false` 即同编号同内容的重跑，工作台、schema 历史、审计与团队修订号都没动，也不发通知 */
  readonly changed: boolean;
  /** 登记之后（没写时是原样）的工作台 */
  readonly workbench: TeamWorkbench;
}

/**
 * 预演的结果（US-340）：与登记被拒时 `details` 里的 `total` 与 `violations` 同形。
 *
 * @public
 */
export interface TeamSchemaPreview {
  /** 同编号同内容：登记会是无变化的重跑，不再检查数据（此时总数为 0） */
  readonly unchanged: boolean;
  /** 不满足新清单的检查发现总数 */
  readonly total: number;
  /** 检查发现（至多 100 条），按记录、字段与问题排序 */
  readonly violations: readonly TeamCheckFinding[];
}

/** 部署身份：`deploy:` 加发布号。 */
const deployIdPattern = /^deploy:[A-Za-z0-9][A-Za-z0-9._:@+/-]{0,119}$/;

/** 部署登记与预演共用的输入：校验过的分区、清单与主干名。 */
interface SchemaTarget {
  readonly partition: TeamCommitPartition;
  readonly schema: TeamSchemaManifest;
  readonly trunk: string | undefined;
}

/** 校验部署登记与预演的输入：分区、清单（{@link assertTeamSchema}）与主干名，不碰存储。 */
function schemaTargetOf(input: Pick<TeamSchemaDeployment<unknown>, 'partition' | 'schema' | 'trunk'>): SchemaTarget {
  const { partition, schema, trunk } = input;
  const invalid = (field: string) => ({ problem: 'invalid_request', field });
  demandCommit(isTeamCommitPartition(partition), 'invalid', '请求字段不合法', invalid('partition'));
  assertTeamSchema(schema);
  demandCommit(trunk === undefined || isTeamCommitRef(trunk), 'invalid', '请求字段不合法', invalid('trunk'));
  return { partition, schema, trunk };
}

/** 一次部署登记在事务里的判定：同编号同内容即 `unchanged`；否则是要写的工作台、它之前的工作台与新清单下的检查发现。 */
type DeployPlan =
  | { readonly kind: 'unchanged'; readonly current: TeamStoredWorkbench }
  | {
      readonly kind: 'register';
      readonly current: TeamStoredWorkbench | null;
      readonly next: TeamStoredWorkbench;
      readonly findings: readonly TeamCheckFinding[];
    };

/**
 * 部署登记与预演共用的判定：主干名不能改；同编号时内容（规范化的 JSON，键序无关）相同即无变化、不同即 `state`；否则版本号必须
 * 更大，第一次登记时主干还不存在或只有空的根（`headOf` 交出主干头：登记锁住引用再读，预演只读）；现有共享数据按新清单检查。
 */
async function deployPlanOf(
  store: TeamPullStore,
  target: SchemaTarget,
  headOf: (trunk: string) => Promise<string | null>,
  defaultPolicy: TeamMergePolicy | undefined
): Promise<DeployPlan> {
  const { partition, schema } = target;
  const current = await store.readWorkbench(partition);
  const trunk = current?.trunk ?? target.trunk ?? 'main';
  demandCommit(target.trunk === undefined || target.trunk === trunk, 'invalid', '工作台的主干名不能改', {
    problem: 'trunk_fixed',
    trunk
  });
  if (current?.schema.version === schema.version) {
    demandCommit(
      canonicalJson(current.schema) === canonicalJson(schema),
      'state',
      '这个版本号的 schema 已经登记过，内容不同',
      { problem: 'schema_content_differs', version: schema.version }
    );
    return { kind: 'unchanged', current };
  }
  demandCommit(!current || schema.version > current.schema.version, 'state', 'schema 版本号必须大于当前版本', {
    problem: 'schema_version_not_newer',
    version: current?.schema.version
  });
  if (!current) await assertEmptyHead(store, partition, await headOf(trunk));
  const records = await store.allRecords(partition);
  const findings = await checkTeamRecords(schema, records, [], teamRecordLookupOf(records));
  const next: TeamStoredWorkbench = {
    trunk,
    schema,
    policy: current?.policy ?? defaultPolicy ?? teamDefaultMergePolicy,
    policyRevision: current?.policyRevision ?? 1
  };
  return { kind: 'register', current, next, findings };
}

/**
 * 部署登记 schema（US-340）：不经成员会话、不要任何成员资格，操作者记为部署身份。锁团队行 → 读工作台 →（第一次登记时）锁主干
 * 引用，与成员命令、上传同一组锁。
 *
 * - 第一次登记即建工作台：主干还不存在或只有一个空的根，采用 `defaultPolicy`（缺省平台默认规则）；
 * - 同编号同内容（规范化的 JSON，键序无关）的重跑无变化：不写工作台、schema 历史与审计，团队修订号不变、不发通知，`changed` 为假；
 * - 同编号不同内容、编号更低都以 `state` 拒绝；
 * - 新版本必须让现有共享数据全部通过检查，否则以 `invalid`（`schema_violations`）拒绝、什么都不写；通过时写工作台、schema 历史与
 *   审计（操作者都是部署身份），发团队频道的 `changed`（`workbench`），进行中的候选随新版本过期。
 *
 * 不经命令入口的扩展钩子，也不记回执：幂等由「同编号同内容无变化」保证。
 *
 * @param deployment - 见 {@link TeamSchemaDeployment}
 * @returns 见 {@link TeamSchemaDeployResult}
 * @throws {@link TeamCommitError} `invalid`（`invalid_request`：`details.field` 是 `partition`、`deployId` 或 `trunk`；
 *   `invalid_schema`；`trunk_fixed`；`schema_violations`：`details.violations` 列出至多 100 条，`details.total` 是总数）、
 *   `not_found`（`no_team`）、`state`（`schema_content_differs`、`schema_version_not_newer`、`trunk_not_empty`）
 *
 * @example
 * ```ts
 * // 部署脚本：服务端连接池以 rx_team_commands 的成员登录，与命令入口用同一种存储
 * const database = pgCommitDatabase(pool);
 * const target = { database, partition: { teamId: 'acme', appId: 'prices' }, schema: teamSchemaOf([Price], 3) };
 * const preview = await previewTeamSchema(target);
 * if (preview.total > 0) throw new Error(`${preview.total} 条共享数据不满足新清单`);
 * const { changed } = await deployTeamSchema({ ...target, deployId: `deploy:${release}` });
 * ```
 *
 * @public
 */
export async function deployTeamSchema<X = void>(deployment: TeamSchemaDeployment<X>): Promise<TeamSchemaDeployResult> {
  const target = schemaTargetOf(deployment);
  const { deployId } = deployment;
  demandCommit(deployIdPattern.test(deployId), 'invalid', '请求字段不合法', {
    problem: 'invalid_request',
    field: 'deployId'
  });
  const defaultPolicy =
    deployment.defaultPolicy === undefined ? undefined : parseTeamMergePolicy(deployment.defaultPolicy);
  return deployment.database.transaction(async store => {
    const { partition } = target;
    demandCommit(await store.lockTeam(partition.teamId), 'not_found', '团队不存在', { problem: 'no_team' });
    const lockedHead = async (trunk: string) => (await store.lockRef(partition, trunk))?.head ?? null;
    const plan = await deployPlanOf(store, target, lockedHead, defaultPolicy);
    if (plan.kind === 'unchanged') return { changed: false, workbench: workbenchOf(plan.current) };
    demandNoFindings(plan.findings, '现有共享数据不满足新的 schema 版本');
    await store.writeWorkbench(partition, plan.next, deployId, true);
    await store.insertAudit(partition, {
      kind: 'schema',
      pullId: null,
      candidateId: null,
      commitId: null,
      actorId: deployId,
      details: { version: plan.next.schema.version, previous: plan.current?.schema.version ?? null }
    });
    await store.announce(partition.teamId, ['workbench'], [partition.appId]);
    return { changed: true, workbench: workbenchOf(plan.next) };
  });
}

/**
 * 预演部署登记（US-340）：与 {@link deployTeamSchema} 同一套判定（主干名、同编号的内容、版本号、第一次登记时主干为空、清单形状），
 * 对主干现有数据按新清单跑登记时的全部检查，交回不合规的记录与总数；什么都不写、不加锁，也不核对团队是否存在（部署时团队不存在以
 * `not_found` 拒绝）。部署登记照样在自己的事务里重新检查：预演之后有合并改了主干，以部署时的结论为准。
 *
 * @param preview - 存储、分区、清单与（可选的）主干名，同 {@link TeamSchemaDeployment}
 * @returns 见 {@link TeamSchemaPreview}
 * @throws {@link TeamCommitError} `invalid`（`invalid_request`、`invalid_schema`、`trunk_fixed`）、
 *   `state`（`schema_content_differs`、`schema_version_not_newer`、`trunk_not_empty`）
 *
 * @public
 */
export async function previewTeamSchema<X = void>(
  preview: Pick<TeamSchemaDeployment<X>, 'database' | 'partition' | 'schema' | 'trunk'>
): Promise<TeamSchemaPreview> {
  const target = schemaTargetOf(preview);
  return preview.database.transaction(async store => {
    const head = (trunk: string) => store.readHead(target.partition, trunk);
    const plan = await deployPlanOf(store, target, head, undefined);
    if (plan.kind === 'unchanged') return { unchanged: true, total: 0, violations: [] };
    return { unchanged: false, ...teamViolationsOf(plan.findings) };
  });
}

/**
 * 指定审核人（US-337）：都必须是持有 review 的有效成员；不合格的按在规则里第一次出现的顺序逐个列出（`not_member`：不在团队里、
 * 已停用、邮箱未验证或没有 read；`needs_review`：有效成员但没有 review），整笔拒绝。成员行经 {@link TeamPullStore.members}
 * 以 `FOR SHARE` 锁住（团队行之后、与读调用者同一种锁）；没有指定审核人时不读。
 */
async function assertStageReviewers(store: TeamPullStore, teamId: string, policy: TeamMergePolicy): Promise<void> {
  const named = [...new Set(policy.stages.flatMap(stage => stage.reviewers))];
  if (named.length === 0) return;
  const found = new Map((await store.members(teamId, [...named].sort())).map(member => [member.userId, member]));
  const reviewers = named.flatMap(userId => {
    const member = found.get(userId);
    if (member === undefined) return [{ userId, problem: 'not_member' }];
    return member.permissions.includes('review') ? [] : [{ userId, problem: 'needs_review' }];
  });
  demandCommit(reviewers.length === 0, 'invalid', '指定的审核人必须是持有 review 的有效成员', {
    problem: 'invalid_reviewers',
    reviewers
  });
}

/**
 * 修改合并规则：只有 manage 成员能改，带预期的规则版本；指定的审核人必须都是持有 review 的有效成员（US-337）。每次修改规则版本
 * 加一并写审计，进行中的候选与批准随之全部过期。规则按请求原样存下、原样交回（旧形状不补标识与前置）。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param command - 解析过的请求
 * @returns 修改之后的工作台（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`、`state`（`no_workbench`）、`conflict`（规则版本已变）、
 *   `invalid`（`invalid_reviewers`：`details.reviewers` 逐个列出不合格的审核人与原因）
 *
 * @public
 */
export function setTeamMergePolicy<X = void>(
  context: TeamPullContext<X>,
  command: TeamPolicyCommand
): Promise<TeamWithExtension<TeamWorkbench>> {
  return withReceipt(context, 'policy', '', command, async ({ store, caller, hooks }) => {
    const { partition } = context;
    demandPermission(caller, 'manage', '只有带 manage 的成员能改合并规则');
    const current = await hooks.workbench();
    demandCommit(current.policyRevision === command.expectedRevision, 'conflict', '合并规则已经被别人改过', {
      policyRevision: current.policyRevision
    });
    await assertStageReviewers(store, partition.teamId, command.policy);
    const workbench = { ...current, policy: command.policy, policyRevision: current.policyRevision + 1 };
    await store.writeWorkbench(partition, workbench, context.userId, false);
    await store.insertAudit(partition, {
      kind: 'policy',
      pullId: null,
      candidateId: null,
      commitId: null,
      actorId: context.userId,
      details: { from: current.policy, to: command.policy, policyRevision: workbench.policyRevision }
    });
    const result = workbenchOf(workbench);
    return {
      result,
      event: { command: 'policy', before: current, input: command, result },
      announce: { kinds: ['workbench'], ids: [partition.appId] }
    };
  });
}

/**
 * 读工作台：团队的有效成员能读；没登记为 `null`。规则按读出形状交回（US-337）：每个阶段都带标识与前置，旧形状的按先后推出
 * （标识取阶段名，前置是前一个阶段）。
 *
 * @param context - 见 {@link TeamPullContext}
 * @returns 工作台
 *
 * @public
 */
export function readTeamWorkbench<X = void>(context: TeamPullContext<X>): Promise<TeamWorkbench | null> {
  return context.database.transaction(async store => {
    await callerOf(store, context);
    const workbench = await store.readWorkbench(context.partition);
    return workbench && workbenchOf({ ...workbench, policy: resolvedPolicy(workbench.policy) });
  });
}

/** 一步执行完的结果（US-338）：交回的结果、给扩展的事件、平台的通知，以及这一步之后的 PR（组合命令接着用）。 */
interface StepOutcome<T, E extends TeamCommandEvent = TeamCommandEvent> extends CommandOutcome<T> {
  readonly event: E;
  readonly pull: TeamPull;
}

type ReviewEvent = Extract<TeamCommandEvent, { readonly command: 'review' }>;
type MergeEvent = Extract<TeamCommandEvent, { readonly command: 'merge' }>;

/** 预期的来源头（US-338，一步送审与一键合并）：给了就必须与事务里读到的相同，否则 `stale`。 */
function demandSourceHead(actual: string, expected: string | null): void {
  demandCommit(expected === null || actual === expected, 'stale', '来源分支已经前进，请按新的来源头送审', {
    problem: 'source_moved',
    source: actual
  });
}

/** PR 上的描述（US-339）：空串即没有描述，不出现在 PR 上。 */
const describedAs = (description: string | undefined): { readonly description?: string } =>
  description === undefined || description === '' ? {} : { description };

/** 草稿还没送审（US-339）：审核、合并、开启自动合并与审核者刷新都以 `state`（`draft`）拒绝。 */
function demandReady(pull: TeamPull, message: string): void {
  demandCommit(pull.draft !== true, 'state', message, { problem: 'draft' });
}

/**
 * 新 PR 的标识（Admin ADMIN-US-290 阶段 C 的平台后续 P1）：客户端选定的，或服务端生成的 UUID。客户端选定的标识不能已被这个分区里
 * 任何状态（打开、关闭、已合并）的 PR 用过，否则 `state`（`pull_id_taken`）。在这里明确核对、不靠主键冲突：平台表上的 23505 会被
 * 当成可重试的 `unavailable`。调用方持着团队行，建 PR 的命令都在它之下排队，读到的是已提交的 PR。
 */
async function pullIdFor(store: TeamPullStore, partition: TeamCommitPartition, requested: string | undefined) {
  if (requested === undefined) return crypto.randomUUID();
  const existing = await store.readPull(partition, requested, false);
  demandCommit(existing === null, 'state', '这个数据 PR 标识已经用过', { problem: 'pull_id_taken', pullId: requested });
  return requested;
}

/**
 * 建 PR 这一步（建 PR、一步送审与一键合并共用）。`expectedSourceHead` 给了时，来源头与它不同即 `stale`。客户端选定的标识在
 * `pull_exists` 之后核对（{@link pullIdFor}）。
 */
async function createStep<X>(
  context: TeamPullContext<X>,
  { store, caller, now, hooks }: CommandScope<X>,
  command: TeamPullCreateCommand,
  expectedSourceHead: string | null
): Promise<StepOutcome<TeamPull>> {
  const { partition } = context;
  demandPermission(caller, 'edit', '只有带 edit 的成员能建数据 PR');
  const workbench = await hooks.workbench();
  demandCommit(command.sourceRef !== workbench.trunk, 'invalid', '来源不能是主干', { problem: 'source_is_trunk' });
  const sourceHead = await sourceHeadOf(store, partition, workbench, command.sourceRef);
  demandSourceHead(sourceHead, expectedSourceHead);
  const { sourceRef, title } = command;
  await hooks.opening({ kind: 'create', sourceRef, sourceHead, title, meta: command.meta ?? null });
  const open = await store.openPullOf(partition, command.sourceRef);
  demandCommit(open === null, 'state', '这条来源已经有打开着的数据 PR', {
    problem: 'pull_exists',
    pullId: open?.pullId
  });
  const pullId = await pullIdFor(store, partition, command.pullId);
  const at = new Date(now).toISOString();
  const pull: TeamPull = {
    pullId,
    sourceRef: command.sourceRef,
    title: command.title,
    ...describedAs(command.description),
    authorId: caller.userId,
    state: 'open',
    ...(command.draft === true ? { draft: true as const } : {}),
    revision: 1,
    candidateId: null,
    mergeCommitId: null,
    mergedBy: null,
    autoMerge: null,
    createdAt: at,
    updatedAt: at
  };
  await store.insertPull(partition, pull);
  return {
    result: pull,
    pull,
    event: { command: 'create', input: command, result: pull },
    announce: { kinds: ['pulls'], ids: [pull.pullId] }
  };
}

/**
 * 来源引用的头：必须存在。压缩合并的工作台上（US-336）连同引用的状态一起读：被压缩合并过的来源是终态，以 `state`
 * （`source_merged`，带合并它的 PR）拒绝；双父合并的工作台照旧只读头，语句与之前相同。
 */
async function sourceHeadOf(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  workbench: TeamStoredWorkbench,
  sourceRef: string
): Promise<string> {
  if (teamMergeMethodOf(workbench.policy) === 'merge') {
    const head = await store.readHead(partition, sourceRef);
    demandCommit(head, 'state', '来源引用不存在', { problem: 'no_source' });
    return head;
  }
  const state = await store.readRefState(partition, sourceRef);
  demandCommit(state, 'state', '来源引用不存在', { problem: 'no_source' });
  demandSourceOpen(state, sourceRef);
  return state.head;
}

/**
 * 建数据 PR：带 edit 的成员把一条任务分支（已上传的引用）提交合并；同一条来源引用同时至多一个打开着的 PR（草稿也算）。
 * 可带描述、建为草稿（US-339）：草稿不能审核、不能合并，转为待审核之后照常（{@link setTeamPullDraft}）。
 * 装了扩展时，`beforeOpenPull` 在来源检查之后、`pull_exists` 之前运行，拿到请求里的 `meta`。
 * 可带客户端选定的 PR 标识（Admin ADMIN-US-290 阶段 C 的平台后续 P1）：在 `pull_exists` 之后核对，这个分区里任何状态的 PR 用过即
 * `state`（`pull_id_taken`，带这个标识）；不带时服务端生成 UUID。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param command - 解析过的请求；不装扩展时不能带 `meta`
 * @returns 新 PR（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`、`invalid`（`source_is_trunk`；不装扩展时带了 `meta`）、
 *   `state`（`no_workbench`、`no_source`、`pull_exists`、`pull_id_taken`；压缩合并的工作台上来源已被合并时 `source_merged`，US-336）
 *
 * @public
 */
export function createTeamPull<X = void>(
  context: TeamPullContext<X>,
  command: TeamPullCreateCommand
): Promise<TeamWithExtension<TeamPull>> {
  return withReceipt(context, 'create', '', command, scope => createStep(context, scope, command, null));
}

/** 两个头：来源引用与主干都必须存在。 */
async function headsOf(store: TeamPullStore, partition: TeamCommitPartition, pull: TeamPull, trunk: string) {
  const [source, target] = await Promise.all([
    store.readHead(partition, pull.sourceRef),
    store.readHead(partition, trunk)
  ]);
  demandCommit(source, 'state', '来源引用不存在', { problem: 'no_source' });
  demandCommit(target, 'state', '主干不存在', { problem: 'no_trunk' });
  return { source, target };
}

/** 掌舵：掌舵人（PR 作者，或扩展给的）带 edit，或带 merge。 */
const steers = (caller: TeamMemberState, steward: string) =>
  (caller.userId === steward && caller.permissions.includes('edit')) || caller.permissions.includes('merge');

/**
 * 不能掌舵的调用者只能刷新（US-339，Admin 协作契约 C04 修订 ①）：持有 review、PR 已有候选（否则照旧 `needs_steer`），不带冲突
 * 选择（`refresh_only`），PR 不是草稿（`draft`）。候选是否已过期在核对 PR 修订号之后判定：两人同时刷新时后到的得到 `conflict`。
 */
function demandRefresher(pull: TeamPull, caller: TeamMemberState, command: TeamCandidateCommand): void {
  demandCommit(
    caller.permissions.includes('review') && pull.candidateId !== null,
    'forbidden',
    '只有 PR 作者（带 edit）或带 merge 的成员能生成候选',
    { problem: 'needs_steer' }
  );
  demandCommit(command.resolutions.length === 0, 'forbidden', '只有 review 的成员只能刷新候选，不能提交冲突选择', {
    problem: 'refresh_only'
  });
  demandReady(pull, '草稿还没送审，审核者不能刷新候选');
}

/** PR 的当前候选；还没有为 `undefined`。 */
async function currentCandidateOf(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  pull: TeamPull
): Promise<TeamCandidate | undefined> {
  if (pull.candidateId === null) return undefined;
  const [candidate] = await store.readCandidates(partition, [pull.candidateId]);
  return candidate;
}

/** 审核者刷新时的当前候选：按事务里读到的两个头仍是当前的即 `state`（`candidate_current`），以免随手重算让别人的批准失效。 */
async function staleCandidate(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  heads: TeamCandidateHeads
): Promise<TeamCandidate> {
  const candidate = await currentCandidateOf(store, partition, pull);
  if (candidate === undefined) throw new Error(`The current candidate of ${pull.pullId} is missing`);
  demandCommit(!teamCandidateCurrent(candidate, heads, workbench), 'state', '候选仍是当前的，不需要刷新', {
    problem: 'candidate_current',
    candidateId: candidate.candidateId
  });
  return candidate;
}

/** 生成候选这一步的结果：另带这次计算，同一个事务里接着合并时用它。 */
interface CandidateOutcome extends StepOutcome<TeamCandidate> {
  readonly computed: TeamCandidateComputation;
}

/**
 * 生成候选这一步（生成候选、一步送审与一键合并共用）。`expectedSourceHead` 给了时，候选绑定的来源头与它不同即 `stale`。
 */
async function candidateStep<X>(
  context: TeamPullContext<X>,
  { store, caller, now, hooks }: CommandScope<X>,
  pullId: string,
  command: TeamCandidateCommand,
  expectedSourceHead: string | null
): Promise<CandidateOutcome> {
  const { partition } = context;
  const pull = await pullIn(store, partition, pullId);
  demandCommit(pull.state === 'open', 'state', '数据 PR 不是打开状态', { problem: 'not_open', state: pull.state });
  const steering = steers(caller, await hooks.steward(pull));
  if (!steering) demandRefresher(pull, caller, command);
  demandCommit(pull.revision === command.expectedRevision, 'conflict', '数据 PR 已经被别人改过', {
    revision: pull.revision
  });
  const workbench = await hooks.workbench();
  const heads = await headsOf(store, partition, pull, workbench.trunk);
  demandSourceHead(heads.source, expectedSourceHead);
  const stale = steering ? undefined : await staleCandidate(store, partition, workbench, pull, heads);
  const computed = await computeTeamCandidate(store, partition, workbench, heads, command.resolutions);
  const previous = steering ? await currentCandidateOf(store, partition, pull) : stale;
  const { resolutions } = command;
  const createdBy = caller.userId;
  const candidate = teamCandidateOf({ pullId, workbench, heads, resolutions, computed, createdBy, now, previous });
  await store.insertCandidate(partition, candidate);
  hooks.generated(candidate, computed.delta);
  const next: TeamPull = {
    ...pull,
    candidateId: candidate.candidateId,
    revision: pull.revision + 1,
    updatedAt: candidate.createdAt
  };
  await store.updatePull(partition, next);
  const { delta, sideCommitIds } = computed;
  return {
    result: candidate,
    computed,
    pull: next,
    event: {
      command: 'candidate',
      before: pull,
      previous: previous ?? null,
      input: command,
      delta,
      sideCommitIds,
      result: candidate
    },
    announce: { kinds: ['pulls'], ids: [pullId] }
  };
}

/**
 * 生成（或重新生成）候选：掌舵人（PR 作者，或扩展给的；带 edit）或带 merge 的成员随时可以生成并提交冲突选择；只有 review 的成员
 * 只能刷新已过期的候选（US-339）：PR 已有候选、不是草稿、不带冲突选择，候选仍是当前的时以 `state`（`candidate_current`）拒绝。
 * 带预期的 PR 修订号，拒绝并发覆盖（两人同时刷新时后到的得到 `conflict`）。候选不可变，之前的候选留作历史，它们上面的检查与批准
 * 不再授权新候选（C04）。生成候选不触发自动合并（US-338：自动合并只在批准时触发）。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求
 * @returns 新候选（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`（`needs_steer`、`refresh_only`）、`not_found`、
 *   `state`（`not_open`、`draft`、`candidate_current` 等）、`conflict`（PR 修订号已变）、`ancestry`、`invalid`、
 *   `limit`（改动的记录超过 {@link teamCandidateRecordLimit} 条，`too_many_records`）
 *
 * @public
 */
export function generateTeamCandidate<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  command: TeamCandidateCommand
): Promise<TeamWithExtension<TeamCandidate>> {
  return withReceipt(context, 'candidate', pullId, command, scope =>
    candidateStep(context, scope, pullId, command, null)
  );
}

/** 回避的问题名：平台自己的回避（作者、来源提交的作者、手动取值的人）是 `self_review`，只因扩展回避的是 `excluded_reviewer`。 */
const exclusionOf = (platform: boolean) => ({ problem: platform ? 'self_review' : 'excluded_reviewer' });

/**
 * 批准：候选必须是当前的、可批准的；调用者有 review、不在回避名单上、列在某个阶段里，且他合格的阶段里有前置都已凑齐的
 * （否则 `stage_waiting`，`details.waiting` 是他合格的第一个阶段在等的阶段标识，US-337）。
 */
function assertApproval(
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  status: TeamPullStatus,
  caller: TeamMemberState,
  command: TeamReviewCommand
): void {
  demandCommit(
    command.candidateId === pull.candidateId && status.current,
    'stale',
    '候选已经不是当前的，请按新候选审核',
    {
      candidateId: pull.candidateId
    }
  );
  demandCommit(approvable(status), 'state', '候选还有冲突或检查没通过，不能批准', { problem: 'not_approvable' });
  demandPermission(caller, 'review', '只有带 review 的成员能审核');
  const own = status.platformExcluded.has(caller.userId);
  demandCommit(
    !status.excluded.has(caller.userId),
    'forbidden',
    own ? '不能批准自己的数据 PR' : '回避名单上的成员不能批准',
    exclusionOf(own)
  );
  demandCommit(teamListedInStages(workbench.policy, caller.userId), 'forbidden', '不在任何审批阶段的名单里', {
    problem: 'not_a_stage_reviewer'
  });
  const waiting = teamStageWaiting(workbench.policy, status.aggregate.stages, caller.userId);
  demandCommit(waiting.length === 0, 'blocked', '前置的审批阶段还没凑齐', { reasons: ['stage_waiting'], waiting });
}

/** 要求修改：调用者有 review、列在某个阶段里，不是作者、来源提交的作者、掌舵人，也不在扩展的回避名单上。 */
function assertChangeRequest(
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  status: TeamPullStatus,
  caller: TeamMemberState
): void {
  demandPermission(caller, 'review', '只有带 review 的成员能审核');
  const own = authoredBy(pull, status.candidate, caller.userId);
  demandCommit(
    !status.authored.has(caller.userId),
    'forbidden',
    own ? '不能审核自己的数据 PR' : '回避名单上的成员不能审核',
    exclusionOf(own)
  );
  demandCommit(teamListedInStages(workbench.policy, caller.userId), 'forbidden', '不在任何审批阶段的名单里', {
    problem: 'not_a_stage_reviewer'
  });
}

/** 撤销别人的要求修改：调用者有 manage 与 review、不在回避名单上；被撤销者的要求修改仍生效；理由必填。 */
function assertDismissal(status: TeamPullStatus, caller: TeamMemberState, reviewerId: string): void {
  demandPermission(caller, 'manage', '只有带 manage 与 review 的成员能撤销阻塞意见');
  demandPermission(caller, 'review', '只有带 manage 与 review 的成员能撤销阻塞意见');
  const own = status.platformExcluded.has(caller.userId);
  demandCommit(
    !status.excluded.has(caller.userId),
    'forbidden',
    own ? '不能撤销自己数据 PR 上的阻塞意见' : '回避名单上的成员不能撤销阻塞意见',
    exclusionOf(own)
  );
  demandCommit(status.aggregate.changesRequestedBy.includes(reviewerId), 'state', '这名审核者没有仍生效的要求修改', {
    problem: 'nothing_to_dismiss'
  });
}

/** 审核这一步（审核与批准并合并共用）：交回的 PR 是审核之前读到的（审核不改 PR 行）。 */
async function reviewStep<X>(
  context: TeamPullContext<X>,
  { store, caller, now, hooks }: CommandScope<X>,
  pullId: string,
  command: TeamReviewCommand
): Promise<StepOutcome<TeamReview, ReviewEvent>> {
  const { partition } = context;
  const pull = await pullIn(store, partition, pullId);
  const dismissal = command.verdict === 'dismiss';
  // 关闭而未合并的 PR 上仍能撤销要求修改（US-339）：它按分支延续（扩展计算时），挡着同一分支上的下一个 PR
  const reviewable = pull.state === 'open' || (dismissal && pull.state === 'closed');
  demandCommit(reviewable, 'state', '数据 PR 不是打开状态', { problem: 'not_open', state: pull.state });
  if (!dismissal) demandReady(pull, '草稿还没送审，不能审核');
  const workbench = await hooks.workbench();
  const status = await teamPullStatus(store, context, workbench, pull, [], hooks.derive(false));
  if (command.verdict === 'approve') assertApproval(workbench, pull, status, caller, command);
  if (command.verdict === 'request_changes') assertChangeRequest(workbench, pull, status, caller);
  if (command.verdict === 'dismiss') assertDismissal(status, caller, command.reviewerId ?? '');
  const subject = command.verdict === 'dismiss' ? (command.reviewerId ?? '') : caller.userId;
  const revision = teamReviewRevision(status.reviews, subject);
  demandCommit(revision === command.expectedRevision, 'conflict', '审核状态已经变了，请刷新', { revision });
  const review: Omit<TeamReview, 'seq'> = {
    reviewerId: caller.userId,
    verdict: command.verdict,
    candidateId: command.verdict === 'dismiss' ? null : command.candidateId,
    generation: caller.generation,
    dismissedReviewerId: command.verdict === 'dismiss' ? command.reviewerId : null,
    reason: command.reason,
    createdAt: new Date(now).toISOString()
  };
  const seq = await store.insertReview(partition, pullId, review);
  if (command.verdict === 'dismiss')
    await store.insertAudit(partition, {
      kind: 'dismiss',
      pullId,
      candidateId: pull.candidateId,
      commitId: null,
      actorId: caller.userId,
      details: { reviewerId: command.reviewerId, reason: command.reason }
    });
  const recorded: TeamReview = { ...review, seq };
  const aggregate = aggregateWith(workbench, status, caller, recorded);
  return {
    result: recorded,
    pull,
    event: { command: 'review', pull, input: command, result: recorded, aggregate },
    announce: { kinds: ['pulls'], ids: [pullId] }
  };
}

/**
 * 自动合并复核不过（US-338）：清掉开启状态（PR 修订号不变），批准照常记下，结果与事件带失效原因。
 */
async function autoMergeLapsed<X>(
  context: TeamPullContext<X>,
  { store, now }: CommandScope<X>,
  reviewed: StepOutcome<TeamReview, ReviewEvent>,
  lapse: TeamAutoMergeLapse
): Promise<CommandOutcome<TeamReviewResult>> {
  const { pull } = reviewed;
  await store.updatePull(context.partition, { ...pull, autoMerge: null, updatedAt: new Date(now).toISOString() });
  return {
    result: { ...reviewed.result, autoMergeLapsed: lapse },
    event: { ...reviewed.event, autoMerge: { outcome: 'lapsed', lapse } },
    announce: reviewed.announce
  };
}

/**
 * 批准写入之后的自动合并（US-338，Admin ADMIN-US-263 AC#6）：PR 没开启时什么都不做。复核开启者——仍是有效成员、持有 read 与 merge、
 * 权限代次未变（成员行在团队行与 PR 行之后以 `FOR SHARE` 读），再复核来源头未变；复核不过即清掉开启状态、只记批准。复核通过且合并
 * 条件全部满足（与合并同一份推导 {@link teamPullStatus}，含扩展的阻塞）时，在同一个事务里以开启者的身份走合并这一步；条件不全时
 * 开启状态保留——自动合并只在批准时触发，之后别的命令让条件凑齐也不触发。
 */
async function autoMergeAfter<X>(
  context: TeamPullContext<X>,
  scope: CommandScope<X>,
  reviewed: StepOutcome<TeamReview, ReviewEvent>
): Promise<CommandOutcome<TeamReviewResult>> {
  const { pull } = reviewed;
  const flag = pull.autoMerge;
  if (flag === null) return reviewed;
  const { store, hooks } = scope;
  const { partition } = context;
  const { enabledBy } = flag;
  const [enabler] = await store.members(partition.teamId, [enabledBy]);
  if (enabler === undefined || enabler.generation !== flag.generation || !enabler.permissions.includes('merge'))
    return autoMergeLapsed(context, scope, reviewed, { enabledBy, reason: 'permission' });
  if ((await store.readHead(partition, pull.sourceRef)) !== flag.sourceHead)
    return autoMergeLapsed(context, scope, reviewed, { enabledBy, reason: 'source_updated' });
  const workbench = await hooks.workbench();
  const status = await teamPullStatus(store, context, workbench, pull, [], hooks.derive(true));
  const { candidate } = status;
  if (candidate === null || status.blockers.length > 0) return reviewed;
  const command: TeamMergeCommand = {
    operationId: reviewed.event.input.operationId,
    candidateId: candidate.candidateId,
    expectedSourceHead: candidate.source,
    expectedTargetHead: candidate.target
  };
  const trigger = { trigger: 'auto_merge', triggeredBy: scope.caller.userId };
  const merged = await mergeStep(context, scope, pull.pullId, command, enabler, trigger);
  return {
    result: { ...reviewed.result, autoMerged: merged.result },
    event: { ...reviewed.event, autoMerge: { outcome: 'merged', merge: merged.event } },
    announce: mergeAnnounce(reviewed.announce, merged.announce)
  };
}

/**
 * 审核：批准当前候选、要求修改，或撤销别人的要求修改（Admin 协作契约 C05）。带预期的审核修订号（批准与要求修改是自己的，
 * 撤销是被撤销者的），并发的旧请求被拒；审核记录由服务端编号、只追加。批准与要求修改要 PR 打开着且不是草稿（US-339，草稿以
 * `state`、`draft` 拒绝）；撤销在关闭而未合并的 PR 上同样可以（US-339），照旧要 manage 与 review、写理由并写审计。PR 开启了自动合并时（US-338），批准写入之后在同一个事务里
 * 复核并按条件合并（见结果的 `autoMerged` 与 `autoMergeLapsed`），回执是审核者的。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求
 * @returns 记下的审核，可能带自动合并的回执或失效原因（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`（`self_review`、扩展回避的 `excluded_reviewer` 等）、`stale`、
 *   `state`（`not_open`、`draft`、`not_approvable`、`nothing_to_dismiss`）、`blocked`（`stage_waiting`）、`conflict`
 *
 * @public
 */
export function reviewTeamPull<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  command: TeamReviewCommand
): Promise<TeamWithExtension<TeamReviewResult>> {
  return withReceipt(context, 'review', pullId, command, async scope => {
    const reviewed = await reviewStep(context, scope, pullId, command);
    return command.verdict === 'approve' ? autoMergeAfter(context, scope, reviewed) : reviewed;
  });
}

/** 合并前锁住来源引用与主干（按名字排序，与上传同一把锁），核对它们仍是候选与请求预期的头。 */
async function lockHeads(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  pull: TeamPull,
  workbench: TeamStoredWorkbench,
  expected: { readonly candidate: TeamCandidate; readonly command: TeamMergeCommand }
) {
  const refs = [pull.sourceRef, workbench.trunk].sort();
  const states = new Map<string, Awaited<ReturnType<TeamPullStore['lockRef']>>>();
  for (const ref of refs) states.set(ref, await store.lockRef(partition, ref));
  const source = states.get(pull.sourceRef) ?? null;
  const trunk = states.get(workbench.trunk) ?? null;
  const { candidate, command } = expected;
  const details = { source: source?.head ?? null, target: trunk?.head ?? null };
  demandCommit(trunk, 'stale', '主干不存在', details);
  demandCommit(
    source?.head === candidate.source &&
      trunk.head === candidate.target &&
      command.expectedSourceHead === candidate.source &&
      command.expectedTargetHead === candidate.target,
    'stale',
    '来源头或主干头已经变了，请重新生成候选',
    details
  );
  return trunk;
}

/**
 * 重算的结果必须与候选生成时一字不差：同一个共同起点、同一个摘要指纹；结果相对主干有改动（否则 `empty`，US-339）；没有冲突、
 * 检查通过；再加上扩展的阻塞（`extension` 排在最后，细节在 `details.extension`）。
 */
function assertRecomputed(candidate: TeamCandidate, computed: TeamCandidateComputation, status: TeamPullStatus): void {
  demandCommit(
    computed.base === candidate.base && computed.digest === candidate.digest,
    'stale',
    '重算的结果与候选不一致，请重新生成候选',
    { problem: 'recomputed_differs' }
  );
  // 空合并（US-339）：没有冲突而结果相对主干没有改动，不写空版本；先于审核的阻塞报出，PR 可以关闭
  demandCommit(
    computed.conflicts.length > 0 || teamDeltaSize(computed.delta) > 0,
    'empty',
    '候选相对主干没有改动，没有可合并的内容；这个数据 PR 可以关闭',
    { problem: 'empty_result' }
  );
  const reasons: TeamMergeBlocker[] = status.blockers.filter(blocker => blocker !== 'stale' && blocker !== 'extension');
  if (computed.conflicts.length > 0 && !reasons.includes('conflicts')) reasons.push('conflicts');
  if (computed.findings.length > 0 && !reasons.includes('checks_failed')) reasons.push('checks_failed');
  const extension = status.extensionBlockers.length > 0 ? { extension: status.extensionBlockers } : {};
  if (status.extensionBlockers.length > 0) reasons.push('extension');
  demandCommit(reasons.length === 0, 'blocked', '合并条件没满足', {
    reasons,
    changesRequestedBy: status.aggregate.changesRequestedBy,
    stages: status.aggregate.stages,
    ...extension
  });
}

/**
 * 写合并提交：单元是合并结果相对原主干头的增量，作者是合并人，说明是 `message`（扩展的 `mergeMessage` 给的，或平台的默认写法，
 * ADMIN-US-290 P3）。双父合并的第一父是原主干头、第二父是来源头；压缩合并（US-336）只有一个父（原主干头）、种类是 `normal`（交换
 * 格式要求它至少有一个单元：没有改动的合并在重算核对时已以 `empty` 拒绝，US-339），连同候选引用记进主干，来源引用标为终态。交回
 * 合并提交与主干内容的改动。
 */
async function writeMergeCommit(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  merger: string,
  merging: {
    readonly pull: TeamPull;
    readonly candidate: TeamCandidate;
    readonly squash: boolean;
    readonly message: string;
  },
  computed: TeamCandidateComputation,
  now: number
) {
  const { pull, candidate, squash, message } = merging;
  const units = teamUnitsOf(computed.delta, () => crypto.randomUUID(), computed.order);
  const draft = {
    commitId: crypto.randomUUID(),
    parentIds: squash ? [candidate.target] : [candidate.target, candidate.source],
    kind: squash ? ('normal' as const) : ('merge' as const),
    message,
    authorId: merger,
    createdAt: new Date(now),
    units
  };
  const record = { ...draft, contentFingerprint: computeCommitExchangeRecordFingerprint(draft) };
  await store.insertCommits(partition, [record], merger);
  // 主干内容按合并提交的单元改：与设备导入这个合并提交时套用的是同一组补丁
  const content = new Map(computed.targetContent);
  applyTeamUnits(content, record.units);
  const changed = [...computed.delta.inserts, ...computed.delta.updates.map(update => update.after)];
  const upserts = changed.flatMap(item => content.get(teamRecordKeyText(item)) ?? []);
  await store.writeRecords(partition, upserts, computed.delta.deletes);
  const { candidateId } = candidate;
  const squashed = squash ? { candidateId, pullId: pull.pullId, sourceRef: pull.sourceRef } : undefined;
  await store.recordMerge(partition, record.commitId, computed.sideCommitIds, squashed);
  return { commitId: record.commitId, upserts, deletes: computed.delta.deletes };
}

/** 压缩合并的回执里带的候选引用（US-336）。 */
const squashOf = (pull: TeamPull, candidate: TeamCandidate, commitId: string): TeamSquashMerge => ({
  commitId,
  pullId: pull.pullId,
  candidateId: candidate.candidateId,
  sourceRef: pull.sourceRef,
  sourceHead: candidate.source
});

/**
 * 合并这一步（合并、一键合并、批准并合并与自动合并共用）：合并人是 `merger`（合并命令是调用者，自动合并是开启者）；`trigger`
 * 并进合并审计的细节（组合命令写明是哪一个，US-338；合并命令不带）。合并清掉开启着的自动合并。
 *
 * `made` 是同一个事务里刚为这个候选做的计算（一键合并）：给了就用它，不再重算一遍。团队行从那时起一直锁着，主干的内容只有合并改得动、合并
 * 都要先取这把锁，两个头取得引用锁之后仍要与候选绑定的相同，重算出来的只会是同一份。别的合并用的候选是以前的事务生成的，照旧重算核对。
 */
async function mergeStep<X>(
  context: TeamPullContext<X>,
  { store, now, hooks }: CommandScope<X>,
  pullId: string,
  command: TeamMergeCommand,
  merger: TeamMemberState,
  trigger: Readonly<Record<string, string>>,
  made?: TeamCandidateComputation
): Promise<StepOutcome<TeamMergeReceipt, MergeEvent>> {
  const { partition } = context;
  demandPermission(merger, 'merge', '只有带 merge 的成员能合并');
  const pull = await pullIn(store, partition, pullId);
  demandCommit(pull.state === 'open', 'state', '数据 PR 不是打开状态', { problem: 'not_open', state: pull.state });
  demandReady(pull, '草稿还没送审，不能合并');
  demandCommit(pull.candidateId === command.candidateId, 'stale', '候选已经不是当前的，请按新候选合并', {
    candidateId: pull.candidateId
  });
  const workbench = await hooks.workbench();
  const status = await teamPullStatus(store, context, workbench, pull, [], hooks.derive(true));
  const { candidate } = status;
  demandCommit(candidate, 'stale', '候选不存在', { candidateId: pull.candidateId });
  demandCommit(
    candidate.schemaVersion === workbench.schema.version && candidate.policyRevision === workbench.policyRevision,
    'stale',
    'schema 或合并规则已经变了，请重新生成候选',
    { problem: 'rules_changed' }
  );
  const trunk = await lockHeads(store, partition, pull, workbench, { candidate, command });
  const heads = { source: candidate.source, target: candidate.target };
  const computed = made ?? (await computeTeamCandidate(store, partition, workbench, heads, candidate.resolutions));
  assertRecomputed(candidate, computed, status);
  // 候选绑定规则版本（上面已核对），合并的形状就是生成候选时的那一种
  const squash = teamMergeMethodOf(workbench.policy) === 'squash';
  const message = mergeMessageOf(context.extension?.mergeMessage, pull);
  const merging = { pull, candidate, squash, message };
  const written = await writeMergeCommit(store, partition, merger.userId, merging, computed, now);
  const mergeCommitId = written.commitId;
  const revision = await store.writeRef(partition, workbench.trunk, mergeCommitId, trunk, merger.userId);
  const next: TeamPull = {
    ...pull,
    state: 'merged',
    mergeCommitId,
    mergedBy: merger.userId,
    autoMerge: null,
    revision: pull.revision + 1,
    updatedAt: new Date(now).toISOString()
  };
  await store.updatePull(partition, next);
  await store.insertAudit(partition, {
    kind: 'merge',
    pullId,
    candidateId: candidate.candidateId,
    commitId: mergeCommitId,
    actorId: merger.userId,
    details: {
      base: candidate.base,
      source: candidate.source,
      target: candidate.target,
      digest: candidate.digest,
      schemaVersion: candidate.schemaVersion,
      policyRevision: candidate.policyRevision,
      policy: workbench.policy,
      stages: status.aggregate.stages,
      sourceAuthors: candidate.sourceAuthors,
      authorId: pull.authorId,
      ...(squash ? { mergeMethod: 'squash' } : {}),
      ...trigger
    }
  });
  const receipt = { pullId, candidateId: candidate.candidateId, mergeCommitId, trunk: workbench.trunk, revision };
  const result: TeamMergeReceipt = squash ? { ...receipt, squash: squashOf(pull, candidate, mergeCommitId) } : receipt;
  const { delta, sideCommitIds } = computed;
  const records = { upserts: written.upserts, deletes: written.deletes };
  return {
    result,
    pull: next,
    event: { command: 'merge', before: pull, input: command, candidate, delta, sideCommitIds, records, result },
    announce: { kinds: ['refs', 'pulls'], ids: [workbench.trunk, pullId] }
  };
}

/**
 * 合并（Admin 协作契约 C06）：唯一写共享数据、主干头与合并审计的入口。带 PR 的候选、预期的来源头与主干头与幂等键；
 * 同一键重发已成功的合并返回原回执（不因主干已经前进而重新合并），同一键配别的候选或参数被拒。
 * 装了扩展时，合并阻塞在团队行之下、锁引用之前求值，`afterCommand` 拿到写进主干内容的改动。
 * 工作台是压缩合并（US-336）时主干上写一个单父版本、回执带 `squash`，审计的细节多一项 `mergeMethod: 'squash'`。
 * 草稿不能合并（US-339，`state`、`draft`）；候选相对主干没有改动时以 `empty` 拒绝、不写空版本（US-339），PR 可以关闭。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求
 * @returns 回执（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`、`not_found`、`state`（`not_open`、`draft`）、
 *   `empty`（候选相对主干没有改动，`empty_result`，US-339）、`stale`（候选不是当前的、头变了、重算不一致）、
 *   `blocked`（`details.reasons` 列出阻塞原因：`conflicts`、`checks_failed`、`changes_requested`、`approvals_missing`、
 *   `extension`）、`idempotency`
 *
 * @public
 */
export function mergeTeamPull<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  command: TeamMergeCommand
): Promise<TeamWithExtension<TeamMergeReceipt>> {
  return withReceipt(context, 'merge', pullId, command, scope =>
    mergeStep(context, scope, pullId, command, scope.caller, {})
  );
}

/** 组合命令里建 PR 这一步的请求：一步送审与一键合并的请求去掉预期的来源头（客户端选定的 PR 标识照带，ADMIN-US-290 P1）。 */
const createOf = (command: TeamSubmitCommand): TeamPullCreateCommand => ({
  operationId: command.operationId,
  sourceRef: command.sourceRef,
  title: command.title,
  ...(command.description === undefined ? {} : { description: command.description }),
  ...(command.meta === undefined ? {} : { meta: command.meta }),
  ...(command.pullId === undefined ? {} : { pullId: command.pullId })
});

/** 组合命令里生成候选这一步的请求：刚建的 PR 的修订号，没有冲突选择。 */
const candidateOf = (command: TeamSubmitCommand, pull: TeamPull): TeamCandidateCommand => ({
  operationId: command.operationId,
  expectedRevision: pull.revision,
  resolutions: []
});

/**
 * 一步送审（US-338）：建 PR 并生成候选，一个事务、一条回执。带预期的来源头：建 PR 时读到的来源头与候选绑定的来源头都必须是它，
 * 否则 `stale`，PR、候选与回执都不写。规则与分开的两条命令相同（带 edit、来源不是主干、同一来源至多一个打开着的 PR，装了扩展时
 * `beforeOpenPull` 拿到 `meta`、掌舵人决定谁能生成候选）；有冲突也成功，候选带着冲突等作者裁决。可带客户端选定的 PR 标识（同
 * {@link createTeamPull}，ADMIN-US-290 P1）。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param command - 解析过的请求（{@link parseTeamSubmitCommand}）；不装扩展时不能带 `meta`
 * @returns 带候选的 PR 与候选（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `stale`（`source_moved`，`details.source` 是事务里读到的来源头），以及建 PR（含 `pull_id_taken`）
 *   与生成候选的错误
 *
 * @public
 */
export function submitTeamPull<X = void>(
  context: TeamPullContext<X>,
  command: TeamSubmitCommand
): Promise<TeamWithExtension<TeamSubmitResult>> {
  return withReceipt(context, 'submit', '', command, async scope => {
    const created = await createStep(context, scope, createOf(command), command.expectedSourceHead);
    const { pullId } = created.pull;
    const generated = await candidateStep(
      context,
      scope,
      pullId,
      candidateOf(command, created.pull),
      command.expectedSourceHead
    );
    const result = { pull: generated.pull, candidate: generated.result };
    return {
      result,
      event: { command: 'submit', input: command, steps: [created.event, generated.event], result },
      announce: mergeAnnounce(created.announce, generated.announce)
    };
  });
}

/** 一键合并的候选必须没有冲突、检查通过：否则整笔拒绝，细节带上冲突与检查发现（事务回滚之后再也读不到这份候选）。 */
function demandClean(candidate: TeamCandidate): void {
  const reasons: TeamMergeBlocker[] = [];
  if (candidate.conflicts.length > 0) reasons.push('conflicts');
  if (candidate.findings.length > 0) reasons.push('checks_failed');
  demandCommit(reasons.length === 0, 'blocked', '合并条件没满足', {
    reasons,
    conflicts: candidate.conflicts,
    findings: candidate.findings
  });
}

/**
 * 一键合并（US-338，Admin ADMIN-US-262 的「合并到主干」）：只在 `direct` 档（零个审批阶段，否则 `forbidden`：需要审核的档位没有
 * 一键合并）；调用者同时持有 edit 与 merge，且是来源分支的作者——新 PR 的掌舵人（平台默认是建 PR 的调用者，应用经扩展的
 * `pullSteward` 收紧，比如只有分支的所有者）。建 PR、生成候选、检查、合并一个事务：带预期的来源头，有冲突或检查有发现即
 * `blocked`，任一步不成整笔回滚，不留打开的 PR 与候选。审计与回执各一条（合并审计的 `trigger` 是 `merge_branch`）。PR 标识总由
 * 服务端生成：请求带了 `pullId` 即 `invalid`（ADMIN-US-290 P1），不开事务。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param command - 解析过的请求（{@link parseTeamSubmitCommand}）；不装扩展时不能带 `meta`，不能带 `pullId`
 * @returns 已合并的 PR、候选与合并的回执（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `invalid`（带了 `pullId`，`details.field` 为 `pullId`）、
 *   `forbidden`（`needs_edit`、`needs_merge`、`review_required`、`not_source_author`）、
 *   `stale`（`source_moved`）、`blocked`（`details.reasons` 为 `conflicts` / `checks_failed`，`details.conflicts` 与
 *   `details.findings` 列出它们；扩展的阻塞同合并），以及建 PR、生成候选与合并的错误
 *
 * @public
 */
export async function mergeTeamBranch<X = void>(
  context: TeamPullContext<X>,
  command: TeamSubmitCommand
): Promise<TeamWithExtension<TeamMergeBranchResult>> {
  demandCommit(command.pullId === undefined, 'invalid', '请求字段不合法', {
    problem: 'invalid_request',
    field: 'pullId'
  });
  return withReceipt(context, 'merge_branch', '', command, async scope => {
    const { caller, hooks } = scope;
    demandPermission(caller, 'edit', '只有同时带 edit 与 merge 的成员能一键合并');
    demandPermission(caller, 'merge', '只有同时带 edit 与 merge 的成员能一键合并');
    const workbench = await hooks.workbench();
    demandCommit(teamProtectionOf(workbench.policy) === 'direct', 'forbidden', '需要审核的档位没有一键合并，请先送审', {
      problem: 'review_required'
    });
    const created = await createStep(context, scope, createOf(command), command.expectedSourceHead);
    demandCommit((await hooks.steward(created.pull)) === caller.userId, 'forbidden', '只有来源分支的作者能一键合并', {
      problem: 'not_source_author'
    });
    const { pullId } = created.pull;
    const generated = await candidateStep(
      context,
      scope,
      pullId,
      candidateOf(command, created.pull),
      command.expectedSourceHead
    );
    const candidate = generated.result;
    demandClean(candidate);
    const merge: TeamMergeCommand = {
      operationId: command.operationId,
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    };
    const trigger = { trigger: 'merge_branch' };
    const merged = await mergeStep(context, scope, pullId, merge, caller, trigger, generated.computed);
    const result = { pull: merged.pull, candidate, merge: merged.result };
    const steps = [created.event, generated.event, merged.event];
    return {
      result,
      event: { command: 'merge_branch', input: command, steps, result },
      announce: mergeAnnounce(mergeAnnounce(created.announce, generated.announce), merged.announce)
    };
  });
}

/**
 * 批准并合并（US-338，Admin ADMIN-US-263 AC#5）：先核对调用者此刻持有 merge（D-19：合并权在触发时核对，不被便捷入口放宽），再在
 * 同一个事务里依次走批准与合并这两步：批准的规则与审核命令相同（当前候选、回避名单、阶段名单与前置、审核修订号），合并的规则与
 * 合并命令相同（预期的来源头与主干头、重算、聚合）；合并条件不全即 `blocked`，批准也不落。开启着的自动合并不在这里触发，合并
 * 本身清掉它；合并人是调用者，合并审计的 `trigger` 是 `approve_merge`。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求（{@link parseTeamApproveMergeCommand}）
 * @returns 记下的批准与合并的回执（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`（`needs_merge`、`self_review` 等）、`stale`、`blocked`（`details.reasons`）、
 *   `conflict`，以及审核与合并的其余错误
 *
 * @public
 */
export function approveAndMergeTeamPull<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  command: TeamApproveMergeCommand
): Promise<TeamWithExtension<TeamApproveMergeResult>> {
  return withReceipt(context, 'approve_merge', pullId, command, async scope => {
    demandPermission(scope.caller, 'merge', '只有带 merge 的成员能批准并合并');
    const { operationId, candidateId, expectedRevision, reason, expectedSourceHead, expectedTargetHead } = command;
    const review: TeamReviewCommand = {
      operationId,
      verdict: 'approve',
      candidateId,
      reviewerId: null,
      reason,
      expectedRevision
    };
    const approved = await reviewStep(context, scope, pullId, review);
    const merge: TeamMergeCommand = { operationId, candidateId, expectedSourceHead, expectedTargetHead };
    const merged = await mergeStep(context, scope, pullId, merge, scope.caller, { trigger: 'approve_merge' });
    const result = { review: approved.result, merge: merged.result };
    return {
      result,
      event: { command: 'approve_merge', input: command, steps: [approved.event, merged.event], result },
      announce: mergeAnnounce(approved.announce, merged.announce)
    };
  });
}

/** 开启自动合并：主干保护不是 `direct`（没有批准可等）、还没开启；记下调用者此刻的权限代次与来源头。 */
async function autoMergeOf<X>(
  context: TeamPullContext<X>,
  { store, caller, now, hooks }: CommandScope<X>,
  pull: TeamPull
): Promise<TeamAutoMerge> {
  demandReady(pull, '草稿还没送审，不能开启自动合并');
  const workbench = await hooks.workbench();
  demandCommit(teamProtectionOf(workbench.policy) !== 'direct', 'state', '直接合并档没有批准可等，不能开启自动合并', {
    problem: 'no_stages'
  });
  demandCommit(pull.autoMerge === null, 'state', '自动合并已经开启', { problem: 'auto_merge_enabled' });
  const sourceHead = await store.readHead(context.partition, pull.sourceRef);
  demandCommit(sourceHead, 'state', '来源引用不存在', { problem: 'no_source' });
  return {
    enabledBy: caller.userId,
    generation: caller.generation,
    sourceHead,
    enabledAt: new Date(now).toISOString()
  };
}

/**
 * 开启或关闭自动合并（US-338，Admin ADMIN-US-263 AC#6）：持有 merge 的成员对打开着的 PR，带预期的 PR 修订号。开启时记下开启者、
 * 他此刻的权限代次与来源头（`direct` 档没有批准可等、已开启再开都以 `state` 拒绝）；关闭可以是开启者本人或任一持有 merge 的成员
 * （没开启时以 `state` 拒绝）。PR 修订号加一。之后的批准怎样触发合并见 {@link reviewTeamPull}。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求（{@link parseTeamAutoMergeCommand}）
 * @returns 改过的 PR（`autoMerge` 是开启状态；装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`（`needs_merge`）、`not_found`、`state`（`not_open`、`no_stages`、
 *   `auto_merge_enabled`、`auto_merge_disabled`；草稿上开启为 `draft`，US-339）、`conflict`（PR 修订号已变）
 *
 * @public
 */
export function setTeamAutoMerge<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  command: TeamAutoMergeCommand
): Promise<TeamWithExtension<TeamPull>> {
  return withReceipt(context, 'auto_merge', pullId, command, async scope => {
    const { store, caller, now } = scope;
    const { partition } = context;
    demandPermission(caller, 'merge', '只有带 merge 的成员能开启或关闭自动合并');
    const pull = await pullIn(store, partition, pullId);
    demandCommit(pull.state === 'open', 'state', '数据 PR 不是打开状态', { problem: 'not_open', state: pull.state });
    demandCommit(pull.revision === command.expectedRevision, 'conflict', '数据 PR 已经被别人改过', {
      revision: pull.revision
    });
    demandCommit(command.enabled || pull.autoMerge !== null, 'state', '自动合并没有开启', {
      problem: 'auto_merge_disabled'
    });
    const autoMerge = command.enabled ? await autoMergeOf(context, scope, pull) : null;
    const next: TeamPull = { ...pull, autoMerge, revision: pull.revision + 1, updatedAt: new Date(now).toISOString() };
    await store.updatePull(partition, next);
    return {
      result: next,
      event: { command: 'auto_merge', before: pull, input: command, result: next },
      announce: { kinds: ['pulls'], ids: [pullId] }
    };
  });
}

/** 关闭或重开这一步（关闭、重开与一步转到目标状态共用）。 */
async function stateStep<X>(
  context: TeamPullContext<X>,
  { store, caller, now, hooks }: CommandScope<X>,
  pullId: string,
  state: 'open' | 'closed',
  command: TeamPullStateCommand
): Promise<StepOutcome<TeamPull>> {
  const { partition } = context;
  const pull = await pullIn(store, partition, pullId);
  demandCommit(
    steers(caller, await hooks.steward(pull)),
    'forbidden',
    '只有 PR 作者（带 edit）或带 merge 的成员能关闭或重开',
    {
      problem: 'needs_steer'
    }
  );
  demandCommit(pull.revision === command.expectedRevision, 'conflict', '数据 PR 已经被别人改过', {
    revision: pull.revision
  });
  const from = state === 'open' ? 'closed' : 'open';
  demandCommit(pull.state === from, 'state', '数据 PR 的状态不允许这个操作', { problem: 'invalid_transition' });
  if (state === 'open') await hooks.opening({ kind: 'reopen', pull });
  const other = state === 'open' ? await store.openPullOf(partition, pull.sourceRef) : null;
  demandCommit(other === null, 'state', '这条来源已经有打开着的数据 PR', { problem: 'pull_exists' });
  const next: TeamPull = {
    ...pull,
    state,
    autoMerge: null,
    revision: pull.revision + 1,
    updatedAt: new Date(now).toISOString()
  };
  await store.updatePull(partition, next);
  return {
    result: next,
    pull: next,
    event: { command: state === 'open' ? 'reopen' : 'close', before: pull, input: command, result: next },
    announce: { kinds: ['pulls'], ids: [pullId] }
  };
}

/**
 * 关闭或重开 PR：掌舵人（PR 作者，或扩展给的；带 edit）或带 merge 的成员，带预期的 PR 修订号。关闭与重开保留审核历史；
 * 重开之后按当前候选与权限重新判定，不直接恢复成可合并（C05）。重开时同一条来源上不能另有打开着的 PR；装了扩展时
 * `beforeOpenPull` 在这条检查之前运行。关闭清掉开启着的自动合并，重开不恢复（US-338）。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param state - `closed` 关闭，`open` 重开
 * @param command - 解析过的请求
 * @returns 改过的 PR（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`、`not_found`、`state`、`conflict`
 *
 * @public
 */
export function setTeamPullState<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  state: 'open' | 'closed',
  command: TeamPullStateCommand
): Promise<TeamWithExtension<TeamPull>> {
  const name = state === 'open' ? 'reopen' : 'close';
  return withReceipt(context, name, pullId, command, scope => stateStep(context, scope, pullId, state, command));
}

/** 一条改 PR 的命令（改标题与描述、转草稿或待审核）在事务里的现场：打开着的 PR、掌舵人、预期的 PR 修订号都已核对。 */
async function steeredPull<X>(
  context: TeamPullContext<X>,
  { store, caller, hooks }: CommandScope<X>,
  pullId: string,
  expectedRevision: number
): Promise<TeamPull> {
  const pull = await pullIn(store, context.partition, pullId);
  demandCommit(pull.state === 'open', 'state', '数据 PR 不是打开状态', { problem: 'not_open', state: pull.state });
  demandCommit(
    steers(caller, await hooks.steward(pull)),
    'forbidden',
    '只有 PR 作者（带 edit）或带 merge 的成员能改它',
    {
      problem: 'needs_steer'
    }
  );
  demandCommit(pull.revision === expectedRevision, 'conflict', '数据 PR 已经被别人改过', { revision: pull.revision });
  return pull;
}

/** 换掉 PR 上的描述与草稿两个可选项（US-339）：没有描述、不是草稿时不出现在 PR 上。 */
function reshaped(pull: TeamPull, description: string | undefined, draft: boolean): TeamPull {
  const { pullId, sourceRef, title, authorId, state, revision, candidateId, mergeCommitId, mergedBy } = pull;
  const { autoMerge, createdAt, updatedAt } = pull;
  return {
    pullId,
    sourceRef,
    title,
    ...describedAs(description),
    authorId,
    state,
    ...(draft ? { draft: true as const } : {}),
    revision,
    candidateId,
    mergeCommitId,
    mergedBy,
    autoMerge,
    createdAt,
    updatedAt
  };
}

/** 改标题与描述这一步（改标题与描述与一步转到目标状态共用）：请求里带了的才改，描述改成空串即去掉。 */
async function editStep<X>(
  context: TeamPullContext<X>,
  scope: CommandScope<X>,
  pullId: string,
  command: TeamPullEditCommand
): Promise<StepOutcome<TeamPull>> {
  const pull = await steeredPull(context, scope, pullId, command.expectedRevision);
  const description = command.description ?? pull.description;
  const next: TeamPull = {
    ...reshaped(pull, description, pull.draft === true),
    title: command.title ?? pull.title,
    revision: pull.revision + 1,
    updatedAt: new Date(scope.now).toISOString()
  };
  await scope.store.updatePull(context.partition, next);
  return {
    result: next,
    pull: next,
    event: { command: 'edit', before: pull, input: command, result: next },
    announce: { kinds: ['pulls'], ids: [pullId] }
  };
}

/**
 * 改标题与描述（US-339）：打开着的 PR，掌舵人（PR 作者，或扩展给的；带 edit）或带 merge 的成员，带预期的 PR 修订号。请求里带了的
 * 才改，描述改成空串即去掉；PR 修订号加一。不碰候选与审核。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求（{@link parseTeamPullEditCommand}）
 * @returns 改过的 PR（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`（`needs_steer`）、`not_found`、`state`（`not_open`）、`conflict`（PR 修订号已变）
 *
 * @public
 */
export function editTeamPull<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  command: TeamPullEditCommand
): Promise<TeamWithExtension<TeamPull>> {
  return withReceipt(context, 'edit', pullId, command, scope => editStep(context, scope, pullId, command));
}

/** 转草稿或待审核这一步（转草稿或待审核与一步转到目标状态共用）。 */
async function draftStep<X>(
  context: TeamPullContext<X>,
  scope: CommandScope<X>,
  pullId: string,
  command: TeamPullDraftCommand
): Promise<StepOutcome<TeamPull>> {
  const pull = await steeredPull(context, scope, pullId, command.expectedRevision);
  demandCommit((pull.draft === true) !== command.draft, 'state', '数据 PR 已经是这个状态', {
    problem: 'invalid_transition'
  });
  const next: TeamPull = {
    ...reshaped(pull, pull.description, command.draft),
    autoMerge: command.draft ? null : pull.autoMerge,
    revision: pull.revision + 1,
    updatedAt: new Date(scope.now).toISOString()
  };
  await scope.store.updatePull(context.partition, next);
  return {
    result: next,
    pull: next,
    event: { command: 'draft', before: pull, input: command, result: next },
    announce: { kinds: ['pulls'], ids: [pullId] }
  };
}

/**
 * 转为草稿或转为待审核（US-339）：打开着的 PR，掌舵人（带 edit）或带 merge 的成员，带预期的 PR 修订号；已是草稿再转草稿、不是草稿
 * 转待审核都以 `state`（`invalid_transition`）拒绝。转为草稿清掉开启着的自动合并（与关闭同理，转回待审核不恢复）。PR 修订号加一。
 * 草稿不能审核、不能合并、不能开启自动合并，审核中推送不为它重算候选；转为待审核之后照常，候选不在这里重算（过期的可以刷新）。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求（{@link parseTeamPullDraftCommand}）
 * @returns 改过的 PR（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`（`needs_steer`）、`not_found`、`state`（`not_open`、`invalid_transition`）、
 *   `conflict`（PR 修订号已变）
 *
 * @public
 */
export function setTeamPullDraft<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  command: TeamPullDraftCommand
): Promise<TeamWithExtension<TeamPull>> {
  return withReceipt(context, 'draft', pullId, command, scope => draftStep(context, scope, pullId, command));
}

/** 还没合并的 PR 此刻处在哪个目标状态。 */
function stageOf(pull: TeamPull): TeamPullTransitionTarget {
  if (pull.state === 'closed') return 'closed';
  return pull.draft === true ? 'draft' : 'review';
}

/** 目标状态之外还带着要改的（标题、描述）或要核对的（冲突选择、来源头）。 */
const carriesMore = (command: TeamPullTransitionCommand): boolean =>
  [command.title, command.description, command.resolutions, command.expectedSourceHead].some(
    value => value !== undefined
  );

/** 一步转到目标状态里的一个单步：拿到操作 ID 与前一步之后的 PR 修订号。 */
type TransitionStep = (at: TeamPullStateCommand) => Promise<StepOutcome<unknown>>;

/** 从此刻的 PR 到目标状态要依次执行的单步：重开 → 改标题与描述 → 转草稿或待审核 → 生成候选；关闭时是改标题与描述 → 关闭。 */
function transitionPlan<X>(
  context: TeamPullContext<X>,
  scope: CommandScope<X>,
  before: TeamPull,
  command: TeamPullTransitionCommand
): TransitionStep[] {
  const { pullId } = before;
  const { to, title, description, resolutions = [], expectedSourceHead = null } = command;
  const plan: TransitionStep[] = [];
  if (before.state === 'closed') plan.push(at => stateStep(context, scope, pullId, 'open', at));
  if (title !== undefined || description !== undefined) {
    const changes = {
      ...(title === undefined ? {} : { title }),
      ...(description === undefined ? {} : { description })
    };
    plan.push(at => editStep(context, scope, pullId, { ...at, ...changes }));
  }
  if (to === 'closed') return [...plan, at => stateStep(context, scope, pullId, 'closed', at)];
  const draft = to === 'draft';
  if ((before.draft === true) !== draft) plan.push(at => draftStep(context, scope, pullId, { ...at, draft }));
  if (draft) return plan;
  return [...plan, at => candidateStep(context, scope, pullId, { ...at, resolutions }, expectedSourceHead)];
}

/**
 * 一步转到目标状态（US-338、US-339 的后续，Admin ADMIN-US-290 E2 的平台后续 P-E5）：打开着或已关闭的 PR 转为待审核（`review`）、草稿
 * （`draft`）或关闭（`closed`），一个事务、一条回执、一次 `beforePullCommand` 与 `afterCommand`（命令名都是 `transition`）。依次执行
 * 用得上的单步，规则与分开的命令相同：重开（已关闭的）→ 改标题与描述（带了的才改）→ 转草稿或待审核（与此刻不同时）→ 生成候选（转为
 * 待审核时，带冲突选择与预期的来源头）；转为关闭时是改标题与描述 → 关闭。PR 修订号按单步逐次加一，任何一步不成整笔回滚。
 *
 * 目标就是此刻的状态时平台什么都不改：PR、候选与团队行都不写，交回没改过的 PR，仍留一条回执、仍调 `afterCommand`（`steps` 为空），
 * 扩展据此记自己的审计；此时还带着标题、描述、冲突选择或来源头即 `state`（`invalid_transition`），不悄悄丢掉它们。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求（{@link parseTeamPullTransitionCommand}）；不装扩展时不能带 `meta`
 * @returns 转完之后的 PR 与生成的候选（没有生成为 `null`；装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`（`needs_steer`）、`not_found`、`conflict`（PR 修订号已变）、`state`（已合并为 `not_open`；
 *   `invalid_transition`；重开的 `pull_exists`）、`stale`（`source_moved`，`details.source` 是事务里读到的来源头），以及生成候选的错误
 *
 * @public
 */
export function transitionTeamPull<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  command: TeamPullTransitionCommand
): Promise<TeamWithExtension<TeamPullTransitionResult>> {
  return withReceipt(context, 'transition', pullId, command, async scope => {
    const { store, caller, hooks } = scope;
    const before = await pullIn(store, context.partition, pullId);
    demandCommit(before.state !== 'merged', 'state', '数据 PR 已经合并', { problem: 'not_open', state: before.state });
    demandCommit(
      steers(caller, await hooks.steward(before)),
      'forbidden',
      '只有 PR 作者（带 edit）或带 merge 的成员能改它的状态',
      { problem: 'needs_steer' }
    );
    demandCommit(before.revision === command.expectedRevision, 'conflict', '数据 PR 已经被别人改过', {
      revision: before.revision
    });
    const settled = stageOf(before) === command.to;
    demandCommit(!settled || !carriesMore(command), 'state', '数据 PR 已经是这个状态', {
      problem: 'invalid_transition'
    });
    let pull = before;
    const steps: StepOutcome<unknown>[] = [];
    for (const step of settled ? [] : transitionPlan(context, scope, before, command)) {
      const outcome = await step({ operationId: command.operationId, expectedRevision: pull.revision });
      steps.push(outcome);
      pull = outcome.pull;
    }
    const events = steps.map(step => step.event);
    const last = events.at(-1);
    const result = { pull, candidate: last?.command === 'candidate' ? last.result : null };
    return {
      result,
      event: { command: 'transition', before, input: command, steps: events, result },
      announce: steps.reduce<TeamAnnounce>((sum, step) => mergeAnnounce(sum, step.announce), { kinds: [], ids: [] })
    };
  });
}

/** 改指来源：掌舵人（PR 作者，或扩展给的）带 edit，或带 manage（US-339）。 */
const retargets = (caller: TeamMemberState, steward: string) =>
  (caller.userId === steward && caller.permissions.includes('edit')) || caller.permissions.includes('manage');

/**
 * 改指来源（US-339，Admin 接替分支 ADMIN-US-256 / ADMIN-US-257）：打开着的 PR 改指另一条来源引用，带预期的 PR 修订号；掌舵人（PR
 * 作者，或扩展给的；带 edit）或持有 manage 的成员。新引用必须存在、不是主干、不是原来的来源、不能已是另一个打开着的 PR 的来源
 * （压缩合并的工作台上也不能是终态的来源）。PR 标识与审核历史保留；当前候选清空（候选与批准随之过期，新候选重新生成）、开启着的
 * 自动合并清掉、PR 修订号加一，审计记下新旧来源与新来源的头。接替的登记与校验是应用的扩展（`afterCommand` 抛错即整笔回滚）。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求（{@link parseTeamPullRetargetCommand}）
 * @returns 改过的 PR（装了扩展时带 `extension`）
 * @throws {@link TeamCommitError} `forbidden`（`needs_retarget`）、`not_found`、`invalid`（`source_is_trunk`、`same_source`）、
 *   `state`（`not_open`、`no_workbench`、`no_source`、`pull_exists`，压缩合并的工作台上 `source_merged`）、`conflict`（PR 修订号已变）
 *
 * @public
 */
export function retargetTeamPull<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  command: TeamPullRetargetCommand
): Promise<TeamWithExtension<TeamPull>> {
  return withReceipt(context, 'retarget', pullId, command, async ({ store, caller, now, hooks }) => {
    const { partition } = context;
    const pull = await pullIn(store, partition, pullId);
    demandCommit(pull.state === 'open', 'state', '数据 PR 不是打开状态', { problem: 'not_open', state: pull.state });
    demandCommit(
      retargets(caller, await hooks.steward(pull)),
      'forbidden',
      '只有 PR 作者（带 edit）或带 manage 的成员能改指来源',
      { problem: 'needs_retarget' }
    );
    demandCommit(pull.revision === command.expectedRevision, 'conflict', '数据 PR 已经被别人改过', {
      revision: pull.revision
    });
    const workbench = await hooks.workbench();
    const { sourceRef } = command;
    demandCommit(sourceRef !== workbench.trunk, 'invalid', '来源不能是主干', { problem: 'source_is_trunk' });
    demandCommit(sourceRef !== pull.sourceRef, 'invalid', '新来源与原来的相同', { problem: 'same_source' });
    const head = await sourceHeadOf(store, partition, workbench, sourceRef);
    const other = await store.openPullOf(partition, sourceRef);
    demandCommit(other === null, 'state', '这条来源已经有打开着的数据 PR', {
      problem: 'pull_exists',
      pullId: other?.pullId
    });
    const next: TeamPull = {
      ...pull,
      sourceRef,
      candidateId: null,
      autoMerge: null,
      revision: pull.revision + 1,
      updatedAt: new Date(now).toISOString()
    };
    await store.updatePull(partition, next);
    await store.insertAudit(partition, {
      kind: 'retarget',
      pullId,
      candidateId: pull.candidateId,
      commitId: null,
      actorId: caller.userId,
      details: { from: pull.sourceRef, to: sourceRef, head }
    });
    return {
      result: next,
      event: { command: 'retarget', before: pull, input: command, result: next },
      announce: { kinds: ['pulls'], ids: [pullId] }
    };
  });
}

/**
 * 读一个数据 PR：团队的有效成员能读。交回当前候选、审核历史、阶段进度、阻塞原因与调用者的入口。装了扩展时掌舵人、回避名单
 * 与（打开着的 PR 的）合并阻塞都按只读的应用存储推导；读 PR 不锁团队行、不写。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @returns 见 {@link TeamPullView}
 * @throws {@link TeamCommitError} `forbidden`、`not_found`、`state`（`no_workbench`）
 *
 * @public
 */
export function readTeamPull<X = void>(context: TeamPullContext<X>, pullId: string): Promise<TeamPullView> {
  return runExtended(context.database, context.extension, async (store, app) => {
    const { partition } = context;
    const caller = await callerOf(store, context);
    const pull = await store.readPull(partition, pullId, false);
    demandCommit(pull, 'not_found', '数据 PR 不存在', { pullId });
    const hooks = new PullHooks(context, store, app, { caller, now: context.now ?? Date.now(), operationId: null });
    const workbench = await hooks.workbench();
    const status = await teamPullStatus(store, context, workbench, pull, [caller.userId], hooks.derive(true));
    return teamPullViewOf(workbench, pull, status, caller);
  });
}

/**
 * 列出分区里的数据 PR（新的在前，至多 100 个）：团队的有效成员能读。
 *
 * @param context - 见 {@link TeamPullContext}
 * @returns PR
 *
 * @public
 */
export function listTeamPulls<X = void>(context: TeamPullContext<X>): Promise<TeamPull[]> {
  return context.database.transaction(async store => {
    await callerOf(store, context);
    return store.listPulls(context.partition, listLimit);
  });
}
