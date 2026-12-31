import type { Observable, ObservedValueOf } from 'rxjs';
import { AiaoRxEntityId, EntityType, UUID } from '../entity/entity.interface.js';
import type { RuleGroup } from '../repository/query.interface.js';
import { AiaoRxChange } from '../system/change.js';
import { ConflictResolver } from './conflict.js';

/**
 * 同步进度信号
 *
 * 中断的同步（`AiaoRxPartialSyncError`）与「跑完但什么都没做」的同步，
 * 光看 `pulled` / `applied` 这些计数区分不出来：
 * - 只回填了自己推送变更的 `remoteId`、只推进了水位线的轮次，`applied` 也是 0，
 *   但写已经提交了，重试必须从新水位线继续；
 * - 远端变更被压缩全部抵消时 `pulled > 0` 却没有任何实体数据被改写，
 *   undo 历史仍然有效，不该被清空。
 *
 * 因此把两个语义拆成独立布尔信号，调用方按语义取用而不是猜计数。
 */
export interface SyncProgress {
  /**
   * 是否已有写入落库（水位线推进 / `remoteId` 回填 / 变更应用，任意一项）
   *
   * 为 true 表示本次同步的部分成果**不会**被回滚，重试要从当前水位线继续。
   */
  persistedProgress: boolean;

  /**
   * 是否有远端变更改写了本地实体数据
   *
   * 为 true 表示 undo/redo 的历史边界已经失效，必须清空撤销历史。
   */
  historyInvalidated: boolean;
}

/**
 * 单个仓库的同步失败记录
 */
export interface SyncFailure {
  /**
   * 失败的仓库标识（仓库级聚合场景下始终存在）
   */
  repository?: RepositoryIdentifier;

  /**
   * 失败的根因（嵌套的 `AiaoRxPartialSyncError` 已解包）
   */
  error: Error;
}

/**
 * Pull 操作结果
 */
export interface PullResult extends SyncProgress {
  /**
   * 从远程拉取的变更数量（压缩前）
   */
  pulled: number;

  /**
   * 拉取的变更按记录计的条数：同一事务的变更算一条，不在事务里的各算一条（US-226）
   *
   * @remarks
   * 待拉数（`pullableCount$`）按记录计，拉取没拉完时按它扣减。
   */
  pulledRecords: number;

  /**
   * 被压缩/丢弃的变更数量
   * 例如：INSERT → DELETE 的变更会被丢弃
   */
  compacted: number;

  /**
   * 成功应用到本地的变更数量（压缩后）
   */
  applied: number;

  /**
   * 是否还有更多数据需要拉取
   */
  hasMore: boolean;

  /**
   * 自动解决的冲突数量
   */
  conflictsResolved: number;

  /**
   * 延后处理的冲突数量
   */
  conflictsDeferred: number;

  /**
   * 本次拉取中所有失败的仓库（按仓库顺序），没有失败时为空数组
   *
   * 多仓库聚合时不能只留第一个错误，否则后面几个仓库的失败无处可查。
   */
  failures: SyncFailure[];
}

/**
 * Push 操作结果
 */
export interface PushResult {
  /**
   * 被远端接受（applied）的变更数量（压缩后）
   */
  pushed: number;

  /**
   * 被远端拒绝的变更数量（压缩后，与 `pushed` 同口径）
   *
   * @remarks
   * 多数是终态：已在本地落标记、越过了水位线，不会再推。推送途中同一行又改过的、因为引用那一行而被拒的，以及推到一半停下时
   * 退回本机就要删掉的，这次先不标记，下一次推送再推一遍，仍被拒才是终态。详情见 `SyncState.lastRejections`。
   */
  rejected: number;

  /**
   * 推送失败的变更数量
   */
  failed: number;

  /**
   * 被压缩/丢弃的变更数量
   * 例如：INSERT → DELETE 的变更会被丢弃
   */
  compacted: number;

  /**
   * 压缩前的原始变更数量
   * 关系：originalCount = pushed + failed + rejected + compacted
   */
  originalCount: number;

  /**
   * 本次推送中所有失败的仓库（按仓库顺序），没有失败时为空数组
   *
   * 与 {@link PullResult.failures} 同口径：多仓库聚合时不能只留第一个错误，
   * 也不能把「一个仓库失败」折算成 `failed += 1` —— `failed` 的单位是**变更条数**，
   * 混进仓库计数会直接破坏 `originalCount = pushed + failed + rejected + compacted`。
   */
  failures: SyncFailure[];
}

/**
 * Sync 操作结果（pull + push 组合）
 */
export interface SyncResult {
  /**
   * Pull 操作结果
   */
  pullResult: PullResult;

  /**
   * Push 操作结果
   */
  pushResult: PushResult;
}

/**
 * Pull 操作选项
 */
export interface PullOptions {
  /**
   * 单次拉取的最大数量；必须是正整数，否则拉取入口直接抛 `AiaoRxError`，一个请求都不发
   * @default 1000
   */
  limit?: number;

  /**
   * 是否自动处理分页，拉取所有数据
   *
   * @remarks
   * 不开时只拉一页、以 `hasMore` 告知还有剩余；分区实体每个分区各拉一页，按区快照同样一页一停，进度逐页落库，下一次接着拉。
   * @default false
   */
  fetchAll?: boolean;

  /**
   * 可选的实体过滤列表（用于 repository-level sync）
   * 只拉取指定实体的变更
   * @example ['Todo', 'User']
   * @example [{ namespace: 'public', entity: 'Todo' }]
   */
  repositoryFilter?: (string | RepositoryIdentifier)[];

  /**
   * 冲突解决器
   *
   * 拉取时检测到本地未同步变更与远端变更针对同一实体即调用。
   * 传了就整行按它的结果取舍；不传时逐个字段合并，两边都改过的字段后改的算数。
   *
   * @remarks
   * 批量路径与逐仓库路径都会透传，两条路径对同一份冲突给出同样的结果。
   * 运行时可自动应用的解决结果只有 `KEEP_LOCAL` 与 `KEEP_REMOTE`，
   * 详见 {@link ConflictResolution}。
   */
  conflictResolver?: ConflictResolver;
}

// 这里原本还有一份 `CheckRepositoryUpdatesResult`，字段与
// `VersionManager.checkRepositoryUpdates()` 的真实返回值**完全对不上**
// （只有 `hasUpdates` 一个名字重合），而 `index.ts` 导出的偏偏是这一份。
// 已删除，唯一定义在 `./check-repository-updates.ts`，由 `index.ts` 直接转出。

/**
 * Push 操作选项
 */
export interface PushOptions {
  /**
   * 单次推送的最大数量
   * @default 1000
   */
  batchSize?: number;

  /**
   * 可选的实体过滤列表（用于 repository-level sync）
   * 只推送指定实体的变更
   * @example ['Todo', 'User']
   * @example [{ namespace: 'public', entity: 'Todo' }]
   */
  repositoryFilter?: (string | RepositoryIdentifier)[];
}

/**
 * 历史记录作用域类型
 */
export type HistoryScopeType = 'database' | 'repository' | 'repositories' | 'entity';

/**
 * 历史记录作用域配置
 *
 * @remarks
 * `repositories` 是几个仓库合起来的作用域（US-316）：一个页面同时编辑几张有外键关系的表时，
 * 跨这几张表的事务能整条撤销，作用域外的数据不受影响。由 `history([A, B])` 生成时，
 * 两端都在其中的多对多中间表一并列入。
 */
export type HistoryScope =
  | { type: 'database' }
  | { type: 'repository'; namespace: string; entity: string }
  | { type: 'repositories'; repositories: readonly RepositoryIdentifier[] }
  | { type: 'entity'; namespace: string; entity: string; entityId: AiaoRxEntityId };

/**
 * 历史记录作用域 API
 * 所有作用域返回统一的接口，消除特殊情况
 */
export interface HistoryScopeAPI {
  type: HistoryScopeType;
  /** 历史记录流 */
  histories$: Observable<HistoryItem[]>;
  /** 可撤销的历史记录流 */
  undoHistories$: Observable<HistoryItem[]>;
  /** 可重做的历史记录流 */
  redoHistories$: Observable<HistoryItem[]>;
  /** 历史记录总数 */
  count$: Observable<number>;
  /** 可撤销数量 */
  undoCount$: Observable<number>;
  /** 可重做数量 */
  redoCount$: Observable<number>;
  /**
   * 撤销栈停在哪儿的原因：再往前一步是已被子分支继承的变更时给出，否则 `null`。
   *
   * @remarks
   * 当前分支上不晚于某条子分支分叉点的变更已被那条子分支继承。撤销或重做它们会让子分支记下的反向补丁过期，
   * 切回当前分支时读到错值，所以它们不进 {@link HistoryScopeAPI.undoHistories$}，`undo()` 也撤不到；
   * 撤销栈停在分叉点，这里说明为什么。删掉继承它们的子分支之后限制随之解除。
   */
  undoBarrier$: Observable<{
    /** 下一步已被子分支继承 */
    readonly reason: 'inherited_by_branch';
    /** 继承了下一步的子分支 id，按 id 升序 */
    readonly branchIds: readonly string[];
  } | null>;
  /**
   * 重做栈停在哪儿的原因：再重做一步就碰到下面两种变更之一时给出，否则 `null`。
   *
   * @remarks
   * - `inherited_by_branch`：已被子分支继承，口径同 {@link HistoryScopeAPI.undoBarrier$}。
   * - `passed_by_push`：撤销之后推送过。要么推送已经越过了它：重做沿用变更原来的编号，推送不会再回头看，重做回来的改动只会留在本机；
   *   要么有改动被拒、退回了远端的内容，这之前撤销的都不能再重做。要把它改回来，重新改一次。
   *   推送还在途中时，调用过一次 `redo()` 才给出这个原因；推送没成功就随之解除。
   */
  redoBarrier$: Observable<
    | ObservedValueOf<HistoryScopeAPI['undoBarrier$']>
    | {
        /** 撤销之后推送过，下一步不能再重做 */
        readonly reason: 'passed_by_push';
      }
  >;

  /** 撤销操作；撤到 {@link HistoryScopeAPI.undoBarrier$} 拦住的那一步时什么也不做 */
  undo(step?: number): Promise<void>;
  /** 重做操作；重做到 {@link HistoryScopeAPI.redoBarrier$} 拦住的那一步时什么也不做 */
  redo(step?: number): Promise<void>;
}

/**
 * 历史记录项
 * 表示一个可撤销/重做的操作单元
 */
export interface HistoryItem {
  changeId: number;

  /**
   * 唯一指纹，用于标识该历史项
   */
  fingerprint: string;

  /**
   * 命名空间
   */
  namespace: string;

  /**
   * 实体名称
   */
  entity: string;

  /**
   * 操作类型
   */
  type: 'INSERT' | 'UPDATE' | 'DELETE' | 'TRANSACTION';

  /**
   * 描述信息（用于 UI 展示）
   *
   * @example
   * - 单条变更：「创建 User」「更新 Todo」「删除 Post」
   * - 多条变更：「事务: 创建2条, 更新3条」
   */
  description: string;

  /**
   * 事务ID
   */
  transactionId: UUID | null;

  /**
   * 该历史项包含的所有变更
   */
  changes: AiaoRxChange[];

  /**
   * 变更数量
   */
  count: number;

  /**
   * 最新变更的时间戳
   */
  createdAt: Date;

  /**
   * 是否已撤销
   * true 表示该历史项已被撤销（任意一个 change 被撤销即为 true）
   */
  reverted: boolean;

  /**
   * Redo 是否失效
   * true 表示该历史项的 redo 操作已被废弃（任意一个 change 被废弃即为 true）
   */
  redoInvalidated: boolean;
}

export interface SwitchVersionChange<T extends EntityType = EntityType> {
  patch: Partial<InstanceType<T>> | null;
  inversePatch: Partial<InstanceType<T>> | null;
}

/**
 * 切换分支版本需要的操作
 */
export interface SwitchVersionActions<T extends EntityType = EntityType> {
  /**
   * 需要删除的实体键集合 key
   * key 格式：`${namespace}:${entityName}:${entityId}`
   */
  deletes: Map<string, SwitchVersionChange<T>>;

  /**
   * 需要更新的实体键集合 key
   * key 格式：`${namespace}:${entityName}:${entityId}`
   */
  updates: Map<string, SwitchVersionChange<T>>;

  /**
   * 需要插入的实体键集合 key
   * key 格式：`${namespace}:${entityName}:${entityId}`
   */
  inserts: Map<string, SwitchVersionChange<T>>;

  /**
   * 更新 AiaoRxChange 序列号
   * local only, 不会同步到远程
   */
  updateAiaoRxChangeSequence?: number;

  /**
   * 数据库的级联改动是不是也都记在这一批里；不给等于没有记齐
   *
   * @remarks
   * 本机的触发器连级联改动一起记，这时下级写着的外键就是最后的值。下面几种没有记齐，下级写着的可能是上级改号之前的旧号：
   * 拉取、推送被拒绝之后改回来的、撤销过的、从没落到业务表上的，以及合并时目标在分叉之后也改过的。
   * 所以要逐批证明，证明得了才写 `true`。
   *
   * 几条记录换手被引用的唯一值时，靠它判断下级写的是哪一个：为 `true` 就照写下的核对、对不上就改到对；
   * 否则原来就挂在换号的上级下面、写的正是它新号的，照写下的核对；其余的下级跟着原来的上级走，互换时说不准的拒绝整批。
   * 写成 `true` 而其实没记齐，会把挂对了的下级改错。
   */
  includesCascades?: boolean;
}

/**
 * 仓库标识符
 * 唯一标识一个实体类型
 */
export interface RepositoryIdentifier {
  /**
   * 实体命名空间
   * @example "public"
   */
  namespace: string;

  /**
   * 实体名称
   * @example "Todo"
   */
  entity: string;
}

/**
 * 拉取仓库选项
 */
export interface PullRepositoryOptions {
  /**
   * 单次请求拉取的最大变更数；必须是正整数，否则 `pullRepository` 直接抛 `AiaoRxError`，一个请求都不发
   * @default 1000
   */
  limit?: number;

  /**
   * 是否多次请求拉取所有变更
   *
   * @remarks
   * 不开时只拉一页、以 `hasMore` 告知还有剩余；分区实体每个分区各拉一页，按区快照同样一页一停，进度逐页落库，下一次接着拉。
   * @default false
   */
  fetchAll?: boolean;

  /**
   * 是否包含关联实体（级联同步）
   *
   * 为 true 时：
   * - 自动拉取所有父实体（外键引用）
   * - 按拓扑顺序：父 -> 子
   * - 示例：拉取 Post 时会自动拉取 User
   *
   * 为 false 时：
   * - 仅同步指定的仓库
   * - 如果父实体未同步，可能导致外键约束错误
   *
   * @default true
   */
  includeRelated?: boolean;

  /**
   * 行级过滤条件（用于 SyncType.Filter）
   *
   * 设置后只拉取满足条件的实体对应的变更；条件作用在实体表而非 AiaoRxChange 表。
   *
   * @example
   * ```ts
   * // 只拉取最近 30 天的数据
   * filter: {
   *   combinator: 'and',
   *   rules: [{ field: 'updatedAt', operator: '>=', value: thirtyDaysAgo }]
   * }
   * ```
   */
  filter?: RuleGroup;

  /**
   * Repository 级 pull 过程中使用的冲突解决器。
   *
   * 当前运行时仅支持自动的 KEEP_LOCAL 和 KEEP_REMOTE 解决策略。
   * MERGE 和 DEFER 作为待办项暂未实现。
   */
  conflictResolver?: ConflictResolver;
}

/**
 * 推送仓库选项
 */
export interface PushRepositoryOptions {
  /**
   * 单批次推送的最大变更数
   * @default 1000
   */
  batchSize?: number;

  /**
   * 是否包含关联实体（级联同步）
   *
   * 为 true 时：
   * - 连同目标所在的连通分量一起推：它引用的父实体、引用它的子实体，以及沿外键能连到的其余实体
   * - 跨仓顺序只由外键决定：删除子先父后，新建与修改父先子后
   * - 示例：推送 Post 时会先推它引用的 User，推送 User 时会一并推引用它的 Post
   *
   * 为 false 时：
   * - 仅同步指定的仓库
   * - 可能导致远程数据不完整
   *
   * @default true
   */
  includeRelated?: boolean;

  /**
   * 条件推送（US-247）：只在远端没有别的客户端改过这个仓库之后才写，推前拉取与推后对账都并进写入的请求
   *
   * @remarks
   * 结果与先 `pullRepository()` 再 `pushRepository()` 相同，只是往返更少。远端支持条件写入（Supabase 的 `mutationsReconcile`）、
   * 这个仓库能批读（单一分区、主干、快照已拉完）、只推它自己（`includeRelated: false`）时：写入带着本机的拉取游标，远端在游标之后
   * 有别的客户端的改动就一行不写、交回那一段，同步插件按拉取落库、在本机按规则裁决冲突，再推一次；写成时同一个请求带回对账读取，
   * 紧接着的 `pullRepository()` 直接用它、不再请求（US-044）。条件不满足时照旧先拉取这个仓库，再推送。
   *
   * @default false
   */
  conditional?: boolean;
}

/**
 * 同步仓库选项
 */
export interface SyncRepositoryOptions {
  direction?: 'pull' | 'push' | 'sync';
  pull?: PullRepositoryOptions;
  push?: PushRepositoryOptions;
}

/**
 * 拉取仓库结果
 */
export interface PullRepositoryResult extends SyncProgress {
  /**
   * 仓库标识符
   */
  repository: RepositoryIdentifier;

  /**
   * 仓库同步是否成功
   */
  success?: boolean;

  /**
   * 仓库同步失败时的错误信息
   */
  error?: Error;

  /**
   * 仓库被跳过的原因
   */
  skipped?: string;

  /**
   * 从远程拉取的变更数量（压缩前）
   */
  pulled: number;

  /**
   * 拉取的变更按记录计的条数：同一事务的变更算一条，不在事务里的各算一条（US-226）
   */
  pulledRecords: number;

  /**
   * 被压缩/丢弃的变更数量
   */
  compacted: number;

  /**
   * 成功应用到本地的变更数量（压缩后）
   */
  applied: number;

  /**
   * 是否还有更多变更需要拉取
   */
  hasMore: boolean;

  /**
   * 自动解决的冲突数量
   */
  conflictsResolved: number;

  /**
   * 延后手动处理的冲突数量
   */
  conflictsDeferred: number;

  /**
   * 关联仓库的结果（includeRelated=true 时）
   */
  relatedResults?: PullRepositoryResult[];

  /**
   * 本次调用中所有同步失败的仓库（含目标仓自身），按执行顺序排列
   *
   * @remarks
   * 必填而非可选：可选字段会让调用方写 `result.failures ?? []` 兜底，
   * 而「字段缺失」和「没有失败」是两件事。按策略跳过（`skipped`）不算失败，
   * 不进本清单。
   */
  failures: SyncFailure[];
}

/**
 * 推送仓库结果
 */
export interface PushRepositoryResult {
  /**
   * 仓库标识符
   */
  repository: RepositoryIdentifier;

  /**
   * 仓库同步是否成功
   */
  success?: boolean;

  /**
   * 仓库同步失败时的错误信息
   */
  error?: Error;

  /**
   * 仓库被跳过的原因
   */
  skipped?: string;

  /**
   * 被远端接受（applied）的变更数量（压缩后）
   */
  pushed: number;

  /**
   * 被远端拒绝的变更数量（压缩后，与 `pushed` 同口径）
   *
   * @remarks
   * 含这次先不落标记、下次再推的（见 {@link PushResult.rejected}）。只在回执与水位线一起落库成功时计入；未落库（某批失败、本地提交失败、被依赖阻断）时为 0，
   * 那些条目算进 `failed`，下一轮会原样重推。
   */
  rejected: number;

  /**
   * 推送失败的变更数量
   */
  failed: number;

  /**
   * 被压缩/丢弃的变更数量
   */
  compacted: number;

  /**
   * 原始未推送变更数量（压缩前）
   * 关系：originalCount = pushed + failed + rejected + compacted
   */
  originalCount: number;

  /**
   * 关联仓库的结果（includeRelated=true 时）
   */
  relatedResults?: PushRepositoryResult[];

  /**
   * 本次调用中所有同步失败的仓库（含目标仓自身），按执行顺序排列
   *
   * @remarks
   * 必填而非可选：可选字段会让调用方写 `result.failures ?? []` 兜底，
   * 而「字段缺失」和「没有失败」是两件事。按策略跳过（`skipped`）不算失败，
   * 不进本清单。
   */
  failures: SyncFailure[];
}

/**
 * 同步仓库结果
 */
export interface SyncRepositoryResult extends SyncProgress {
  /**
   * 拉取结果
   */
  pullResult: PullRepositoryResult;

  /**
   * 推送结果
   */
  pushResult: PushRepositoryResult;
}

/**
 * 合并策略
 *
 * - `squash`（默认）：将源分支所有变更压缩为目标分支的一组事务记录
 * - `normal`：逐条复制源分支变更到目标分支
 */
export type MergeStrategy = 'squash' | 'normal';

/**
 * 分支合并选项
 */
export interface MergeBranchOptions {
  /**
   * 合并策略
   * @default 'squash'
   */
  strategy?: MergeStrategy;

  /**
   * 合并后是否删除源分支；合并写入没写进持久存储时抛错，不接着删
   * @default false
   */
  deleteSource?: boolean;
}

/**
 * 分支合并结果
 */
export interface MergeBranchResult {
  /**
   * 合并的变更数量（应用到目标分支的实体操作数）
   */
  merged: number;

  /**
   * 使用的合并策略
   */
  strategy: MergeStrategy;

  /**
   * 源分支是否已删除
   */
  sourceDeleted: boolean;

  /**
   * 没有删掉源分支的原因，或删除时的错误（仅当 `deleteSource: true` 时存在）
   *
   * @remarks
   * 删源分支是合并落库之后的收尾动作，失败不会让合并回滚，也不会让 `mergeBranch()` 抛错 ——
   * 否则调用方会以为没合并而重试，normal 策略下就是二次合并。
   * 合并成果照常由 `merged` 反映，这里只如实报告收尾没做成及其原因。
   * 删没删成看 `sourceDeleted`：已经删掉、只是没写进持久存储时它是 `true`，这里同时带着那个错误。
   * 有行因为缺上级没有合进来时不删源分支：那几行只剩源分支上有，见 `previewMerge()` 的 `missing_parent`。
   */
  sourceDeleteError?: Error;
}
