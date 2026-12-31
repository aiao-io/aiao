/**
 * @fileoverview 从变更日志折出来的一批，数据库的级联改动是不是都记在里面。
 *
 * @remarks
 * 上级改号时数据库带着下级一起改。触发器把这一步也记进日志，所以照日志重放时，下级写下的外键就是最后的值——前提是
 * 库还停在日志记下的样子。五种情况下不是：
 *
 * - **拉取过。** 拉来的行落库时关着触发器，它带动的下级也不记日志：日志里下级还挂在旧号下面，库里已经跟着换了号；
 * - **推送被拒绝过。** 被拒的行照远端现状改回来，同样不记日志；
 * - **撤销过。** 撤销只给选中的变更打标记，SQLite 上被带动的那几条是单独的条目，还算有效，里面却是撤销之前的号；
 * - **日志不是触发器写的。** 导入到没有激活的分支时，提交里的改动直接写成日志，不碰业务表。提交里的级联改动记齐了的，
 *   导入时另给一个标记（{@link RECORDED_CASCADES_SUFFIX}），与触发器写下的一样看待；
 * - **在别的检出位里改的。** 那里用的是另一套表，建好之后主库再拉取的它没有，日志里的下级也就没跟着换号。
 *
 * 这时把日志当成最后的值，会把写对的外键改回旧号。所以要逐批证明，证明不了就不声称记齐了：重放照拉取的规则写，
 * 说不准的拒绝，不猜。
 *
 * 看不出来的有两种，都是查不到拉取过：拉取之后把当时激活的那条分支删了，它的同步记录跟着没了；分桶拉取停在两页之间，
 * 已经落库的那几页还没有写下时刻。
 */

import type { AiaoRxChange, AiaoRxSync, EntityStaticType } from '@aiao/rx';
import type { BranchChangeReader } from './switch-branch-actions.js';

/**
 * 不碰业务表直接写进日志、而级联改动已经记齐的变更，表集标记写这个
 *
 * @remarks
 * 不是任何一套表的后缀，哪个检出位都不收它派出的事件。
 */
export const RECORDED_CASCADES_SUFFIX = 'recorded_cascades';

/** 读同步记录所需要的最小仓库能力；本地仓库与事务执行器给出的都接得住。 */
export interface SyncRecordReader {
  /**
   * 按条件查同步记录
   *
   * @param options - 查询选项
   * @returns 命中的同步记录
   */
  find(options: EntityStaticType<typeof AiaoRxSync, 'findOptions'>): Promise<AiaoRxSync[]>;
}

/** 判断级联改动记齐了没有，要读的两张表。 */
export interface LoggedCascadeReaders {
  /** 读变更行 */
  readonly changeRepository: BranchChangeReader;
  /** 读同步记录 */
  readonly syncRepository: SyncRecordReader;
}

/** 一条分支上编号从 `fromId` 起、到最新为止的那一段变更。 */
export interface ReplayedRange {
  readonly branchId: string;
  readonly fromId: number;
  /**
   * 这一段里不在这一批的变更，有哪一种就证明不了。
   *
   * - `undone`：切换与合并把有效的都折进来了，剩下的是撤销掉的，它们带动的下级可能还留在日志里；
   * - `active`：撤销与重做只动选中的几条，之后的改动都撤销掉了，库才停在它们前后的那一刻。
   */
  readonly stray: 'undone' | 'active';
}

/** 一批重放是从哪些变更折出来的。 */
export interface LoggedReplay {
  /** 折进去的全部变更 */
  readonly changes: readonly AiaoRxChange[];
  /** 折的是哪几段 */
  readonly ranges: readonly ReplayedRange[];
}

const earliestOf = (changes: readonly AiaoRxChange[]): Date | undefined => {
  const times = changes.map(({ createdAt }) => createdAt?.getTime() ?? Number.NaN);
  // 有一条不知道是什么时候写的，就说不清它之后拉取过没有：Math.min 遇到 NaN 得 NaN
  const earliest = times.reduce((least, time) => Math.min(least, time), Number.POSITIVE_INFINITY);
  return Number.isFinite(earliest) ? new Date(earliest) : undefined;
};

/** 某一刻起有没有不记日志的写入：拉取，或推送被拒绝之后照远端改回来 */
const wroteUnloggedSince = async (
  { changeRepository, syncRepository }: LoggedCascadeReaders,
  since: Date
): Promise<boolean> => {
  const pulled = await syncRepository.find({
    where: { combinator: 'and', rules: [{ field: 'lastPulledAt', operator: '>=', value: since }] },
    limit: 1
  });
  if (pulled.length > 0) return true;
  const rejected = await changeRepository.find({
    where: { combinator: 'and', rules: [{ field: 'rejectedAt', operator: '>=', value: since }] },
    limit: 1
  });
  return rejected.length > 0;
};

/** 主库业务表上的触发器写下的，或导入时证明过的 */
const isRecorded = ({ tableSetSuffix }: AiaoRxChange): boolean =>
  (tableSetSuffix ?? null) === null || tableSetSuffix === RECORDED_CASCADES_SUFFIX;

/** 这一段里有没有不该有的变更，见 {@link ReplayedRange.stray} */
const hasStrayChange = async (
  { changeRepository }: LoggedCascadeReaders,
  { branchId, fromId, stray }: ReplayedRange,
  replayed: ReadonlySet<number>
): Promise<boolean> => {
  const strays = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: branchId },
        { field: 'id', operator: '>=', value: fromId },
        { field: 'revertChangeId', operator: stray === 'undone' ? '!=' : '=', value: null }
      ]
    },
    orderBy: [{ field: 'id', sort: 'desc' }],
    // 比这一批多取一条：取满了就必有一条不在这一批里
    limit: replayed.size + 1
  });
  return strays.some(({ id }) => !replayed.has(id));
};

/**
 * 这一批能不能算级联改动都记齐了，见 `SwitchVersionActions.includesCascades`。
 *
 * @param readers - 见 {@link LoggedCascadeReaders}；在写事务里判断时传事务内的那几份
 * @param replay - 见 {@link LoggedReplay}
 * @returns 证明得了才为 `true`；只有一条变更的，没有谁带动谁，不查库，也是 `false`
 *
 * @internal
 */
export const logs_every_cascade = async (
  readers: LoggedCascadeReaders,
  { changes, ranges }: LoggedReplay
): Promise<boolean> => {
  if (changes.length < 2 || !changes.every(isRecorded)) return false;
  const since = earliestOf(changes);
  if (since === undefined || (await wroteUnloggedSince(readers, since))) return false;
  const replayed = new Set(changes.map(({ id }) => id));
  for (const range of ranges) {
    if (await hasStrayChange(readers, range, replayed)) return false;
  }
  return true;
};
