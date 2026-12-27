/**
 * @fileoverview 从条目或提交折出来的一批，下级写着的外键能不能当成最后的值。
 *
 * @remarks
 * 上级改号时数据库带着下级一起改。在本机写的，触发器把这一步也记成条目，下级写着的外键就是最后的值；拉来的不记，
 * 下级写着的可能还是上级改号之前的旧号。两种混在一起分不出来，所以按实体判断：这一批里的实体，只要有一个
 * 同步过，或本库的提交里有它拉来的单元，就不声称记齐了，照拉取的规则写。
 *
 * 只看这一批单元的来源不够：条目的来源取最新一次写入，拉来之后又在本机改过的记成本机的，恢复写下的条目也一律记成本机的。
 *
 * 撤销、重做与合并也会带动下级而不记，提交时照业务表改正（见 `settled-foreign-keys.ts`）。改正过没有，由单元的次序说明（见
 * `unit-order.ts`），导入、恢复、看以前的提交都要看它。
 *
 * 看不出来的只有 0.0.32 及更早的提交，它们没有排过次序：上级先动过、下级后写，之后上级又因为撤销、合并或拉取让出了号，
 * 并且同一个提交里有别人接手，才会挂到接手的那一个下面。
 */

import { AiaoRxSync, getEntityMetadata, sqlStringLiteral, type TransactionExecutor } from '@aiao/rx';
import type { CommitChangeUnitContent } from '../commit/change-unit.js';
import { CommitChangeSet } from '../commit/commit-change-set.entity.js';
import { createColumnOf } from '../entity-column.js';
import {
  attachesLast,
  entityNameKeyOf,
  foreignKeysOf,
  undoneUnitOf,
  type EntityResolver,
  type OrderedUnit
} from './unit-order.js';

/** 判断要看的几项；条目与提交里的变更单元都有 */
export type RecordedUnit = Pick<CommitChangeUnitContent, 'namespace' | 'entity' | 'patch' | 'origin'>;

const columnOf = createColumnOf<'namespace' | 'entity' | 'origin'>('CommitChangeSet');

/** 本库里带着不记级联的改动的实体：同步过的，与提交里有拉来的单元的 */
const readUnloggedEntities = async (executor: TransactionExecutor): Promise<ReadonlySet<string>> => {
  const synced = await executor.getRepository(AiaoRxSync).find({
    where: {
      combinator: 'or',
      rules: [
        { field: 'lastPulledAt', operator: '!=', value: null },
        { field: 'lastPushedAt', operator: '!=', value: null }
      ]
    }
  });
  const metadata = getEntityMetadata(CommitChangeSet);
  const [namespace, entity, origin] = (['namespace', 'entity', 'origin'] as const).map(name =>
    columnOf(metadata, name)
  );
  const { rows } = await executor.query(
    `SELECT DISTINCT ${namespace}, ${entity} FROM ${executor.tableRef(CommitChangeSet)} ` +
      `WHERE ${origin} = ${sqlStringLiteral('remote_sync')}`
  );
  const pulled = (rows as unknown as readonly [namespace: string, entity: string][]).map(([namespace, entity]) => {
    return { namespace, entity };
  });
  return new Set([...synced, ...pulled].map(entityNameKeyOf));
};

/** 写着复合外键的单元；关系的外键引用主键，主键不会变，不算 */
const isReferring = (codec: EntityResolver, unit: RecordedUnit): boolean =>
  foreignKeysOf(codec, unit).some(({ properties }) =>
    properties.some(field => unit.patch !== null && Object.hasOwn(unit.patch, field))
  );

/**
 * 判断一批单元是不是都在本机写下、级联改动一起记了的。
 *
 * @param executor - 读本库的同步记录与提交
 * @param codec - 按名字找实体元数据
 * @returns 收一批单元；没有谁写复合外键的用不着判断，不读库，答 `false`。同一个命令判断好几批时共用一份，库只读一遍
 */
export const loggedUnitsOf = (
  executor: TransactionExecutor,
  codec: EntityResolver
): ((units: readonly RecordedUnit[]) => Promise<boolean>) => {
  let unlogged: Promise<ReadonlySet<string>> | undefined;
  return async units => {
    if (!units.some(unit => isReferring(codec, unit)) || units.some(({ origin }) => origin !== 'local')) return false;
    const entities = await (unlogged ??= readUnloggedEntities(executor));
    return !units.some(unit => entities.has(entityNameKeyOf(unit)));
  };
};

/**
 * 一批单元的级联改动记齐了没有，见 `SwitchVersionActions.includesCascades`。
 *
 * @param executor - 写这一批的事务
 * @param codec - 按名字找实体元数据
 * @returns 收一批单元，`patch` 是要写下去的值；证明得了才为 `true`，库只读一遍。只有一条的没有谁带动谁，也是 `false`
 */
export const recordedCascadesOf = (
  executor: TransactionExecutor,
  codec: EntityResolver
): ((units: readonly RecordedUnit[]) => Promise<boolean>) => {
  const isLogged = loggedUnitsOf(executor, codec);
  return async units => units.length > 1 && isLogged(units);
};

/**
 * 照一个提交往前写（导入），级联改动记齐了没有；比 {@link recordedCascadesOf} 多看单元的次序。
 *
 * @param executor - 写这一批的事务
 * @param codec - 按名字找实体元数据
 * @returns 收一个提交的全部单元，按次序；证明得了才为 `true`，库只读一遍
 */
export const committedCascadesOf = (
  executor: TransactionExecutor,
  codec: EntityResolver
): ((units: readonly (RecordedUnit & OrderedUnit)[]) => Promise<boolean>) => {
  const isRecorded = recordedCascadesOf(executor, codec);
  return async units => attachesLast(codec, units) && (await isRecorded(units));
};

/**
 * 把几个提交撤回去，写下的外键是不是都说得准，见 {@link attachesLast}。
 *
 * @param codec - 按名字找实体元数据
 * @param commits - 每个提交的全部单元，按次序
 */
export const undoesLast = (codec: EntityResolver, commits: readonly (readonly OrderedUnit[])[]): boolean =>
  commits.every(units => attachesLast(codec, units.map(undoneUnitOf)));
