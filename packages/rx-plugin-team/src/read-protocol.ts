/**
 * @fileoverview 团队协作只读查询的线上协议（US-342）：按操作 ID 查回执、分页筛选的 PR 列表与审核收件箱、候选的结果增量与旧候选、
 * 给 manage 成员的审计页。客户端与命令入口共用的形状与上限，纯模块，没有运行时依赖。
 *
 * @remarks
 * 这些读取都经命令入口（`GET /teams/:teamId/apps/:appId/...`），在一个只读事务里按成员表裁决：不是有效成员（停用、邮箱未验证、
 * 没有 read）即 `forbidden`；不锁团队行、不写任何东西，查询前后各表行数不变。
 */
import type { TeamCandidate, TeamPull, TeamPullEntries, TeamPullState, TeamRecordKey } from './pull-protocol.js';

/**
 * PR 列表一页至多几条（`limit` 的上限与缺省值）。
 *
 * @public
 */
export const teamPullPageLimit = 100;

/**
 * 审计一页至多几条（`limit` 的上限与缺省值）。
 *
 * @public
 */
export const teamAuditPageLimit = 100;

/**
 * 候选的结果增量一页至多几条记录（`limit` 的上限与缺省值）。
 *
 * @public
 */
export const teamCandidateChangePageLimit = 1000;

/**
 * 分页筛选的 PR 列表的查询（`GET pull-page`）：筛选条件都不给即全部 PR。
 *
 * @public
 */
export interface TeamPullPageQuery {
  /** 只要这个状态的 PR */
  readonly state?: TeamPullState;
  /** 只要这名作者建的 PR */
  readonly authorId?: string;
  /** 只要这条来源引用上的 PR */
  readonly sourceRef?: string;
  /** 上一页交回的 {@link TeamPullPage.nextCursor}；不给即第一页 */
  readonly cursor?: string;
  /** 一页至多几条（1～{@link teamPullPageLimit}），缺省 {@link teamPullPageLimit} */
  readonly limit?: number;
}

/**
 * 列表里的一个 PR，连同调用者此刻在它上面能用的入口。
 *
 * @public
 */
export interface TeamPullListItem {
  readonly pull: TeamPull;
  /** 调用者的入口：与读 PR 的 `viewer.can` 同一推导（装了扩展时掌舵人、回避名单与合并阻塞一并计入） */
  readonly can: TeamPullEntries;
}

/**
 * PR 列表的一页：按更新时间新的在前，同一时刻按 PR 标识（字节序）倒序。
 *
 * @remarks
 * 游标记下这一页最后一个 PR 的更新时间与标识，下一页只取排在它之后的：翻页过程中新建的 PR 排在最前面，不打乱已经翻过的页，
 * 也不让后面的页重复或遗漏。翻页过程中被改动（更新时间变新）的 PR 移到最前面，下一次从第一页读才看得到它的新位置。
 *
 * @public
 */
export interface TeamPullPage {
  readonly items: readonly TeamPullListItem[];
  /** 下一页的游标；没有下一页为 `null` */
  readonly nextCursor: string | null;
}

/**
 * 候选结果里的一条改动：记录位置、改动的种类与字段的新旧值（相对候选的目标头 T）。
 *
 * @public
 */
export interface TeamCandidateChange extends TeamRecordKey {
  /** `insert` 结果里新增、`update` 字段有变、`delete` 结果里删掉 */
  readonly operation: 'insert' | 'update' | 'delete';
  /** 目标头上这条记录的字段；新增时为 `null` */
  readonly before: Readonly<Record<string, unknown>> | null;
  /** 合并结果里这条记录的字段；删除时为 `null` */
  readonly after: Readonly<Record<string, unknown>> | null;
}

/**
 * 读候选的查询（`GET pulls/:pullId/candidates/:candidateId`）。
 *
 * @public
 */
export interface TeamCandidateChangeQuery {
  /** 上一页交回的 {@link TeamCandidateChangePage.nextCursor}；不给即第一页 */
  readonly cursor?: string;
  /** 一页至多几条记录（1～{@link teamCandidateChangePageLimit}），缺省 {@link teamCandidateChangePageLimit} */
  readonly limit?: number;
}

/**
 * 按标识读到的候选与它的结果增量的一页。
 *
 * @remarks
 * 结果增量不存储，读时由候选绑定的共同起点 B、来源头 S、目标头 T、冲突选择与生成时的 schema 版本重算：候选不可变，重算的结果
 * 唯一，与生成时的摘要指纹逐字节相同（不同即 `ancestry`，`details.problem` 为 `candidate_inconsistent`，不交回别的内容）。
 * 主干之后前进、PR 已经合并或关闭都不影响旧候选的内容。改动按记录位置排序，与摘要指纹的顺序相同。
 *
 * @public
 */
export interface TeamCandidateChangePage {
  /** 候选本身（与生成时交回的相同） */
  readonly candidate: TeamCandidate;
  /** 这一页的改动 */
  readonly changes: readonly TeamCandidateChange[];
  /** 改动的总条数（等于候选摘要里新增、修改与删除之和） */
  readonly total: number;
  /** 下一页的游标；没有下一页为 `null` */
  readonly nextCursor: string | null;
}

/**
 * 平台审计的类别：合并、规则变更、schema 登记、撤销阻塞意见、改指来源（US-339）。
 *
 * @public
 */
export type TeamAuditKind = 'merge' | 'policy' | 'schema' | 'dismiss' | 'retarget';

/**
 * 全部审计类别，供解析查询时核对。
 *
 * @public
 */
export const teamAuditKinds: readonly TeamAuditKind[] = Object.freeze([
  'merge',
  'policy',
  'schema',
  'dismiss',
  'retarget'
] as const);

/**
 * 读出的一条审计。
 *
 * @public
 */
export interface TeamAuditRecord {
  /** 服务端的序号：只增不减，页按它倒序 */
  readonly seq: number;
  readonly kind: TeamAuditKind;
  readonly pullId: string | null;
  readonly candidateId: string | null;
  readonly commitId: string | null;
  /** 操作者：成员的用户标识，或部署身份（`deploy:` 开头，US-340） */
  readonly actorId: string;
  /** 细节：合并时有规则快照、计入的批准与阶段、来源作者；规则变更时有新旧规则；改指来源时有新旧来源与新来源的头 */
  readonly details: Readonly<Record<string, unknown>>;
  /** 记下的时刻（ISO 8601） */
  readonly createdAt: string;
}

/**
 * 审计页的查询（`GET audit`）：筛选条件都不给即全部审计。
 *
 * @public
 */
export interface TeamAuditQuery {
  /** 只要这些类别（不重复、至少一个） */
  readonly kinds?: readonly TeamAuditKind[];
  /** 只要这个 PR 的审计 */
  readonly pullId?: string;
  /** 不早于这个时刻（ISO 8601，含） */
  readonly from?: string;
  /** 早于这个时刻（ISO 8601，不含）；与 `from` 都给时必须晚于它 */
  readonly to?: string;
  /** 上一页交回的 {@link TeamAuditPage.nextCursor}；不给即第一页 */
  readonly cursor?: string;
  /** 一页至多几条（1～{@link teamAuditPageLimit}），缺省 {@link teamAuditPageLimit} */
  readonly limit?: number;
}

/**
 * 审计的一页：按序号新的在前。只追加，翻页过程中新记下的审计排在最前面，不打乱已经翻过的页。
 *
 * @public
 */
export interface TeamAuditPage {
  readonly entries: readonly TeamAuditRecord[];
  /** 下一页的游标；没有下一页为 `null` */
  readonly nextCursor: string | null;
}
