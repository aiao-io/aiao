/**
 * 表单里还没解决的问题：校验错误与保存失败合成一份清单，字段旁的提示与摘要都读它。
 * @module entity-form/form-issues
 */
import type { FormFieldConfig, FormFieldValidationError } from './interfaces.js';

/**
 * 一条还没解决的问题，字段旁与摘要共用
 *
 * @remarks
 * 同一条约束涉及几个字段也只有一条，`fields` 列出全部可编辑的相关字段；字段旁各显示一次时用 {@link saveIssueFieldErrors} 展开。
 */
export interface FormIssue {
  /** 稳定键：校验为 `field:<字段名>`，保存为 `save` */
  readonly key: string;
  /** 来自字段校验，还是来自保存被拒 */
  readonly source: 'validation' | 'save';
  /** 相关的可编辑字段，按表单顺序；为空即表单级 */
  readonly fields: readonly string[];
  /** 当前语言的完整文案 */
  readonly message: string;
}

/** 用户能在这张表单里改的字段；隐藏与只读的既不提示也不定位 */
export const isEditableField = (field: FormFieldConfig): boolean => !field.hidden && !field.readonly;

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
 *
 * @example
 * ```ts
 * const field = issueFocusField(detail.snapshot.issues);
 * if (field !== undefined) detail.focusField(field);
 * ```
 */
export function issueFocusField(issues: readonly FormIssue[]): string | undefined {
  const [issue, ...others] = issues;
  return issue?.fields.length === 1 && others.length === 0 ? issue.fields[0] : undefined;
}

/**
 * 把保存问题按字段展开，供表单显示在各个相关字段旁
 *
 * @param issues - 问题清单
 * @returns 每个相关字段一条，文案相同；校验问题与表单级问题不在其中
 *
 * @remarks 校验错误由表单自己渲染（`EntityFormSnapshot.visibleErrors`），这里只给出它不认识的保存问题。
 *
 * @example
 * ```ts
 * const fieldErrors = saveIssueFieldErrors(detail.snapshot.issues);
 * ```
 */
export function saveIssueFieldErrors(issues: readonly FormIssue[]): FormFieldValidationError[] {
  return issues
    .filter(issue => issue.source === 'save')
    .flatMap(issue => issue.fields.map(field => ({ field, message: issue.message })));
}
