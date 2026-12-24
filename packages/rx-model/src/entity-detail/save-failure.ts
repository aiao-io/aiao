/**
 * 保存失败的归因：是哪一类拒绝、涉及哪些字段。
 *
 * 只读引擎的结构化错误与当前实体的元数据，不解析异常消息，也不解释 SQL。
 * @module entity-detail/save-failure
 */
import {
  AiaoRxCheckViolationError,
  AiaoRxExclusionViolationError,
  AiaoRxReadOnlyError,
  AiaoRxUniqueViolationError,
  findCheckByConstraintName,
  findExclusionByConstraintName,
  isNetworkError,
  PermissionDeniedError,
  referencedCheckFields,
  type EntityMetadata
} from '@aiao/rx';
import type { EntityFormData } from '../entity-form/interfaces.js';
import { cloneStructured } from '../structural-equal.js';
import { isRecordBaselineChangedError, isStaleActiveBranchError } from './write-conflict.js';

/**
 * 保存失败的种类
 *
 * - `unique` / `check` / `exclusion`：存储约束拒绝了这次写入
 * - `precondition`：写入前置条件不符（预期分支不符、记录已被删除）
 * - `permission`：没有写权限，或整个实例只读
 * - `network`：连接问题
 * - `unknown`：其余，原因只在 `cause` 里
 */
export type EntitySaveFailureKind =
  'unique' | 'check' | 'exclusion' | 'precondition' | 'permission' | 'network' | 'unknown';

/** 一次保存失败的归因 */
export interface EntitySaveFailure {
  /** 失败的种类 */
  readonly kind: EntitySaveFailureKind;
  /** 约束涉及的全部字段，含隐藏与只读；不是本实体的约束或定位不到时为空 */
  readonly fields: readonly string[];
  /** 上述字段在提交那一刻的值 */
  readonly submitted: Readonly<EntityFormData>;
  /** 原始异常 */
  readonly cause: unknown;
}

const uniqueFields = (error: AiaoRxUniqueViolationError, metadata: EntityMetadata): readonly string[] =>
  error.entity === metadata.name && error.namespace === metadata.namespace ? error.fields : [];

/** 不用 `conflicts`：批量写入会重复，增量写入会漏掉没改的列 */
const checkFields = (error: AiaoRxCheckViolationError, metadata: EntityMetadata): readonly string[] => {
  const check = error.entity === metadata.name && findCheckByConstraintName(metadata, error.constraint);
  return check ? referencedCheckFields(check) : [];
};

/** 不用 `ranges`：PGlite 的 worker 模式下可能为空 */
const exclusionFields = (error: AiaoRxExclusionViolationError, metadata: EntityMetadata): readonly string[] => {
  const exclusion = error.entity === metadata.name && findExclusionByConstraintName(metadata, error.constraint);
  if (!exclusion) return [];
  return [...exclusion.equal, ...exclusion.ranges.flatMap(({ from, to }) => [from, to])].map(({ field }) => field);
};

const classify = (
  error: unknown,
  metadata: EntityMetadata | undefined
): { readonly kind: EntitySaveFailureKind; readonly fields: readonly string[] } => {
  if (error instanceof AiaoRxUniqueViolationError)
    return { kind: 'unique', fields: metadata ? uniqueFields(error, metadata) : [] };
  if (error instanceof AiaoRxCheckViolationError)
    return { kind: 'check', fields: metadata ? checkFields(error, metadata) : [] };
  if (error instanceof AiaoRxExclusionViolationError)
    return { kind: 'exclusion', fields: metadata ? exclusionFields(error, metadata) : [] };
  if (isStaleActiveBranchError(error) || isRecordBaselineChangedError(error))
    return { kind: 'precondition', fields: [] };
  if (error instanceof PermissionDeniedError || error instanceof AiaoRxReadOnlyError)
    return { kind: 'permission', fields: [] };
  return { kind: isNetworkError(error) ? 'network' : 'unknown', fields: [] };
};

/**
 * 归因一次保存失败
 *
 * @param error - 保存抛出的原始异常
 * @param submitted - 提交的表单数据，取出相关字段当时的值
 * @param metadata - 表单正在编辑的实体；不传时约束错误不归到字段
 * @returns 失败的种类、相关字段与它们提交时的值；原始异常在 `cause`
 *
 * @remarks
 * 约束必须属于这个实体才归到字段：唯一冲突比对命名空间与实体名；CHECK 与区间排他的错误没有命名空间，
 * 另核对约束名在本实体的元数据里。随父实体一起保存的关联草稿撞上自己的约束时，`fields` 为空。
 *
 * @example
 * ```ts
 * try {
 *   await rx.entityManager.save(asset);
 * } catch (error) {
 *   const failure = attributeEntitySaveFailure(error, formData, getEntityMetadata(Asset));
 *   if (failure.kind === 'unique') highlight(failure.fields);
 * }
 * ```
 */
export function attributeEntitySaveFailure(
  error: unknown,
  submitted: Readonly<EntityFormData>,
  metadata?: EntityMetadata
): EntitySaveFailure {
  const { kind, fields } = classify(error, metadata);
  return {
    kind,
    fields,
    submitted: Object.fromEntries(fields.map(field => [field, cloneStructured(submitted[field])])),
    cause: error
  };
}
