/**
 * @fileoverview 实体的唯一约束清单（US-105）：适配器据此把数据库的唯一冲突归一成
 * {@link AiaoRxUniqueViolationError}。
 *
 * 数据库报唯一冲突时只给物理名：PostgreSQL 给约束名，SQLite 给 `表.列`（表达式索引给索引名）。
 * 这里从元数据列出实体声明的唯一约束和它们涉及的字段；物理名的拼法各后端不同，由适配器拿清单逐条对。
 *
 * 不列出的约束，两个后端都原样抛出原始错误：
 * - **主键**，以及含主键的唯一索引：主键冲突说明写入方给了重复的 id，不是某个业务字段重复；
 *   主键只有一列，撞上含它的索引必然也撞主键；
 * - **高级索引**（表达式、显式 `method`、限定 `dialects`、引用生成列，见 {@link isAdvancedIndex}）：
 *   它们可以只在一个后端生效，也不一定对应到字段。
 *
 * 一行同时撞上多条约束时，数据库只报其中一条，先报哪条由引擎决定：PostgreSQL 先报主键与先建的索引，
 * SQLite 先报后建的索引、最后才是主键。所以这时两个后端的 `fields` 可以不同，连主键一起撞上时 SQLite 也可能归到业务字段。
 */

import { AiaoRxUniqueViolationError } from '../AiaoRxError.js';
import { isAdvancedIndex } from '../entity/advanced-index.js';
import { isConditionalUniqueIndex } from '../entity/conditional-unique-index.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import { RelationKind } from '../entity/relation-types.interface.js';

/**
 * 唯一约束的声明方式，决定适配器用哪条规则拼物理索引名。
 *
 * - `property`：`unique: true` 的属性；
 * - `relation`：一对一关系，或声明了 `unique` 的多对一关系；
 * - `index`：普通唯一索引（含 `normalized`）；
 * - `conditional`：带 `where` 的条件唯一索引；
 * - `advanced`：列都是普通列、只是写明了 `method` 或 `dialects` 的唯一索引。只用来给重放排次序，
 *   {@link uniqueConstraintsOf} 不列它。
 */
export type UniqueConstraintKind = 'property' | 'relation' | 'index' | 'conditional' | 'advanced';

/** 实体声明的一条唯一约束。 */
export interface EntityUniqueConstraint {
  /** 声明方式 */
  readonly kind: UniqueConstraintKind;
  /** 声明时的名字：属性名、关系名或索引名 */
  readonly name: string;
  /** 约束涉及的字段名，按声明顺序；外键是 `${关系名}Id` */
  readonly fields: readonly string[];
  /** 与 `fields` 按下标对应的物理列名 */
  readonly columns: readonly string[];
}

/** 字段的物理列名：属性或关系外键；不是本实体的字段时为 `undefined`。 */
const columnOf = (metadata: EntityMetadata, field: string): string | undefined => {
  const property = metadata.propertyMap.get(field);
  if (property) return property.columnName;
  const foreignKeyIndex = metadata.foreignKeyNames.indexOf(field);
  return foreignKeyIndex >= 0 ? metadata.foreignKeyColumnNames[foreignKeyIndex] : undefined;
};

const isPrimaryField = (metadata: EntityMetadata, field: string): boolean =>
  (metadata.propertyMap.get(field) as { primary?: boolean } | undefined)?.primary === true;

/** 实体上全部唯一声明：属性、关系、索引；索引读 `indexMap`，含继承来的。 */
const uniqueDeclarationsOf = (metadata: EntityMetadata): Array<Omit<EntityUniqueConstraint, 'columns'>> => [
  ...Array.from(metadata.propertyMap.values())
    .filter(property => property.unique)
    .map(({ name }) => ({ kind: 'property' as const, name, fields: [name] })),
  ...metadata.foreignKeyRelations
    .filter(
      relation =>
        relation.kind === RelationKind.ONE_TO_ONE || (relation.kind === RelationKind.MANY_TO_ONE && relation.unique)
    )
    .map(({ name }) => ({ kind: 'relation' as const, name, fields: [`${name}Id`] })),
  ...Array.from(metadata.indexMap.values())
    .filter(index => index.unique && !isAdvancedIndex(metadata, index))
    .map(index => ({
      kind: isConditionalUniqueIndex(index) ? ('conditional' as const) : ('index' as const),
      name: index.name,
      fields: index.properties?.length ? index.properties : [index.name]
    }))
];

/**
 * 列出实体声明的唯一约束，含继承来的。
 *
 * @param metadata - `transitionMetadata()` 产出的实体元数据
 * @returns 依次是唯一属性、唯一外键、唯一索引；不含主键（含主键的唯一索引也不算）、高级索引，
 *   以及引用了本实体没有的字段的索引（直接写物理列名的旧写法，说不出是哪个字段）
 */
export const uniqueConstraintsOf = (metadata: EntityMetadata): EntityUniqueConstraint[] =>
  uniqueDeclarationsOf(metadata).flatMap(declaration => {
    const { fields } = declaration;
    if (fields.some(field => isPrimaryField(metadata, field))) return [];
    const columns = fields.map(field => columnOf(metadata, field)).filter(column => column !== undefined);
    return columns.length === fields.length ? [{ ...declaration, columns }] : [];
  });

/**
 * 在实体的唯一约束里找出被违反的那一条，归一成 {@link AiaoRxUniqueViolationError}。
 *
 * @param cause - 适配器抛出的原始错误
 * @param metadata - 写入实体的元数据
 * @param isViolated - 适配器的比对：数据库报的物理名是不是这条约束
 * @returns 归一后的错误；没有一条约束对得上时返回原错误
 */
export const toEntityUniqueViolationError = (
  cause: Error,
  metadata: EntityMetadata,
  isViolated: (constraint: EntityUniqueConstraint) => boolean
): Error => {
  const constraint = uniqueConstraintsOf(metadata).find(isViolated);
  if (!constraint) return cause;
  const { fields } = constraint;
  return new AiaoRxUniqueViolationError(metadata.namespace, metadata.name, fields[0], cause, fields);
};
