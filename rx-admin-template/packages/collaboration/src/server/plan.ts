import type { SharedBranch } from '../derive.js';
import type { Commit, CommitMeta, DataRow, QuotaLimits, QuotaSettings, Records, StoredCandidate } from '../model.js';
import type { MainStep } from '../overrides.js';

/** 版本链里推导父内容要用的部分：每个提交的 ID 与声明的第一父（没有父时为 null，引擎会拒绝）。 */
export interface ChainLink {
  id: string;
  parent: string | null;
}
/**
 * 另存分叉与接替登记要核对的父内容：任务的共同起点 `base`、任务头 `head`、共享分支 `shared`（头与根），
 * 以及新提交改动到的记录 `touched`——只按这些记录推导父内容，成本只与任务分叉以来的改动有关。
 */
export interface ParentContent {
  shared: SharedBranch;
  base: string;
  head: string;
  touched: string[];
}

/**
 * 命令执行前需要预加载什么：引擎在授权与状态校验之后，按命令类型声明所需数据，仓储据此读取，再把 {@link Facts} 交回引擎。
 * 声明里只带读取所需的最少信息，成本因此只取决于命令涉及的内容。
 */
export type Plan =
  /** 命令不需要提交或记录数据。 */
  | { type: 'none' }
  /**
   * 另存分叉：命令里的提交 ID 中哪些已存在，另要原任务头到共同起点（含）的路径，用来确认分叉起点与已有祖先的归属；
   * 父内容取第一个新提交的父提交时的内容（它必须在这条路径上）。
   */
  | { type: 'fork'; ids: string[]; chain: ChainLink[]; content: ParentContent }
  /**
   * 接替登记（ADMIN-US-256）：命令里的提交 ID 中哪些已存在，父内容取新起点时被新版本改动到的记录（新起点可以早于当前主干头）；另要核对新起点在主干的第一父链上，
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
  /** 评论锚点：某条记录在候选结果、来源与目标三处的取值。 */
  | { type: 'anchor'; shared: SharedBranch; candidate: StoredCandidate; recordId: string };

/**
 * 覆盖标注的输入（ADMIN-US-257 步骤三）：改动过的记录在原起点时的内容，与主干在「原起点 → 起点」之间各版本对这些记录的变更（由旧到新）。
 */
export interface OverrideTrace {
  origin: Records;
  steps: MainStep[];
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
  /** 接替登记的新起点是否在主干的第一父链上；不是接替登记时为 undefined。 */
  onMain: boolean | undefined;
  /** 接替登记的新起点是否不早于被接替分支的起点：沿第一父链从新起点走得到它（ADMIN-US-256）；不是接替登记时为 undefined。 */
  descends: boolean | undefined;
  /** 原任务头到共同起点（含）路径上的提交 ID：另存分叉时按路径加载；接替登记的版本链接在新起点上，已存在的提交都不属于新链，为空。 */
  path: ReadonlySet<string> | undefined;
  /** 另存分叉或接替登记的父内容（新提交改动到的记录）；找不到可信共同起点时为 null，没有声明时为 undefined。 */
  content: Records | null | undefined;
  /** 评论锚点所在记录的三处取值。 */
  anchor: AnchorRows | undefined;
  /**
   * 接替登记的留痕输入（ADMIN-US-257 步骤三）：原分支与接替版本改动到的记录在被接替分支起点 B、分支头 S 与新起点 T′ 的内容，以及覆盖标注
   * 的输入（原起点等于新起点，或它不在新起点的第一父链上时为 null）；找不到可信共同起点时为 null，不是接替登记时为 undefined。
   */
  comparison: SucceedTrace | null | undefined;
}
/** 接替登记的留痕输入，见 {@link Facts.comparison}。 */
export interface SucceedTrace {
  base: Records;
  source: Records;
  target: Records;
  trace: OverrideTrace | null;
}
/** 不需要任何预加载数据的命令使用的空事实。 */
export const noFacts: Facts = {
  existing: undefined,
  onMain: undefined,
  descends: undefined,
  path: undefined,
  content: undefined,
  anchor: undefined,
  comparison: undefined
};

/**
 * 要追加进提交表的提交：交换记录本身（请求里的原样、带核验过的指纹），加上它在主干上依据的候选。候选不在交换记录里，下发时也不带；引擎只写
 * 分支上的版本，候选总是 null，主干上的合并版本由平台写（`derive.ts` 的 `onTrunk()` 靠它认出，ADMIN-US-275）。
 */
export interface NewCommit {
  record: Commit;
  candidateId: string | null;
}
/** 命令除工作区状态变化之外要落到存储的效果。 */
export interface Effects {
  /** 新建的提交，按追加顺序。 */
  commits: NewCommit[];
  /**
   * 写入新版本的命令通过配额判定时的上限（ADMIN-US-248，`quota.ts` 的 `assertQuota()`）：PostgreSQL 写回按它做条件累加，并发写入同时越线
   * 时只有先提交的成功；不写入新版本的命令为 null，写回不设上限。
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
  quota: null,
  limits: null
});
/** 引擎执行一条命令时携带的预加载数据、效果收集器与部署级的配额设置。 */
export interface Run {
  facts: Facts;
  effects: Effects;
  /** 部署级的配额设置（ADMIN-US-248） */
  quota: QuotaSettings;
}

/** 取出预加载的数据；仓储没有按声明预加载说明仓储与引擎不同步，按内部错误处理，不当作「没有数据」。 */
export function preloaded<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`The ${name} were not preloaded`);
  return value;
}
