/**
 * @fileoverview 唯一值换手：一批写入里谁占着谁要的值，以及照这些先后要求排出次序。
 *
 * 「谁占着什么」看的是**库里现在的值**，不看变更自带的前像：拉取交来的变更没有前像，合并的前像属于源分支。
 *
 * 排不开的一圈怎么办由调用方定：`unique-write-order.ts` 拆掉索引，拆不得的交给 `temporary-handover.ts` 先占临时值。
 */

import { isAdvancedIndex } from '../entity/advanced-index.js';
import type { CheckRuleGroup } from '../entity/check-constraint.js';
import { matchCheckRuleGroup } from '../entity/check-rule-match.js';
import { getEntityColumnName } from '../entity/entity-field.utils.js';
import type { AiaoRxEntityId } from '../entity/entity.interface.js';
import type { EntityIndexMetadata, EntityMetadata } from '../entity/metadata.interface.js';
import { comparable, type RowValues } from './current-rows.js';
import { ruleFieldsOf, temporaryValueFieldsOf } from './temporary-value.js';
import { uniqueConstraintsOf, type EntityUniqueConstraint } from './unique-violation.js';

/** 一条写入在唯一约束眼里的样子；字段按 {@link uniqueFieldsOf} 取，值是 JS 形态。 */
export interface UniqueWrite {
  /** 写入的实体 */
  readonly metadata: EntityMetadata;
  /** 写入的行 */
  readonly id: AiaoRxEntityId;
  /** 写入前库里的那一行；库里没有时不给 */
  readonly before?: RowValues;
  /** 写下去的字段；没列出的沿用 `before`。删掉这一行时为 `null` */
  readonly values: RowValues | null;
}

/** 写入期间要暂时拆掉索引的一条唯一约束。 */
export interface LiftedUniqueConstraint {
  /** 约束所在的实体 */
  readonly metadata: EntityMetadata;
  /** 约束本身 */
  readonly constraint: EntityUniqueConstraint;
}

/** 高级唯一索引里占着什么值算得出来的：列都是普通列，只是写明了 `method` 或 `dialects` */
const plainAdvancedConstraintOf = (
  metadata: EntityMetadata,
  { name, properties = [name], expression }: EntityIndexMetadata
): EntityUniqueConstraint | undefined => {
  const columns = properties.flatMap(field => metadata.propertyMap.get(field)?.columnName ?? []);
  if (expression !== undefined || columns.length !== properties.length) return undefined;
  return { kind: 'advanced', name, fields: properties, columns };
};

/** 高级唯一索引，含本方言没建的 */
const advancedUniqueIndexesOf = (metadata: EntityMetadata): EntityIndexMetadata[] =>
  [...metadata.indexMap.values()].filter(index => index.unique === true && isAdvancedIndex(metadata, index));

/** 排次序认的约束：{@link uniqueConstraintsOf} 列出的，加上占着什么值算得出来的高级唯一索引 */
const orderedConstraintsOf = (metadata: EntityMetadata): EntityUniqueConstraint[] => [
  ...uniqueConstraintsOf(metadata),
  ...advancedUniqueIndexesOf(metadata).flatMap(index => plainAdvancedConstraintOf(metadata, index) ?? [])
];

/**
 * 占着什么值算不出来的唯一索引：表达式索引，以及引用生成列的索引。
 *
 * @param metadata - 实体元数据
 * @returns 索引的声明，含本方言没建的；没有时为空
 *
 * @remarks
 * 它们不参与排次序。写入时撞上，由适配器拆掉它整批重写，写完重建时才知道是不是真的重复。
 */
export const opaqueUniqueIndexesOf = (metadata: EntityMetadata): EntityIndexMetadata[] =>
  advancedUniqueIndexesOf(metadata).filter(index => !plainAdvancedConstraintOf(metadata, index));

/** 约束的 `where`：只有条件唯一索引有 */
const conditionOf = (metadata: EntityMetadata, constraint: EntityUniqueConstraint): CheckRuleGroup | undefined =>
  constraint.kind === 'conditional' ? metadata.indexMap.get(constraint.name)?.where : undefined;

/**
 * 唯一值换手要看的字段：排次序认的全部约束的列，加上条件唯一索引 `where` 里的列。
 *
 * @param metadata - 实体元数据
 * @returns 字段名，外键是 `${关系名}Id`；没有唯一约束时为空
 */
export const uniqueFieldsOf = (metadata: EntityMetadata): string[] => {
  const constraints = orderedConstraintsOf(metadata);
  const conditions = constraints
    .map(constraint => conditionOf(metadata, constraint))
    .filter(rule => rule !== undefined);
  return [...new Set([...constraints.flatMap(constraint => constraint.fields), ...conditions.flatMap(ruleFieldsOf)])];
};

/** 全部唯一索引的列，含主键的也算：别的实体的复合外键引用的就是它们 */
const referenceableFieldsOf = (metadata: EntityMetadata): string[] =>
  [...metadata.indexMap.values()]
    .filter(({ unique, expression }) => unique === true && expression === undefined)
    .flatMap(({ name, properties = [name] }) => properties)
    .filter(field => getEntityColumnName(metadata, field) !== undefined);

/**
 * 排次序与写完核对要看的字段：唯一约束的列、能被别的实体引用的列、外键的列，以及和它们写在同一条 CHECK 里的列。
 *
 * @param metadata - 实体元数据
 * @returns 字段名，外键是 `${关系名}Id`，不含加密列；都没有时为空
 */
export const uniqueWriteFieldsOf = (metadata: EntityMetadata): string[] => {
  const keys = [
    ...uniqueFieldsOf(metadata),
    ...referenceableFieldsOf(metadata),
    ...(metadata.foreignKeyNames ?? []),
    ...(metadata.foreignKeys ?? []).flatMap(({ properties }) => properties)
  ];
  const fields = new Set([...keys, ...temporaryValueFieldsOf(metadata, keys)]);
  // 加密列落库的是密文，这里没有密钥，读出来也比不了
  return [...fields].filter(field => metadata.propertyMap.get(field)?.encrypted !== true);
};

/** 主键之外、又不在 {@link uniqueConstraintsOf} 清单里的唯一索引：表达式、生成列，以及写明 `method`、`dialects` 的。 */
const hasAdvancedUniqueIndex = (metadata: EntityMetadata): boolean => {
  const listed = new Set(uniqueConstraintsOf(metadata).map(constraint => constraint.name));
  return [...metadata.indexMap.values()].some(index => index.unique === true && !listed.has(index.name));
};

/**
 * 重放时实体的更新是否整组排在插入之前。
 *
 * @param metadata - 实体元数据
 * @returns 声明了区间排他，或有高级唯一索引（表达式、生成列、`method`、`dialects`）时为 `true`
 *
 * @remarks
 * 普通唯一约束不必整组提前：排次序时只把真正让出旧值的那几条提前，其余次序不变。
 */
export const writesUpdatesBeforeInserts = (metadata: EntityMetadata): boolean =>
  metadata.exclusionMap.size > 0 || hasAdvancedUniqueIndex(metadata);

/**
 * 逐字转小写，与 PG 的 `lower()` 一致；SQLite 的 `lower()` 只管 ASCII，分得更细。
 *
 * 不用整串的 `toLowerCase()`：它把词尾的 `Σ` 写成 `ς`、把 `İ` 写成两个码点，会把 PG 眼里相同的值算成不同。
 */
const foldCase = (text: string): string =>
  Array.from(text, char => String.fromCodePoint(char.toLowerCase().codePointAt(0)!)).join('');

/**
 * 一行在索引里占的值。
 *
 * 两个后端对 `normalized` 索引里哪些字算同一个字答案不同，这里不猜，两头都往多排一次序的方向取：
 * 「有没有让出」看 `exact`，只改大小写也算让出；「要的是不是它」看 `folded`，只差大小写也算同一个。
 */
interface OccupiedKey {
  readonly exact: string;
  readonly folded: string;
}

/** 编译好的约束：给一行，算出它在索引里占的值；不占（含 NULL、`where` 不命中）时为 `undefined` */
export interface CompiledConstraint extends LiftedUniqueConstraint {
  readonly keyOf: (row: RowValues) => OccupiedKey | undefined;
}

const compileConstraint = (metadata: EntityMetadata, constraint: EntityUniqueConstraint): CompiledConstraint => {
  const condition = conditionOf(metadata, constraint);
  // normalized 索引的列是 lower(COALESCE(CAST(列 AS TEXT), ''))：NULL 与空串同值，大小写不分（见 OccupiedKey）
  const normalized =
    (constraint.kind === 'index' || constraint.kind === 'conditional') &&
    metadata.indexMap.get(constraint.name)?.normalized === true;
  const partOf = (value: unknown): string | undefined => {
    if (value === null || value === undefined) return normalized ? '' : undefined;
    return comparable(value);
  };
  return {
    metadata,
    constraint,
    keyOf: row => {
      if (condition && matchCheckRuleGroup(metadata, condition, row) !== true) return undefined;
      const parts = constraint.fields.map(field => partOf(row[field]));
      if (parts.includes(undefined)) return undefined;
      const exact = JSON.stringify(parts);
      return { exact, folded: normalized ? foldCase(exact) : exact };
    }
  };
};

/**
 * 一行在一条唯一约束的索引里占的值：两行交回的一样，就不能同时在表里。
 *
 * @param metadata - 实体元数据
 * @param constraint - {@link uniqueConstraintsOf} 列出的约束
 * @param row - 整行，值是 JS 形态（日期是 `Date`）
 * @returns 不占（有一列是 NULL，或条件唯一索引的 `where` 不命中）时为 `undefined`
 *
 * @remarks
 * `normalized` 索引里只差大小写的算同一个：SQLite 只管 ASCII 的大小写，分得更细，这里取会撞上的那一头。
 */
export const uniqueKeyOf = (
  metadata: EntityMetadata,
  constraint: EntityUniqueConstraint,
  row: RowValues
): string | undefined => compileConstraint(metadata, constraint).keyOf(row)?.folded;

/**
 * 一条先后要求：`holder` 得在 `claimant` 之前写。
 *
 * 带 `constraint` 的是唯一值换手，`holder` 占着 `claimant` 要的值；不带的来自外键与区间排他，拆索引也绕不开。
 */
export interface Handover {
  readonly constraint?: CompiledConstraint;
  readonly holder: number;
  readonly claimant: number;
}

/** 同一实体、同一条约束下的全部换手 */
const handoversOf = (
  constraint: CompiledConstraint,
  writes: ReadonlyArray<readonly [index: number, write: UniqueWrite]>
): Handover[] => {
  const slots = writes.map(([index, { before, values }]) => ({
    index,
    held: before && constraint.keyOf(before),
    next: values === null ? undefined : constraint.keyOf({ ...before, ...values })
  }));
  // 写完仍占着原值的不算让出：别人也要这个值就是真的重复，留给数据库报
  const releasing = new Map<string, number[]>();
  for (const { index, held, next } of slots) {
    if (!held || held.exact === next?.exact) continue;
    const holders = releasing.get(held.folded);
    if (holders) holders.push(index);
    else releasing.set(held.folded, [index]);
  }
  return slots.flatMap(({ index, held, next }) => {
    if (!next || next.exact === held?.exact) return [];
    const holders = releasing.get(next.folded) ?? [];
    return holders.filter(holder => holder !== index).map(holder => ({ constraint, holder, claimant: index }));
  });
};

export const collectHandovers = (writes: ReadonlyArray<UniqueWrite | undefined>): Handover[] => {
  const byEntity = new Map<EntityMetadata, Array<readonly [number, UniqueWrite]>>();
  writes.forEach((write, index) => {
    if (!write) return;
    const group = byEntity.get(write.metadata);
    if (group) group.push([index, write]);
    else byEntity.set(write.metadata, [[index, write]]);
  });
  return [...byEntity].flatMap(([metadata, group]) =>
    orderedConstraintsOf(metadata).flatMap(constraint => handoversOf(compileConstraint(metadata, constraint), group))
  );
};

/** 深度优先走到的一条写入，以及经哪条先后要求走到它 */
interface Frame {
  readonly index: number;
  readonly via?: Handover;
  /** 下一条要看的先后要求 */
  next: number;
}

/** 绕成一圈时怎么让步：哪些先后要求已经不用再等，以及再绕出一圈时让哪一条 */
export interface HandoverConcessions {
  isWaived(handover: Handover): boolean;
  /** 让出圈上的一条，交回让的是哪一条；一条也让不了时为 `undefined` */
  breakCycle(cycle: readonly Handover[]): Handover | undefined;
}

/** 走出来的结果：完整的次序，或者绕成一圈、让不了步的几条先后要求 */
export type Walk = { readonly order: number[] } | { readonly cycle: Handover[] };

/**
 * 按原次序逐条排，要等别人先写的，把那一条提到自己前面。
 *
 * 用显式的栈而不是递归：整列序号加一这类接力，链有整批那么长。
 *
 * @param count - 一共几条写入
 * @param handovers - 先后要求
 * @param concessions - 绕成一圈时怎么让步；不给就是不让。让过之后从断开的地方接着走，不从头重来
 */
export const walkInOrder = (count: number, handovers: readonly Handover[], concessions?: HandoverConcessions): Walk => {
  const waits = new Map<number, Handover[]>();
  for (const handover of handovers) {
    const list = waits.get(handover.claimant);
    if (list) list.push(handover);
    else waits.set(handover.claimant, [handover]);
  }
  const placed = new Set<number>();
  /** 正在等别人的写入 → 它在栈里的位置 */
  const waiting = new Map<number, number>();
  const stack: Frame[] = [];
  const order: number[] = [];

  const open = (index: number, via?: Handover): void => {
    waiting.set(index, stack.length);
    stack.push({ index, via, next: 0 });
  };
  /** 栈里从 `depth` 往上绕回了它自己：让出一条，把因为那一条才走到的几格退掉 */
  const concede = (cycle: readonly Handover[], depth: number, broken: Handover): void => {
    for (const { index } of stack.splice(depth + 1 + cycle.indexOf(broken))) waiting.delete(index);
  };
  /** 把栈里的写入连同它们要等的都排好；绕成一圈又让不了步时交回那一圈 */
  const settle = (): Handover[] | undefined => {
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const handover = waits.get(top.index)?.[top.next++];
      if (handover === undefined) {
        placed.add(top.index);
        order.push(top.index);
        waiting.delete(top.index);
        stack.pop();
        continue;
      }
      if (placed.has(handover.holder) || concessions?.isWaived(handover)) continue;
      const depth = waiting.get(handover.holder);
      if (depth === undefined) {
        open(handover.holder, handover);
        continue;
      }
      const cycle = [...stack.slice(depth + 1).map(frame => frame.via!), handover];
      const broken = concessions?.breakCycle(cycle);
      if (!broken) return cycle;
      concede(cycle, depth, broken);
    }
    return undefined;
  };

  for (let index = 0; index < count; index++) {
    if (placed.has(index)) continue;
    open(index);
    const cycle = settle();
    if (cycle) return { cycle };
  }
  return { order };
};

/** 引用这条约束的外键；有的话两个后端都不让拆它的索引 */
export const foreignKeyOn = (
  { metadata, constraint }: LiftedUniqueConstraint,
  schema: readonly EntityMetadata[]
): string | undefined => {
  const fields = new Set(constraint.fields);
  for (const owner of schema) {
    const foreignKey = (owner.foreignKeys ?? []).find(
      ({ mappedEntity, mappedNamespace, mappedProperties }) =>
        mappedEntity === metadata.name &&
        mappedNamespace === metadata.namespace &&
        mappedProperties.length === fields.size &&
        mappedProperties.every(field => fields.has(field))
    );
    if (foreignKey) return `${owner.namespace}.${owner.name} 的外键 ${foreignKey.name}`;
  }
  return undefined;
};

/** 一圈里的改挂，说给使用者听；没有时为空 */
export const describeDepartures = (
  cycle: readonly Handover[],
  writes: ReadonlyArray<UniqueWrite | undefined>
): string => {
  const departures = cycle.flatMap(({ constraint, holder, claimant }) => {
    const parent = writes[claimant];
    return constraint === undefined && parent?.values === null ? [`${writes[holder]?.id} 从 ${parent.id}`] : [];
  });
  return departures.length === 0 ? '' : `（其中要先挪走才能删旧上级的：${departures.join('、')} 下面）`;
};
