/**
 * 问题清单的合成与定位，供详情控制器使用，不公开。
 * 摘要何时出现、焦点去哪由 `EntityDetailController.focusIssues()` 与快照的 `summaryVisible` 给出。
 * @module entity-form/issue-list
 */
import type { FormIssue } from './form-issues.js';
import type { FormFieldConfig, FormFieldValidationError } from './interfaces.js';

/**
 * 合成问题清单：字段问题按表单顺序，同一字段先校验后保存，表单级问题在最后
 *
 * @param fields - 表单字段配置，决定顺序
 * @param errors - 已展示的校验错误
 * @param saveIssue - 保存失败的问题；没有时为 `null`
 */
export function buildFormIssues(
  fields: readonly FormFieldConfig[],
  errors: readonly FormFieldValidationError[],
  saveIssue: FormIssue | null
): FormIssue[] {
  const issues: FormIssue[] = errors.map(({ field, message }) => ({
    key: `field:${field}`,
    source: 'validation',
    fields: [field],
    message
  }));
  if (saveIssue) issues.push(saveIssue);
  const positionOf = ({ fields: [first] }: FormIssue): number =>
    first === undefined ? fields.length : fields.findIndex(({ field }) => field === first);
  return issues.sort((left, right) => positionOf(left) - positionOf(right));
}

/**
 * 提交失败后焦点该去的字段
 *
 * @param issues - 问题清单
 * @returns 恰好一条问题、且只涉及一个可编辑字段时是这个字段；其余为 `undefined`，由摘要接管
 */
export function issueFocusField(issues: readonly FormIssue[]): string | undefined {
  const [issue, ...others] = issues;
  return issue?.fields.length === 1 && others.length === 0 ? issue.fields[0] : undefined;
}
