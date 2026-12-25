/**
 * @fileoverview 一行在**这条分支**上是什么样：HEAD 加上这条分支还没提交的条目。只有切过分支的库才用得到。
 *
 * @remarks
 * 从没切过分支时，它就是业务表里的那一行，读本地的行就够了（`merged-rows.ts`）。切过之后不一定：拉来的内容不进变更日志，
 * 切分支时撤不掉，会跟着带到另一条分支（epic-006「拉来的内容切分支后带过去」），本地的行里可能已经是别的分支的新值、
 * 已经多出或少了整行。拿它当旧值，`discard()` 就退不回 HEAD。
 *
 * 所以照这条分支自己留下的记录找：先看没提交的条目，再从 HEAD 往回看提交。两处都没写过的，是启用提交能力之前就有、之后没动过的，
 * 这里答不上来，由调用方退回远端日志记的旧值。
 *
 * 从没写过、清单却说是新建、本地又已经有的行：照变更日志同步的表，一条新建只会拉到一次，本地有只能是别的分支带过来的，对这条分支是新的。
 * 按分区同步的快照会把早就有的行再给一遍，要别的分支也把它记成新建才算新的，不然启用提交能力之前就有的行，放弃时会被删掉。
 */

import type { TransactionExecutor } from '@aiao/rx';
import type { CommittedUnitIndex } from '../commit/committed-unit-index.js';
import { chunksOf } from '../commit/list-commits.js';
import type { ChangeCaptureSource } from './capture-runtime.js';
import { WorkingTreeEntry } from './working-tree-entry.entity.js';

type Row = Pick<ChangeCaptureSource, 'namespace' | 'entity' | 'entityId'>;

/** 一行在这条分支上的样子 */
export interface BranchRow {
  /** 有没有这一行 */
  readonly exists: boolean;
  /** 这条分支自己写过的字段，落库形态；没写过的不在里面 */
  readonly values: Readonly<Record<string, unknown>>;
}

/**
 * 一行的身份拼成的键
 *
 * @param row - 实体与主键
 */
export const rowKeyOf = ({ namespace, entity, entityId }: Row): string => `${namespace} ${entity} ${entityId}`;

const ABSENT: BranchRow = { exists: false, values: {} };

/** 提交之上叠没提交的条目 */
const overlay = ({ exists, values }: BranchRow, entry: WorkingTreeEntry | undefined): BranchRow => {
  if (!entry) return { exists, values };
  if (entry.operation === 'delete') return ABSENT;
  return { exists: true, values: { ...values, ...entry.patch } };
};

/** 清单说的是一行新来的：没有旧值，不是删掉又重建 */
const isNewcomer = ({ type, inversePatch }: ChangeCaptureSource): boolean => type === 'INSERT' && !inversePatch;

/** 在一个事务里读这条分支自己的记录 */
export class BranchRows {
  readonly #executor: TransactionExecutor;
  readonly #branchId: string;
  readonly #committed: CommittedUnitIndex;
  readonly #repeatsRows: boolean;

  /**
   * @param executor - 业务写所在的事务
   * @param branchId - 当前分支
   * @param committed - 这个库的提交单元目录
   * @param repeatsRows - 这次写会不会把早就有的行当成新建再给一遍；按分区同步的快照会
   */
  constructor(executor: TransactionExecutor, branchId: string, committed: CommittedUnitIndex, repeatsRows: boolean) {
    this.#executor = executor;
    this.#branchId = branchId;
    this.#committed = committed;
    this.#repeatsRows = repeatsRows;
  }

  /**
   * 这些行在这条分支上是什么样；一批只查一次
   *
   * @param sources - 要写的变更
   * @returns 行的键（{@link rowKeyOf}）→ 样子，每一条都有
   */
  async read(sources: readonly ChangeCaptureSource[]): Promise<ReadonlyMap<string, BranchRow>> {
    const committed = await this.#committed.read(this.#executor, this.#branchId, sources);
    const entries = await this.#entriesOf(sources, this.#branchId);
    const strangers = sources.filter(
      (source, index) => isNewcomer(source) && committed[index].exists === undefined && !entries.has(rowKeyOf(source))
    );
    const elsewhere = this.#repeatsRows ? await this.#entriesOf(strangers) : new Map<string, WorkingTreeEntry>();
    return new Map(
      sources.map((source, index) => {
        const key = rowKeyOf(source);
        const { exists, values, insertedElsewhere } = committed[index];
        const isNew = !this.#repeatsRows || insertedElsewhere || elsewhere.get(key)?.operation === 'insert';
        return [key, overlay({ exists: exists ?? !(isNewcomer(source) && isNew), values }, entries.get(key))];
      })
    );
  }

  /** 没提交的条目；不给分支时所有分支的都算 */
  async #entriesOf(rows: readonly Row[], branchId?: string): Promise<ReadonlyMap<string, WorkingTreeEntry>> {
    const found = new Map<string, WorkingTreeEntry>();
    for (const chunk of chunksOf([...new Set(rows.map(({ entityId }) => entityId))])) {
      const ids = { field: 'entityId', operator: 'in', value: chunk } as const;
      const entries = await this.#executor.getRepository(WorkingTreeEntry).find({
        where: {
          combinator: 'and',
          rules: branchId === undefined ? [ids] : [{ field: 'branchId', operator: '=', value: branchId }, ids]
        }
      });
      for (const entry of entries) {
        const key = rowKeyOf(entry);
        if (found.get(key)?.operation !== 'insert') found.set(key, entry);
      }
    }
    return found;
  }
}
