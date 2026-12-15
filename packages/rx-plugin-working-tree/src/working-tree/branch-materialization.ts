/**
 * @fileoverview metadata-only 远端分支的识别、durable staging 与首次物化屏障（FR-044/049）。
 *
 * @remarks
 * `syncBranches()` 只同步 metadata，**不**为远端分支伪造 baseline / `CommitBranchRef`。于是本地
 * 对这样一条分支只知道「它存在」，而它的完整状态在远端。这个模块管的就是从「只知道它存在」
 * 走到「可以切过去」的那一段，三件事分属三个入口：
 *
 * 1. {@link classifyBranchMaterialization}——它现在算哪一种；
 * 2. {@link beginBranchMaterializationStage} / {@link appendBranchMaterializationPage} /
 *    {@link sealBranchMaterializationStage}——把一份冻结下来的远端快照逐页落进 staging，
 *    **三段各占一个事务**；
 * 3. {@link commitBranchMaterialization}——在切换事务里把一份**已经落全**的 staging 变成目标分支的
 *    投影、baseline 与 ref，active 随后由适配器在同一笔事务里翻过去。
 *
 * 四条不可让步的性质：
 *
 * - **判据是分支行上的 `local` / `remote`，不是 HEAD 空不空。** `headCommitId === null` 在远端
 *   分支上给出正确答案，却会把 `enable()` 之前的每一条**本地**分支一并送进远端物化路径——那条
 *   路要拉远端 payload，而本地分支的完整状态就在本机。同理，本地分支缺 ref 是**迁移没跑完**，
 *   必须抛；把两种成因合流到「都当 metadata-only」上，损坏就此无声（FR-049）。
 * - **逐页落库、逐页提交，落全之前不写 `staged`。** 攒在内存里最后一把写，所有「页都在、
 *   `pageCount` 对」的断言照样全绿，代价要到分页崩溃那天才显形：FR-044 要求分页崩溃可恢复，
 *   而没落库的页恢复不了。把三段塞进同一个事务是同一个错的另一种写法——崩在第 7 页时回滚的是
 *   从头行起的全部 7 页。提前写 `staged` 则是反过来——宣布一份半截 payload 可用（data-model.md §2.9）。
 * - **物化与切换同属一笔事务。** 最自然的拆法是「先物化完、再切过去」，中间崩一次就留下一条投影
 *   已经换成目标分支、active 却还在来源分支的现场：用户看见的是别人的数据，而界面上的分支名是
 *   自己的。所以屏障跑在 `adapter.switchBranch()` 的 `prepare` 里——物化、baseline、ref 与
 *   active 翻转（连同按目标分支重建的变更触发器）落在同一笔事务里，同生共死。拒绝路径一律
 *   **零写入零语句**，不是「写了会回滚」——回滚发生在事务边界之外（或者进程崩在中间）留下的
 *   正是那半棵切过去的工作树。
 * - **复核比的是 staging 行上冻结下来的那份意图。** 拿调用方给的水位/scope 重算一个指纹再与自己
 *   比是恒等的，什么都证明不了；分页开始那一刻的意图只有那一行知道，中间漂过没有也只有它知道。
 *   本地配置在冻结之后变没变，则只有来源方答得出来（`resolveIntentDrift`）。
 *
 * **物化那一步由编排层注入 `materialize`，本模块不认识业务实体**：要写进投影的行来自同步层的
 * 快照格式，而来源契约（`BranchMaterializationSource`）住在核心——工作树与同步插件互不依赖，
 * 两端相遇的那张接口只能放在它们共同的依赖里。本模块只管页序、指纹、意图与屏障里的系统行。
 *
 * **本模块只有 {@link BranchNotMaterializedError} 进 `working-tree/index.ts`**：那是切换失败时
 * 调用方要按成因分支处理的错误。其余入口由本包的编排层（`materialize-branch.ts`）调用，与它形态
 * 相同的 `commit/enable-migration.ts` 同样不在 `commit/index.ts` 上——暴露出去等于承诺一份
 * 还没有契约的外部 API。
 */

import type {
  BranchMaterializationIntent,
  BranchMaterializationPage,
  BranchMaterializationPagePayload,
  EntityManager,
  TransactionExecutor
} from '@aiao/rx';
import {
  AiaoRxBranch,
  AiaoRxError,
  branchMaterializationPageFingerprint,
  canonicalMaterializationJson,
  isUniqueConstraintViolation,
  sha256Hex,
  uuid
} from '@aiao/rx';
import { createBranchCommitRows } from '../commit/branch-commit-rows.js';
import { CommitBranchRef } from '../commit/commit-branch-ref.entity.js';
import { CommitErrorCode } from '../commit/commit-error-codes.js';
import { deriveCommitOperationId } from '../commit/commit-idempotency.js';
import { buildCommitRows, SYSTEM_COMMIT_MESSAGES } from '../commit/write-commit.js';
import { bumpActivationRevision } from './activation-cas.js';
import { allocateBranchGeneration } from './activation-state.js';
import { readActiveBranchToken } from './capture-runtime.js';
import { WorkingTreeMaterializationPage } from './working-tree-materialization-page.entity.js';
import { WorkingTreeMaterializationStage } from './working-tree-materialization-stage.entity.js';
import { WorkingTreeState } from './working-tree-state.entity.js';
import { StaleActiveBranchError, type ActiveBranchToken } from './write-entry.js';

/**
 * 一条分支在本地的物化程度。
 *
 * @remarks
 * 做成可辨识联合而不是一个布尔：`metadata_only` 那一支手上**没有** ref 可交，交一个
 * `headCommitId: null` 的占位行出去，调用方就分不清「本地还没有它的历史」与「它的历史是空的」。
 */
export type BranchMaterializationState =
  /** 本地有这条分支的完整提交图入口 */
  | { readonly kind: 'materialized'; readonly ref: CommitBranchRef }
  /** 本地只有它的 metadata，首次切换要先物化（FR-044/049） */
  | { readonly kind: 'metadata_only'; readonly branchId: string };

/** 一次物化被拒的成因；调用方据此决定重试、重新拉一遍还是放弃。 */
export type BranchNotMaterializedReason =
  /** 库里压根没有这条 attempt */
  | 'stage_missing'
  /** 有 attempt，但那份 payload 不完整——`status` 没写成 `staged`，或页数与 `pageCount` 对不上 */
  | 'stage_incomplete'
  /** 调用方手上的水位/scope 与 staging 行上冻结下来的那份不一致 */
  | 'intent_drift'
  /** 目标分支已经有 baseline 了，这次物化没有位置可放 */
  | 'target_already_materialized'
  /** 落库的那批页与它们自己声明的指纹对不上，或页号不是从 0 起的密集序列 */
  | 'stage_tampered'
  /** 这条连接上没有分支物化来源——同步插件没装，或还没连上远端 */
  | 'source_unavailable'
  /** 来源方冻结意图或拉页时抛了（多半是网络）；原始错误挂在 `cause` 上，已落库的页留着等续拉 */
  | 'source_failed'
  /** 这一页的页号已经被另一路追加占了——多半是另一个标签页在续同一份 staging */
  | 'page_conflict';

/**
 * 物化依据不足，整次尝试以 `branch_not_materialized` 全量回滚（FR-044）。
 *
 * @remarks
 * 八个成因的分辨力全在这个类上，所以它不是一个裸 {@link AiaoRxError}：`stage_missing` 要重新拉一遍，
 * `stage_incomplete` 可以接着上次拉，`intent_drift` 要换一份意图重来，`stage_tampered` 要把这份
 * staging 整个丢掉重拉（接着拉只会把坏页留在原地），`page_conflict` 说明另一路正在续同一份
 * staging（它本身没坏，重判一次续用位置再接着拉），`target_already_materialized` 说明这条分支
 * 本来就不该走这条路；`source_unavailable` 与 `source_failed` 与库里的状态无关——前者说的是
 * 这条连接上还没有快照来源（同步插件没装或没连上），后者说的是来源方这一次没给出来（多半是
 * 网络），已落库的页留着，下一次切换接着拉。合并成一个错误码之后，调用方只能一律重来。
 *
 * 抛出时 staging **不被顺手删掉**：那半份 payload 连同它的 `scopeManifest` 正是诊断「上一次为什么
 * 没接上」需要的东西。清理是 FR-044 单列的一条能力（{@link discardMaterializationAttempt}），
 * 是调用方的决定，不是判定的副作用。
 */
export class BranchNotMaterializedError extends AiaoRxError {
  /** 错误码，恒为 {@link CommitErrorCode.branch_not_materialized} */
  readonly code: CommitErrorCode = CommitErrorCode.branch_not_materialized;

  /**
   * @param branchId - 物化失败的目标分支 id
   * @param attemptId - 本次尝试的 attempt id，可据此清理或续用；一次都还没开始时是 `null`
   * @param reason - 成因
   * @param detail - 人读的补充说明
   * @param cause - 来源方抛出的原始错误；只有 `source_failed` 带它
   *
   * @remarks
   * `attemptId` 可空是因为 `source_unavailable`（以及冻结意图时就失败的 `source_failed`）在
   * **任何** attempt 开始之前就判定了：那一刻库里连一行 staging 都没有。给它编一个不存在的 id
   * 的话，用户拿着它去 {@link discardMaterializationAttempt} 会静默成功（清理是幂等的），
   * 于是「这个 id 指向什么」永远问不出答案。
   *
   * `cause` 原样挂着而不是折进 `detail`：网络错误的类型与状态码是调用方决定「稍后重试」还是
   * 「提示用户」的依据，折成字符串之后就只剩一句话了。
   */
  constructor(
    readonly branchId: string,
    readonly attemptId: string | null,
    readonly reason: BranchNotMaterializedReason,
    readonly detail: string,
    override readonly cause?: unknown
  ) {
    super(`分支 '${branchId}' 的物化尝试 '${attemptId ?? '<none>'}' 依据不足（${reason}）：${detail}`);
    this.name = 'BranchNotMaterializedError';
    Object.setPrototypeOf(this, BranchNotMaterializedError.prototype);
  }
}

/**
 * 指纹的域分隔前缀。
 *
 * @remarks
 * 与 `commit-idempotency.ts` 同一个手法：不带域前缀时，另一处恰好也拿「水位 + scope」算摘要的
 * 代码会与本处撞上同一个值，而两边的语义并不相同。
 */
const MATERIALIZATION_FINGERPRINT_DOMAIN = 'rxdb.working-tree.materialization.v1';

/** 算指纹用的编码器；每次现 new 一个是白白的分配。抖音 iOS 没有原生编码器、polyfill 在 import 之后才装，模块顶层不能构造：第一次用到再建。 */
let textEncoder: TextEncoder | undefined;

/** 把一份 sync scope 折成落库的清单形状；顺序照抄配置，不排序也不去重。 */
const scopeManifestOf = (syncScope: readonly string[]): Record<string, unknown> => ({ entities: [...syncScope] });

/**
 * 算一次 attempt 的指纹：只看冻结下来的那份意图。
 *
 * @remarks
 * 续用判定要在**拉页之前**就能比，所以指纹只能算在意图上。把 payload 掺进去，指纹就得等整份
 * 快照落完才有，那时已经没什么可续用的了。
 */
const materializationFingerprint = (
  frozenRemoteWatermark: Record<string, unknown>,
  syncScope: readonly string[]
): string =>
  sha256Hex(
    (textEncoder ??= new TextEncoder()).encode(
      `${MATERIALIZATION_FINGERPRINT_DOMAIN} ${canonicalMaterializationJson(
        frozenRemoteWatermark
      )} ${canonicalMaterializationJson(scopeManifestOf(syncScope))}`
    )
  );

/** 按主键读一条分支行；缺行抛错，不当成「没有这条分支」。 */
const readBranchRow = async (executor: TransactionExecutor, branchId: string): Promise<AiaoRxBranch> => {
  const [row] = await executor.getRepository(AiaoRxBranch).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: branchId }] },
    limit: 1
  });
  if (!row) throw new AiaoRxError(`分支 ${branchId} 的 rx_branch 行不存在，无法判定它的物化程度。`);
  return row;
};

/** 按主键读一条 ref；**不**补行、**不**抛错——「没有这一行」正是这里要区分的一种状态。 */
const findBranchRef = async (executor: TransactionExecutor, branchId: string): Promise<CommitBranchRef | undefined> => {
  const [row] = await executor.getRepository(CommitBranchRef).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: branchId }] },
    limit: 1
  });
  return row;
};

/** 按主键读一条工作树状态行；缺行返回 `undefined`，由调用方决定补不补。 */
const findWorkingTreeState = async (
  executor: TransactionExecutor,
  branchId: string
): Promise<WorkingTreeState | undefined> => {
  const [row] = await executor.getRepository(WorkingTreeState).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: branchId }] },
    limit: 1
  });
  return row;
};

/**
 * 判定一条分支在本地算不算已物化（FR-049）。
 *
 * @param executor - 调用方那个事务的执行器；本函数只读，一行都不补
 * @param branchId - 要判定的分支 id
 * @returns 见 {@link BranchMaterializationState}
 * @throws {@link AiaoRxError} 分支行缺失时，或**本地**分支缺 ref 时
 *
 * @remarks
 * 三条判据的次序是有意的：先看分支行上的 `local` / `remote`，再看有没有 ref，最后才看 HEAD。
 *
 * - **远端分支**没有 ref、或 ref 的 HEAD 为空，都是 metadata-only：前者是 0004 之后同步进来的，
 *   后者是 0004 给既有库补过行的。两种形态来自同一件事——本地没有它的完整状态；按有没有那一行
 *   给出两种结论，等于让「用户什么时候升的级」决定切分支时走哪条路。
 * - **本地分支**缺 ref 一律抛：那是迁移没跑完，不能降级成 metadata-only（降级之后切过去会去拉
 *   一份远端 payload，而这条分支的完整状态本来就在本机）。
 *
 * 本函数**不补行**：`ensureBranchCommitRows` 就在一次调用之外，而它对远端分支是禁用的——
 * 补出来的那一行等于本地凭空宣称「这条远端分支有一个空 HEAD」。
 */
export const classifyBranchMaterialization = async (
  executor: TransactionExecutor,
  branchId: string
): Promise<BranchMaterializationState> => {
  const branch = await readBranchRow(executor, branchId);
  const ref = await findBranchRef(executor, branchId);
  const remoteOnly = branch.remote === true && branch.local === false;

  if (remoteOnly) {
    if (!ref || ref.headCommitId === null) return { kind: 'metadata_only', branchId };
    return { kind: 'materialized', ref };
  }
  if (!ref) {
    throw new AiaoRxError(
      `本地分支 ${branchId} 没有 CommitBranchRef 行：迁移 0004-working-tree-commits 没为它建行。` +
        '这不是 metadata-only——本地分支的完整状态就在本机，按远端物化路径走会去拉一份不存在的 payload。'
    );
  }
  return { kind: 'materialized', ref };
};

/** {@link beginBranchMaterializationStage} 的入参。 */
export interface BeginBranchMaterializationStageInput {
  /** 本次尝试的 attempt id；同时是 staging 头行的主键 */
  readonly attemptId: string;

  /** 要物化的目标分支 id */
  readonly targetBranchId: string;

  /** attempt 开始那一刻的终止水位；本函数深拷一份落库，之后调用方那份再动也不跟 */
  readonly frozenRemoteWatermark: Record<string, unknown>;

  /** **完整配置**的 sync scope，不是本次有页的那几个实体 */
  readonly syncScope: readonly string[];
}

/** {@link appendBranchMaterializationPage} 的入参。 */
export interface AppendBranchMaterializationPageInput {
  /** 这一页挂在哪条 attempt 上 */
  readonly attemptId: string;

  /** 那条 attempt 记的目标分支；与头行对不上就拒 */
  readonly targetBranchId: string;

  /** 这一页的页序，从 0 起密集发放 */
  readonly pageIndex: number;

  /** 这一页的内容与它自己声明的指纹 */
  readonly page: BranchMaterializationPagePayload;
}

/** 一份 staging 封口之后的交代。 */
export interface BranchMaterializationStaging {
  /** 本次 attempt id */
  readonly attemptId: string;

  /** 实际落库的页数 */
  readonly pageCount: number;

  /** 本次意图的指纹，见 {@link materializationFingerprint} */
  readonly fingerprint: string;
}

/**
 * 三段式 staging 的公共前置：把头行读出来，并确认它还收得下页（FR-044）。
 *
 * @remarks
 * `staged` 的头行一律拒：封口之后再追加一页，页数就与 `pageCount` 对不上了，而屏障那边
 * 报出来的成因会是 `stage_incomplete`——一个把"有人往封好的 staging 里塞东西"说成
 * "这份 staging 没落全"的成因。
 */
const requirePendingStage = async (
  executor: TransactionExecutor,
  attemptId: string,
  targetBranchId: string
): Promise<WorkingTreeMaterializationStage> => {
  const stage = await findStage(executor, attemptId, targetBranchId);
  if (!stage) {
    throw new BranchNotMaterializedError(
      targetBranchId,
      attemptId,
      'stage_missing',
      '库里没有这条 attempt 的头行，或它记的目标分支不是这一条——头行要先由 beginBranchMaterializationStage() 落下。'
    );
  }
  if (stage.status !== 'pending') {
    throw new BranchNotMaterializedError(
      targetBranchId,
      attemptId,
      'stage_incomplete',
      `这条 attempt 的 status 已经是 '${stage.status}'，不再收页。`
    );
  }
  return stage;
};

/**
 * 开一份 durable staging：只落头行，一页都不写（FR-044）。
 *
 * @param entityManager - 用于 `instantiate()` 的实体管理器
 * @param executor - 一个**只装这一步**的写事务的执行器
 * @param input - 见 {@link BeginBranchMaterializationStageInput}
 * @returns 本次意图的指纹；attempt id 是调用方自己给的，不再回传
 *
 * @remarks
 * `entityManager` 由调用方给而不是从 `executor` 上摸，与 `createBranchCommitRows` 同一个手法：
 * 多个库共用同一个实体类时 `new WorkingTreeMaterializationStage()` 判断不出目标库。
 *
 * **三段分开，是因为它们必须分属三个事务。** 头行、每一页、封口各自提交之后才做下一步：
 * 一个事务装完全程的写法能让事后断言全绿，而它恰恰把「崩在分页中途还留得住」这唯一的
 * 设计目标抹掉了——进程崩在第 7 页，回滚的是从头行开始的全部 7 页，下一次只能从 0 重来。
 * 测试里那种「在事务体内部 catch 掉异常然后正常提交」的半份 staging，真实进程一次都产生不了。
 *
 * 头行先落还有一条独立理由：崩在第一页之前也要留下一条**可按 attempt 清理**的记录，
 * 否则那批页无主，而按目标分支清理会把旁观的另一次尝试一起带走。
 *
 * 水位走 `structuredClone` 而不是存引用：远端在分页期间照常推进，存引用的话 staging 就成了
 * 一份跨水位的拼接。`scopeManifest` 写的是**完整配置**——按「出现过的实体」写清单，一个当时恰好
 * 没有行的实体会从清单里消失，续用判定于是把一份范围更窄的旧 attempt 判成可续用。
 */
export const beginBranchMaterializationStage = async (
  entityManager: EntityManager,
  executor: TransactionExecutor,
  input: BeginBranchMaterializationStageInput
): Promise<string> => {
  const frozenRemoteWatermark = structuredClone(input.frozenRemoteWatermark);
  const fingerprint = materializationFingerprint(frozenRemoteWatermark, input.syncScope);

  const stage = entityManager.instantiate(WorkingTreeMaterializationStage);
  stage.id = input.attemptId;
  stage.targetBranchId = input.targetBranchId;
  stage.frozenRemoteWatermark = frozenRemoteWatermark;
  stage.scopeManifest = scopeManifestOf(input.syncScope);
  stage.fingerprint = fingerprint;
  stage.status = 'pending';
  stage.pageCount = 0;
  await executor.saveMany([stage]);
  return fingerprint;
};

/**
 * 往一份开着的 staging 里追加一页（FR-044）。
 *
 * @param entityManager - 用于 `instantiate()` 的实体管理器
 * @param executor - 一个**只装这一页**的写事务的执行器
 * @param input - 见 {@link AppendBranchMaterializationPageInput}
 * @throws {@link BranchNotMaterializedError} 头行不在、已经封口、这一页的指纹与内容对不上，
 * 或这个页号已被另一路追加占了时
 *
 * @remarks
 * **一次调用 = 一页 = 一个事务**，这是崩溃续传的全部依据：上一页提交之后才去拉下一页，
 * 于是任何时刻库里那批页都是「已经确认落盘的前缀」，`findLatestMaterializationAttempt()`
 * 数出来的 `nextPageIndex` 才是真的接续位置。
 *
 * 指纹在**落库这一刻**就复算一遍，不留到屏障：坏页越早拒越省——拒在这里，重拉的是这一页；
 * 拒在屏障，重拉的是整份快照。屏障那一遍照样要做（见 {@link assertStagingUsable}），
 * 因为这一遍防的是「来源方传坏了」，那一遍防的是「落库之后被改了」，不是同一件事。
 *
 * **页号由调用方给，本函数不自己数。** 自己数（读一次当前页数当页号）的话，两个并发的
 * 追加会算出同一个页号，而其中一个的失败要等到唯一索引那一层才显形；调用方那边本来就
 * 拿着 `nextPageIndex`，让它报出来，(stageId, pageIndex) 上的唯一索引才是在替它把关。
 * 页号连续性由封口与屏障两处统一验（密集从 0 起），不在每一页上各读一次页数来验——
 * 那是每页多一次查询，换来的判断与封口那一次完全一样。
 *
 * 唯一索引把关的那一刻要**翻译**成 `page_conflict` 再抛。两个标签页从同一个续用位置出发时，
 * 页号在事务之外发放，事务再怎么串行，后到的那一路手上的号也已经被占了；裸约束错误说不出
 * 「是另一路在续同一份 staging」，调用方拿到它只能把一份完好的 staging 当成坏了丢掉重拉。
 */
export const appendBranchMaterializationPage = async (
  entityManager: EntityManager,
  executor: TransactionExecutor,
  input: AppendBranchMaterializationPageInput
): Promise<void> => {
  await requirePendingStage(executor, input.attemptId, input.targetBranchId);

  const recomputed = branchMaterializationPageFingerprint(input.page.payload);
  if (recomputed !== input.page.fingerprint) {
    throw new BranchNotMaterializedError(
      input.targetBranchId,
      input.attemptId,
      'stage_tampered',
      `第 ${input.pageIndex} 页声明的指纹是 ${input.page.fingerprint}，按 payload 复算得到的是 ${recomputed}。`
    );
  }

  const row = entityManager.instantiate(WorkingTreeMaterializationPage);
  row.id = uuid();
  row.stageId = input.attemptId;
  row.pageIndex = input.pageIndex;
  row.payload = input.page.payload;
  row.fingerprint = input.page.fingerprint;
  try {
    await executor.saveMany([row]);
  } catch (error) {
    // 唯一约束判定只夹在这一条 INSERT 上：主键是现发的 uuid，这一行能撞的只剩 (stageId, pageIndex)。
    if (!isUniqueConstraintViolation(error)) throw error;
    throw new BranchNotMaterializedError(
      input.targetBranchId,
      input.attemptId,
      'page_conflict',
      `第 ${input.pageIndex} 页已经被另一路追加占了，多半是另一个标签页在续同一份 staging；重判一次续用位置再接着拉。`
    );
  }
};

/**
 * 给一份落全的 staging 封口：把 `status` 置成 `staged` 并记下页数（FR-044）。
 *
 * @param executor - 一个**只装这一步**的写事务的执行器
 * @param input - 要封口的 attempt 与它的目标分支
 * @returns 见 {@link BranchMaterializationStaging}
 * @throws {@link BranchNotMaterializedError} 头行不在、已经封口，或落库的页号不是从 0 起的密集序列时
 *
 * @remarks
 * 页数由**数出来**而不是由调用方报：调用方报的是「我打算拉几页」，而这里要写的是
 * 「库里现在有几页」。两者在续传之后天然不同（这一趟只追加了后半截），照调用方报的写
 * 会让屏障那边的页数校验恒不成立。
 *
 * 封口**最后**写，且走 `repository.update()` 而不是再 `saveMany()` 一次头行：全部页落库之前
 * `status` 必须是 `pending`——提前写等于宣布一份半截 payload 可用；而 `saveMany` 是一次插入，
 * 会在表里留下第二条同主键的 attempt。
 *
 * 密集性在这里先验一遍，屏障那边还要再验一遍（{@link assertStagingUsable}）：这一遍挡的是
 * 「这一趟自己就漏发了一页」，那一遍挡的是「封口之后有人动了页表」。只留屏障那一遍的话，
 * 漏页要等到用户真的切分支那一刻才报出来，而那时这一趟的上下文早就没了。
 */
export const sealBranchMaterializationStage = async (
  executor: TransactionExecutor,
  input: { readonly attemptId: string; readonly targetBranchId: string }
): Promise<BranchMaterializationStaging> => {
  const stage = await requirePendingStage(executor, input.attemptId, input.targetBranchId);
  const pages = await findStagePages(executor, input.attemptId);
  assertDensePageOrder(pages, {
    branchId: input.targetBranchId,
    attemptId: input.attemptId
  });

  await executor
    .getRepository(WorkingTreeMaterializationStage)
    .update(stage, { status: 'staged', pageCount: pages.length });
  return { attemptId: input.attemptId, pageCount: pages.length, fingerprint: stage.fingerprint };
};

/**
 * 页号必须是从 0 起、步长 1 的密集序列。
 *
 * @param pages - 已按 `pageIndex` 升序取回的那批页
 * @param attempt - 报错时用来定位的目标分支与 attempt id
 * @throws {@link BranchNotMaterializedError} 有缺口、有重号或不从 0 起时
 *
 * @remarks
 * `(stageId, pageIndex)` 上的唯一索引只保证不重号，**不保证连续**：缺了第 3 页之后再补两页
 * 到第 5、6 号，页数照样对得上一个被改过的 `pageCount`。而屏障是按取回顺序逐页交给
 * 来源方投影的——缺口那一页的内容就此静默消失，物化却宣布成功。
 */
const assertDensePageOrder = (
  pages: readonly WorkingTreeMaterializationPage[],
  attempt: { readonly branchId: string; readonly attemptId: string }
): void => {
  const gap = pages.findIndex((page, index) => page.pageIndex !== index);
  if (gap === -1) return;
  throw new BranchNotMaterializedError(
    attempt.branchId,
    attempt.attemptId,
    'stage_tampered',
    `页号不是从 0 起的密集序列：第 ${gap} 位上的页号是 ${pages[gap].pageIndex}。`
  );
};

/** 读一条 attempt 的头行；按 `(id, targetBranchId)` 一对定位，不只按 id。 */
const findStage = async (
  executor: TransactionExecutor,
  attemptId: string,
  targetBranchId: string
): Promise<WorkingTreeMaterializationStage | undefined> => {
  const [row] = await executor.getRepository(WorkingTreeMaterializationStage).find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'id', operator: '=', value: attemptId },
        { field: 'targetBranchId', operator: '=', value: targetBranchId }
      ]
    },
    limit: 1
  });
  return row;
};

/** 读一条 attempt 的全部分页，按页序升序。 */
const findStagePages = (executor: TransactionExecutor, attemptId: string): Promise<WorkingTreeMaterializationPage[]> =>
  executor.getRepository(WorkingTreeMaterializationPage).find({
    where: { combinator: 'and', rules: [{ field: 'stageId', operator: '=', value: attemptId }] },
    orderBy: [{ field: 'pageIndex', sort: 'asc' }]
  });

/** 判两份意图是不是同一份：比的是**行上冻结下来的**水位与 scope。 */
const intentMatches = (
  stage: WorkingTreeMaterializationStage,
  frozenRemoteWatermark: Record<string, unknown>,
  syncScope: readonly string[]
): boolean =>
  canonicalMaterializationJson(stage.frozenRemoteWatermark) === canonicalMaterializationJson(frozenRemoteWatermark) &&
  canonicalMaterializationJson(stage.scopeManifest) === canonicalMaterializationJson(scopeManifestOf(syncScope));

/** {@link commitBranchMaterialization} 的入参。 */
export interface CommitBranchMaterializationInput {
  /** 要收尾的 attempt id */
  readonly attemptId: string;

  /** 要切过去的目标分支 id */
  readonly targetBranchId: string;

  /** 调用方进入这次切换时捕获到的 active token；屏障在任何写入之前回看一次 */
  readonly expectedActiveBranch: ActiveBranchToken;

  /** 调用方手上那份冻结水位；与 staging 行上的比对，不一致即 `intent_drift` */
  readonly frozenRemoteWatermark: Record<string, unknown>;

  /** 调用方手上那份完整 sync scope；同样与行上的比对 */
  readonly syncScope: readonly string[];

  /**
   * 判定冻结之后本地的同步配置是否已经漂移；漂移时返回可读原因
   *
   * @remarks
   * 行上冻结的意图只证明「这份 staging 是按哪份意图拉的」，证明不了「那份意图现在还成立」：
   * 冻结之后用户关掉了一个仓库的同步、或改了过滤条件，这份快照就是按一份已经不存在的配置拉的。
   * 这一问只有来源方答得出来，所以由编排层注入；它跑在屏障事务里，**只能读本地**。
   */
  readonly resolveIntentDrift: (executor: TransactionExecutor) => Promise<string | undefined>;

  /**
   * 把复核过的整份快照写进投影；由编排层注入，本模块不认识业务实体
   *
   * @remarks
   * 一次交**整份**页而不是逐页回调：物化要先撤掉来源分支的投影、再铺目标分支的快照，最后结算
   * 来源方自己的水位——这三步的次序是编排层的事，逐页回调会把它拆成本模块看不懂的三段。
   *
   * 屏障那个执行器**一并交下去**，而不是让实现自己去解析一个：物化与切换靠同一笔事务同生共死，
   * 而自己开事务的实现写下的那一页会在屏障后续任何一步失败时**留在库里**——用户看见的是
   * 一半目标分支的数据，而 active 还在来源分支上。
   */
  readonly materialize: (pages: readonly BranchMaterializationPage[], executor: TransactionExecutor) => Promise<void>;
}

/** 一次物化成功之后的交代。 */
export interface BranchMaterializationResult {
  /** 新写下的 `kind=branch_baseline` 那一条的 id */
  readonly baselineCommitId: string;

  /** 目标分支拿到的不可变代际 */
  readonly generation: number;

  /** 推进之后的 activation revision */
  readonly activationRevision: number;
}

/** 屏障拒绝时抛的那个错；它认得的五个成因共用这一个出口。 */
const reject = (
  input: CommitBranchMaterializationInput,
  reason: BranchNotMaterializedReason,
  detail: string
): never => {
  throw new BranchNotMaterializedError(input.targetBranchId, input.attemptId, reason, detail);
};

/**
 * 复核这次收尾的全部依据，交回已经落全的那批页。
 *
 * @remarks
 * 次序是「自洽先于关系」：`status` 与 `pageCount` 是写页那一方自己写下的两个值，它们先得
 * 互相对得上；水位与 scope 是**调用方与这一行之间**的关系，只有在这一行自洽之后才谈得上比。
 * 倒过来的话，一份半截 staging 会因为意图恰好没漂而先被判成「意图相符」，成因就报错了。
 *
 * 页号密集性与逐页指纹在封口那一刻已经验过一遍（{@link sealBranchMaterializationStage} /
 * {@link appendBranchMaterializationPage}），这里**照样再验**：那一遍挡的是「这一趟自己发坏了」，
 * 这一遍挡的是「封口之后有人动了页表」——staging 是几张普通的表，从封口到切分支之间隔着
 * 任意长的时间和任意多的写入方。只留封口那一遍，等于把「屏障之前这份快照没被改过」当成前提，
 * 而屏障存在的全部理由就是不把它当成前提。
 *
 * 两项都摆在意图比对**之后**：意图不符时这份 staging 压根不是为这次切换攒的，对它复算 N 页
 * 指纹是纯粹的浪费，而报出来的成因还会从「这不是你要的那份」变成「这份被改过」。
 *
 * 来源方的漂移判定紧跟在行上意图比对之后、同样报 `intent_drift`：前者问「调用方手上的意图是不是
 * 行上那份」，后者问「行上那份在本地配置里还成不成立」——两问都过了，这份快照才是为这次切换攒的。
 * 它放在分页复核之前，理由与上一段相同。
 */
const assertStagingUsable = async (
  executor: TransactionExecutor,
  input: CommitBranchMaterializationInput
): Promise<WorkingTreeMaterializationPage[]> => {
  const stage = await findStage(executor, input.attemptId, input.targetBranchId);
  if (!stage) reject(input, 'stage_missing', '库里没有这条 attempt，或它记的目标分支不是这一条。');
  const row = stage as WorkingTreeMaterializationStage;

  if (row.status !== 'staged') {
    reject(input, 'stage_incomplete', `attempt 的 status 是 '${row.status}'，只有 'staged' 才是一份完整快照。`);
  }
  const pages = await findStagePages(executor, input.attemptId);
  if (pages.length !== row.pageCount) {
    reject(input, 'stage_incomplete', `落库 ${pages.length} 页，行上记的是 ${row.pageCount} 页。`);
  }
  if (!intentMatches(row, input.frozenRemoteWatermark, input.syncScope)) {
    reject(
      input,
      'intent_drift',
      '调用方手上的水位/scope 与 staging 冻结下来的那份不一致，这份快照不是为这次切换攒的。'
    );
  }
  const drift = await input.resolveIntentDrift(executor);
  if (drift !== undefined) reject(input, 'intent_drift', `冻结之后本地的同步配置变了：${drift}`);
  assertDensePageOrder(pages, { branchId: input.targetBranchId, attemptId: input.attemptId });
  assertPageFingerprints(pages, { branchId: input.targetBranchId, attemptId: input.attemptId });
  return pages;
};

/**
 * 每一页的内容都要与它自己声明的指纹对得上。
 *
 * @param pages - 已经确认页号密集的那批页
 * @param attempt - 报错时用来定位的目标分支与 attempt id
 * @throws {@link BranchNotMaterializedError} 任一页复算不出声明的指纹时
 *
 * @remarks
 * 复算而不是只比「指纹字段非空」：这一列的存在意义就是让内容与它自己可比，不复算的话它
 * 只是一串跟着 payload 一起被改掉的字符。
 *
 * 第一页不符就停，不攒一份全量清单：屏障的后手是整份重拉，知道「有页坏了」与知道
 * 「哪 37 页坏了」导向的动作完全一样，而后者要把每一页都算完。
 */
const assertPageFingerprints = (
  pages: readonly WorkingTreeMaterializationPage[],
  attempt: { readonly branchId: string; readonly attemptId: string }
): void => {
  for (const page of pages) {
    const recomputed = branchMaterializationPageFingerprint(page.payload);
    if (recomputed === page.fingerprint) continue;
    throw new BranchNotMaterializedError(
      attempt.branchId,
      attempt.attemptId,
      'stage_tampered',
      `第 ${page.pageIndex} 页声明的指纹是 ${page.fingerprint}，按落库的 payload 复算得到的是 ${recomputed}。`
    );
  }
};

/**
 * 给目标分支落下 ref 与工作树状态两行。
 *
 * @remarks
 * 两条支线的分别只在**有没有那一行**：
 *
 * - **0004 留下的占位 ref**（`headCommitId: null`）**就地接管**，走一次按主键的 `update()`。
 *   再 `saveMany()` 一条新的等于同主键写两行——在真库上是一次唯一约束冲突。代际沿用它已经
 *   发过的那个，不再重发：那一行的代际早已被别处引用过。
 * - **没有 ref**（0004 之后同步进来的那种）才现发代际、现建两行。
 *
 * HEAD 在这里**直接写下**，不走 `writeCommit()` 那条推进 CAS：那条 CAS 卡的是
 * `headRevision`，而目标分支此刻的 HEAD 恒为空（非空的已经被 `target_already_materialized`
 * 挡在外面），没有第二个调用方能合法地与本次抢同一个根。真正管用的两道闸在别处——
 * 屏障开头的 active token 复核与结尾的 activation revision CAS。
 */
const plantTargetBranchRows = async (
  entityManager: EntityManager,
  executor: TransactionExecutor,
  target: {
    readonly branchId: string;
    readonly generation: number;
    readonly baselineCommitId: string;
    readonly existingRef: CommitBranchRef | undefined;
    readonly existingState: WorkingTreeState | undefined;
  }
): Promise<void> => {
  const [freshRef, freshState] = createBranchCommitRows(entityManager, target.branchId, target.generation);

  if (target.existingRef) {
    await executor.getRepository(CommitBranchRef).update(target.existingRef, {
      headCommitId: target.baselineCommitId,
      headRevision: target.existingRef.headRevision + 1
    });
  } else {
    freshRef.headCommitId = target.baselineCommitId;
    freshRef.headRevision = 1;
    await executor.saveMany([freshRef]);
  }

  if (!target.existingState) await executor.saveMany([freshState]);
};

/**
 * 把一份已经落全的 staging 变成目标分支的投影、baseline 与 ref——切换事务里的物化屏障（FR-044）。
 *
 * @param entityManager - 用于 `instantiate()` 的实体管理器
 * @param executor - 切换那笔写事务的执行器：本函数跑在 `adapter.switchBranch()` 的 `prepare` 里，
 * 不自己开事务，八件事与随后的 active 翻转靠它同生共死
 * @param input - 见 {@link CommitBranchMaterializationInput}
 * @returns 见 {@link BranchMaterializationResult}
 * @throws {@link StaleActiveBranchError} active token 过期，或 activation revision 的 CAS 落空时
 * @throws {@link BranchNotMaterializedError} 五种物化依据不足时；staging 原样留着
 *
 * @remarks
 * 八件事的次序是契约本身：
 *
 * 1. **复核 active token**——排在任何写入之前。写完发现不对再撤，撤销发生在事务边界之外
 *    （或者进程崩在中间）留下的是半棵切过去的工作树，而用户以为自己的操作被拒绝了。
 * 2. **判目标身份**——目标分支已经有 baseline 就停手。覆盖过去会让那条分支上已经提交的历史
 *    整段失去根；跳过则更糟——active 切过去了，而投影还是上一次物化的内容。身份按分支行上的
 *    `local` / `remote` 重判（{@link classifyBranchMaterialization}），不只看 ref：开拉之后
 *    被删掉又以同名本地分支重建的那条，ref 与 0004 的占位同形。
 * 3. **复核 staging**，连同来源方的漂移判定（见 {@link assertStagingUsable}）。
 * 4. **物化**（由编排层注入：撤掉来源分支的投影 → 逐页投影 → 结算来源方的水位），排在建
 *    baseline / 建 ref **之前**：建了 ref 再往投影里写，等于让一条「已经有根」的分支在物化中途
 *    对外可见。
 * 5. **写 `kind=branch_baseline`**，幂等键由本条分支的代际与 attempt id 合成——代际全局单调
 *    不复用，于是同一次 attempt 的重放认得出自己，而两条分支的基线不会互相误认。
 * 6. **落 ref 与工作树状态**（见 {@link plantTargetBranchRows}）。
 * 7. **推进 activation revision**，走 T119 那条持久化 CAS；落空说明别的标签页刚切过分支，
 *    这次整体作废。
 * 8. **删本次 attempt 的 staging**：分页先删、头行后删，两次 `removeMany` 而不是一次——
 *    `getEntityMutations` 按实体分组，一次调用里的跨表顺序不由调用方决定，而分页对头行挂着
 *    一条真正的外键。删除**带 attempt 条件**：不带的话两张表会被清空，而「本次的没了」照样成立。
 *
 * **本函数不翻 active。** `prepare` 返回之后，适配器在同一笔事务里按目标分支重建变更触发器、
 * 翻 active，提交之后再发分支更新与切换事件。旧写法在这里自己发两条裸 UPDATE：触发器仍绑在
 * 来源分支上——切过去之后的每一次写都记在来源分支名下——且一个切换事件都不发，订阅方看见的
 * 是一次没有发生过的切换。
 */
export const commitBranchMaterialization = async (
  entityManager: EntityManager,
  executor: TransactionExecutor,
  input: CommitBranchMaterializationInput
): Promise<BranchMaterializationResult> => {
  const actual = await readActiveBranchToken(executor);
  if (
    actual.branchId !== input.expectedActiveBranch.branchId ||
    actual.activationRevision !== input.expectedActiveBranch.activationRevision
  ) {
    throw new StaleActiveBranchError(input.expectedActiveBranch, actual);
  }

  // 身份按分支行重判，不沿用 prelude 的结论：两者之间隔着 `freezeIntent` 那趟网络，分支可能已被
  // 删掉又以同名本地分支重建——无父的本地分支 HEAD 同样为空，只看 ref 会把它当 0004 占位接管。
  // 分支行没了则由 `readBranchRow` 直接抛：放行的话适配器随后的 active 翻转会指向一条不存在的分支。
  const target = await classifyBranchMaterialization(executor, input.targetBranchId);
  if (target.kind === 'materialized') {
    // metadata-only 只判给「纯远端 + HEAD 为空」，所以这里 HEAD 为空就意味着它已不是纯远端分支。
    const headCommitId = target.ref.headCommitId;
    reject(
      input,
      'target_already_materialized',
      headCommitId === null ?
        '它已经不是 metadata-only 的远端分支（多半是开拉之后被删掉、又以同名本地分支重建了），完整状态就在本机。'
      : `它的 HEAD 已经是 ${headCommitId}，这次物化没有位置可放。`
    );
  }
  const existingRef = await findBranchRef(executor, input.targetBranchId);

  const pages = await assertStagingUsable(executor, input);
  await input.materialize(
    pages.map(page => ({ pageIndex: page.pageIndex, payload: page.payload, fingerprint: page.fingerprint })),
    executor
  );

  const generation = existingRef ? existingRef.generation : await allocateBranchGeneration(executor);
  const { commit } = buildCommitRows(entityManager, {
    id: uuid(),
    kind: 'branch_baseline',
    parentIds: [],
    message: SYSTEM_COMMIT_MESSAGES.branch_baseline,
    author: null,
    operationId: deriveCommitOperationId({ branchGeneration: generation, operationId: input.attemptId }),
    units: []
  });
  await executor.saveMany([commit]);

  await plantTargetBranchRows(entityManager, executor, {
    branchId: input.targetBranchId,
    generation,
    baselineCommitId: commit.id,
    existingRef,
    existingState: await findWorkingTreeState(executor, input.targetBranchId)
  });

  const bump = await bumpActivationRevision(executor, input.expectedActiveBranch.activationRevision);
  if (!bump.ok) {
    throw new StaleActiveBranchError(input.expectedActiveBranch, {
      branchId: bump.conflict.branchId,
      activationRevision: bump.conflict.actual
    });
  }

  await discardMaterializationAttempt(executor, input.attemptId);
  return { baselineCommitId: commit.id, generation, activationRevision: bump.activationRevision };
};

/** 一个目标分支上最近一份没作废的 staging——续用与否由编排层判。 */
export interface LatestMaterializationAttempt {
  /** 这份 staging 的 attempt id */
  readonly attemptId: string;

  /**
   * 行上冻结下来的那份意图
   *
   * @remarks
   * 续拉必须沿用它，而不是重新冻结一份：重新冻结的水位会比行上的新，接着拉下来的后半截
   * 与已落库的前半截属于两个时刻——拼出来的是一份从未在远端存在过的状态。
   */
  readonly intent: BranchMaterializationIntent;

  /** 从第几页接着拉；已经落全时它等于总页数，接着的是收尾不是拉页 */
  readonly nextPageIndex: number;

  /** staging 里最后一页；一页都还没落时为 `null`。来源方从它的 payload 里读出续拉游标 */
  readonly lastPage: BranchMaterializationPage | null;

  /**
   * 这份 staging 已经封过口了吗；`true` 时直接走屏障，别再拉页也别再封一次
   *
   * @remarks
   * 单独给一格而不是让调用方拿 `nextPageIndex` 去猜：总页数**不在**这个返回值里，
   * 「接下来从第 N 页拉」与「一共就 N 页、已经封好了」在调用方眼里是同一个数字。
   * 猜错的那一侧都会硬失败——接着拉会把第 N 页写进一个 `staged` 的头行
   * （`stage_incomplete`），而对一个 `pending` 的头行直接走屏障同样是 `stage_incomplete`——
   * 但那两条错误说的都不是真正发生的事。
   */
  readonly sealed: boolean;
}

/**
 * 找目标分支上最近一份没作废的 staging（FR-044）。
 *
 * @param executor - 调用方那个事务的执行器；本函数只读，**一行都不删**
 * @param targetBranchId - 要物化的目标分支 id
 * @returns 命中时是它冻结的意图与接续位置；一份都没有时是 `null`
 * @throws {@link BranchNotMaterializedError} 行上的 `scopeManifest` 读不出一份 scope 时（`stage_tampered`）
 *
 * @remarks
 * 只取**最近一份**，不拿调用方手上的意图去逐份比：续用的前提是沿用行上冻结的那份意图
 * （见 {@link LatestMaterializationAttempt.intent}），调用方在找到它之前压根不该冻结新的——
 * 冻结要问远端，而一份可续用的 staging 正是为了省掉这一趟。它还成不成立，由编排层拿去问
 * 来源方（`resolveIntentDrift`）；不成立的由 {@link abortMaterializationAttempt} 作废，
 * 下一次就不会再被取到。
 *
 * 意图读的是行上**冻结下来的**水位与 `scopeManifest`，不是拿它们重算一个指纹再与
 * `row.fingerprint` 比：指纹的算法会随版本演进，而一份旧库里的行带着旧算法的值——按指纹比会把
 * 每一份跨版本的 staging 都判成不可续用，而它们的意图明明没变。
 *
 * `aborted` 的排除掉，`pending` 与 `staged` 都收：前者是崩在分页中途的那种，后者已经落全，
 * 接续位置恰好等于总页数——调用方拿到之后直接走收尾。
 *
 * **判不可续用不删**。「反正用不了」删掉它，等于把诊断「上一次为什么没接上」需要的
 * `scopeManifest` 与那半份 payload 一起丢了；清理是 FR-044 单列的一条能力，是调用方的决定。
 */
export const findLatestMaterializationAttempt = async (
  executor: TransactionExecutor,
  targetBranchId: string
): Promise<LatestMaterializationAttempt | null> => {
  const [stage] = await executor.getRepository(WorkingTreeMaterializationStage).find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'targetBranchId', operator: '=', value: targetBranchId },
        { field: 'status', operator: '!=', value: 'aborted' }
      ]
    },
    orderBy: [{ field: 'createdAt', sort: 'desc' }],
    limit: 1
  });
  if (!stage) return null;

  const pages = await findStagePages(executor, stage.id);
  const last = pages.at(-1);
  return {
    attemptId: stage.id,
    intent: {
      frozenRemoteWatermark: stage.frozenRemoteWatermark,
      syncScope: readManifestScope(stage)
    },
    nextPageIndex: pages.length,
    lastPage: last ? { pageIndex: last.pageIndex, payload: last.payload, fingerprint: last.fingerprint } : null,
    sealed: stage.status === 'staged'
  };
};

/**
 * 从头行的 `scopeManifest` 里读回那份 sync scope。
 *
 * @remarks
 * 读不出来就抛 `stage_tampered`，不当成空 scope：空 scope 的意图会与一份什么都不拉的新意图
 * 逐字相同，于是一份被改坏的 staging 会以「没什么可物化」的名义被放行。
 */
const readManifestScope = (stage: WorkingTreeMaterializationStage): string[] => {
  const entities = stage.scopeManifest['entities'];
  if (Array.isArray(entities) && entities.every(entity => typeof entity === 'string')) return [...entities];
  throw new BranchNotMaterializedError(
    stage.targetBranchId,
    stage.id,
    'stage_tampered',
    '头行的 scopeManifest 里读不出一份 sync scope（entities 不是字符串数组）。'
  );
};

/**
 * 作废一份 staging：头行置成 `aborted`，分页原样留着（FR-044）。
 *
 * @param executor - 一个**只装这一步**的写事务的执行器
 * @param attemptId - 要作废的 attempt id
 *
 * @remarks
 * 给「冻结之后本地配置漂了」的那份用：它不能再续（按另一份 scope 或过滤条件拉的），却也不该
 * 删——那半份 payload 与它的 `scopeManifest` 正是诊断「上一次为什么没接上」要看的东西。
 * 置成 `aborted` 之后 {@link findLatestMaterializationAttempt} 不再取到它，彻底清理仍是
 * {@link discardMaterializationAttempt} 的事。
 *
 * 找不到那条 attempt 时静默返回，与清理同一个理由：作废是幂等的。
 */
export const abortMaterializationAttempt = async (executor: TransactionExecutor, attemptId: string): Promise<void> => {
  const repository = executor.getRepository(WorkingTreeMaterializationStage);
  const [stage] = await repository.find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: attemptId }] },
    limit: 1
  });
  if (stage) await repository.update(stage, { status: 'aborted' });
};

/**
 * 按 attempt 清理一份 staging（FR-044）。
 *
 * @param executor - 调用方那个写事务的执行器
 * @param attemptId - 要清理的 attempt id
 *
 * @remarks
 * **分页先于头行删，两次 `removeMany` 而不是一次**：`getEntityMutations` 按实体分组，一次调用
 * 里的跨表顺序不由调用方决定，而分页对头行挂着一条真正的外键。与
 * `commit/branch-commit-rows.ts` 的删除路径同一条理由、同一个形状。
 *
 * 条件**只按这一个 attempt**：不带条件的写法会把两张表清空，而「这一条没了」照样成立——
 * 旁观的那次尝试就此消失，且没有任何一行可以露出来。
 *
 * 找不到那条 attempt 时静默返回：清理是幂等的，重复清理与「本来就没有」在这里是同一件事。
 */
export const discardMaterializationAttempt = async (
  executor: TransactionExecutor,
  attemptId: string
): Promise<void> => {
  const pages = await findStagePages(executor, attemptId);
  if (pages.length > 0) await executor.removeMany(pages);

  const stages = await executor.getRepository(WorkingTreeMaterializationStage).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: attemptId }] },
    limit: 1
  });
  if (stages.length > 0) await executor.removeMany(stages);
};
