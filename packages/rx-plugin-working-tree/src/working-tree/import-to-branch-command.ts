/**
 * @fileoverview `importCommitsToBranch(branchId, commits, options)` —— 把一段远端提交导入一条**非激活**分支（US-332）。
 *
 * @remarks
 * 拉取不再「切到主干镜像 → 导入 → 切回」：业务表一行不动，激活分支一直不变，只推进目标分支的头与变更日志；
 * 之后切到目标分支时，切换按变更日志重放，导入的内容随之落到业务表上。
 *
 * 判定与 {@link importWorkingTreeCommits} 同一套（批次形状、内容、快进、实体、前像），只有两处换了数据来源：
 *
 * - **前像**：业务表是激活分支的数据。目标分支的那一行 = 业务表上的行叠上「从激活分支切到目标分支」的切换增量，
 *   只换算要核对的行（`import-precondition.ts` 的叠加层）。
 * - **空分支**：链从根开始时要目标分支一行受版本控制的数据都没有；行数 = 业务表行数 + 切换增量的插入 − 删除。
 *
 * ## 写下什么
 *
 * 提交节点与变更集行照常写；第一父链上每个新到的提交，它的单元逐条写成目标分支名下的变更日志行，整次导入共用一个
 * `transactionId`，切到目标分支之后在它的撤销栈上是一步（与 US-319 的导入同一个语义：撤销把业务表退回导入之前，
 * 退回的改动落成工作树条目）。每个提交叠完记下分叉点（从导入的提交建分支读到的是那次提交的数据）；目标分支的工作树
 * 基线推到新头。
 *
 * 变更日志行的表集标记写 {@link INACTIVE_BRANCH_TABLE_SET_SUFFIX}，提交里的级联改动记齐了的写 `RECORDED_CASCADES_SUFFIX`：
 * 变更行派出的实体事件带着它，主检出位与每个可写检出位都不收（`WorktreeTableSet.accepts`），活查询不会把没落到业务表上的行
 * 当成当前数据。历史插件只认当前分支的变更，切换与撤销按分支与 id 读变更日志；标记只用来判断下级写着的外键是不是最后的值。
 *
 * 这些变更行由 `writeUncapturedChangeRows()` 记成已认领：业务表一行没动，捕获不把目标分支名下的变更行算进当前分支的工作树。
 */

import type { AiaoRxBranch, SwitchVersionActions, TransactionExecutor } from '@aiao/rx';
import {
  AiaoRxBranch as AiaoRxBranchEntity,
  AiaoRxChange,
  AiaoRxError,
  AiaoRxSync,
  ENTITY_BOOKKEEPING_FIELDS,
  getEntityColumnName,
  getEntityMetadata,
  quoteSqlIdentifier,
  sqlStringLiteral,
  uuid
} from '@aiao/rx';
import { compute_switch_branch_actions, RECORDED_CASCADES_SUFFIX } from '@aiao/rx-plugin-history';
import type { CommitChangeUnitContent } from '../commit/change-unit.js';
import { CommitBranchRef } from '../commit/commit-branch-ref.entity.js';
import { assertCommitUnitsEncryptedAtRest } from '../commit/commit-codec.js';
import type { CommitWriteContext } from '../commit/commit-context.js';
import type { CommitExchangeRecord } from '../commit/commit-exchange.js';
import { assertCommitGraphIntact } from '../commit/commit-graph-guard.js';
import { addShallowCommits } from '../commit/commit-shallow.js';
import { readCommitBranchRef } from '../commit/list-commits.js';
import { buildAdvanceHeadCas } from '../commit/write-commit.js';
import { writeUncapturedChangeRows } from './capture-hook.js';
import { readWorkingTreeStateRow } from './capture-runtime.js';
import {
  findMalformedBatch,
  findUnwritableEntity,
  insertImportedCommits,
  isEmptyHead,
  planFastForward,
  planShallowImport,
  recordForkPointOnce,
  shallowBaseOf,
  toHeadConflict,
  trackedEntitiesOf,
  unitsAlong,
  verifyContent,
  writeDeepen,
  type ApplyingCommit,
  type CommitImportEnvironment,
  type CommitImportResult,
  type CommitShallowImportOption,
  type ShallowImportPlan
} from './import-command.js';
import { findImportPreconditionMismatch } from './import-precondition.js';
import { committedCascadesOf } from './recorded-cascades.js';
import { readActiveRestoreSessionRow } from './restore-session-transitions.js';
import { assertWorkingTreeEntryCountIntact } from './status.js';
import { buildWorkingTreeImportTransitionSql } from './working-tree-state-sql.js';
import { WorkingTreeState } from './working-tree-state.entity.js';

/** 导入到非激活分支写下的变更日志行的表集标记：这些行没有落到任何一套表上，级联改动也说不准记齐了没有。 */
const INACTIVE_BRANCH_TABLE_SET_SUFFIX = 'inactive_branch';

/**
 * `importCommitsToBranch()` 的入参（US-332）。
 *
 * @remarks
 * 只有一个捕获位：目标分支不是激活分支，没有激活令牌可比；工作树必须干净，也就没有工作树 revision 要守。
 * HEAD revision 是那条比较交换的锚点——拉取前读一次 `branchSummary()` 或上次导入的返回值里的 `headRevision`。
 *
 * @public
 */
export interface CommitBranchImportOptions extends CommitShallowImportOption {
  /** 调用方看到的目标分支 HEAD revision */
  readonly expectedHeadRevision: number;
}

const CHANGE_TYPES = { insert: 'INSERT', update: 'UPDATE', delete: 'DELETE' } as const;
const BOOKKEEPING: ReadonlySet<string> = new Set(ENTITY_BOOKKEEPING_FIELDS);

/** 一个单元写成变更日志行时的补丁：更新去掉簿记字段，与导入到激活分支时落业务表的那一份一致。 */
const loggedPatchOf = (patch: Record<string, unknown> | null, operation: CommitChangeUnitContent['operation']) =>
  operation === 'update' && patch ?
    Object.fromEntries(Object.entries(patch).filter(([field]) => !BOOKKEEPING.has(field)))
  : patch;

/** 去掉簿记字段之后还有没有要记的：只剩簿记字段的更新不写，与 `projection-actions.ts` 的口径相同。 */
const isLoggable = (unit: CommitChangeUnitContent): boolean =>
  unit.operation !== 'update' || Object.keys(loggedPatchOf(unit.patch, unit.operation) ?? {}).length > 0;

/** 变更日志表上的列名（带引号）。 */
const changeColumnOf = (field: string): string => {
  const column = getEntityColumnName(getEntityMetadata(AiaoRxChange), field);
  if (!column) throw new AiaoRxError(`AiaoRxChange 元数据里没有 '${field}' 对应的列`);
  return quoteSqlIdentifier(column);
};

const jsonLiteralOf = (value: Record<string, unknown> | null): string =>
  value === null ? 'NULL' : sqlStringLiteral(JSON.stringify(value));

/** 一个提交写成变更日志行时，每行都一样的那几列。 */
interface BranchChangeTag {
  readonly branchId: string;
  /** 整次导入共用一个 */
  readonly transactionId: string;
  /** 表集标记 */
  readonly suffix: string;
}

/**
 * 一个提交的单元写成目标分支名下的变更日志行，不碰业务表。
 *
 * @remarks
 * 行 id 由库自增：排在目标分支此前所有变更之后，切过去时按 id 区间重放就会带上它们。
 */
const appendBranchChanges = async (
  executor: TransactionExecutor,
  { branchId, transactionId, suffix }: BranchChangeTag,
  units: readonly CommitChangeUnitContent[]
): Promise<void> => {
  const columns = ['type', 'namespace', 'entity', 'branchId', 'tableSetSuffix', 'transactionId', 'entityId']
    .map(changeColumnOf)
    .concat(changeColumnOf('inversePatch'), changeColumnOf('patch'))
    .join(', ');
  for (const unit of units.filter(isLoggable)) {
    const values = [
      unit.operation === 'insert' ? CHANGE_TYPES.insert : CHANGE_TYPES[unit.operation],
      unit.namespace,
      unit.entity,
      branchId,
      suffix,
      transactionId,
      unit.entityId
    ]
      .map(sqlStringLiteral)
      .concat(jsonLiteralOf(unit.inversePatch), jsonLiteralOf(loggedPatchOf(unit.patch, unit.operation)))
      .join(', ');
    await executor.query(`INSERT INTO ${executor.tableRef(AiaoRxChange)} (${columns}) VALUES (${values})`);
  }
};

/** 取目标分支的分支行；不存在就抛——拉取的目标分支是调用方建的，缺了不是「被拒」。 */
const readTargetBranch = async (executor: TransactionExecutor, branchId: string): Promise<AiaoRxBranch> => {
  const [branch] = await executor.getRepository(AiaoRxBranchEntity).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: branchId }] },
    limit: 1
  });
  if (!branch) throw new AiaoRxError(`分支 ${branchId} 不存在`);
  return branch;
};

/** 业务表（激活分支）切到目标分支要落的增删改，按需算一次。 */
const overlayOf = (
  executor: TransactionExecutor,
  branchId: string,
  { findMetadata }: CommitImportEnvironment
): (() => Promise<SwitchVersionActions>) => {
  let computed: Promise<SwitchVersionActions> | undefined;
  return () =>
    (computed ??= compute_switch_branch_actions(
      {
        branchRepository: executor.getRepository(AiaoRxBranchEntity),
        changeRepository: executor.getRepository(AiaoRxChange),
        syncRepository: executor.getRepository(AiaoRxSync),
        findMetadata
      },
      branchId
    ));
};

/** 目标分支有没有受版本控制的行：业务表行数叠上切换增量的插入与删除。 */
const isTargetDataEmpty = async (
  executor: TransactionExecutor,
  environment: CommitImportEnvironment,
  overlay: SwitchVersionActions
): Promise<boolean> => {
  const delta = new Map<string, number>();
  const bump = (key: string, by: number) => {
    const [namespace, entity] = key.split(':');
    const name = `${namespace}:${entity}`;
    delta.set(name, (delta.get(name) ?? 0) + by);
  };
  for (const key of overlay.inserts.keys()) bump(key, 1);
  for (const key of overlay.deletes.keys()) bump(key, -1);
  for (const EntityType of trackedEntitiesOf(environment)) {
    const { name, namespace } = getEntityMetadata(EntityType);
    const rows = await executor.getRepository(EntityType).count({ where: { combinator: 'and', rules: [] } });
    if (rows + (delta.get(`${namespace}:${name}`) ?? 0) > 0) return false;
  }
  return true;
};

/** {@link writeBranchImport} 的入参。 */
interface BranchImportWrite {
  readonly branchId: string;
  readonly ref: CommitBranchRef;
  readonly fresh: readonly CommitExchangeRecord[];
  readonly applying: readonly ApplyingCommit[];
  /** 浅导入的起点数据，排在 `applying` 之前写成变更日志行；没有时为空数组 */
  readonly base: readonly ApplyingCommit[];
  readonly shallow: ShallowImportPlan;
}

/**
 * 落盘：先打 HEAD 的 CAS，命中了才写节点、写变更日志、记分叉点、推工作树基线。
 *
 * @remarks
 * CAS 排在任何写之前，理由同 `import-command.ts` 的 `writeImport`：落空是返回值，返回的那一刻事务照常提交。
 */
const writeBranchImport = async (
  executor: TransactionExecutor,
  context: CommitWriteContext,
  input: BranchImportWrite
): Promise<CommitImportResult> => {
  const { branchId, ref, applying } = input;
  const headCommitId = applying[applying.length - 1].commitId;
  const cas = await executor.query(
    buildAdvanceHeadCas(
      executor.tableRef(CommitBranchRef),
      { branchId, branchGeneration: ref.generation, expectedHeadRevision: ref.headRevision },
      headCommitId
    )
  );
  if (cas.rowsAffected === 0) {
    return { ok: false, reason: 'conflict', conflict: await toHeadConflict(executor, branchId, ref.headRevision) };
  }
  await insertImportedCommits(executor, context, input.fresh);
  await addShallowCommits(executor, context.entityManager, input.shallow.roots, input.shallow.registered);
  const transactionId = uuid();
  const recordsCascades = committedCascadesOf(executor, context.codec);
  const append = async ({ units }: ApplyingCommit): Promise<void> => {
    const suffix = (await recordsCascades(units)) ? RECORDED_CASCADES_SUFFIX : INACTIVE_BRANCH_TABLE_SET_SUFFIX;
    await writeUncapturedChangeRows(executor, () =>
      appendBranchChanges(executor, { branchId, transactionId, suffix }, units)
    );
  };
  for (const commit of input.base) await append(commit);
  for (const commit of applying) {
    await append(commit);
    await recordForkPointOnce(executor, context, commit.commitId, branchId);
  }
  await executor.query(
    buildWorkingTreeImportTransitionSql(executor.tableRef(WorkingTreeState), {
      branchId,
      baseHeadCommitId: headCommitId
    })
  );
  return {
    ok: true,
    headCommitId,
    headRevision: ref.headRevision + 1,
    importedCount: input.fresh.length,
    appliedCount: applying.length
  };
};

/** 目标分支此刻的状态核对：被检出、凭据过期、工作树不干净都在这里拒，零写入。 */
const checkTarget = async (
  executor: TransactionExecutor,
  branchId: string,
  options: CommitBranchImportOptions
): Promise<{ readonly rejection: CommitImportResult } | { readonly ref: CommitBranchRef }> => {
  const branch = await readTargetBranch(executor, branchId);
  if (branch.activated || (branch.activeKey ?? null) !== null) {
    return { rejection: { ok: false, reason: 'branch_checked_out' } };
  }
  await assertCommitGraphIntact(executor, branchId);
  const ref = await readCommitBranchRef(executor, branchId);
  if (ref.headRevision !== options.expectedHeadRevision) {
    const conflict = {
      kind: 'head_revision' as const,
      expected: options.expectedHeadRevision,
      actual: ref.headRevision,
      branchId
    };
    return { rejection: { ok: false, reason: 'conflict', conflict } as const };
  }
  await assertWorkingTreeEntryCountIntact(executor, branchId);
  const state = await readWorkingTreeStateRow(executor, branchId);
  if (state.entryCount !== 0 || (await readActiveRestoreSessionRow(executor, branchId))) {
    return { rejection: { ok: false, reason: 'dirty_working_tree' } };
  }
  return { ref };
};

/**
 * 把一段远端提交导入一条非激活分支，分支头快进到最后一个，业务表与激活分支都不动（US-332）。
 *
 * @param executor - 调用方那个写事务的执行器；本函数不自己开事务
 * @param context - 见 {@link CommitWriteContext}
 * @param environment - 见 {@link CommitImportEnvironment}
 * @param branchId - 目标分支
 * @param commits - 批次：父先于子，最后一个是新头
 * @param options - 见 {@link CommitBranchImportOptions}
 * @returns 见 {@link CommitImportResult}；目标分支被检出时 `branch_checked_out`
 * @throws {@link AiaoRxError} 目标分支不存在时
 * @throws {@link CommitGraphCorruptedError} 目标分支的提交图已损坏时
 * @throws {@link CommitEncryptedAtRestError} 某个单元的加密列里躺着明文时
 */
export const importWorkingTreeCommitsToBranch = async (
  executor: TransactionExecutor,
  context: CommitWriteContext,
  environment: CommitImportEnvironment,
  branchId: string,
  commits: readonly CommitExchangeRecord[],
  options: CommitBranchImportOptions
): Promise<CommitImportResult> => {
  if (!executor.tableSet.isMain) return { ok: false, reason: 'not_main_checkout' };
  const target = await checkTarget(executor, branchId, options);
  if ('rejection' in target) return target.rejection;
  const { ref } = target;

  const malformed = findMalformedBatch(commits, options.shallow);
  if (malformed) return malformed;
  const { rejection, existing, shallowRoots } = await verifyContent(executor, context, commits, options.shallow);
  if (rejection) return rejection;
  const fresh = commits.filter(record => !existing.has(record.commitId));
  const shallow = await planShallowImport(executor, commits, shallowRoots);
  if (shallow.deepening) return writeDeepen(executor, context, fresh, shallow, ref);

  const overlay = overlayOf(executor, branchId, environment);
  const plan = await planFastForward(
    executor,
    commits,
    ref.headCommitId,
    async () =>
      (await isEmptyHead(executor, ref.headCommitId)) && isTargetDataEmpty(executor, environment, await overlay()),
    shallow.boundary
  );
  if (plan.kind === 'not_fast_forward')
    return { ok: false, reason: 'not_fast_forward', headCommitId: ref.headCommitId };
  if (plan.kind === 'contained' || plan.commitIds.length === 0) {
    return {
      ok: true,
      headCommitId: ref.headCommitId,
      headRevision: ref.headRevision,
      importedCount: 0,
      appliedCount: 0
    };
  }
  const applying = await unitsAlong(executor, commits, plan.commitIds);
  const base = shallowBaseOf(options.shallow, shallow, plan.commitIds);
  const unwritable = findUnwritableEntity(context, environment, [...base, ...applying]);
  if (unwritable) return unwritable;
  assertCommitUnitsEncryptedAtRest(
    context.codec,
    base.flatMap(commit => commit.units)
  );
  const mismatch = await findImportPreconditionMismatch(
    executor,
    context,
    environment.domain,
    [...base, ...applying],
    await overlay()
  );
  if (mismatch) return { ok: false, reason: 'precondition_mismatch', ...mismatch };

  return writeBranchImport(executor, context, { branchId, ref, fresh, applying, base, shallow });
};
