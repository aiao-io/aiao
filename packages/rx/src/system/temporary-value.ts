/**
 * @fileoverview 几行互换唯一值、那条索引又被外键引用着拆不得时，先让其中一行占一个没人用的临时值。
 *
 * 与使用者在界面上的做法相同：先改成临时值，再改成最终的值。临时值要过得了这一列的类型与实体的 CHECK，
 * 也不能是 `NULL`：带 `ON UPDATE CASCADE` 的子行跟着变成 `NULL` 之后，就不再跟着父行改回来了。
 */

import type { CheckRule, CheckRuleGroup } from '../entity/check-constraint.js';
import { matchCheckRuleGroup } from '../entity/check-rule-match.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import { PropertyType } from '../entity/property-types.interface.js';
import { uuid } from '../rx-utils.js';
import type { RowValues } from './current-rows.js';

/** 规则组提到的全部字段 */
export const ruleFieldsOf = (node: CheckRule | CheckRuleGroup): string[] => {
  if ('rules' in node) return node.rules.flatMap(ruleFieldsOf);
  return node.ref === undefined ? [node.field] : [node.field, node.ref];
};

/** 30 位随机整数再加 2³⁰：离业务里的序号远，又放得进 32 位整数列 */
const farInteger = (): number => 2 ** 30 + Math.floor(Math.random() * 2 ** 30);

const farBigInt = (): bigint => BigInt(farInteger()) * 2n ** 31n + BigInt(farInteger());

/** 公元 5000 年之后的某一毫秒 */
const farDate = (): Date => new Date(1e14 + Math.floor(Math.random() * 1e14));

/** 公元 700 到 1800 年之间的某一毫秒 */
const pastDate = (): Date => new Date(-4e13 + Math.floor(Math.random() * 3.4e13));

/** 一种列类型的临时值，按先后试；不在表里的类型（枚举、布尔、JSON 等）给不出没人用的值 */
const CANDIDATES = new Map<string, (current: unknown) => readonly unknown[]>([
  [PropertyType.string, current => [`${String(current)}~${uuid()}`, uuid()]],
  [PropertyType.uuid, () => [uuid()]],
  [PropertyType.number, () => [farInteger(), -farInteger()]],
  [PropertyType.integer, () => [farInteger(), -farInteger()]],
  [PropertyType.bigint, () => [farBigInt(), -farBigInt()]],
  [PropertyType.date, () => [farDate(), pastDate()]]
]);

/** 提到了这几个字段里任何一个的 CHECK */
const checksOn = (metadata: EntityMetadata, fields: readonly string[]) =>
  Array.from(metadata.checkMap.values(), ({ rule }) => ({ rule, used: ruleFieldsOf(rule) })).filter(({ used }) =>
    used.some(field => fields.includes(field))
  );

/**
 * 占临时值、再写回去要一起读写的字段：从这几个字段起，被 CHECK 连在一起的全部字段。
 *
 * @param metadata - 实体元数据
 * @param fields - 可能要改成临时值的字段
 * @returns 字段名；没有相关的 CHECK 时为空
 *
 * @remarks
 * 一条 CHECK 连着另一条时要一路找全：只写回一半的列，中间那一刻会过不了没写到的那一条。
 */
export const temporaryValueFieldsOf = (metadata: EntityMetadata, fields: readonly string[]): string[] => {
  const linked = new Set<string>();
  let added = [...fields];
  while (added.length > 0) {
    added = checksOn(metadata, added).flatMap(({ used }) => used.filter(field => !linked.has(field)));
    for (const field of added) linked.add(field);
  }
  return [...linked];
};

/**
 * 给一行挑一个没人用的临时值：让出它在一条唯一约束里占着的值，或松开它引用着的父行。
 *
 * @param metadata - 实体元数据
 * @param row - 库里现在的这一行，至少含 `fields` 与 {@link temporaryValueFieldsOf} 列出的字段
 * @param fields - 约束或外键涉及的字段，改其中一个就让出来了；按先后试
 * @param allowNull - 可空的列先试 `NULL`；只有没人引用的列才行：带 `CASCADE` 的下级跟着变成 `NULL` 就回不来了
 * @returns 只含改掉的那个字段；每一列都给不出合法的临时值时为 `undefined`
 */
export const temporaryValuesOf = (
  metadata: EntityMetadata,
  row: RowValues,
  fields: readonly string[],
  allowNull = false
): RowValues | undefined => {
  for (const field of fields) {
    // 只看提到了这一列的 CHECK：别的不会因为它变，这里也没读齐它们的列。判出来是 unknown 也算通过，与两个后端一致
    const checks = checksOn(metadata, [field]);
    const isLegal = (values: RowValues): boolean =>
      checks.every(({ rule }) => matchCheckRuleGroup(metadata, rule, { ...row, ...values }) !== false);
    const property = metadata.propertyMap.get(field);
    // 加密列落库的是密文，这里没有密钥
    if (!property || property.encrypted === true) continue;
    const unused = CANDIDATES.get(String(property.type))?.(row[field]) ?? [];
    const candidates = allowNull && property.nullable === true ? [null, ...unused] : unused;
    const values = candidates.map(candidate => ({ [field]: candidate })).find(isLegal);
    if (values) return values;
  }
  return undefined;
};
