import type { MergeView, RecordCheck } from '../checks.js';
import type { SharedBranch } from '../derive.js';
import type {
  ChangeSet,
  Commit,
  CommitMeta,
  DataRow,
  QuotaLimits,
  QuotaSettings,
  Records,
  Resolution,
  SchemaManifest,
  StoredCandidate
} from '../model.js';
import type { MainStep } from '../overrides.js';
import type { IndexedKey, SharedChange } from './store.js';

/** 一个已解决的必须处理线程需要的历史候选行：该候选的最终结果里这些记录的取值。 */
export interface Reopen {
  candidate: StoredCandidate;
  recordIds: string[];
}

/** 上传的提交链里推导父内容要用的部分：每个提交的 ID 与声明的第一父（没有父时为 null，引擎会拒绝）。 */
export interface ChainLink {
  id: string;
  parent: string | null;
}
/**
 * 上传与另存分叉要核对的父内容：任务的共同起点 `base`、任务头 `head`、共享分支 `shared`（头与根），
 * 以及新提交改动到的记录 `touched`——只按这些记录推导父内容，成本只与任务分叉以来的改动有关。
 */
export interface ParentContent {
  shared: SharedBranch;
  base: string;
  head: string;
  touched: string[];
}

/**
 * 三方合并输入的声明（生成合并预览与合并都用它）：合并基以来任一侧改动过的记录在 B、S、T 三处的取值，以及按清单做跨记录检查
 * 要用到的 T 里的记录与唯一键；生成预览另需重新打开线程要比较的历史预览行（`reopen`）。`resolutions` 的自定义取值也要参与
 * 唯一与关联检查。
 */
export interface MergeDeclaration {
  shared: SharedBranch;
  /** 共同起点 B */
  base: string;
  /** 来源 S：已入库的分支头 */
  source: string;
  /**
   * 本次请求里还没入库的来源侧单元，按顺序接在 `source` 之后（上传时是新版本的单元，ADMIN-US-262：审核中的变更请求随上传在同一事务里
   * 重新生成预览）；其余命令为空。
   */
  pending: readonly ChangeSet[];
  reopen: Reopen[];
  resolutions: Resolution[];
  schema: SchemaManifest;
  /**
   * 来源分支的原起点（ADMIN-US-257 步骤三）：生成合并预览时给出，另读主干在「原起点 → 起点」之间的变更算覆盖标注；从未更新过（与起点
   * 相同或没有）与合并时为 null，不做这段读取
   */
  origin: string | null;
}

/**
 * 命令执行前需要预加载什么：引擎在授权与状态校验之后，按命令类型声明所需数据，仓储据此读取，再把 {@link Facts} 交回引擎。
 * 声明里只带读取所需的最少信息，成本因此只取决于命令涉及的内容。
 */
export type Plan =
  /** 命令不需要提交或记录数据。 */
  | { type: 'none' }
  /** 上传：命令里的提交 ID 中哪些已存在，以及任务头时被改动记录的内容（新提交要能应用到它上面）。 */
  | {
      type: 'upload';
      ids: string[];
      content: ParentContent;
      /** 首次推送时声明的起点：要核对它在主干的第一父链上；分支已登记时为 null */
      register: string | null;
      /** 首次推送时声明的原起点（ADMIN-US-256）：要核对它在主干的第一父链上且不晚于起点；没有声明或分支已登记时为 null */
      origin: string | null;
      /** 分支有审核中的变更请求时，为它重新生成预览要的三方输入（来源侧带上本次的新版本）；没有时为 null */
      inputs: MergeDeclaration | null;
    }
  /**
   * 另存分叉：同上，另外还要原任务头到共同起点（含）的路径，用来确认分叉起点与已有祖先的归属；
   * 父内容取第一个新提交的父提交时的内容（它必须在这条路径上）。
   */
  | { type: 'fork'; ids: string[]; chain: ChainLink[]; content: ParentContent }
  /**
   * 接替登记（ADMIN-US-256）：同上传，父内容取新起点时被新版本改动到的记录（新起点可以早于当前主干头）；另要核对新起点在主干的第一父链上，
   * 且不早于被接替分支的起点 `since`。
   */
  | {
      type: 'succeed';
      ids: string[];
      content: ParentContent;
      base: string;
      since: string;
      /** 被接替分支的头（ADMIN-US-257 步骤三：「与更新前相比」要读它与起点 `since` 之间改动到的记录） */
      previousHead: string;
      /** 接替分支的原起点（覆盖标注的起算点，等于新起点时不读主干那一段） */
      origin: string;
    }
  /** 生成合并预览（候选、送审、重新打开）与合并：三方输入，见 {@link MergeDeclaration}。 */
  | ({ type: 'inputs' } & MergeDeclaration)
  /** 登记新的数据模式版本：共享分支当前的全部记录，新清单必须让它们全部通过检查。 */
  | { type: 'records' }
  /** 评论锚点：某条记录在候选结果、来源与目标三处的取值。 */
  | { type: 'anchor'; shared: SharedBranch; candidate: StoredCandidate; recordId: string };

/**
 * 合并的三方输入，只含合并基以来任一侧改动过的记录（`touched`）：共同起点 B、来源 S 与目标 T 在这些记录上的取值；
 * 其余记录三方相同，合并结果就是 T。另带定向检查要用到的 T 里的记录与唯一键（见 `checks.ts` 的 {@link MergeView}）。
 */
export interface MergeInputs extends Omit<MergeView, 'merged'> {
  base: Records;
  source: Records;
  target: Records;
  /**
   * 覆盖标注的输入（ADMIN-US-257 步骤三）：改动过的记录在原起点时的内容，与主干在「原起点 → 起点」之间各版本对这些记录的变更（由旧到新）；
   * 没有声明原起点，或原起点不在起点的第一父链上时为 null
   */
  trace: { origin: Records; steps: MainStep[] } | null;
}
/** 评论锚点所在记录在三处的取值；某处没有这条记录时为 undefined。 */
export interface AnchorRows {
  candidate: DataRow | undefined;
  source: DataRow | undefined;
  target: DataRow | undefined;
}

/**
 * 仓储按 {@link Plan} 预加载、交给引擎的数据。引擎只读它，不访问存储；没有声明过的数据保持缺省，
 * 引擎读取到缺省的必需数据说明仓储与引擎不同步，按内部错误处理。
 */
export interface Facts {
  /** 命令里已存在的提交的元数据，键为提交 ID。 */
  existing: ReadonlyMap<string, CommitMeta> | undefined;
  /** 首次推送声明的起点、或接替登记的新起点是否在主干的第一父链上；没有声明时为 undefined。 */
  onMain: boolean | undefined;
  /** 首次推送声明的原起点是否在主干的第一父链上且不晚于起点（ADMIN-US-256）；没有声明时为 undefined。 */
  originOnMain: boolean | undefined;
  /** 接替登记的新起点是否不早于被接替分支的起点：沿第一父链从新起点走得到它（ADMIN-US-256）；不是接替登记时为 undefined。 */
  descends: boolean | undefined;
  /** 原任务头到共同起点（含）路径上的提交 ID：另存分叉时按路径加载；上传的起点就是任务头，已存在的提交都不属于新链，为空。 */
  path: ReadonlySet<string> | undefined;
  /** 上传或分叉的父内容（新提交改动到的记录）；找不到可信共同起点时为 null，没有声明时为 undefined。 */
  content: Records | null | undefined;
  /** B、S、T；找不到可信共同起点时为 null，没有声明时为 undefined。 */
  inputs: MergeInputs | null | undefined;
  /** 共享分支当前的全部记录（登记新清单时）。 */
  records: Records | undefined;
  /** 历史候选在所需记录上的最终取值，键为候选 ID。 */
  previous: Readonly<Record<string, Records>>;
  /** 评论锚点所在记录的三处取值。 */
  anchor: AnchorRows | undefined;
  /**
   * 接替登记的留痕输入（ADMIN-US-257 步骤三）：原分支与接替版本改动到的记录在被接替分支起点 B、分支头 S 与新起点 T′ 的内容，以及覆盖标注
   * 的输入（原起点等于新起点时为 null）；找不到可信共同起点时为 null，不是接替登记时为 undefined。
   */
  comparison: SucceedTrace | null | undefined;
}
/** 接替登记的留痕输入，见 {@link Facts.comparison}。 */
export interface SucceedTrace {
  base: Records;
  source: Records;
  target: Records;
  trace: MergeInputs['trace'];
}
/** 不需要任何预加载数据的命令使用的空事实。 */
export const noFacts: Facts = {
  existing: undefined,
  onMain: undefined,
  originOnMain: undefined,
  descends: undefined,
  path: undefined,
  content: undefined,
  inputs: undefined,
  records: undefined,
  previous: {},
  anchor: undefined,
  comparison: undefined
};

/**
 * 引擎新建、要追加进提交表的提交：交换记录本身（上传的提交原样、带核验过的指纹；服务端合成的合并提交由引擎用平台函数算好指纹），
 * 加上产品附加的合并元数据——合并提交依据的候选，任务提交为 null。候选不在交换记录里，下发时也不带；
 * 压缩合并版本与任务提交同是 `normal`，主干上的版本靠它认出（`derive.ts` 的 `onTrunk()`，ADMIN-US-275）。
 */
export interface NewCommit {
  record: Commit;
  candidateId: string | null;
}
/** 合并改动的一条记录：合并前后的整行，新增时 `before` 为 null、删除时 `after` 为 null。 */
export interface MergedRecord {
  id: string;
  before: DataRow | null;
  after: DataRow | null;
}
/** 一次合并写进逐记录变更日志（admin_changes）的内容：合并提交 ID 与改动到的记录。 */
export interface MergeLog {
  head: string;
  records: MergedRecord[];
}
/** 命令除工作区状态变化之外要落到存储的效果。 */
export interface Effects {
  /** 新建的提交，按追加顺序。 */
  commits: NewCommit[];
  /** 合并对共享记录的改动（连同改动记录在键索引里的新键）；没有合并时为 null。 */
  shared: SharedChange | null;
  /** 登记新清单后按新清单重建的整份键索引；没有登记时为 null。 */
  reindex: IndexedKey[] | null;
  /**
   * 合并的逐记录变更日志；没有合并时为 null。它只由变更表承载，不进命令结果、回执与审计详情，
   * 审计因此不随单次合并的改动量增长。
   */
  log: MergeLog | null;
  /**
   * 写入新版本的命令通过配额判定时的上限（ADMIN-US-248，`quota.ts` 的 `assertQuota()`）：PostgreSQL 写回按它做条件累加，并发写入同时越线
   * 时只有先提交的成功；不写入新版本的命令（含合并）为 null，写回不设上限。
   */
  quota: QuotaLimits | null;
  /**
   * 这条命令执行时工作台生效的两项配额（ADMIN-US-248 AC#4）：PostgreSQL 写回累加版本行用量的那条语句按它与语句带回的累加前后值判定是否
   * 越过 80%，越线时在同一条语句里给持有 manage 的有效成员写「用量接近上限」；引擎没有给出时（直接调用写回的测试）不判定。
   */
  limits: Pick<QuotaLimits, 'versions' | 'storage'> | null;
}
/** 没有任何效果的命令使用的空效果；每次执行都要新建一份，不能共用同一个对象。 */
export const noEffects = (): Effects => ({
  commits: [],
  shared: null,
  reindex: null,
  log: null,
  quota: null,
  limits: null
});
/** 引擎执行一条命令时携带的预加载数据、效果收集器，以及部署注入的特殊业务检查（没有时为 undefined）。 */
export interface Run {
  facts: Facts;
  effects: Effects;
  checks: RecordCheck | undefined;
  /** 部署级的配额设置（ADMIN-US-248） */
  quota: QuotaSettings;
}

/** 取出预加载的数据；仓储没有按声明预加载说明仓储与引擎不同步，按内部错误处理，不当作「没有数据」。 */
export function preloaded<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`The ${name} were not preloaded`);
  return value;
}
