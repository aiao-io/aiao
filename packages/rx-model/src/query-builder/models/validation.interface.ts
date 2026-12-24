import type { OperatorName } from '@aiao/rx';
import { modelText, type ModelI18n } from '../../i18n.js';
import type { PropertyType } from './query-builder-state.js';

/**
 * 验证规则
 */
export interface ValidationRule {
  /**
   * 规则名称
   */
  name: string;

  /**
   * 适用的字段类型（可选，undefined 表示适用于所有类型）
   */
  appliesTo?: PropertyType[];

  /**
   * 错误消息
   */
  message: string;

  /** 内置文案目录键。 */
  messageKey?: string;

  /**
   * 验证函数
   * @returns true 表示通过，false 表示失败
   */
  validate: (context: ValidationContext) => boolean;
}

/**
 * 验证上下文
 */
export interface ValidationContext {
  /**
   * 字段类型
   */
  fieldType: PropertyType;

  /**
   * 操作符
   */
  operator: OperatorName;

  /**
   * 当前值
   */
  value: unknown;

  /**
   * 是否必填
   */
  required?: boolean;

  /**
   * 枚举值
   */
  enum?: unknown[];

  /**
   * 正则验证
   */
  pattern?: string;
}

/**
 * 验证错误项
 */
export interface ValidationError {
  /**
   * 字段名
   */
  field: string;

  /**
   * 规则名
   */
  rule: string;

  /**
   * 错误消息
   */
  message: string;

  /**
   * 出错规则的 ID（`validateGroup` 校验规则树时填写），同一字段有多条规则时据此定位到具体那一条。
   * @remarks 子查询里的错误归到外层的关系规则，`field` 带外层字段前缀（如 `author.name`）。
   */
  ruleId?: string;
}

/**
 * 验证结果
 */
export interface ValidationResult {
  /**
   * 是否有效
   */
  valid: boolean;

  /**
   * 错误列表
   */
  errors?: ValidationError[];
}

/**
 * 跳过 nil 和数组值的前置检查。
 * 内置验证规则共用：值为 null/undefined 时不验证，数组由 valueType 规则处理。
 *
 * @returns `true` 表示应跳过后续验证（值为 nil 或数组）
 */
function shouldSkipValidation(value: unknown): boolean {
  return value === undefined || value === null || Array.isArray(value);
}

/**
 * 内置验证规则
 */
export const BUILTIN_VALIDATION_RULES: ValidationRule[] = [
  {
    name: 'stringType',
    appliesTo: ['string'],
    message: modelText('text.6804dc9dea'),
    messageKey: 'text.6804dc9dea',
    validate: context => {
      if (shouldSkipValidation(context.value)) return true;
      return typeof context.value === 'string';
    }
  },
  {
    name: 'numberType',
    appliesTo: ['number'],
    message: modelText('text.8aca673072'),
    messageKey: 'text.8aca673072',
    validate: context => {
      if (shouldSkipValidation(context.value)) return true;
      return typeof context.value === 'number' && !isNaN(context.value);
    }
  },
  {
    name: 'booleanType',
    appliesTo: ['boolean'],
    message: modelText('text.f023a0285d'),
    messageKey: 'text.f023a0285d',
    validate: context => {
      if (shouldSkipValidation(context.value)) return true;
      return typeof context.value === 'boolean';
    }
  },
  {
    name: 'dateType',
    appliesTo: ['date'],
    message: modelText('text.8880ae4982'),
    messageKey: 'text.8880ae4982',
    validate: context => {
      if (shouldSkipValidation(context.value)) return true;
      if (context.value instanceof Date) {
        return !isNaN(context.value.getTime());
      }
      if (typeof context.value === 'string') {
        const date = new Date(context.value);
        return !isNaN(date.getTime());
      }
      return false;
    }
  },
  {
    name: 'enumType',
    appliesTo: ['enum'],
    message: modelText('text.97460c34d2'),
    messageKey: 'text.97460c34d2',
    validate: context => {
      if (context.value === undefined || context.value === null) return true;
      if (!context.enum || context.enum.length === 0) return true;
      if (Array.isArray(context.value)) {
        return (context.value as unknown[]).every(v => (context.enum as unknown[]).includes(v));
      }
      return context.enum.includes(context.value);
    }
  },
  {
    name: 'patternType',
    appliesTo: ['string'],
    message: modelText('text.df042a00f5'),
    messageKey: 'text.df042a00f5',
    validate: context => {
      if (shouldSkipValidation(context.value)) return true;
      if (!context.pattern || typeof context.value !== 'string') return true;
      try {
        return new RegExp(context.pattern).test(context.value);
      } catch {
        return true;
      }
    }
  }
];

/** 没填对的条件数：一条规则可能同时报几个错误，按规则算一处。 */
export function countInvalidRules(result: ValidationResult): number {
  return new Set(result.errors?.map(error => error.ruleId ?? error)).size;
}

/** 平铺条件的校验规则：条件填完整了也不被接受，要说明的是原因而不是还差几处。 */
const FLAT_RULES: ReadonlySet<string> = new Set(['duplicate', 'flatCombinator', 'flatGroup']);

/**
 * 校验不通过时按钮栏的说明。
 *
 * @param result 查询构造器最近一次的校验结果
 * @param i18n 翻译运行时；缺省用内置中文目录
 * @returns 条件的组合方式不被接受时是第一处的原因，否则写还有几处没填完整；校验通过时为空字符串
 */
export function describeInvalidRules(result: ValidationResult, i18n?: ModelI18n): string {
  if (result.valid) return '';
  const flat = result.errors?.find(error => FLAT_RULES.has(error.rule));
  return flat?.message ?? modelText('filter.incomplete', { count: countInvalidRules(result) }, i18n);
}
