/**
 * @fileoverview 两个提交之间的领先与落后数（US-330）：一个提交可达、另一个不可达的提交各有几个。
 *
 * @remarks
 * 做法与 git 的 `paint_down_to_common` 相同：从两个头同时往下涂色，每一步取待处理里创建时间最新的那个，
 * 两种颜色都涂上的就是公共祖先；待处理里只剩公共祖先时停下。读到的提交数约等于领先数加落后数，
 * 不随公共祖先之下的历史长度增长——分支汇总要对每条分支各算一次，按全量可达集合算就是分支数乘历史长度。
 *
 * 前提是父提交的创建时间不晚于子提交。时钟回拨造出的「子比父早」会让涂色提前停下，把本是公共的提交算进领先或落后；
 * 这与 git 在没有提交图世代号时的已知局限相同，表结构里没有世代号，这里不为它多走整段历史。
 */

import type { Commit } from './commit.entity.js';

/**
 * 两个提交的领先与落后数。
 *
 * @public
 */
export interface CommitAheadBehind {
  /** 从头可达、从基准不可达的提交数 */
  readonly ahead: number;
  /** 从基准可达、从头不可达的提交数 */
  readonly behind: number;
}

/** 涂色要读的三列。 */
export type CommitAncestryNode = Pick<Commit, 'id' | 'parentIds' | 'createdAt'>;

/**
 * 按 id 批量读提交；读不回来的 id 直接不出现在结果里。
 *
 * @public
 */
export type CommitAncestryLoader = (ids: readonly string[]) => Promise<readonly CommitAncestryNode[]>;

const FROM_HEAD = 1;
const FROM_BASE = 2;
const COMMON = FROM_HEAD | FROM_BASE;

/** 待处理里创建时间最新的那个；同一时刻按 id 取，结果与集合的插入顺序无关。 */
const newestOf = (pending: ReadonlySet<string>, nodes: ReadonlyMap<string, CommitAncestryNode>): string => {
  let picked: string | undefined;
  let pickedAt = Number.NEGATIVE_INFINITY;
  for (const id of pending) {
    const at = nodes.get(id)?.createdAt.getTime() ?? Number.NEGATIVE_INFINITY;
    if (picked === undefined || at > pickedAt || (at === pickedAt && id > picked)) {
      picked = id;
      pickedAt = at;
    }
  }
  return picked!;
};

/**
 * 算 `headCommitId` 相对 `baseCommitId` 的领先与落后数。
 *
 * @param load - 批量读提交
 * @param headCommitId - 分支头；`null` 是还没有历史
 * @param baseCommitId - 基准分支的头；`null` 是还没有历史
 * @returns 见 {@link CommitAheadBehind}
 *
 * @remarks
 * 读不回来的提交（悬挂的父指针、浅边界之外）不计数也不往下走：判损坏是 `assertCommitGraphIntact()` 的事，
 * 汇总读路径不因为别的分支上的损坏而失败。
 *
 * @public
 */
export const countCommitAheadBehind = async (
  load: CommitAncestryLoader,
  headCommitId: string | null,
  baseCommitId: string | null
): Promise<CommitAheadBehind> => {
  const flags = new Map<string, number>();
  const nodes = new Map<string, CommitAncestryNode>();
  const missing = new Set<string>();
  const pending = new Set<string>();
  const paint = (id: string, flag: number): void => {
    const before = flags.get(id) ?? 0;
    const after = before | flag;
    if (after === before) return;
    flags.set(id, after);
    pending.add(id);
  };
  if (headCommitId !== null) paint(headCommitId, FROM_HEAD);
  if (baseCommitId !== null) paint(baseCommitId, FROM_BASE);

  while ([...pending].some(id => flags.get(id) !== COMMON)) {
    const unread = [...pending].filter(id => !nodes.has(id) && !missing.has(id));
    if (unread.length > 0) {
      for (const node of await load(unread)) nodes.set(node.id, node);
      for (const id of unread) if (!nodes.has(id)) missing.add(id);
    }
    const id = newestOf(pending, nodes);
    pending.delete(id);
    const flag = flags.get(id)!;
    for (const parentId of nodes.get(id)?.parentIds ?? []) paint(parentId, flag);
  }

  let ahead = 0;
  let behind = 0;
  for (const [id, flag] of flags) {
    if (!nodes.has(id)) continue;
    if (flag === FROM_HEAD) ahead += 1;
    if (flag === FROM_BASE) behind += 1;
  }
  return { ahead, behind };
};
