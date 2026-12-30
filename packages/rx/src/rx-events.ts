import { EntityStaticType, EntityType } from './entity/entity.interface.js';
import { Conflict } from './sync-contract/conflict.js';
import { PullResult, PushResult } from './sync-contract/VersionManager.interface.js';

/**
 * 实体刚被 `new` 出来，**尚未落库**（`type: 'NEW'`）
 *
 * @remarks
 * 与 {@link ENTITY_LOCAL_CREATE_EVENT} 的区别是「有没有进数据库」：这条在构造函数里就发，
 * 此时实体没有数据库分配的字段，也可能永远不会被保存。UI 想在列表里乐观地插一行草稿用它，
 * 想统计真实数据用 CREATE。
 */
export const ENTITY_LOCAL_NEW_EVENT = 'ENTITY_LOCAL_NEW' as const;

/** 本地实体已成功插入数据库（`type: 'INSERT'`），载荷的 `patch` 是完整实体 */
export const ENTITY_LOCAL_CREATE_EVENT = 'ENTITY_LOCAL_CREATE' as const;

/** 本地实体已成功更新（`type: 'UPDATE'`），载荷同时带 `patch` 与 `inversePatch`，只含变化的字段 */
export const ENTITY_LOCAL_UPDATE_EVENT = 'ENTITY_LOCAL_UPDATE' as const;

/** 本地实体已成功删除（`type: 'DELETE'`），载荷只有 `inversePatch`——`patch` 为 `null` */
export const ENTITY_LOCAL_REMOVE_EVENT = 'ENTITY_LOCAL_REMOVE' as const;

/**
 * 远端有一行新建了
 *
 * @remarks
 * 三个 `ENTITY_REMOTE_*` 与对应的 `ENTITY_LOCAL_*` 是**两套**，因为载荷形状不同：
 * 远端事件只带 `data`，没有 `patch` / `inversePatch`——远端变更不参与本地 undo/redo，
 * 逆向补丁在这里没有意义。
 *
 * `data` 里有哪些字段由远端适配器决定，不保证是整行，靠载荷的 `id` 认出是哪一行。
 * `@aiao/rx-adapter-supabase` 的变更通知不带行内容（US-225），`data` 只有 `{ id }`：
 * 要内容就按 `id` 拉取，内容以订阅者自己的身份读，读不读得到由远端的权限裁决。
 */
export const ENTITY_REMOTE_CREATE_EVENT = 'ENTITY_REMOTE_CREATE' as const;

/** 远端有一行改了；`data` 不保证带改后的字段，见 {@link ENTITY_REMOTE_CREATE_EVENT} */
export const ENTITY_REMOTE_UPDATE_EVENT = 'ENTITY_REMOTE_UPDATE' as const;

/** 远端有一行删了；`data` 不保证带删除前的字段，见 {@link ENTITY_REMOTE_CREATE_EVENT} */
export const ENTITY_REMOTE_REMOVE_EVENT = 'ENTITY_REMOTE_REMOVE' as const;

/**
 * 事务开始
 *
 * @remarks
 * 可以嵌套：带同一 `transactionId` 的再次 BEGIN 表示 savepoint，不同身份的各自成队
 * （见 {@link TransactionBeginEvent}）。因此收到 N 条 BEGIN 不代表有 N 个独立事务。
 */
export const TRANSACTION_BEGIN = 'TRANSACTION_BEGIN' as const;

/** 事务提交；本次事务内的实体事件在它**之前**已经发过，不要等它再刷 UI */
export const TRANSACTION_COMMIT = 'TRANSACTION_COMMIT' as const;

/**
 * 事务回滚
 *
 * @remarks
 * 已经派发出去的实体事件**不会**被撤回——没有与之对应的反向事件。
 * 需要精确跟随事务边界的消费方应把事务内的实体事件缓存起来，等到 COMMIT 再应用。
 */
export const TRANSACTION_ROLLBACK = 'TRANSACTION_ROLLBACK' as const;

/** 分支切换开始，在切换事务内、动第一行之前派发 */
export const SWITCH_BRANCH_BEGIN = 'SWITCH_BRANCH_BEGIN' as const;

/**
 * 分支切换已提交
 *
 * @remarks
 * 收到它才意味着 `activated` 与全部变更日志触发器都已指向新分支。
 * 此后落盘的写才会被标到新分支上。
 */
export const SWITCH_BRANCH_COMMIT = 'SWITCH_BRANCH_COMMIT' as const;

/** 分支切换回滚，库停在切换前的分支上 */
export const SWITCH_BRANCH_ROLLBACK = 'SWITCH_BRANCH_ROLLBACK' as const;

/** 分支合并开始 */
export const MERGE_BRANCH_BEGIN = 'MERGE_BRANCH_BEGIN' as const;

/** 分支合并全部完成；与 {@link MERGE_BRANCH_FAILED} 是仅有的两个终态 */
export const MERGE_BRANCH_COMMIT = 'MERGE_BRANCH_COMMIT' as const;
/**
 * 分支合并失败事件类型
 *
 * @remarks
 * **失败不等于回滚。** `merge_branch` 的 `normal` 策略逐条调用 `adapter.mergeChanges`，
 * 每次调用各自是一个事务，但整个循环没有边界：第 k 条失败时前 k-1 条已落库，
 * 且触发器已在目标分支生成对应的 `AiaoRxChange`。收到本事件只能推断「合并没走完」，
 * 不能推断「数据回到了合并前」。
 */
export const MERGE_BRANCH_FAILED = 'MERGE_BRANCH_FAILED' as const;

/**
 * 一轮同步开始
 *
 * @remarks
 * 粒度是**整轮同步**；单个仓库的进度另有 {@link REPOSITORY_SYNC_BEGIN_EVENT} 一族。
 * 一轮 SYNC 里会穿插任意多条 REPOSITORY_SYNC_*。
 */
export const SYNC_BEGIN_EVENT = 'SYNC_BEGIN' as const;

/**
 * 一轮同步正常结束
 *
 * @remarks
 * 「结束」不等于「全部同步成功」：这一轮里可能检出过冲突
 * （{@link CONFLICT_DETECTED_EVENT}），也可能有仓库各自失败过。
 * 结果要看载荷里的 {@link PullResult} / {@link PushResult}。
 */
export const SYNC_COMPLETE_EVENT = 'SYNC_COMPLETE' as const;

/** 一轮同步因异常中断；与 {@link SYNC_COMPLETE_EVENT} 互斥，一轮只会收到其中一条 */
export const SYNC_ERROR_EVENT = 'SYNC_ERROR' as const;

/**
 * 远端有变更待拉取
 *
 * @deprecated 保留仅为不破坏导出面：它既不在 {@link AiaoRxEventMap} 里，全仓也没有任何派发点，
 * 订阅它永远收不到东西。要感知远端变化请用 {@link REMOTE_ENTITY_INVALIDATED_EVENT}。
 */
export const REMOTE_CHANGES_PENDING_EVENT = 'REMOTE_CHANGES_PENDING' as const;

/**
 * 同步过程中检出冲突
 *
 * @remarks
 * 只报「检出」，不代表同步就此停下——冲突的处置由冲突策略决定。
 * 需要人工介入的那一部分另发 {@link CONFLICT_PENDING_EVENT}。
 */
export const CONFLICT_DETECTED_EVENT = 'CONFLICT_DETECTED' as const;

/** 存在等待人工裁决的冲突；在用户给出选择之前，相关实体的同步不会推进 */
export const CONFLICT_PENDING_EVENT = 'CONFLICT_PENDING' as const;

/**
 * 远端某个实体的数据已变，本地针对它的查询缓存不再可信（US-023）。
 *
 * @remarks
 * 由宿主在收到自己的推送通道（WebSocket / SSE / 轮询）时经
 * {@link AiaoRx.invalidateRemoteEntity} 上报。粒度是**整个实体**而不是单行：
 * `QueryCache` 的失效面由查询的 `where` 决定，行级信息在这一层没有用武之地。
 *
 * 与 {@link REMOTE_CHANGES_PENDING_EVENT} 无关 —— 后者不在 {@link AiaoRxEventMap} 里，
 * 全仓没有派发点。
 */
export const REMOTE_ENTITY_INVALIDATED_EVENT = 'REMOTE_ENTITY_INVALIDATED' as const;

/**
 * 某个能力刚在**另一条连接**上被启用（FR-037）。
 *
 * @remarks
 * 能力位是单向的闩：只有启用，没有停用。所以这条事件也只有一个方向 —— 收到它的一端把
 * 该能力在本连接上接通，不存在与之对称的「收到就拆」。
 *
 * 载荷只有能力名，没有适配器、没有执行器、没有任何句柄：接通要用的东西只有本连接自己知道，
 * 跨连接送过来的那一份指向的是**别人**的纪元。
 *
 * 不进 {@link AiaoRxEntityEventMap}：它不带 `entities`，{@link isCrossTabEvent} 对它恒为 `false`，
 * 一旦被网关的实体转发路径捎带出去就会在两端之间无限回声（每次回声换一个 `messageId`，
 * 去重窗口拦不住）。它的跨连接投递由 {@link AiaoRxTabsGateway.broadcastCapabilityEnabled}
 * 显式单向完成。
 */
export const CAPABILITY_ENABLED_EVENT = 'CAPABILITY_ENABLED' as const;

/**
 * 同一个库上的别的连接离开了：断开了，或者所在的标签页被关掉、刷新、崩溃
 *
 * @remarks
 * 变更提交之后先攒批、再派事件，派出时才广播给别的标签页。离开得早一步，它最后几笔写入已经在库里，
 * 通知却再也不会来。收到这条事件，凡是靠实体事件跟着别的标签页走的状态，都要从库里重读一次；
 * 核心自己重读全部活查询。事件不说明有没有漏掉通知：留着的一头无从知道，所以每次都重读。
 * 差不多同时离开的并成一次，一次关很多标签页不会各重读一遍。
 *
 * 重读不是谁要来的，所以不能让界面变差：读失败时保留原来的结果与订阅，不报错；结果没变就不发。
 *
 * 本地适配器读不到别的标签页提交的内容时（{@link AiaoRxAdapterLocalBase.seesPeerCommits}）不派：重读会让转发来的行消失。
 *
 * 只在本连接上派，不跨标签页转发：每个连接各自发现。
 */
export const PEER_LEFT_EVENT = 'PEER_LEFT' as const;

/**
 * 单个仓库的同步开始
 *
 * @remarks
 * 与 {@link SYNC_BEGIN_EVENT} 是两个粒度：这一族按仓库逐个发，
 * 用来驱动「哪张表正在同步」这类逐表进度显示。
 */
export const REPOSITORY_SYNC_BEGIN_EVENT = 'REPOSITORY_SYNC_BEGIN' as const;

/** 单个仓库同步完成；同一轮里其他仓库可能仍在进行 */
export const REPOSITORY_SYNC_COMPLETE_EVENT = 'REPOSITORY_SYNC_COMPLETE' as const;

/**
 * 单个仓库同步失败
 *
 * @remarks
 * 不一定伴随 {@link SYNC_ERROR_EVENT}：单表失败可以被整轮同步吞掉继续跑下一张表，
 * 整轮仍以 {@link SYNC_COMPLETE_EVENT} 收尾。
 */
export const REPOSITORY_SYNC_ERROR_EVENT = 'REPOSITORY_SYNC_ERROR' as const;

/**
 * 事件来源标记
 * - `undefined` 或不存在：本地当前 tab 产生的原始事件
 * - `'cross-tab'`：从其他 tab 通过 BroadcastChannel 接收的事件
 */
export type EventOrigin = 'cross-tab';

/**
 * AiaoRx 实体事件数据基础接口
 */
interface AiaoRxEntityLocalEventDataBase<T extends EntityType = EntityType> {
  type: 'INSERT' | 'UPDATE' | 'DELETE' | 'NEW';
  /** 命名空间 */
  namespace: string;
  /** 实体名称 */
  entity: string;
  /** 实体唯一标识符 */
  id: EntityStaticType<T, 'idType'>;
  /** 实体类型 */
  entityType?: T;
  /** 分支 ID（远程事件） */
  branchId?: string;
  /** 变更记录时间 */
  recordAt: Date;
  /** 事件来源：undefined = 本地当前 tab，'cross-tab' = 其他 tab 通过 BroadcastChannel 接收 */
  origin?: EventOrigin;
  /**
   * 这一行写在哪套可写检出位的影子表上（US-314 B2.3）；缺省是主表集。
   *
   * @remarks
   * 实例按 `WorktreeTableSet.accepts` 只收自己挂着那套表读得到的事件；跨标签页网关原样转发。
   * 主表集上的事件不带这一项，没有检出位的库事件形状与从前逐字相同。
   */
  tableSetSuffix?: string;
}

/**
 * {@link ENTITY_LOCAL_NEW_EVENT} 的载荷
 *
 * @remarks
 * `patch` 是 `Partial`：`new` 出来的实体只有调用方显式赋过的字段，默认值与数据库回填都还没发生。
 * `inversePatch` 恒为 `null`——还没有任何已落库的状态可回退到。
 */
export interface AiaoRxEntityLocalNewEventData<
  T extends EntityType = EntityType
> extends AiaoRxEntityLocalEventDataBase<T> {
  patch: Readonly<Partial<InstanceType<T>>>;
  inversePatch: null;
}

/**
 * {@link ENTITY_LOCAL_CREATE_EVENT} 的载荷
 *
 * @remarks
 * `patch` 是**完整实体**（非 `Partial`）：行刚插入，所有字段都已确定，包括数据库回填的那些。
 * `inversePatch` 恒为 `null`——插入的逆操作是删除，由 id 本身表达，不需要补丁。
 */
export interface AiaoRxEntityLocalCreatedEventData<
  T extends EntityType = EntityType
> extends AiaoRxEntityLocalEventDataBase<T> {
  patch: Readonly<InstanceType<T>>;
  inversePatch: null;
}

/**
 * {@link ENTITY_LOCAL_UPDATE_EVENT} 的载荷
 *
 * @remarks
 * 唯一两个补丁都非 `null` 的形态：`patch` 是改后值、`inversePatch` 是改前值，
 * **只含发生变化的字段**。undo/redo 与冲突合并都据此工作，所以两者的键集必须一致。
 */
export interface AiaoRxEntityLocalUpdatedEventData<
  T extends EntityType = EntityType
> extends AiaoRxEntityLocalEventDataBase<T> {
  patch: Readonly<Partial<InstanceType<T>>>;
  inversePatch: Readonly<Partial<InstanceType<T>>>;
}

/**
 * {@link ENTITY_LOCAL_REMOVE_EVENT} 的载荷
 *
 * @remarks
 * 与创建正好相反：`patch` 恒为 `null`，`inversePatch` 带着删除前的字段，
 * 恢复（见 `RestoreEntityOptions`）重放的就是它。
 */
export interface AiaoRxEntityLocalRemovedEventData<
  T extends EntityType = EntityType
> extends AiaoRxEntityLocalEventDataBase<T> {
  patch: null;
  inversePatch: Readonly<Partial<InstanceType<T>>>;
}

/** AiaoRx 实体本地事件数据联合类型 */
export type AiaoRxEntityLocalEventData<T extends EntityType = EntityType> =
  | AiaoRxEntityLocalNewEventData<T>
  | AiaoRxEntityLocalCreatedEventData<T>
  | AiaoRxEntityLocalUpdatedEventData<T>
  | AiaoRxEntityLocalRemovedEventData<T>;

/**
 * {@link ENTITY_REMOTE_CREATE_EVENT} 的载荷
 *
 * @remarks
 * 三个远端载荷都只带 `data`，不带补丁对——理由见 {@link ENTITY_REMOTE_CREATE_EVENT}。
 * `data` 是远端适配器给得出的那部分字段，类型因此是 `Partial`：Supabase 只给 `{ id }`，读别的字段要先按 `id` 拉取。
 * 三者形状目前完全相同，分成三个类型是为了让消费方能按事件类型收窄，
 * 也给日后各自演进留出位置。
 */
export interface AiaoRxEntityRemoteCreatedEventData<
  T extends EntityType = EntityType
> extends AiaoRxEntityLocalEventDataBase<T> {
  data: Readonly<Partial<InstanceType<T>>>;
  /**
   * 这条远端日志所属的客户端事务（`AiaoRxChange.transactionId`）；不在事务里的、或远端不报告事务时没有
   *
   * @remarks
   * 待拉数按记录计（US-226）：同一事务的多条变更只算一条记录。
   */
  readonly transactionId?: string;
}

/**
 * {@link ENTITY_REMOTE_UPDATE_EVENT} 的载荷；`data` 是远端给得出的改后字段，可能只有 `id`
 */
export interface AiaoRxEntityRemoteUpdatedEventData<
  T extends EntityType = EntityType
> extends AiaoRxEntityLocalEventDataBase<T> {
  data: Readonly<Partial<InstanceType<T>>>;
  /**
   * 这条远端日志所属的客户端事务（`AiaoRxChange.transactionId`）；不在事务里的、或远端不报告事务时没有
   *
   * @remarks
   * 待拉数按记录计（US-226）：同一事务的多条变更只算一条记录。
   */
  readonly transactionId?: string;
}

/**
 * {@link ENTITY_REMOTE_REMOVE_EVENT} 的载荷；`data` 是远端给得出的删除前字段，可能只有 `id`
 */
export interface AiaoRxEntityRemoteRemovedEventData<
  T extends EntityType = EntityType
> extends AiaoRxEntityLocalEventDataBase<T> {
  data: Readonly<Partial<InstanceType<T>>>;
  /**
   * 这条远端日志所属的客户端事务（`AiaoRxChange.transactionId`）；不在事务里的、或远端不报告事务时没有
   *
   * @remarks
   * 待拉数按记录计（US-226）：同一事务的多条变更只算一条记录。
   */
  readonly transactionId?: string;
}

/** AiaoRx 实体远程事件数据联合类型 */
export type AiaoRxEntityRemoteEventData<T extends EntityType = EntityType> =
  AiaoRxEntityRemoteCreatedEventData<T> | AiaoRxEntityRemoteUpdatedEventData<T> | AiaoRxEntityRemoteRemovedEventData<T>;

/**
 * 本地实体初始化事件
 *
 * 当实体通过构造函数被实例化(new)时触发。
 * 此时实体对象已创建但尚未持久化到数据库。
 */
export class EntityLocalNewEvent {
  type = ENTITY_LOCAL_NEW_EVENT;
  constructor(public readonly entities: AiaoRxEntityLocalNewEventData[]) {}
}

/**
 * 本地实体创建成功事件
 *
 * 当实体成功持久化到数据库时触发。
 */
export class EntityLocalCreatedEvent {
  type = ENTITY_LOCAL_CREATE_EVENT;
  constructor(public readonly entities: AiaoRxEntityLocalCreatedEventData[]) {}
}

/**
 * 本地实体更新成功事件
 *
 * 当实体数据被更新到数据库时触发。
 */
export class EntityLocalUpdatedEvent {
  type = ENTITY_LOCAL_UPDATE_EVENT;
  constructor(public readonly entities: AiaoRxEntityLocalUpdatedEventData[]) {}
}

/**
 * 本地实体删除成功事件
 *
 * 当实体从数据库中被成功删除时触发。
 */
export class EntityLocalRemovedEvent {
  type = ENTITY_LOCAL_REMOVE_EVENT;
  constructor(public readonly entities: AiaoRxEntityLocalRemovedEventData[]) {}
}

/** 远程实体创建事件 */
export class EntityRemoteCreatedEvent {
  type = ENTITY_REMOTE_CREATE_EVENT;
  constructor(public readonly entities: AiaoRxEntityRemoteCreatedEventData[]) {}
}

/** 远程实体更新事件 */
export class EntityRemoteUpdatedEvent {
  type = ENTITY_REMOTE_UPDATE_EVENT;
  constructor(public readonly entities: AiaoRxEntityRemoteUpdatedEventData[]) {}
}

/** 远程实体删除事件 */
export class EntityRemoteRemovedEvent {
  type = ENTITY_REMOTE_REMOVE_EVENT;
  constructor(public readonly entities: AiaoRxEntityRemoteRemovedEventData[]) {}
}

/** 事务开始事件 */
export class TransactionBeginEvent {
  type = TRANSACTION_BEGIN;

  /**
   * @param transactionId 本次事务的身份
   *
   * @remarks
   * 带身份时，只有**同一身份**的再次 BEGIN 才算 savepoint 嵌套，不同身份各自成队；
   * 省略时所有匿名事务共用一个上下文——这正是本 finding 描述的旧行为，保留它是为了
   * 让尚未升级的派发方（以及只有单个派发者的部署）行为不变。
   */
  constructor(public readonly transactionId?: string) {}
}

/** 事务提交事件 */
export class TransactionCommitEvent {
  type = TRANSACTION_COMMIT;

  /** @param transactionId 要提交的事务身份，须与对应的 {@link TransactionBeginEvent} 一致 */
  constructor(public readonly transactionId?: string) {}
}

/** 事务回滚事件 */
export class TransactionRollbackEvent {
  type = TRANSACTION_ROLLBACK;

  /** @param transactionId 要回滚的事务身份，须与对应的 {@link TransactionBeginEvent} 一致 */
  constructor(public readonly transactionId?: string) {}
}

/**
 * 三个分支切换事件的共同载荷
 *
 * @remarks
 * 不带 `type`，因此它本身不是可派发的事件——`type` 由三个子类各自钉死，
 * {@link AiaoRxEventMap} 的键靠的就是那个字面量类型。
 */
export class SwitchBranchEventBase {
  constructor(
    /** 分支名称 */
    public readonly branchName: string
  ) {}
}

/** 分支切换开始事件 */
export class SwitchBranchBeginEvent extends SwitchBranchEventBase {
  type = SWITCH_BRANCH_BEGIN;
}

/** 分支切换提交事件 */
export class SwitchBranchCommitEvent extends SwitchBranchEventBase {
  type = SWITCH_BRANCH_COMMIT;
}

/** 分支切换回滚事件 */
export class SwitchBranchRollbackEvent extends SwitchBranchEventBase {
  type = SWITCH_BRANCH_ROLLBACK;
}

/**
 * 三个分支合并事件的共同载荷
 *
 * @remarks
 * 与 {@link SwitchBranchEventBase} 同样不带 `type`，由子类钉死。
 * 两个分支名都是**名称**而不是 id，直接用于面向用户的提示。
 */
export class MergeBranchEventBase {
  constructor(
    /** 源分支名称 */
    public readonly sourceBranch: string,
    /** 目标分支名称 */
    public readonly targetBranch: string
  ) {}
}

/** 分支合并开始事件 */
export class MergeBranchBeginEvent extends MergeBranchEventBase {
  readonly type = MERGE_BRANCH_BEGIN;
}

/** 分支合并提交事件 */
export class MergeBranchCommitEvent extends MergeBranchEventBase {
  readonly type = MERGE_BRANCH_COMMIT;
}

/**
 * 分支合并失败事件
 *
 * @remarks
 * 语义见 {@link MERGE_BRANCH_FAILED}：合并没走完，但已应用的部分**不会**被撤销。
 */
export class MergeBranchFailedEvent extends MergeBranchEventBase {
  readonly type = MERGE_BRANCH_FAILED;
}

/**
 * 同步方向
 */
export type SyncDirection = 'pull' | 'push';

/**
 * 同步开始事件
 *
 * 当开始执行 pull() 或 push() 操作时触发
 */
export class SyncBeginEvent {
  readonly type = SYNC_BEGIN_EVENT;

  constructor(
    /** 同步方向 */
    public readonly direction: SyncDirection
  ) {}
}

/**
 * 同步完成事件
 *
 * 当 pull() 或 push() 操作成功完成时触发
 */
export class SyncCompleteEvent {
  readonly type = SYNC_COMPLETE_EVENT;

  constructor(
    /** 同步方向 */
    public readonly direction: SyncDirection,
    /** 同步结果 */
    public readonly result: PullResult | PushResult
  ) {}
}

/**
 * 同步错误事件
 *
 * 当 pull() 或 push() 操作失败时触发
 */
export class SyncErrorEvent {
  readonly type = SYNC_ERROR_EVENT;

  constructor(
    /** 同步方向 */
    public readonly direction: SyncDirection,
    /** 错误信息 */
    public readonly error: Error
  ) {}
}

/**
 * 冲突检测事件
 *
 * 当 pull 时检测到本地未同步变更与远程变更冲突时触发；在拉取的事务提交之后才触发，没有提交的不触发
 *
 * @remarks
 * 跟着留不住的父行一起删掉的行也在里面，见 `Conflict.removedWith`。
 */
export class ConflictDetectedEvent {
  readonly type = CONFLICT_DETECTED_EVENT;

  constructor(
    /** 发现的冲突列表 */
    public readonly conflicts: Conflict[],
    /** 已自动解决的数量 */
    public readonly resolved: number,
    /** 延迟处理的数量 */
    public readonly deferred: number
  ) {}
}

/**
 * 冲突待处理事件
 *
 * 当有冲突解决结果为 DEFER 时触发
 */
export class ConflictPendingEvent {
  readonly type = CONFLICT_PENDING_EVENT;

  constructor(
    /** 待处理的冲突列表 */
    public readonly conflicts: Conflict[]
  ) {}
}

/**
 * Repository 同步方向
 */
export type RepositorySyncDirection = 'pull' | 'push' | 'sync';

/**
 * Repository 同步开始事件
 *
 * 当开始执行 pullRepository(), pushRepository() 或 syncRepository() 时触发
 */
export class RepositorySyncBeginEvent {
  readonly type = REPOSITORY_SYNC_BEGIN_EVENT;

  constructor(
    /** 同步方向 */
    public readonly direction: RepositorySyncDirection,
    /** 命名空间 */
    public readonly namespace: string,
    /** 实体名称 */
    public readonly entity: string,
    /** 是否包含关联实体 */
    public readonly includeRelated: boolean
  ) {}
}

/**
 * Repository 同步完成事件
 *
 * 当 repository 同步操作成功完成时触发
 */
export class RepositorySyncCompleteEvent {
  readonly type = REPOSITORY_SYNC_COMPLETE_EVENT;

  constructor(
    /** 同步方向 */
    public readonly direction: RepositorySyncDirection,
    /** 命名空间 */
    public readonly namespace: string,
    /** 实体名称 */
    public readonly entity: string,
    /** 同步结果统计 */
    public readonly result: {
      pulled?: number;
      pushed?: number;
      compacted?: number;
      failed?: number;
      conflictsResolved?: number;
      conflictsDeferred?: number;
    }
  ) {}
}

/**
 * Repository 同步错误事件
 *
 * 当 repository 同步操作失败时触发
 */
export class RepositorySyncErrorEvent {
  readonly type = REPOSITORY_SYNC_ERROR_EVENT;

  constructor(
    /** 同步方向 */
    public readonly direction: RepositorySyncDirection,
    /** 命名空间 */
    public readonly namespace: string,
    /** 实体名称 */
    public readonly entity: string,
    /** 错误信息 */
    public readonly error: Error
  ) {}
}

/**
 * 远端实体失效事件（US-023）。
 *
 * @remarks
 * 载荷刻意只有实体名与命名空间：多一个能装行数据的位置，就会有人把推送里的
 * 行体直接塞进来当权威值写本地 —— 而 `QueryCache` 的权威值只能来自
 * `fetchMetadata` + `findByIds` 的那次拉取。
 */
export class RemoteEntityInvalidatedEvent {
  readonly type = REMOTE_ENTITY_INVALIDATED_EVENT;

  constructor(
    /** 命名空间 */
    public readonly namespace: string,
    /** 实体名称 */
    public readonly entity: string
  ) {}
}

/**
 * 能力启用事件（FR-037）。
 *
 * @remarks
 * 由启用方所在的连接经网关广播，同源的其他连接收到后自行接通该能力。
 * 发起方**不会**收到自己的这条事件：它在 `enable()` 里已经同步接通过了。
 */
export class CapabilityEnabledEvent {
  readonly type = CAPABILITY_ENABLED_EVENT;

  constructor(
    /** 能力名，与 `AiaoRxSystemContribution.capability` 同值 */
    public readonly capability: string
  ) {}
}

/**
 * 别的连接离开的事件，见 {@link PEER_LEFT_EVENT}。
 */
export class PeerLeftEvent {
  readonly type = PEER_LEFT_EVENT;

  constructor(
    /** 离开的那几个连接的 `rx.context.clientId`，至少一个 */
    public readonly clientIds: readonly string[]
  ) {}
}

/** AiaoRx 实体事件映射接口 */
export interface AiaoRxEntityEventMap {
  [ENTITY_LOCAL_NEW_EVENT]: EntityLocalNewEvent;
  [ENTITY_LOCAL_CREATE_EVENT]: EntityLocalCreatedEvent;
  [ENTITY_LOCAL_UPDATE_EVENT]: EntityLocalUpdatedEvent;
  [ENTITY_LOCAL_REMOVE_EVENT]: EntityLocalRemovedEvent;
  [ENTITY_REMOTE_CREATE_EVENT]: EntityRemoteCreatedEvent;
  [ENTITY_REMOTE_UPDATE_EVENT]: EntityRemoteUpdatedEvent;
  [ENTITY_REMOTE_REMOVE_EVENT]: EntityRemoteRemovedEvent;
}

/** AiaoRx 完整事件映射接口 */
export interface AiaoRxEventMap extends AiaoRxEntityEventMap {
  [TRANSACTION_BEGIN]: TransactionBeginEvent;
  [TRANSACTION_COMMIT]: TransactionCommitEvent;
  [TRANSACTION_ROLLBACK]: TransactionRollbackEvent;
  [SWITCH_BRANCH_BEGIN]: SwitchBranchBeginEvent;
  [SWITCH_BRANCH_COMMIT]: SwitchBranchCommitEvent;
  [SWITCH_BRANCH_ROLLBACK]: SwitchBranchRollbackEvent;
  [MERGE_BRANCH_BEGIN]: MergeBranchBeginEvent;
  [MERGE_BRANCH_COMMIT]: MergeBranchCommitEvent;
  [MERGE_BRANCH_FAILED]: MergeBranchFailedEvent;
  [SYNC_BEGIN_EVENT]: SyncBeginEvent;
  [SYNC_COMPLETE_EVENT]: SyncCompleteEvent;
  [SYNC_ERROR_EVENT]: SyncErrorEvent;
  [CONFLICT_DETECTED_EVENT]: ConflictDetectedEvent;
  [CONFLICT_PENDING_EVENT]: ConflictPendingEvent;
  [REPOSITORY_SYNC_BEGIN_EVENT]: RepositorySyncBeginEvent;
  [REPOSITORY_SYNC_COMPLETE_EVENT]: RepositorySyncCompleteEvent;
  [REPOSITORY_SYNC_ERROR_EVENT]: RepositorySyncErrorEvent;
  [REMOTE_ENTITY_INVALIDATED_EVENT]: RemoteEntityInvalidatedEvent;
  [CAPABILITY_ENABLED_EVENT]: CapabilityEnabledEvent;
  [PEER_LEFT_EVENT]: PeerLeftEvent;
}

/** AiaoRx 实体事件联合类型 */
export type AiaoRxEntityEvent = AiaoRxEntityEventMap[keyof AiaoRxEntityEventMap];

/** AiaoRx 事件联合类型 */
/**
 * AiaoRx 事件联合类型。
 *
 * @remarks
 * **判别方式的契约：只能用 `event.type`，不能用 `instanceof`。**
 * 跨 tab 事件经 BroadcastChannel 结构化克隆后 `constructor` 是 `Object`，网关按 `type` 字段
 * 展开重建（见 `AiaoRxTabsGateway.#markEventAsCrossTab`），不调用原始事件类的构造函数。
 * 因此同一逻辑事件在本 tab 与跨 tab 下的原型不同，`instanceof EntityLocalCreatedEvent`
 * 会在跨 tab 路径上返回 `false`。`type` 是唯一在两条路径上都稳定的判别依据。
 */
export type AiaoRxEvent = AiaoRxEventMap[keyof AiaoRxEventMap];

/**
 * 判定事件是否来自其他 tab。
 *
 * @param event - 待判定的事件
 * @returns 事件携带 `origin: 'cross-tab'` 标记的实体时为 `true`
 *
 * @remarks
 * 标记由网关的 `#markEventAsCrossTab` 写在实体上，会随事件对象一起穿过宿主的事务队列 ——
 * 而网关内的 `#processingRemoteEvent` 只是派发那一瞬间的标志。事务期间收到的远端事件要等
 * COMMIT 才重放监听器，那一刻标志早已复位，**事件自身的标记是识别来源的唯一线索**。
 *
 * 两个消费方：
 * - 网关：跨 tab 事件不再二次广播，防回声成环；
 * - {@link AiaoRx} 的事务回滚：只丢弃本地事件，他 tab 已提交的变更照常派发。
 */
export const isCrossTabEvent = (event: AiaoRxEvent): boolean => {
  if (!('entities' in event) || !Array.isArray(event.entities)) return false;
  const entities: readonly { origin?: unknown }[] = event.entities;
  return entities.some(entity => entity.origin === 'cross-tab');
};
