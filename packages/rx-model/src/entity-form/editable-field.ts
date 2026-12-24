/**
 * 字段在表单里能不能改。
 * @module entity-form/editable-field
 */
import type { FormFieldConfig } from './interfaces.js';

/** 用户能在这张表单里改的字段；隐藏与只读的既不提示也不定位 */
export const isEditableField = (field: FormFieldConfig): boolean => !field.hidden && !field.readonly;
