/**
 * @fileoverview 被拒的行，在每一条看得到它的分支上怎么退。
 *
 * @remarks
 * 业务表只有当前分支的一份，别的分支靠变更日志：当前分支退业务表、也进日志，别的分支只补日志，切过去就是退回之后的样子。
 *
 * 不补的分支：只有元数据、还没物化的；被可写检出位占着的，它有自己的一套业务表，日志补了、表没跟着变，反而对不上。
 */
import {
  ACTIVE_BRANCH_KEY,
  AiaoRxBranch,
  repositoryKey,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import { BranchReach, fold_switch_segments, type LoggedRow, RowLog } from '@aiao/rx-plugin-history';
import { dropBlocked } from './rejected-alignment-blocked.js';
import { addAlignment, type RejectedRow, type RowAlignment } from './rejected-alignment.js';
import { type RejectedLocalRows, rowKeyOf, type RowRef, rowRefOf } from './rejected-local-rows.js';
import { type AlignmentRecord, recordOf, strandedRecordOf } from './rejected-records.js';
import { addStaleRows, type StaleRows } from './rejected-stale-holders.js';

/** 本机有数据的一条分支 */
interface LocalBranch {
  readonly reach: BranchReach;
  /** 当前分支或它的祖先：这次推送连它的改动一起推 */
  readonly isPushed: boolean;
}

/** 一条分支，和照它的样子看到的行 */
export interface BranchView extends LocalBranch {
  readonly rows: RejectedLocalRows;
  /** 这一轮被拒的行里，这条分支上有的，见 `rowKeyOf` */
  readonly present: ReadonlySet<string>;
}

/** 这一轮要结清的一行，和它在一条分支上怎么退 */
export interface AlignedRow {
  readonly row: RejectedRow;
  readonly alignment: RowAlignment;
}

/** 本机有数据的分支 */
export class LocalBranches {
  readonly #branches: ReadonlyMap<string, AiaoRxBranch>;
  /** 用到哪条算哪条：没用到的分支父链断了，不耽误这次结清 */
  readonly #reaches = new Map<string, BranchReach>();
  readonly #aligned: readonly LocalBranch[];
  readonly #current: BranchReach;

  private constructor(branches: readonly AiaoRxBranch[], currentId: string) {
    this.#branches = new Map(branches.map(branch => [branch.id, branch]));
    this.#current = this.reachOf(currentId);
    const pushed = new Set(this.#current.lineage);
    this.#aligned = branches
      .filter(({ local, activeKey }) => local && (activeKey == null || activeKey === ACTIVE_BRANCH_KEY))
      .map(({ id }) => ({ reach: this.reachOf(id), isPushed: pushed.has(id) }));
  }

  /**
   * @param executor - 写回执的事务
   * @param currentId - 当前分支
   */
  static async read(executor: TransactionExecutor, currentId: string): Promise<LocalBranches> {
    const branches = await executor
      .getRepository(AiaoRxBranch)
      .find({ where: { combinator: 'and', rules: [] } } as never);
    return new LocalBranches(branches, currentId);
  }

  /** 一条分支看得到哪些变更 */
  reachOf(branchId: string): BranchReach {
    const known = this.#reaches.get(branchId);
    if (known) return known;
    const reach = new BranchReach(this.#branches.get(branchId)!, this.#branches);
    this.#reaches.set(branchId, reach);
    return reach;
  }

  /**
   * 有行要退的分支，照它们各自的样子看
   *
   * @remarks
   * 别的分支的样子由日志算出来，几条分支一共只读一遍，也只读与被拒的行有关的表。
   *
   * @param rows - 当前分支的行
   * @param refused - 这一轮被拒的行
   * @param isConcerned - 这条分支上有没有要退的
   */
  async viewsOf(
    rows: RejectedLocalRows,
    refused: readonly RowRef[],
    isConcerned: (reach: BranchReach) => boolean
  ): Promise<BranchView[]> {
    const concerned = this.#aligned.filter(({ reach }) => isConcerned(reach));
    const switchTo = await this.#switches(
      rows,
      concerned.map(({ reach }) => reach).filter(reach => reach !== this.#current),
      new Set(refused.map(({ repository }) => repository))
    );
    const views: BranchView[] = [];
    for (const branch of concerned) {
      const seen = branch.reach === this.#current ? rows : rows.seenAfter(switchTo(branch.reach));
      views.push({ ...branch, rows: seen, present: await seen.presentAmong(refused) });
    }
    return views;
  }

  /** 从当前分支切到这几条分支，各要落什么增删改 */
  async #switches(
    rows: RejectedLocalRows,
    others: readonly BranchReach[],
    repositories: ReadonlySet<string>
  ): Promise<(to: BranchReach) => SwitchVersionActions> {
    const findMetadata = (entity: string, namespace: string) => rows.metadataOf(repositoryKey({ namespace, entity }));
    if (others.length === 0) return () => fold_switch_segments([], findMetadata);
    const from = this.#current;
    const changes = await rows.changesAfter(
      Math.min(...others.map(other => from.commonWith(other))),
      [...new Set([from, ...others].flatMap(({ lineage }) => lineage))],
      rows.withRelated(repositories)
    );
    return to =>
      fold_switch_segments(
        [
          { changes: changes.filter(change => from.sees(change) && !to.sees(change)), forward: false },
          { changes: changes.filter(change => to.sees(change) && !from.sees(change)), forward: true }
        ],
        findMetadata
      );
  }
}

/** 一条分支上要怎么退；还没有写 */
export interface BranchAlignment {
  readonly view: BranchView;
  /** 业务表要落的增删改；只有当前分支的真的写进去 */
  readonly actions: SwitchVersionActions;
  /** 退得回去的行，见 `getAiaoRxChangeKey` */
  readonly aligned: ReadonlyMap<string, AlignedRow>;
  /** 要等别的行推完才退得回去的行，见 {@link dropBlocked} */
  readonly waiting: ReadonlySet<string>;
  /** 数据库顺手改到的下级，日志里要补的，见 `rejected-cascades.ts` */
  readonly cascaded: readonly AlignmentRecord[];
}

const keysOf = ({ deletes, updates, inserts }: SwitchVersionActions): string[] => [
  ...deletes.keys(),
  ...updates.keys(),
  ...inserts.keys()
];

/**
 * 一条分支上要怎么退，去掉退不回去的
 *
 * @param view - 哪条分支
 * @param rows - 要退的行，父行在前
 * @param settling - 这一次要结清的变更
 * @param keepable - 能留到下一次的行，见 {@link dropBlocked}
 * @param stale - 要跟着照远端写一遍、好让出唯一值的行，见 `rejected-stale-holders.ts`
 */
export async function planBranch(
  view: BranchView,
  rows: ReadonlyMap<string, AlignedRow>,
  settling: ReadonlySet<number>,
  keepable: ReadonlySet<string>,
  stale: StaleRows
): Promise<BranchAlignment> {
  const planned: SwitchVersionActions = {
    deletes: new Map(),
    updates: new Map(),
    inserts: new Map(),
    // 数据库会顺手改到的下级，下面由 `Cascades.writeInto` 一并写进来
    includesCascades: true
  };
  for (const [key, { alignment }] of rows) {
    addAlignment(planned, key, alignment, view.present.has(rowKeyOf(rowRefOf(key))));
  }
  await addStaleRows(planned, view.rows, stale);
  // 写入照父先子后的次序，移除反过来
  const actions = { ...planned, deletes: new Map([...planned.deletes].toReversed()) };
  const blocked = new Set(keysOf(actions));
  const { waiting, cascades } = await dropBlocked(view.rows, view.reach, actions, settling, keepable);
  for (const key of keysOf(actions)) blocked.delete(key);
  const cascaded = cascades.writeInto(actions);
  return { view, actions, aligned: new Map([...rows].filter(([key]) => !blocked.has(key))), waiting, cascaded };
}

/**
 * 一条分支退完，日志里要补的
 *
 * @returns 移除的子行在前，写入的父行在前，被带动的下级在最后
 */
export async function recordsOf({ view, aligned, cascaded }: BranchAlignment): Promise<AlignmentRecord[]> {
  const stored = await view.rows.loggedFormOf([...aligned.keys()].map(rowRefOf));
  const records = [...aligned].flatMap(([key, { row, alignment }]) => {
    const ref = rowRefOf(key);
    const metadata = view.rows.metadataOf(ref.repository);
    const record = recordOf(metadata, row, alignment, view.reach, stored.get(rowKeyOf(ref)));
    return record ? [record] : [];
  });
  const removals = records.filter(({ type }) => type === 'DELETE');
  const removed = [...aligned.values()].filter(({ alignment }) => alignment.kind === 'deletes');
  const after = createdAfter(removed.map(({ row }) => row.log.on(view.reach)));
  return [
    ...(await strandedRecordsOf(view, removals, records, after)),
    ...removals.toReversed(),
    ...records.filter(({ type }) => type !== 'DELETE'),
    ...cascaded
  ];
}

const refOf = (record: AlignmentRecord): RowRef => ({ repository: repositoryKey(record), id: record.entityId });

/** 这几行都是在哪条变更之后新建的；有一行不是在日志里新建的，就从头算 */
const createdAfter = (rows: readonly LoggedRow[]): number =>
  rows.reduce((after, { created }) => Math.min(after, created ? created.id - 1 : 0), Infinity);

/**
 * 退掉几行之后，日志里还挂在它们下面、本机已经不在那里的行，见 `rejected-records.ts`；它们下面的也找全
 *
 * @param view - 哪条分支
 * @param removals - 退掉的行，日志里要补的删除
 * @param records - 这条分支要补的全部：已经有一条的行不再补
 * @param after - 退掉的行都是在哪条变更之后新建的
 * @returns 下级在前
 */
async function strandedRecordsOf(
  { rows, reach }: BranchView,
  removals: readonly AlignmentRecord[],
  records: readonly AlignmentRecord[],
  after: number
): Promise<AlignmentRecord[]> {
  const found: AlignmentRecord[] = [];
  const known = new Set(records.map(record => rowKeyOf(refOf(record))));
  for (let parents = removals.map(refOf), since = after; parents.length > 0;) {
    const removed = new Set(parents.map(rowKeyOf));
    const stranded = [...(await rows.logUnder(parents, since))].flatMap(([key, changes]) => {
      const logged = new RowLog(changes).on(reach);
      const ref: RowRef = { repository: repositoryKey(changes[0]), id: changes[0].entityId };
      const isUnder = rows.parentsOf(ref.repository, logged.values).some(parent => removed.has(rowKeyOf(parent)));
      return logged.isPresent && isUnder && !known.has(key) ? [{ key, ref, logged }] : [];
    });
    const stored = await rows.loggedFormOf(stranded.map(({ ref }) => ref));
    const added = stranded.flatMap(({ key, ref, logged }) => {
      const record = strandedRecordOf(rows.metadataOf(ref.repository), logged, reach, stored.get(key));
      return record ? [record] : [];
    });
    for (const { key } of stranded) known.add(key);
    found.unshift(...added);
    parents = added.filter(({ type }) => type === 'DELETE').map(refOf);
    since = createdAfter(stranded.filter(({ key }) => !stored.has(key)).map(({ logged }) => logged));
  }
  return found;
}
