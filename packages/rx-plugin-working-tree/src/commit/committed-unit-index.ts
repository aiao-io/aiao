/**
 * @fileoverview 按行找提交单元：某一行在一条分支的提交里，从新到旧被哪些单元写过。
 *
 * @remarks
 * 单元表只有 `(commitId, sequence)` 一个索引，按行找只能把整张表扫一遍，与 `assertCommitGraphIntact()` 读完整条链是
 * 同一个量级。提交只追加、不改写，HEAD 没动，扫出来的目录就一直有效，所以留着上一次的：拉取一页接一页时只扫第一次，
 * 之后每页按主键取要用的那几条。目录里只有身份和先后，不留补丁。
 */

import type { TransactionExecutor } from '@aiao/rx';
import { getEntityMetadata, sqlStringLiteral } from '@aiao/rx';
import { createColumnOf } from '../entity-column.js';
import type { CommitChangeUnitOperation } from './change-unit.js';
import { CommitChangeSet } from './commit-change-set.entity.js';
import { Commit } from './commit.entity.js';
import { chunksOf, readCommitBranchRef } from './list-commits.js';

/** 一行的身份 */
export interface CommittedRowIdentity {
  /** 实体命名空间 */
  readonly namespace: string;
  /** 实体名 */
  readonly entity: string;
  /** 行的主键 */
  readonly entityId: string;
}

/** 一行在提交里的样子 */
export interface CommittedRow {
  /** 这条分支的提交里有没有这一行；`undefined` 是从没写过它，说不准 */
  readonly exists: boolean | undefined;
  /** 提交里写过的字段，落库形态；没写过的字段不在里面 */
  readonly values: Readonly<Record<string, unknown>>;
  /** 新建它的提交只在别的分支上 */
  readonly insertedElsewhere: boolean;
}

/** 目录里的一条：哪个单元，在这条分支上排在哪里 */
interface IndexedUnit {
  readonly id: string;
  readonly operation: CommitChangeUnitOperation;
  /** 离 HEAD 几个提交；不在这条分支的第一父链上的是 `undefined` */
  readonly depth: number | undefined;
  readonly sequence: number;
}

interface UnitIndex {
  readonly headCommitId: string;
  /** 库里一共几个提交；浅历史补齐时 HEAD 不动、往前多出几个 */
  readonly commitCount: number;
  readonly units: ReadonlyMap<string, readonly IndexedUnit[]>;
}

const commitColumn = createColumnOf<'id' | 'firstParentId'>('Commit');
const unitColumn = createColumnOf<
  'id' | 'commitId' | 'sequence' | 'namespace' | 'entity' | 'entityId' | 'operation' | 'patch'
>('CommitChangeSet');

const keyOf = ({ namespace, entity, entityId }: CommittedRowIdentity): string => `${namespace} ${entity} ${entityId}`;

/** 从 HEAD 沿第一父链往回数，每个提交是第几个 */
const depthsFrom = async (
  executor: TransactionExecutor,
  headCommitId: string
): Promise<ReadonlyMap<string, number>> => {
  const metadata = getEntityMetadata(Commit);
  const { rows } = await executor.query(
    `SELECT ${commitColumn(metadata, 'id')}, ${commitColumn(metadata, 'firstParentId')} FROM ${executor.tableRef(Commit)}`
  );
  const parents = new Map(rows as unknown as [string, string | null][]);
  const depths = new Map<string, number>();
  let cursor: string | null | undefined = headCommitId;
  while (cursor && parents.has(cursor) && !depths.has(cursor)) {
    depths.set(cursor, depths.size);
    cursor = parents.get(cursor);
  }
  return depths;
};

const buildIndex = async (
  executor: TransactionExecutor,
  headCommitId: string,
  commitCount: number
): Promise<UnitIndex> => {
  const metadata = getEntityMetadata(CommitChangeSet);
  const depths = await depthsFrom(executor, headCommitId);
  const columns = (['id', 'commitId', 'sequence', 'namespace', 'entity', 'entityId', 'operation'] as const)
    .map(field => unitColumn(metadata, field))
    .join(', ');
  const { rows } = await executor.query(`SELECT ${columns} FROM ${executor.tableRef(CommitChangeSet)}`);
  const units = new Map<string, IndexedUnit[]>();
  for (const row of rows) {
    const [id, commitId, sequence, namespace, entity, entityId, operation] = row as unknown as [
      string,
      string,
      number,
      string,
      string,
      string,
      CommitChangeUnitOperation
    ];
    const key = keyOf({ namespace, entity, entityId });
    const unit = { id, operation, depth: depths.get(commitId), sequence };
    const known = units.get(key);
    if (known) known.push(unit);
    else units.set(key, [unit]);
  }
  return { headCommitId, commitCount, units };
};

/** 从新到旧，到新建或删除它的那一条为止；再往前的与现在这一行无关 */
const standingUnits = (units: readonly IndexedUnit[]): IndexedUnit[] => {
  const own = units
    .filter(({ depth }) => depth !== undefined)
    .sort((left, right) => left.depth! - right.depth! || right.sequence - left.sequence);
  const last = own.findIndex(({ operation }) => operation !== 'update');
  return last < 0 ? own : own.slice(0, last + 1);
};

/** 一个库的提交单元目录；HEAD 没动就一直用上一次扫出来的 */
export class CommittedUnitIndex {
  #latest: UnitIndex | undefined;

  /**
   * 这些行在一条分支的提交里是什么样
   *
   * @param executor - 调用方那个事务的执行器
   * @param branchId - 分支
   * @param rows - 要找的行
   * @returns 与入参同序
   */
  async read(
    executor: TransactionExecutor,
    branchId: string,
    rows: readonly CommittedRowIdentity[]
  ): Promise<CommittedRow[]> {
    const { units } = await this.#indexOf(executor, branchId);
    const found = rows.map(row => units.get(keyOf(row)) ?? []);
    const standing = found.map(standingUnits);
    const patches = await this.#patchesOf(
      executor,
      standing.flat().filter(({ operation }) => operation !== 'delete')
    );
    return standing.map((own, index) => ({
      exists: own.length === 0 ? undefined : own[0].operation !== 'delete',
      values: Object.assign({}, ...own.map(({ id }) => patches.get(id)).reverse()) as Record<string, unknown>,
      insertedElsewhere: found[index].some(({ operation, depth }) => operation === 'insert' && depth === undefined)
    }));
  }

  async #indexOf(executor: TransactionExecutor, branchId: string): Promise<Pick<UnitIndex, 'units'>> {
    const { headCommitId } = await readCommitBranchRef(executor, branchId);
    if (headCommitId === null) return { units: new Map() };
    const counted = await executor.query(`SELECT COUNT(*) FROM ${executor.tableRef(Commit)}`);
    const commitCount = Number((counted.rows[0] as unknown[])[0]);
    const latest = this.#latest;
    if (latest?.headCommitId === headCommitId && latest.commitCount === commitCount) return latest;
    return (this.#latest = await buildIndex(executor, headCommitId, commitCount));
  }

  async #patchesOf(
    executor: TransactionExecutor,
    units: readonly IndexedUnit[]
  ): Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>> {
    const metadata = getEntityMetadata(CommitChangeSet);
    const id = unitColumn(metadata, 'id');
    const patches = new Map<string, Readonly<Record<string, unknown>>>();
    for (const chunk of chunksOf(units)) {
      const { rows } = await executor.query(
        `SELECT ${id}, ${unitColumn(metadata, 'patch')} FROM ${executor.tableRef(CommitChangeSet)} ` +
          `WHERE ${id} IN (${chunk.map(unit => sqlStringLiteral(unit.id)).join(', ')})`
      );
      for (const [unitId, patch] of rows as unknown as [string, unknown][]) {
        patches.set(unitId, (typeof patch === 'string' ? JSON.parse(patch) : patch) as Record<string, unknown>);
      }
    }
    return patches;
  }
}
