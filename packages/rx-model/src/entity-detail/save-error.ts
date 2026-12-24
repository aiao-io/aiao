import type { EntityMetadata } from '@aiao/rx';
import type { FormFieldConfig } from '../entity-form/interfaces.js';
import type { ModelI18n } from '../i18n.js';
import { attributeEntitySaveFailure } from './save-failure.js';
import { saveFailureIssue } from './save-issue.js';

/**
 * 把保存抛出的异常写成给用户看的一句话。
 *
 * @param error - 保存抛出的原始异常
 * @param metadata - 表单正在编辑的实体；不传时约束错误不归到字段
 * @param fields - 当前表单字段配置，取显示名与是否可编辑
 * @param i18n - 文案运行时
 * @returns 当前语言的完整文案
 *
 * @remarks
 * 文案是受控的：按 {@link attributeEntitySaveFailure} 的归因选用，不拼接异常原文，SQL、物理表名与约束名都不会出现；
 * 认不出的原因用通用文案，原始异常由调用方另行记录。只有写入前置条件被拒（预期分支不符、记录已被删除）带「保存失败：」前缀。
 *
 * @example
 * ```ts
 * formatEntitySaveError(error, metadata, fields); // 「名称已存在，请使用其他名称。」
 * ```
 */
export function formatEntitySaveError(
  error: unknown,
  metadata: EntityMetadata | undefined,
  fields: readonly FormFieldConfig[],
  i18n?: ModelI18n
): string {
  return saveFailureIssue(attributeEntitySaveFailure(error, {}, metadata), fields, i18n).message;
}
