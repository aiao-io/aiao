/**
 * @fileoverview 一批写入的执行次序：唯一值换手，以及改挂与删除的先后。
 *
 * 切分支、撤销重做、合并、导入、恢复与拉取交给适配器的是**折叠后的净变更**：每行只剩最后的样子，当初按什么先后改成
 * 这样已经看不出来；`saveMany()` 交来的一批也不带先后。两个后端的唯一索引都逐行即时检查，次序不对就会撞上：
 *
 * - 「改名，再新建一条同名的」：先插新行，旧行还没让出名字；
 * - 「C 让出、B 接手、A 再接手」：从 A 开始改，B 还占着；
 * - 互换：无论什么次序都要经过重复的中间态。
 *
 * 办法是**先让出、后接手**：一条写入要的唯一值正被同批另一条写入占着，后者就排到它前面；没有换手的写入次序不变。
 * 占着对方要的值、绕成一圈的，排不出次序，要在写入期间暂时拆掉圈上的一条唯一索引，写完按原定义重建——重建时数据库
 * 会重新校验整张表，真重复照样报出来。被外键引用着的索引拆不得，改为先让圈上的一行占一个临时值（见 `temporary-value.ts`）。
 *
 * 「谁占着什么」看的是**写入前库里的值**，不看变更自带的前像：拉取交来的变更没有前像，合并的前像属于源分支。
 *
 * 删除通常最先执行，它们让出的值谁都能接手。例外是下面有子行要挪走的那几行：子行先离开，它们再删（见
 * `reparent-write-order.ts`）。父行改了被引用的值、数据库会顺手改子行的，子行最后写（见 `referenced-update-order.ts`）。
 * 几种先后关系会互相等——节点挪出旧上级、又接手它的名字——所以排在同一张图里。
 */

import { AiaoRxUniqueHandoverError } from '../AiaoRxError.js';
import { isAdvancedIndex } from '../entity/advanced-index.js';
import type { CheckRuleGroup } from '../entity/check-constraint.js';
import { matchCheckRuleGroup } from '../entity/check-rule-match.js';
import { getEntityColumnName } from '../entity/entity-field.utils.js';
import type { AiaoRxEntityId } from '../entity/entity.interface.js';
import type { EntityIndexMetadata, EntityMetadata } from '../entity/metadata.interface.js';
import { comparable, groupByEntity, readRowsById, type CurrentRowsReader, type RowValues } from './current-rows.js';
import { collectFollowers, followingFieldsOf } from './referenced-update-order.js';
import { collectDepartures, parentFieldsOf, restrictingChildrenFirst } from './reparent-write-order.js';
import { ruleFieldsOf, temporaryValueFieldsOf, temporaryValuesOf } from './temporary-value.js';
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

/** 只写一行的几列，不属于任何一条变更：腾出旧值，或补回被数据库顺手改掉的列。 */
export interface UniqueWriteRowPatch {
  /** 写入的实体 */
  readonly metadata: EntityMetadata;
  /** 写入的行，库里一定有 */
  readonly id: AiaoRxEntityId;
  /** 写下去的字段，JS 形态 */
  readonly values: RowValues;
  /** 写的是临时值时，腾出的是哪条唯一约束；补回列时不给 */
  readonly vacates?: string;
}

/** 排出来的次序。 */
export interface UniqueWritePlan<T> {
  /** 依次执行的写入；没有先后要求的保持原来的相对次序 */
  readonly order: readonly T[];
  /** 排不开、要在写入期间拆掉索引的约束；通常为空 */
  readonly lifted: readonly LiftedUniqueConstraint[];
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
 * 排次序要看的字段：唯一约束相关的列、能被别的实体引用的列，加上删改父行会连累这一行的外键列。
 *
 * @param metadata - 实体元数据
 * @returns 字段名，外键是 `${关系名}Id`；都没有时为空
 */
export const uniqueWriteFieldsOf = (metadata: EntityMetadata): string[] => [
  ...new Set([
    ...uniqueFieldsOf(metadata),
    ...referenceableFieldsOf(metadata),
    ...parentFieldsOf(metadata),
    ...followingFieldsOf(metadata)
  ])
];

/** 主键之外、又不参与排次序的唯一索引：表达式、生成列这类，算不出一行的索引值。 */
const hasOpaqueUniqueIndex = (metadata: EntityMetadata): boolean => {
  const listed = new Set(orderedConstraintsOf(metadata).map(constraint => constraint.name));
  return [...metadata.indexMap.values()].some(index => index.unique === true && !listed.has(index.name));
};

/**
 * 重放时实体的更新是否整组排在插入之前。
 *
 * @param metadata - 实体元数据
 * @returns 声明了区间排他，或有算不出索引值的唯一索引（表达式、生成列）时为 `true`
 *
 * @remarks
 * 普通唯一约束不必整组提前：{@link planUniqueWrites} 只把真正让出旧值的那几条提前，其余次序不变。
 */
export const writesUpdatesBeforeInserts = (metadata: EntityMetadata): boolean =>
  metadata.exclusionMap.size > 0 || hasOpaqueUniqueIndex(metadata);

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
interface CompiledConstraint extends LiftedUniqueConstraint {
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
 * 一条先后要求：`holder` 得在 `claimant` 之前写。
 *
 * 带 `constraint` 的是唯一值换手，`holder` 占着 `claimant` 要的值；不带的来自外键与区间排他，拆索引也绕不开。
 */
interface Handover {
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

const collectHandovers = (writes: ReadonlyArray<UniqueWrite | undefined>): Handover[] => {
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

/** 绕成一圈的先后要求怎么让步：哪些已经不用再等，以及再绕出一圈时让哪一步 */
interface Concessions {
  isWaived(handover: Handover): boolean;
  breakCycle(cycle: readonly Handover[]): void;
}

/**
 * 按原次序逐条排，要等别人先写的，把那一条提到自己前面；绕成一圈时让一步，再从走到的这一条重来。
 *
 * 用显式的栈而不是递归：整列序号加一这类接力，链有整批那么长。
 */
const walkInOrder = (count: number, handovers: readonly Handover[], concessions: Concessions): number[] => {
  const waits = new Map<number, Handover[]>();
  for (const handover of handovers) {
    const list = waits.get(handover.claimant);
    if (list) list.push(handover);
    else waits.set(handover.claimant, [handover]);
  }
  const placed = new Set<number>();
  const order: number[] = [];

  /** 把一条写入连同它要等的都排好；绕成一圈时交回那一圈，已经排好的仍算数 */
  const place = (start: number): Handover[] | undefined => {
    const stack: Frame[] = [];
    /** 正在等别人的写入 → 它在栈里的位置 */
    const waiting = new Map<number, number>();
    const open = (index: number, via?: Handover): void => {
      waiting.set(index, stack.length);
      stack.push({ index, via, next: 0 });
    };
    open(start);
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
      if (placed.has(handover.holder) || concessions.isWaived(handover)) continue;
      const depth = waiting.get(handover.holder);
      if (depth !== undefined) return [...stack.slice(depth + 1).map(frame => frame.via!), handover];
      open(handover.holder, handover);
    }
    return undefined;
  };

  for (let index = 0; index < count; index++) {
    let cycle = placed.has(index) ? undefined : place(index);
    while (cycle) {
      concessions.breakCycle(cycle);
      cycle = place(index);
    }
  }
  return order;
};

/** 引用这条约束的外键；有的话两个后端都不让拆它的索引 */
const foreignKeyOn = (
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
const describeDepartures = (cycle: readonly Handover[], writes: ReadonlyArray<UniqueWrite | undefined>): string => {
  const departures = cycle.flatMap(({ constraint, holder, claimant }) => {
    const parent = writes[claimant];
    return constraint === undefined && parent?.values === null ? [`${writes[holder]?.id} 从 ${parent.id}`] : [];
  });
  return departures.length === 0 ? '' : `（其中要先挪走才能删旧上级的：${departures.join('、')} 下面）`;
};

/** 一圈换手怎么让步：能拆索引就拆，拆不得就让圈上的一行先占临时值 */
class HandoverConcessions implements Concessions {
  /** 每条约束上，已经先占了临时值的行 */
  readonly #vacatedHolders = new Map<CompiledConstraint, Set<number>>();
  readonly #ignored = new Set<Handover>();
  readonly #writes: ReadonlyArray<UniqueWrite | undefined>;
  readonly #schema: () => readonly EntityMetadata[];

  /** 要在写入期间拆掉索引的约束 */
  readonly lifted = new Set<CompiledConstraint>();
  /** 要在全部写入之前写下的临时值 */
  readonly vacated: UniqueWriteRowPatch[] = [];
  /** 占了临时值、自己那条写入又不写那一列的行：写它之前先写成的值 */
  readonly resumed = new Map<number, UniqueWriteRowPatch>();

  constructor(writes: ReadonlyArray<UniqueWrite | undefined>, schema: () => readonly EntityMetadata[]) {
    this.#writes = writes;
    this.#schema = schema;
  }

  isWaived(handover: Handover): boolean {
    const { constraint, holder } = handover;
    if (constraint === undefined) return this.#ignored.has(handover);
    return this.lifted.has(constraint) || this.#vacatedHolders.get(constraint)?.has(holder) === true;
  }

  breakCycle(cycle: readonly Handover[]): void {
    const constraints = cycle.flatMap(({ constraint }) => constraint ?? []);
    if (constraints.length === 0) {
      // 没有唯一值可让的圈，只会是几行互相引用、又都要删：谁先谁后都一样，去掉一条要求，由数据库判断删不删得掉
      this.#ignored.add(cycle[0]);
      return;
    }
    const schema = this.#schema();
    const free = constraints.find(constraint => foreignKeyOn(constraint, schema) === undefined);
    if (free) this.lifted.add(free);
    else if (!cycle.some(handover => this.#vacate(handover))) throw this.#unresolvable(cycle, constraints[0], schema);
  }

  /** 让占着值的一行先占临时值；给不出合法的临时值时为 `false` */
  #vacate({ constraint, holder }: Handover): boolean {
    const write = this.#writes[holder];
    if (!constraint || !write?.before) return false;
    const { metadata, id, before, values: written } = write;
    const { name, fields } = constraint.constraint;
    // 先试这条写入本来就要写的列：它自己会把临时值盖掉
    const isWritten = (field: string): boolean => written?.[field] !== undefined;
    const ordered = [...fields.filter(isWritten), ...fields.filter(field => !isWritten(field))];
    const values = temporaryValuesOf(metadata, before, ordered);
    if (!values) return false;
    this.vacated.push({ metadata, id, values, vacates: name });
    if (written && !Object.keys(values).every(isWritten)) this.#resume(holder, write, fields);
    const holders = this.#vacatedHolders.get(constraint);
    if (holders) holders.add(holder);
    else this.#vacatedHolders.set(constraint, new Set([holder]));
    return true;
  }

  /** 几列一次写成最终的值：只把临时值改回去，又会占着刚让出来的旧值 */
  #resume(holder: number, { metadata, id, before, values }: UniqueWrite, fields: readonly string[]): void {
    const final = { ...before, ...values };
    const resumed = this.resumed.get(holder)?.values;
    const patched = { ...resumed, ...Object.fromEntries(fields.map(field => [field, final[field]])) };
    this.resumed.set(holder, { metadata, id, values: patched });
  }

  #unresolvable(
    cycle: readonly Handover[],
    pinned: CompiledConstraint,
    schema: readonly EntityMetadata[]
  ): AiaoRxUniqueHandoverError {
    const { namespace, name } = pinned.metadata;
    // 圈里可能夹着没有唯一约束的实体的删除，它没有对应的写入
    const rows = cycle
      .flatMap(({ claimant }) => this.#writes[claimant] ?? [])
      .filter(({ metadata }) => metadata === pinned.metadata);
    return new AiaoRxUniqueHandoverError(
      namespace,
      name,
      pinned.constraint.name,
      rows.map(({ id }) => id),
      `它们互相占着对方要的值${describeDepartures(cycle, this.#writes)}，而${foreignKeyOn(pinned, schema)} 引用着这条索引，` +
        '不能暂时拆开，这几列又给不出合法的临时值'
    );
  }
}

/** {@link planUniqueWrites} 的结果：次序之外，还有要先写下的临时值。 */
export interface HandoverPlan<T> extends UniqueWritePlan<T> {
  /** 全部写入之前先写下的临时值；通常为空 */
  readonly vacated: readonly UniqueWriteRowPatch[];
  /** 某一条写入之前先补写的列：它占过临时值，自己又不写那一列；通常为空 */
  readonly resumed: ReadonlyMap<T, UniqueWriteRowPatch>;
}

/**
 * 给一批写入排次序：唯一值先让出、后接手。
 *
 * @param items - 按原次序排列的写入
 * @param writeOf - 取一条写入前后的值；与唯一约束无关的写入交回 `undefined`，它留在原来的相对位置
 * @param schema - 全部实体的元数据，只在有换手绕成一圈时才取：被外键引用的索引拆不得，要避开
 * @param required - 唯一值以外的先后要求，按 `items` 的下标
 * @returns 排好的次序，以及排不开时要在写入期间拆掉索引的约束、要先写下的临时值
 * @throws {@link AiaoRxUniqueHandoverError} 绕成一圈的约束都被外键引用着，圈上又没有一行给得出合法的临时值时
 *
 * @remarks
 * 不认 {@link opaqueUniqueIndexesOf} 列出的索引：算不出一行占着什么值，不参与排序。
 */
export const planUniqueWrites = <T>(
  items: readonly T[],
  writeOf: (item: T) => UniqueWrite | undefined,
  schema: () => readonly EntityMetadata[],
  required: readonly Handover[] = []
): HandoverPlan<T> => {
  const writes = items.map(writeOf);
  const concessions = new HandoverConcessions(writes, schema);
  const order = walkInOrder(items.length, [...required, ...collectHandovers(writes)], concessions);
  return {
    order: order.map(index => items[index]),
    lifted: Array.from(concessions.lifted, ({ metadata, constraint }) => ({ metadata, constraint })),
    vacated: concessions.vacated,
    resumed: new Map(Array.from(concessions.resumed, ([index, patch]) => [items[index], patch]))
  };
};

/** 重放里的一步插入或更新；读回结果之类不写行的步骤不给 `row`，它留在原来的相对位置。 */
export interface UniqueWriteStep {
  /** 写入的实体 */
  readonly metadata: EntityMetadata;
  /** 写的是哪一行，以及写下去的、排次序要看的字段（{@link uniqueWriteFieldsOf}，JS 形态） */
  readonly row?: { readonly id: AiaoRxEntityId; readonly values: RowValues };
}

/** 重放里的一组删除：同一个实体的若干行。 */
export interface UniqueWriteRemoval {
  /** 删除的实体 */
  readonly metadata: EntityMetadata;
  /** 要删的行 */
  readonly ids: ReadonlySet<AiaoRxEntityId>;
}

/** 排好的一步：执行一条写入，删掉某一组里的几行，或者补写一行的几列。 */
export type OrderedWrite<R, T> =
  | { readonly write: T }
  | { readonly removal: R; readonly ids: readonly AiaoRxEntityId[] }
  | { readonly patch: UniqueWriteRowPatch };

/** 排次序时的一格：一条写入，或者要等子行先离开的一行删除 */
type Slot<R, T> = { readonly write: T } | { readonly removal: R; readonly id: AiaoRxEntityId };

/** 每一格在唯一约束眼里的样子；占着什么值从库里读 */
const readUniqueWrites = async <R extends UniqueWriteRemoval, T extends UniqueWriteStep>(
  slots: readonly Slot<R, T>[],
  read: CurrentRowsReader
): Promise<Map<Slot<R, T>, UniqueWrite>> => {
  type SlotRow = Pick<UniqueWrite, 'metadata' | 'id' | 'values'> & { readonly slot: Slot<R, T> };
  const rows = slots.flatMap((slot): SlotRow[] => {
    if ('removal' in slot) return [{ slot, metadata: slot.removal.metadata, id: slot.id, values: null }];
    const { metadata, row } = slot.write;
    return row ? [{ slot, metadata, ...row }] : [];
  });
  const writes = new Map<Slot<R, T>, UniqueWrite>();
  for (const [metadata, group] of groupByEntity(rows)) {
    const unique = uniqueFieldsOf(metadata);
    if (unique.length === 0 || group.length < 2) continue;
    const fields = [...new Set([...unique, ...temporaryValueFieldsOf(metadata, unique)])];
    const current = await readRowsById(
      read,
      metadata,
      group.map(({ id }) => id),
      fields
    );
    for (const { slot, id, values } of group) {
      writes.set(slot, { metadata, id, values, before: current.get(String(id)) });
    }
  }
  return writes;
};

/**
 * 有区间排他、或有算不出索引值的唯一索引的实体，提前一条写入，就把同实体里排在它前面的一起提前。
 *
 * 这类实体原有的次序（收窄的更新在前）本身就是要求，又没法逐条算出谁让出了什么。
 */
const keepOrderBefore = <T extends UniqueWriteStep>(
  steps: readonly T[],
  moved: ReadonlySet<number>
): Array<readonly [holder: number, claimant: number]> => {
  const indexed = steps.flatMap((step, index) => (step.row ? [{ metadata: step.metadata, index }] : []));
  return [...groupByEntity(indexed)].flatMap(([metadata, group]) => {
    if (!writesUpdatesBeforeInserts(metadata)) return [];
    const last = group.findLastIndex(({ index }) => moved.has(index));
    return group.slice(0, last + 1).flatMap(({ index }, position) => {
      return position === 0 ? [] : [[group[position - 1].index, index] as const];
    });
  });
};

/** 排在一起的同一组删除并回一步，仍是一条语句 */
const joinRemovals = <R, T>(
  slots: ReadonlyArray<Slot<R, T> | { readonly patch: UniqueWriteRowPatch }>
): OrderedWrite<R, T>[] => {
  const order: OrderedWrite<R, T>[] = [];
  let joined: { readonly removal: R; readonly ids: AiaoRxEntityId[] } | undefined;
  for (const slot of slots) {
    if (!('removal' in slot)) {
      joined = undefined;
      order.push(slot);
      continue;
    }
    if (joined?.removal !== slot.removal) {
      joined = { removal: slot.removal, ids: [] };
      order.push(joined);
    }
    joined.ids.push(slot.id);
  }
  return order;
};

/**
 * 给一次重放排次序：唯一值先让出、后接手，子行先离开、父行再删，父行改完值、子行再写。占着什么值、挂在谁下面都从库里读。
 *
 * @param removals - 按原次序排列的删除
 * @param steps - 按原次序排列的插入与更新
 * @param read - 读库里现在的值；调用时这一批还一行没动
 * @param schema - 全部实体的元数据，只在既有删除又有写入、或换手绕成一圈时才取
 * @returns 排好的次序，以及要在写入期间拆掉索引的约束
 * @throws {@link AiaoRxUniqueHandoverError} 换手绕成一圈、索引拆不得、又给不出合法的临时值时
 *
 * @remarks
 * 删除照旧最先执行；只有下面有子行要在这一批里挪走的，才推迟到它们离开之后。几个实体都要删时，`RESTRICT` 引用着别人的先删。
 * 没有唯一约束的实体、只写一行的实体都不为换手读库；没有子行可能离开要删的父行时，也不为改挂读库；
 * 没有声明带 `onUpdate` 动作的复合外键时，不为父行改值读库。
 */
export const orderUniqueWrites = async <R extends UniqueWriteRemoval, T extends UniqueWriteStep>(
  removals: readonly R[],
  steps: readonly T[],
  read: CurrentRowsReader,
  schema: () => readonly EntityMetadata[]
): Promise<UniqueWritePlan<OrderedWrite<R, T>>> => {
  const removed = restrictingChildrenFirst(removals).flatMap(removal =>
    Array.from(removal.ids, id => ({ removal, id }))
  );
  const written = steps.map(({ metadata, row }) => row && { metadata, ...row });
  const { leaves, blocks } = await collectDepartures(
    removed.map(({ removal, id }) => ({ metadata: removal.metadata, id })),
    written,
    read,
    schema
  );
  const { waits, detached, restored } = await collectFollowers(written, read);
  const held = [...new Set(leaves.map(([, index]) => index))].sort((left, right) => left - right);
  const heldSlot = new Map(held.map((index, slot) => [index, slot]));
  const isHeld = (_: unknown, index: number): boolean => heldSlot.has(index);

  const slots: Slot<R, T>[] = [...removed.filter(isHeld), ...steps.map(write => ({ write }))];
  const writes = await readUniqueWrites(slots, read);
  const moved = new Set([...leaves.map(([write]) => write), ...waits.map(([parent]) => parent)]);
  const required = [
    ...leaves.map(([write, index]) => ({ holder: held.length + write, claimant: heldSlot.get(index)! })),
    ...blocks.map(([child, parent]) => ({ holder: heldSlot.get(child)!, claimant: heldSlot.get(parent)! })),
    ...[...waits, ...keepOrderBefore(steps, moved)].map(([holder, claimant]) => ({
      holder: held.length + holder,
      claimant: held.length + claimant
    }))
  ];
  const { order, lifted, vacated, resumed } = planUniqueWrites(slots, slot => writes.get(slot), schema, required);
  const patchOf = (index: number, values: RowValues): { readonly patch: UniqueWriteRowPatch } => {
    const { metadata, row } = steps[index];
    return { patch: { metadata, id: row!.id, values } };
  };
  const patchesBefore = new Map(Array.from(resumed, ([slot, patch]) => [slot, [{ patch }]]));
  for (const [index, values] of restored) {
    const slot = slots[held.length + index];
    patchesBefore.set(slot, [patchOf(index, values), ...(patchesBefore.get(slot) ?? [])]);
  }
  return {
    order: joinRemovals([
      ...removed.filter((_, index) => !heldSlot.has(index)),
      ...Array.from(detached, ([index, values]) => patchOf(index, values)),
      ...vacated.map(patch => ({ patch })),
      ...order.flatMap(slot => [...(patchesBefore.get(slot) ?? []), slot])
    ]),
    lifted
  };
};
