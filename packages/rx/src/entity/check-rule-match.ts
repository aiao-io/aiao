/**
 * @fileoverview 在 JS 侧判一行满不满足单行规则组，口径与 {@link compileCheckRuleGroup} 编译出的 SQL 相同。
 *
 * 排写入次序时要知道一行写入前、写入后各在不在条件唯一索引里（`where` 命中才在），而写入后的那一行还没落库，
 * 没法让数据库来判。规则组已在元数据期校验过，这里不重复校验。
 */

import type { CheckRule, CheckRuleGroup } from './check-constraint.js';
import type { EntityMetadata } from './metadata.interface.js';
import { PropertyType } from './property-types.interface.js';

type Row = Readonly<Record<string, unknown>>;

/** SQL 三值逻辑：`null` 即 unknown */
type Truth = boolean | null;

const isGroup = (node: CheckRule | CheckRuleGroup): node is CheckRuleGroup => 'rules' in node;

/** 按 Unicode 码点比较，与两后端的字节序一致（SQLite `BINARY` / PG `C`）；`<` 比的是 UTF-16 码元，辅助平面字符次序相反 */
const compareText = (a: string, b: string): number => {
  const left = Array.from(a);
  const right = Array.from(b);
  const at = left.findIndex((char, index) => char !== right[index]);
  if (at < 0) return left.length - right.length;
  return at < right.length ? left[at].codePointAt(0)! - right[at].codePointAt(0)! : 1;
};

/** 两个非空值的大小，按列类型比 */
const compareValues = (type: string, a: unknown, b: unknown): number => {
  switch (type) {
    case PropertyType.date:
      return new Date(a as Date).getTime() - new Date(b as Date).getTime();
    case PropertyType.boolean:
    case PropertyType.integer:
    case PropertyType.number:
      return Number(a) - Number(b);
    case PropertyType.bigint: {
      const difference = BigInt(a as bigint) - BigInt(b as bigint);
      return difference < 0n ? -1 : Number(difference > 0n);
    }
    default:
      return compareText(String(a), String(b));
  }
};

const negate = (truth: Truth): Truth => (truth === null ? null : !truth);

const matchRule = (metadata: EntityMetadata, rule: CheckRule, row: Row): Truth => {
  const value = row[rule.field] ?? null;
  if (rule.operator === 'null') return value === null;
  if (rule.operator === 'notNull') return value !== null;
  if (value === null) return null;

  const type = String(metadata.propertyMap.get(rule.field)?.type);
  const compareTo = (other: unknown): number => compareValues(type, value, other);
  switch (rule.operator) {
    case 'in':
      return (rule.value as readonly unknown[]).some(item => compareTo(item) === 0);
    case 'notIn':
      return (rule.value as readonly unknown[]).every(item => compareTo(item) !== 0);
    case 'between':
    case 'notBetween': {
      const [lower, upper] = rule.value as readonly [unknown, unknown];
      const inside = compareTo(lower) >= 0 && compareTo(upper) <= 0;
      return rule.operator === 'between' ? inside : negate(inside);
    }
  }

  const other = rule.ref === undefined ? rule.value : (row[rule.ref] ?? null);
  if (other === null) return null;
  const order = compareTo(other);
  switch (rule.operator) {
    case '=':
      return order === 0;
    case '!=':
      return order !== 0;
    case '<':
      return order < 0;
    case '>':
      return order > 0;
    case '<=':
      return order <= 0;
    case '>=':
      return order >= 0;
  }
};

/**
 * 一行满不满足规则组。
 *
 * @param metadata - 规则所在实体的元数据，比较按它的列类型走
 * @param group - 单行规则组
 * @param row - 整行，属性名为键；缺的字段按 NULL 算
 * @returns SQL 三值逻辑的结果；`null` 即 unknown，部分索引不收这样的行
 */
export const matchCheckRuleGroup = (metadata: EntityMetadata, group: CheckRuleGroup, row: Row): Truth => {
  const truths = group.rules.map(node =>
    isGroup(node) ? matchCheckRuleGroup(metadata, node, row) : matchRule(metadata, node, row)
  );
  const decisive = group.combinator === 'or';
  if (truths.includes(decisive)) return decisive;
  return truths.includes(null) ? null : !decisive;
};
