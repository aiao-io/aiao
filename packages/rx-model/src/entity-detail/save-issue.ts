/**
 * 保存失败的受控文案：只说可编辑字段的显示名，不拼接异常原文、物理名与隐藏字段。
 * @module entity-detail/save-issue
 */
import { isPermissionRuleViolation, PermissionDeniedError } from '@aiao/rx';
import { isEditableField } from '../entity-form/editable-field.js';
import type { FormIssue } from '../entity-form/form-issues.js';
import type { FormFieldConfig } from '../entity-form/interfaces.js';
import { defaultModelI18n, modelText, type ModelI18n } from '../i18n.js';
import type { EntitySaveFailure } from './save-failure.js';
import { isStaleActiveBranchError } from './write-conflict.js';

/** 内置目录的语言：运行时没说这句文案命中哪种语言时按它连接 */
const BUILT_IN_LOCALE = 'zh-Hans';

/**
 * 把几个名称连成一串
 *
 * @remarks 连接词跟着 `key` 这句文案实际命中的语言，不看界面语言：英文界面缺英文目录时文案回退到中文，连接词也得是中文。
 */
const joinNames = (key: string, names: readonly string[], i18n: ModelI18n): string => {
  const { locale = BUILT_IN_LOCALE } = i18n.resolve?.(key, 'rx-model') ?? {};
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
};

/** 带 `{fields}` 的文案 */
const fieldsText = (key: string, names: readonly string[], i18n: ModelI18n): string =>
  modelText(key, { fields: joinNames(key, names, i18n) }, i18n);

/**
 * 唯一冲突的文案
 *
 * @remarks
 * 单字段还是多字段看约束的字段总数，不看可编辑的有几个：「名称 + 隐藏的租户」重复时，说名称自身重复是错的。
 */
const uniqueMessage = (failure: EntitySaveFailure, names: readonly string[], i18n: ModelI18n): string => {
  if (names.length > 1) return fieldsText('detail.uniqueFieldsConflict', names, i18n);
  const key = failure.fields.length === 1 ? 'detail.uniqueFieldConflict' : 'detail.uniquePartialConflict';
  return modelText(key, { field: names[0] }, i18n);
};

/** 写入前置条件被拒的可读原因（US-547）：不是预期分支不符，就只剩「记录已被删除」——字段冲突由冲突区呈现，走不到这里 */
const preconditionMessage = (cause: unknown, i18n: ModelI18n): string => {
  if (!isStaleActiveBranchError(cause)) return modelText('detail.recordMissing', undefined, i18n);
  const { expected, actual } = cause;
  // 分支标识相同只是激活次数变了：分支在编辑期间被切走又切回
  return expected.branchId === null || expected.branchId === actual.branchId ?
      modelText('detail.branchSwitched', { branch: actual.branchId }, i18n)
    : modelText('detail.branchChanged', { expected: expected.branchId, actual: actual.branchId }, i18n);
};

/** 确实缺权限的优先于授权还没取到的：前者重试解决不了 */
const permissionMessage = (cause: unknown, i18n: ModelI18n): string => {
  const violations = cause instanceof PermissionDeniedError ? cause.violations : [];
  const rules = violations.filter(isPermissionRuleViolation);
  const pending = rules.filter(violation => violation.reason === 'grants-unknown');
  if (pending.length > 0 && pending.length === violations.length)
    return modelText('detail.permissionPending', undefined, i18n);
  const missing = rules.filter(violation => violation.reason === 'missing-permission');
  const scopes = [...new Set(missing.flatMap(violation => violation.scope ?? []))];
  if (scopes.length === 0) return modelText('detail.permissionDenied', undefined, i18n);
  const key = 'detail.permissionDeniedInScope';
  return modelText(key, { scope: joinNames(key, scopes, i18n) }, i18n);
};

const messageOf = (failure: EntitySaveFailure, names: readonly string[], i18n: ModelI18n): string => {
  switch (failure.kind) {
    case 'unique':
    case 'check':
    case 'exclusion':
      if (names.length === 0) return modelText('detail.constraintNotEditable', undefined, i18n);
      if (failure.kind === 'unique') return uniqueMessage(failure, names, i18n);
      return fieldsText(failure.kind === 'check' ? 'detail.checkViolation' : 'detail.exclusionConflict', names, i18n);
    case 'precondition':
      return modelText('text.6ba723c9e6', { p0: preconditionMessage(failure.cause, i18n) }, i18n);
    case 'permission':
      return permissionMessage(failure.cause, i18n);
    case 'network':
      return modelText('detail.connectionLost', undefined, i18n);
    case 'unknown':
      return modelText('detail.saveFailed', undefined, i18n);
  }
};

/**
 * 把保存失败写成一条问题
 *
 * @param failure - 保存失败的归因
 * @param fields - 当前表单字段配置
 * @param i18n - 文案运行时
 * @returns `fields` 只含可编辑的相关字段，按表单顺序；一个都没有时是表单级问题
 */
export function saveFailureIssue(
  failure: EntitySaveFailure,
  fields: readonly FormFieldConfig[],
  i18n: ModelI18n = defaultModelI18n
): FormIssue {
  const related = fields.filter(field => isEditableField(field) && failure.fields.includes(field.field));
  const names = related.map(field => field.displayName);
  return {
    key: 'save',
    source: 'save',
    fields: related.map(field => field.field),
    message: messageOf(failure, names, i18n)
  };
}
