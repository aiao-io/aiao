import { AiaoRxUniqueViolationError, type EntityMetadata } from '@aiao/rx';
import type { FormFieldConfig } from '../entity-form/interfaces.js';
import { modelText, type ModelI18n } from '../i18n.js';
import { isRecordBaselineChangedError, isStaleActiveBranchError } from './write-conflict.js';

/**
 * 写入前置条件被拒的可读原因（US-547）；不是这两类时为 `undefined`
 *
 * @remarks
 * 预期分支不符：分支标识相同只是激活次数变了，说明分支在编辑期间被切走又切回；否则写明预期与此刻的分支。
 * 记录基线已变走到这里只剩「记录已被删除」：字段冲突由冲突区呈现，不进错误行。
 */
const preconditionReason = (error: unknown, i18n: ModelI18n | undefined): string | undefined => {
  if (isStaleActiveBranchError(error)) {
    const { expected, actual } = error;
    if (expected.branchId === null || expected.branchId === actual.branchId) {
      return modelText('detail.branchSwitched', { branch: actual.branchId }, i18n);
    }
    return modelText('detail.branchChanged', { expected: expected.branchId, actual: actual.branchId }, i18n);
  }
  if (isRecordBaselineChangedError(error)) return modelText('detail.recordMissing', undefined, i18n);
  return undefined;
};

/**
 * 用表单显示名解释当前实体的唯一字段冲突与写入前置条件的拒绝，其余写入错误保留原文。
 *
 * @remarks
 * 联合唯一也保留原文：重复的是几个字段的组合，单说其中一个「已存在」是错的。
 */
export function formatEntitySaveError(
  error: unknown,
  metadata: Pick<EntityMetadata, 'namespace' | 'name'> | undefined,
  fields: readonly FormFieldConfig[],
  i18n?: ModelI18n
): string {
  let reason = preconditionReason(error, i18n) ?? (error instanceof Error ? error.message : String(error));
  if (
    error instanceof AiaoRxUniqueViolationError &&
    error.fields.length === 1 &&
    error.entity === metadata?.name &&
    error.namespace === metadata.namespace
  ) {
    const field = fields.find(candidate => candidate.field === error.field && !candidate.hidden && !candidate.readonly);
    if (field) reason = modelText('detail.uniqueFieldConflict', { field: field.displayName }, i18n);
  }
  return modelText('text.6ba723c9e6', { p0: reason }, i18n);
}
