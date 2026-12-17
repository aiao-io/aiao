/**
 * @fileoverview 写入前置条件的**形状**（US-333）：预期分支与记录基线。
 *
 * @remarks
 * 与 `AiaoRxBranchSwitchPreconditions` 同一个分工：字段的形状在核心，字段的含义在能力插件。
 * 核心只做两件事——把调用方给的前置条件连同这次要写的行交给
 * {@link WorkingTreeCaptureHook.assertWritePreconditions}，并保证那次调用落在业务写的**同一个事务**里、
 * 排在业务写之前。「预期分支对不对得上」要读工作树的激活行，「基线之后有没有被改过」要读业务表并按字段比，
 * 两件事的判据与错误类型都在 `@aiao/rx-plugin-working-tree`。
 *
 * 不带前置条件（`undefined`，或两个字段都没给）时写路径与没有本功能时逐字节一致：不开新事务、不发新读。
 */

import type { AiaoRxEntityId, EntityType } from '../entity/entity.interface.js';

/**
 * 调用方预期写入落在的分支
 *
 * @remarks
 * 与插件的 `ExpectedActiveBranch` 同形（那一侧的类型可直接赋值过来）。两个字段缺一不可：
 * 只比分支标识的话，甲 → 乙 → 甲之后标识又「对上了」，而中间那条分支已经接过写入。
 * `branchId` 为 `null` 表示调用方只断言激活次数，不对分支表态。
 */
export interface WorkingTreeExpectedBranch {
  /** 调用方读出数据时所在的分支；`null` = 只断言激活次数 */
  readonly branchId: string | null;

  /** 调用方读出数据时的激活次数；每次切换分支 +1 */
  readonly activationRevision: number;
}

/**
 * 一条记录的基线：调用方读出这条记录时各字段的落库值
 *
 * @remarks
 * 取值用插件的 `captureWorkingTreeWriteBaseline()` 在**读出时**拍下，不在保存时从实体上现取：
 * 实体的 `origin` 会被别处的写（含另一个标签页的广播）前移，保存时再取就等于拿对方刚写的值当基线，
 * 同一字段的后保存覆盖因此永远核对不出来。
 */
export type WorkingTreeRecordBaseline = Readonly<Record<string, unknown>>;

/**
 * 一次写入能带的前置条件
 *
 * @remarks
 * 两项都可选，各自独立：只带预期分支的写不核对记录，只带基线的写不核对分支。
 * `baselines` 以**实体实例**为键：批量写逐条带基线、整批共用一份预期分支；没有基线的那几条只核对分支。
 */
export interface WorkingTreeWritePreconditions {
  /** 写入必须落在这条分支、这次激活上；对不上整笔拒绝 */
  readonly expectedBranch?: WorkingTreeExpectedBranch;

  /** 逐条记录的基线；更新只核对要写的字段，删除核对基线里的全部字段 */
  readonly baselines?: ReadonlyMap<object, WorkingTreeRecordBaseline>;
}

/** 一条被核对的写的操作种类 */
export type WorkingTreeWriteOperation = 'create' | 'update' | 'delete';

/**
 * 交给能力插件核对的一条写
 *
 * @remarks
 * `values` 是这次真正要写下去的字段：更新是提交的 patch，创建是整行，删除为空。
 * 在开事务**之前**算好：事务里的读会把落库值并进实体，到那时再取，同值的修改已经从 patch 里消失。
 */
export interface WorkingTreePreconditionedWrite {
  /** 操作种类 */
  readonly operation: WorkingTreeWriteOperation;

  /** 实体类 */
  readonly EntityType: EntityType;

  /** 被写的实体实例 */
  readonly entity: object;

  /** 实体主键 */
  readonly id: AiaoRxEntityId;

  /** 这次要写下去的字段 */
  readonly values: Readonly<Record<string, unknown>>;

  /** 调用方给这一条的基线；没给为 `undefined` */
  readonly baseline: WorkingTreeRecordBaseline | undefined;
}

/**
 * {@link WorkingTreeCaptureHook.assertWritePreconditions} 的入参
 */
export interface WorkingTreeWritePreconditionCheck {
  /** 整次写共用的预期分支；没给为 `undefined` */
  readonly expectedBranch: WorkingTreeExpectedBranch | undefined;

  /** 这次要写的全部行，按创建、更新、删除的顺序 */
  readonly writes: readonly WorkingTreePreconditionedWrite[];
}
