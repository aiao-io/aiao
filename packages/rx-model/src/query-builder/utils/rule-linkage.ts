/**
 * @fileoverview 查询规则的联动与拖放落点
 *
 * 默认查询构建器（Angular / React / Vue）与 headless 消费方共用这里的规则：新增规则从哪个操作符起步、
 * 换字段与换操作符时值和子查询怎么重置、拖放落点换算成哪个分组的第几位。界面只决定何时调用。
 */
import type { OperatorName } from '@aiao/rx';
import type { FieldMetadata, QueryBuilderRule, QueryBuilderRuleGroup, UIRule } from '../models/query-builder-state.js';

/** exists 类操作符：值由子查询决定。 */
const EXISTS_OPERATORS: ReadonlySet<string> = new Set(['exists', 'notExists']);
/** null 类操作符：不需要值。 */
const NO_VALUE_OPERATORS: ReadonlySet<string> = new Set(['null', 'notNull']);

/** 新规则的起始条件（不含 id）。 */
export interface QueryRuleDraft {
  /** 字段名。 */
  field: string;
  /** 起始操作符。 */
  operator: OperatorName;
  /** 起始值。 */
  value: unknown;
}

/** 拖放落点相对目标项的位置：目标之前、之后，或放进目标分组。 */
export type QueryDropPosition = 'before' | 'after' | 'into';

/** 拖放落点：目标分组与插入位置（按被拖项移除后的列表计）。 */
export interface QueryDropTarget {
  /** 目标分组 ID。 */
  groupId: string;
  /** 插入位置。 */
  index: number;
}

/** 字段对应的起始操作符：限定了操作符的取第一个，关系字段 `exists`，键值字段 `null`，其余 `=`。 */
function startingOperator(field: FieldMetadata | undefined): OperatorName {
  if (field?.operators?.length) return field.operators[0];
  if (field?.isRelation) return 'exists';
  return field?.type === 'keyValue' ? 'null' : '=';
}

/**
 * 按字段推导新规则的起始条件，与默认查询构建器新增规则时相同。
 * @param field - 规则使用的字段
 * @returns 限定了操作符的字段用第一个，关系字段用 `exists`、键值字段用 `null`、其余用 `=`；布尔字段的值从 `false` 起，其余从空串起
 */
export function defaultQueryRule(field: FieldMetadata): QueryRuleDraft {
  return { field: field.name, operator: startingOperator(field), value: field.type === 'boolean' ? false : '' };
}

/**
 * 换字段时的规则更新：按新字段重置操作符与值，并清掉旧字段的子查询。
 * @param fields - 当前可选字段
 * @param fieldName - 新字段名；不在 `fields` 里时按普通字段处理（与默认查询构建器一致）
 * @returns 传给 `updateRule` 的更新
 */
export function queryRuleFieldChange(
  fields: readonly FieldMetadata[],
  fieldName: string
): Pick<UIRule, 'field' | 'operator' | 'value' | 'where'> {
  const field = fields.find(item => item.name === fieldName);
  return {
    field: fieldName,
    operator: startingOperator(field),
    value: field?.type === 'boolean' ? false : '',
    where: undefined
  };
}

/**
 * 换操作符时的规则更新：exists 类与 null 类清空值；换成非 exists 类时清掉子查询。
 * @param operator - 新操作符
 * @returns 传给 `updateRule` 的更新；不需要改动的值或子查询不出现在结果里
 */
export function queryRuleOperatorChange(operator: string): Partial<Pick<UIRule, 'operator' | 'value' | 'where'>> {
  const updates: Partial<Pick<UIRule, 'operator' | 'value' | 'where'>> = { operator };
  if (EXISTS_OPERATORS.has(operator) || NO_VALUE_OPERATORS.has(operator)) updates.value = null;
  if (!EXISTS_OPERATORS.has(operator)) updates.where = undefined;
  return updates;
}

/**
 * 关系规则「添加子条件」时的起始子查询：一条从第一个可选字段起步的规则。
 * @param relationFields - 关系字段可用于子查询的字段
 * @returns 子查询规则组；没有可选字段时为 `undefined`
 */
export function defaultQuerySubcondition(
  relationFields: readonly FieldMetadata[]
): QueryBuilderRuleGroup<Record<string, unknown>> | undefined {
  const first = relationFields[0];
  if (!first) return undefined;
  return { id: '', combinator: 'and', rules: [{ id: '', ...defaultQueryRule(first) } as QueryBuilderRule] };
}

/** 在规则树里找目标项及其所在分组。 */
function locate<T>(
  group: QueryBuilderRuleGroup<T>,
  targetId: string
): { parent: QueryBuilderRuleGroup<T>; index: number } | undefined {
  const index = group.rules.findIndex(item => item.id === targetId);
  if (index !== -1) return { parent: group, index };
  for (const item of group.rules) {
    if (!('rules' in item)) continue;
    const found = locate(item, targetId);
    if (found) return found;
  }
  return undefined;
}

/**
 * 把拖放落点换算成 `moveItem` 的目标分组与插入位置，与默认查询构建器的拖放相同。
 * @param group - 包含目标项的规则树（根组或任一子树）
 * @param itemId - 被拖项 ID
 * @param targetId - 落点所在的目标项 ID
 * @param position - 放在目标之前、之后，或放进目标分组（追加到末尾）
 * @returns 落点；目标不存在、放进规则或拖到自身时为 `undefined`
 */
export function resolveQueryDrop<T>(
  group: QueryBuilderRuleGroup<T>,
  itemId: string,
  targetId: string,
  position: QueryDropPosition
): QueryDropTarget | undefined {
  if (itemId === targetId) return undefined;
  const found = locate(group, targetId);
  if (!found) return undefined;
  if (position === 'into') {
    const target = found.parent.rules[found.index]!;
    if (!('rules' in target)) return undefined;
    const containsItem = target.rules.some(item => item.id === itemId);
    return { groupId: target.id, index: containsItem ? target.rules.length - 1 : target.rules.length };
  }
  const draggedIndex = found.parent.rules.findIndex(item => item.id === itemId);
  const adjusted = draggedIndex !== -1 && draggedIndex < found.index ? found.index - 1 : found.index;
  return { groupId: found.parent.id, index: position === 'before' ? adjusted : adjusted + 1 };
}
