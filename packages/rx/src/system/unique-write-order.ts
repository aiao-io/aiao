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
 * 会重新校验整张表，真重复照样报出来。
 *
 * 「谁占着什么」看的是**写入前库里的值**，不看变更自带的前像：拉取交来的变更没有前像，合并的前像属于源分支。
 *
 * 删除通常最先执行，它们让出的值谁都能接手。例外是下面有子行要挪走的那几行：子行先离开，它们再删（见
 * `reparent-write-order.ts`）。两种先后关系会互相等——节点挪出旧上级、又接手它的名字——所以排在同一张图里。
 */

import { AiaoRxUniqueHandoverError } from '../AiaoRxError.js';
import type { CheckRule, CheckRuleGroup } from '../entity/check-constraint.js';
import { matchCheckRuleGroup } from '../entity/check-rule-match.js';
import type { AiaoRxEntityId } from '../entity/entity.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import { comparable, groupByEntity, readRowsById, type CurrentRowsReader, type RowValues } from './current-rows.js';
import { collectDepartures, parentFieldsOf, restrictingChildrenFirst } from './reparent-write-order.js';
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

/** 排出来的次序。 */
export interface UniqueWritePlan<T> {
  /** 依次执行的写入；没有先后要求的保持原来的相对次序 */
  readonly order: readonly T[];
  /** 排不开、要在写入期间拆掉索引的约束；通常为空 */
  readonly lifted: readonly LiftedUniqueConstraint[];
}

const ruleFieldsOf = (node: CheckRule | CheckRuleGroup): string[] => {
  if ('rules' in node) return node.rules.flatMap(ruleFieldsOf);
  return node.ref === undefined ? [node.field] : [node.field, node.ref];
};

/** 约束的 `where`：只有条件唯一索引有 */
const conditionOf = (metadata: EntityMetadata, constraint: EntityUniqueConstraint): CheckRuleGroup | undefined =>
  constraint.kind === 'conditional' ? metadata.indexMap.get(constraint.name)?.where : undefined;

/**
 * 唯一值换手要看的字段：全部唯一约束的列，加上条件唯一索引 `where` 里的列。
 *
 * @param metadata - 实体元数据
 * @returns 字段名，外键是 `${关系名}Id`；没有唯一约束时为空
 */
export const uniqueFieldsOf = (metadata: EntityMetadata): string[] => {
  const constraints = uniqueConstraintsOf(metadata);
  const conditions = constraints
    .map(constraint => conditionOf(metadata, constraint))
    .filter(rule => rule !== undefined);
  return [...new Set([...constraints.flatMap(constraint => constraint.fields), ...conditions.flatMap(ruleFieldsOf)])];
};

/**
 * 排次序要看的字段：唯一约束相关的列，加上删父行会连累这一行的外键列。
 *
 * @param metadata - 实体元数据
 * @returns 字段名，外键是 `${关系名}Id`；两样都没有时为空
 */
export const uniqueWriteFieldsOf = (metadata: EntityMetadata): string[] => [
  ...new Set([...uniqueFieldsOf(metadata), ...parentFieldsOf(metadata)])
];

/** 主键之外、又不在 {@link uniqueConstraintsOf} 清单里的唯一索引：表达式、生成列这类，算不出一行的索引值。 */
const hasOpaqueUniqueIndex = (metadata: EntityMetadata): boolean => {
  const listed = new Set(uniqueConstraintsOf(metadata).map(constraint => constraint.name));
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
    uniqueConstraintsOf(metadata).flatMap(constraint => handoversOf(compileConstraint(metadata, constraint), group))
  );
};

/** 深度优先走到的一条写入，以及经哪条先后要求走到它 */
interface Frame {
  readonly index: number;
  readonly via?: Handover;
  /** 下一条要看的先后要求 */
  next: number;
}

/** 走出来的结果：完整的次序，或者绕成一圈的几条先后要求 */
type Walk = { readonly order: number[] } | { readonly cycle: Handover[] };

/**
 * 按原次序逐条排，要等别人先写的，把那一条提到自己前面。
 *
 * 用显式的栈而不是递归：整列序号加一这类接力，链有整批那么长。
 */
const walkInOrder = (count: number, handovers: readonly Handover[]): Walk => {
  const waits = new Map<number, Handover[]>();
  for (const handover of handovers) {
    const list = waits.get(handover.claimant);
    if (list) list.push(handover);
    else waits.set(handover.claimant, [handover]);
  }
  const placed = new Set<number>();
  /** 正在等别人的写入 → 它在栈里的位置 */
  const waiting = new Map<number, number>();
  const order: number[] = [];

  /** 把一条写入连同它要等的都排好；绕成一圈时交回那一圈 */
  const place = (start: number): Handover[] | undefined => {
    const stack: Frame[] = [];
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
      if (placed.has(handover.holder)) continue;
      const depth = waiting.get(handover.holder);
      if (depth !== undefined) return [...stack.slice(depth + 1).map(frame => frame.via!), handover];
      open(handover.holder, handover);
    }
    return undefined;
  };

  for (let index = 0; index < count; index++) {
    const cycle = placed.has(index) ? undefined : place(index);
    if (cycle) return { cycle };
  }
  return { order };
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

/** 从一圈换手里挑一条能拆的约束；圈里没有唯一值换手时为 `undefined` */
const constraintToLift = (
  cycle: readonly Handover[],
  writes: ReadonlyArray<UniqueWrite | undefined>,
  schema: readonly EntityMetadata[]
): CompiledConstraint | undefined => {
  const constraints = cycle.flatMap(({ constraint }) => constraint ?? []);
  const free = constraints.find(constraint => foreignKeyOn(constraint, schema) === undefined);
  if (free || constraints.length === 0) return free;
  const [pinned] = constraints;
  const { namespace, name } = pinned.metadata;
  // 圈里可能夹着没有唯一约束的实体的删除，它没有对应的写入
  const rows = cycle
    .flatMap(({ claimant }) => writes[claimant] ?? [])
    .filter(({ metadata }) => metadata === pinned.metadata);
  throw new AiaoRxUniqueHandoverError(
    namespace,
    name,
    pinned.constraint.name,
    rows.map(({ id }) => id),
    `它们互相占着对方要的值${describeDepartures(cycle, writes)}，而${foreignKeyOn(pinned, schema)} 引用着这条索引，不能暂时拆开`
  );
};

/**
 * 给一批写入排次序：唯一值先让出、后接手。
 *
 * @param items - 按原次序排列的写入
 * @param writeOf - 取一条写入前后的值；与唯一约束无关的写入交回 `undefined`，它留在原来的相对位置
 * @param schema - 全部实体的元数据，只在有换手绕成一圈时才取：被外键引用的索引拆不得，要避开
 * @param required - 唯一值以外的先后要求，按 `items` 的下标
 * @returns 排好的次序，以及排不开时要在写入期间拆掉索引的约束
 * @throws {@link AiaoRxUniqueHandoverError} 绕成一圈的约束都被外键引用着、一条也拆不了时
 *
 * @remarks
 * 只认 {@link uniqueConstraintsOf} 列出的约束；表达式索引这类算不出一行占着什么值，不参与排序。
 */
export const planUniqueWrites = <T>(
  items: readonly T[],
  writeOf: (item: T) => UniqueWrite | undefined,
  schema: () => readonly EntityMetadata[],
  required: readonly Handover[] = []
): UniqueWritePlan<T> => {
  const writes = items.map(writeOf);
  let handovers = [...required, ...collectHandovers(writes)];
  const lifted = new Set<CompiledConstraint>();
  let walk = walkInOrder(items.length, handovers);
  while ('cycle' in walk) {
    const [first] = walk.cycle;
    const lift = constraintToLift(walk.cycle, writes, schema());
    if (lift) lifted.add(lift);
    // 没有唯一值可拆的圈，只会是几行互相引用、又都要删：谁先谁后都一样，去掉一条要求，由数据库判断删不删得掉
    handovers = handovers.filter(handover => (lift ? handover.constraint !== lift : handover !== first));
    walk = walkInOrder(items.length, handovers);
  }
  return {
    order: walk.order.map(index => items[index]),
    lifted: [...lifted].map(({ metadata, constraint }) => ({ metadata, constraint }))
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

/** 排好的一步：执行一条写入，或者删掉某一组里的几行。 */
export type OrderedWrite<R, T> =
  { readonly write: T } | { readonly removal: R; readonly ids: readonly AiaoRxEntityId[] };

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
    const fields = uniqueFieldsOf(metadata);
    if (fields.length === 0 || group.length < 2) continue;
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
const keepOrderBefore = <T extends UniqueWriteStep>(steps: readonly T[], moved: ReadonlySet<number>): Handover[] => {
  const indexed = steps.flatMap((step, index) => (step.row ? [{ metadata: step.metadata, index }] : []));
  return [...groupByEntity(indexed)].flatMap(([metadata, group]) => {
    if (!writesUpdatesBeforeInserts(metadata)) return [];
    const last = group.findLastIndex(({ index }) => moved.has(index));
    return group.slice(0, last + 1).flatMap(({ index }, position) => {
      return position === 0 ? [] : [{ holder: group[position - 1].index, claimant: index }];
    });
  });
};

/** 排在一起的同一组删除并回一步，仍是一条语句 */
const joinRemovals = <R, T>(slots: readonly Slot<R, T>[]): OrderedWrite<R, T>[] => {
  const order: OrderedWrite<R, T>[] = [];
  let joined: { readonly removal: R; readonly ids: AiaoRxEntityId[] } | undefined;
  for (const slot of slots) {
    if ('write' in slot) {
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
 * 给一次重放排次序：唯一值先让出、后接手，子行先离开、父行再删。占着什么值、挂在谁下面都从库里读。
 *
 * @param removals - 按原次序排列的删除
 * @param steps - 按原次序排列的插入与更新
 * @param read - 读库里现在的值；调用时这一批还一行没动
 * @param schema - 全部实体的元数据，只在既有删除又有写入、或换手绕成一圈时才取
 * @returns 排好的次序，以及要在写入期间拆掉索引的约束
 * @throws {@link AiaoRxUniqueHandoverError} 换手绕成一圈、又一条约束也拆不了时
 *
 * @remarks
 * 删除照旧最先执行；只有下面有子行要在这一批里挪走的，才推迟到它们离开之后。几个实体都要删时，`RESTRICT` 引用着别人的先删。
 * 没有唯一约束的实体、只写一行的实体都不为换手读库；没有子行可能离开要删的父行时，也不为改挂读库。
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
  const { leaves, blocks } = await collectDepartures(
    removed.map(({ removal, id }) => ({ metadata: removal.metadata, id })),
    steps.map(({ metadata, row }) => row && { metadata, ...row }),
    read,
    schema
  );
  const held = [...new Set(leaves.map(([, index]) => index))].sort((left, right) => left - right);
  const heldSlot = new Map(held.map((index, slot) => [index, slot]));
  const isHeld = (_: unknown, index: number): boolean => heldSlot.has(index);

  const slots: Slot<R, T>[] = [...removed.filter(isHeld), ...steps.map(write => ({ write }))];
  const writes = await readUniqueWrites(slots, read);
  const required = [
    ...leaves.map(([write, index]) => ({ holder: held.length + write, claimant: heldSlot.get(index)! })),
    ...blocks.map(([child, parent]) => ({ holder: heldSlot.get(child)!, claimant: heldSlot.get(parent)! })),
    ...keepOrderBefore(steps, new Set(leaves.map(([write]) => write))).map(({ holder, claimant }) => ({
      holder: held.length + holder,
      claimant: held.length + claimant
    }))
  ];
  const { order, lifted } = planUniqueWrites(slots, slot => writes.get(slot), schema, required);
  return { order: joinRemovals([...removed.filter((_, index) => !heldSlot.has(index)), ...order]), lifted };
};
