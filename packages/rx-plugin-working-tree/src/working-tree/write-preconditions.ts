/**
 * @fileoverview 写入前置条件的**含义**（US-333）：预期分支与记录基线在落库事务里怎么核对。
 *
 * @remarks
 * 形状在核心（`WorkingTreeWritePreconditions`），核心只负责把它与这次要写的行在业务写之前、同一个事务里交过来。
 * 这里回答两件事：
 *
 * 1. **预期分支对不对得上。** 读一次本实例挂的那套表的激活令牌，分支标识与激活次数都要对上；只比标识的话，
 *    甲 → 乙 → 甲之后又「对上了」。对不上抛 {@link StaleActiveBranchError}，与切换分支的前置条件同一个错误。
 * 2. **基线之后有没有被改过。** 按实体一次读出要核对的全部记录（`WHERE id IN (…)`，查询数与批内行数无关），
 *    按字段比：更新只比这次要写的字段，基线之后被改成与我不同的值才是冲突；删除比基线里的全部字段——删除会带走
 *    别人刚改的内容。记录已不存在同样是冲突。任一条不符整批拒绝，错误列出全部不符的条目。
 *
 * 簿记字段（`createdAt` / `updatedAt` / `remoteId`）不参与比较：任何一次写都会推进 `updatedAt`，拿它判冲突，
 * 不重合的字段就永远合并不了。
 *
 * **冲突是错误，不重试**（沿用 `commit-conflict.ts` 的原则）：拿第二次读到的值再打一次必然成功，
 * 盖掉的正是别人刚做完的写入。
 */

import type {
  AiaoRxEntityId,
  EntityType,
  TransactionExecutor,
  WorkingTreeExpectedBranch,
  WorkingTreePreconditionedWrite,
  WorkingTreeRecordBaseline,
  WorkingTreeWriteOperation,
  WorkingTreeWritePreconditionCheck
} from '@aiao/rx';
import { AiaoRxError, getAiaoRxEntityIdentityKey, getEntityMetadata, getEntityStatus } from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { readActiveBranchToken } from './capture-runtime.js';
import { UNTRACKED_BOOKKEEPING_FIELDS } from './versioned-domain.js';
import { StaleActiveBranchError, type ActiveBranchToken } from './write-entry.js';

/** 不参与基线比较的字段 */
const IGNORED_FIELDS: ReadonlySet<string> = new Set(UNTRACKED_BOOKKEEPING_FIELDS);

/**
 * 一个冲突字段的三个值
 *
 * @public
 */
export interface WorkingTreeRecordFieldConflict {
  /** 字段名 */
  readonly field: string;

  /** 调用方读出时的值 */
  readonly baseline: unknown;

  /** 库里此刻的值 */
  readonly current: unknown;

  /** 调用方这次要写的值；删除时为 `undefined` */
  readonly mine: unknown;
}

/**
 * 一条记录为什么不符
 *
 * - `changed`：基线之后被改过（更新：要写的字段被改成与我不同的值；删除：任何字段被改过）
 * - `missing`：基线之后记录已被删除
 *
 * @public
 */
export type WorkingTreeRecordConflictReason = 'changed' | 'missing';

/**
 * 一条基线已变的记录
 *
 * @public
 */
export interface WorkingTreeRecordConflict {
  /** 实体命名空间 */
  readonly namespace: string;

  /** 实体名 */
  readonly entity: string;

  /** 实体主键 */
  readonly entityId: AiaoRxEntityId;

  /** 这条写的操作种类 */
  readonly operation: WorkingTreeWriteOperation;

  /** 不符的原因 */
  readonly reason: WorkingTreeRecordConflictReason;

  /** 冲突字段；`missing` 时为空 */
  readonly fields: readonly WorkingTreeRecordFieldConflict[];

  /** 这条记录此刻的落库值；已不存在时为 `null` */
  readonly current: WorkingTreeRecordBaseline | null;
}

/**
 * 写入带的记录基线之后，库里的记录已被改过（或已被删除）
 *
 * @remarks
 * 抛出时整笔写入回滚：业务表、变更日志、工作树条目都与调用前相同。{@link conflicts} 列出全部不符的条目，
 * 每条带冲突字段的基线值、当前值与我要写的值——表单据此并排呈现（US-547），以 `current` 作新基线再保存。
 * 判别用 `instanceof` 或 `name === 'WorkingTreeRecordBaselineChangedError'`。
 *
 * @public
 */
export class WorkingTreeRecordBaselineChangedError extends AiaoRxError {
  /** 全部不符的条目，按写入顺序 */
  readonly conflicts: readonly WorkingTreeRecordConflict[];

  /**
   * @param conflicts - 全部不符的条目；至少一条
   */
  constructor(conflicts: readonly WorkingTreeRecordConflict[]) {
    const summary = conflicts
      .map(conflict =>
        conflict.reason === 'missing' ?
          `${conflict.entity}#${String(conflict.entityId)} 已不存在`
        : `${conflict.entity}#${String(conflict.entityId)} 的 ${conflict.fields.map(field => field.field).join(', ')} 已被改过`
      )
      .join('；');
    super(`记录基线已变，写入整笔拒绝：${summary}。请以当前值为新基线重新确认后再保存。`);
    this.conflicts = conflicts;
    this.name = 'WorkingTreeRecordBaselineChangedError';
    Object.setPrototypeOf(this, WorkingTreeRecordBaselineChangedError.prototype);
  }
}

/**
 * 拍下一条记录此刻的基线
 *
 * @param entity - 刚读出、或刚保存成功的实体实例
 * @returns 各字段的落库值（实体的 `origin` 的深拷贝）
 *
 * @remarks
 * 在**读出时**调用并自己留着，保存时作为 `baselines` 交给写入口。不要在保存时现取：实体的 `origin`
 * 会被别处的写（含另一个标签页的广播）前移，那时再取就等于拿对方刚写的值当基线，同字段覆盖永远核对不出来。
 *
 * @example
 * ```ts
 * const baseline = captureWorkingTreeWriteBaseline(note);
 * note.title = '新标题';
 * await rx.entityManager.save(note, { expectedBranch, baselines: new Map([[note, baseline]]) });
 * ```
 *
 * @public
 */
export const captureWorkingTreeWriteBaseline = (entity: object): WorkingTreeRecordBaseline =>
  structuredClone({ ...(getEntityStatus(entity).origin as Record<string, unknown>) });

/**
 * 预期分支与库里的令牌对不对得上
 *
 * @throws {@link StaleActiveBranchError} 对不上
 */
const assertExpectedBranch = (expected: WorkingTreeExpectedBranch, actual: ActiveBranchToken): void => {
  const branchMatches = expected.branchId === null || expected.branchId === actual.branchId;
  if (branchMatches && expected.activationRevision === actual.activationRevision) return;
  throw new StaleActiveBranchError(expected, actual);
};

/**
 * 要核对基线的那些写：带了基线的每一条
 *
 * @remarks
 * 创建也算：带基线说明调用方读出过这条记录，写入口却把它当成新行——那是因为它在基线之后被删了，实例随之回到未落库状态。
 * 不核对就是悄悄把别人刚删的记录又建回来。
 */
const baselineWritesOf = (writes: readonly WorkingTreePreconditionedWrite[]): WorkingTreePreconditionedWrite[] =>
  writes.filter(write => write.baseline !== undefined);

/**
 * 按实体一次读出要核对的记录
 *
 * @remarks
 * 显式给 `limit`：仓储的 `find` 不给就按 100 截断，超过 100 行的批次后面的行会被当成「已不存在」。
 * 读的是落库值（读回之后实例的 `origin`），与规则判定读前像同口径。
 */
const readCurrentRecords = async (
  executor: TransactionExecutor,
  writes: readonly WorkingTreePreconditionedWrite[]
): Promise<Map<string, WorkingTreeRecordBaseline>> => {
  const byType = new Map<EntityType, AiaoRxEntityId[]>();
  for (const write of writes) byType.set(write.EntityType, [...(byType.get(write.EntityType) ?? []), write.id]);
  const records = new Map<string, WorkingTreeRecordBaseline>();
  for (const [EntityType, ids] of byType) {
    const rows = await executor.getRepository(EntityType).find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: ids }] },
      limit: ids.length
    });
    for (const row of rows) {
      records.set(recordKeyOf(EntityType, row.id), getEntityStatus(row).origin as WorkingTreeRecordBaseline);
    }
  }
  return records;
};

/** 记录在本次核对里的身份 */
const recordKeyOf = (EntityType: EntityType, id: AiaoRxEntityId): string => {
  const metadata = getEntityMetadata(EntityType);
  return `${metadata.namespace}:${metadata.name}:${getAiaoRxEntityIdentityKey(id)}`;
};

/**
 * 一条写要比的字段：更新与创建是要写的字段，删除是基线里的全部字段；都去掉簿记字段
 */
const comparedFieldsOf = (write: WorkingTreePreconditionedWrite, baseline: WorkingTreeRecordBaseline): string[] => {
  const fields = write.operation === 'delete' ? Object.keys(baseline) : Object.keys(write.values);
  return fields.filter(field => !IGNORED_FIELDS.has(field) && Object.hasOwn(baseline, field));
};

/**
 * 一个字段算不算冲突
 *
 * @remarks
 * 更新：基线之后被改过，且改成的值不是我要写的（两边改成同一个值不算冲突）。删除：基线之后被改过就算。
 */
const isFieldConflict = (
  write: WorkingTreePreconditionedWrite,
  field: string,
  baseline: WorkingTreeRecordBaseline,
  current: WorkingTreeRecordBaseline
): boolean => {
  if (isEqual(current[field], baseline[field])) return false;
  return write.operation === 'delete' || !isEqual(current[field], write.values[field]);
};

/** 一条写与此刻的记录比，得出冲突；没有冲突为 `undefined` */
const conflictOf = (
  write: WorkingTreePreconditionedWrite,
  current: WorkingTreeRecordBaseline | undefined
): WorkingTreeRecordConflict | undefined => {
  const baseline = write.baseline as WorkingTreeRecordBaseline;
  const metadata = getEntityMetadata(write.EntityType);
  const identity = {
    namespace: metadata.namespace,
    entity: metadata.name,
    entityId: write.id,
    operation: write.operation
  };
  if (!current) return { ...identity, reason: 'missing', fields: [], current: null };
  const fields = comparedFieldsOf(write, baseline)
    .filter(field => isFieldConflict(write, field, baseline, current))
    .map(field => ({ field, baseline: baseline[field], current: current[field], mine: write.values[field] }));
  return fields.length > 0 ?
      { ...identity, reason: 'changed', fields, current: structuredClone({ ...current }) }
    : undefined;
};

/**
 * 在业务写所在的事务里核对前置条件
 *
 * @param executor - 业务写所在的事务
 * @param check - 核心交来的预期分支与要写的行
 * @returns 核对预期分支时读到的令牌；没带预期分支为 `undefined`
 * @throws {@link StaleActiveBranchError} 预期分支对不上；此时一条记录都没读
 * @throws {@link WorkingTreeRecordBaselineChangedError} 有记录的基线已变；列出全部不符的条目
 *
 * @remarks
 * 令牌读一次、记录按实体读一次：查询数与批内行数无关（AC#12）。返回的令牌交给捕获复用，捕获不再二次现读。
 *
 * @public
 */
export const assertWorkingTreeWritePreconditions = async (
  executor: TransactionExecutor,
  check: WorkingTreeWritePreconditionCheck
): Promise<ActiveBranchToken | undefined> => {
  const token = check.expectedBranch ? await readActiveBranchToken(executor) : undefined;
  if (check.expectedBranch && token) assertExpectedBranch(check.expectedBranch, token);
  const writes = baselineWritesOf(check.writes);
  if (writes.length === 0) return token;
  const records = await readCurrentRecords(executor, writes);
  const conflicts = writes.flatMap(
    write => conflictOf(write, records.get(recordKeyOf(write.EntityType, write.id))) ?? []
  );
  if (conflicts.length > 0) throw new WorkingTreeRecordBaselineChangedError(conflicts);
  return token;
};
