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
 * 会重新校验整张表，真重复照样报出来。圈上的索引都被外键引用着、一条也拆不得的，才经临时值写（见 `temporary-handover.ts`）。
 *
 * 次序只管谁占着什么，不管数据库的级联；下级可能被带歪的，写完要核对（见 `verified-write-order.ts`）。
 *
 * 「谁占着什么」看的是**写入前库里的值**，不看变更自带的前像：拉取交来的变更没有前像，合并的前像属于源分支。
 *
 * 删除通常最先执行，它们让出的值谁都能接手。例外是下面有子行要挪走的那几行：子行先离开，它们再删（见
 * `reparent-write-order.ts`）。两种先后关系会互相等——节点挪出旧上级、又接手它的名字——所以排在同一张图里。
 */

import { AiaoRxUniqueHandoverError } from '../AiaoRxError.js';
import type { AiaoRxEntityId } from '../entity/entity.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import { groupByEntity, readRowsById, type CurrentRowsReader } from './current-rows.js';
import { collectDepartures, restrictingChildrenFirst } from './reparent-write-order.js';
import {
  writeTemporaryHandover,
  type OrderedWrite,
  type TemporaryHandover,
  type UniqueWriteStep,
  type UniqueWriteTarget
} from './temporary-handover.js';
import {
  collectHandovers,
  describeDepartures,
  foreignKeyOn,
  uniqueFieldsOf,
  walkInOrder,
  writesUpdatesBeforeInserts,
  type CompiledConstraint,
  type Handover,
  type LiftedUniqueConstraint,
  type UniqueWrite
} from './unique-handover.js';
import { uniqueConstraintsOf } from './unique-violation.js';
import { carryingReferencesOf, writeVerified, type CarryingReference } from './verified-write-order.js';

/** 排出来的次序。 */
export interface UniqueWritePlan<T> {
  /** 依次执行的写入；没有先后要求的保持原来的相对次序 */
  readonly order: readonly T[];
  /** 排不开、要在写入期间拆掉索引的约束；通常为空 */
  readonly lifted: readonly LiftedUniqueConstraint[];
}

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
 * 表达式、生成列索引算不出一行占着什么值，不参与排序。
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

/** 重放里的一组删除：同一个实体的若干行。 */
export interface UniqueWriteRemoval {
  /** 删除的实体 */
  readonly metadata: EntityMetadata;
  /** 要删的行 */
  readonly ids: ReadonlySet<AiaoRxEntityId>;
}

/** 要边写边读库的一批：排不出次序、要经临时值写的，或者写完要核对下级的。 */
export interface VerifiedWritePlan<R, T> {
  /** 要在写入期间拆掉索引的约束；通常为空 */
  readonly lifted: readonly LiftedUniqueConstraint[];
  /**
   * 把这一批写进去，写完核对；失败时抛错，库里可能写了一半，要由调用方整批退回。退回之后可以再写一遍。
   * 排得开的照次序写，写对了就与只交回次序的那种一样。
   */
  readonly write: (target: UniqueWriteTarget<R, T>) => Promise<void>;
}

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

/** 排次序要的全部输入 */
interface Problem<R, T> {
  /** 最先执行、不用排的删除 */
  readonly early: readonly Slot<R, T>[];
  readonly slots: readonly Slot<R, T>[];
  readonly writes: ReadonlyMap<Slot<R, T>, UniqueWrite>;
  readonly required: readonly Handover[];
}

/**
 * 排不开的一批改为经临时值写；有要删的行占着别人要的值时，照旧拒绝。
 *
 * 能拆的索引照样拆：先假定拆不得的都由临时值让开，看剩下的换手还要拆哪几条。
 */
const planTemporaryHandover = <R extends UniqueWriteRemoval, T extends UniqueWriteStep>(
  { early, slots, writes, required }: Problem<R, T>,
  schema: readonly EntityMetadata[],
  refusal: AiaoRxUniqueHandoverError
): VerifiedWritePlan<R, T> => {
  const rows = slots.map(slot => writes.get(slot));
  const lifted = new Set<CompiledConstraint>();
  const handovers = collectHandovers(rows);
  let remaining = [...required, ...handovers];
  let walk = walkInOrder(slots.length, remaining);
  while ('cycle' in walk) {
    const [first] = walk.cycle;
    const constraints = walk.cycle.flatMap(({ constraint }) => constraint ?? []);
    const free = constraints.find(constraint => foreignKeyOn(constraint, schema) === undefined);
    if (free) lifted.add(free);
    const settled = free ?? constraints[0];
    remaining = remaining.filter(handover => (settled ? handover.constraint !== settled : handover !== first));
    walk = walkInOrder(slots.length, remaining);
  }
  if (waitsForRemoval(handovers, rows, lifted)) throw refusal;
  const plan = {
    ...splitRemovals(
      early,
      walk.order.map(index => slots[index])
    ),
    steps: slots.flatMap(slot => ('write' in slot ? [slot.write] : [])),
    lifted: [...lifted],
    schema,
    refusal,
    situation: '它们互相占着对方要的值'
  };
  return { lifted: plan.lifted, write: target => writeTemporaryHandover(plan, target) };
};

/** 有没有谁要的值由一行要等下级离开才能删的占着：从上级到下级写时，下级还没离开就要用这个值了；拆掉了索引的不算 */
const waitsForRemoval = (
  handovers: readonly Handover[],
  writes: ReadonlyArray<UniqueWrite | undefined>,
  lifted: Iterable<LiftedUniqueConstraint>
): boolean => {
  const free = [...lifted];
  return handovers.some(({ constraint, holder }) => {
    const { metadata, constraint: wanted } = constraint!;
    const isFree = free.some(each => each.metadata === metadata && each.constraint.name === wanted.name);
    return !isFree && writes[holder]!.values === null;
  });
};

/** 从上级到下级写时，最先与最后执行的删除 */
const splitRemovals = <R, T>(
  early: readonly Slot<R, T>[],
  ordered: readonly Slot<R, T>[]
): Pick<TemporaryHandover<R, T>, 'early' | 'late'> => ({
  early: joinRemovals(early).filter(step => 'removal' in step),
  late: joinRemovals(ordered.filter(slot => 'removal' in slot)).filter(step => 'removal' in step)
});

/** 写不对时点名谁：改了被引用的号的上级，与它们的那条唯一索引 */
const refusalOf = (
  { parent, parentFields }: CarryingReference,
  removals: readonly UniqueWriteRemoval[],
  steps: readonly UniqueWriteStep[]
): TemporaryHandover<unknown, unknown>['refusal'] => {
  const isParent = ({ namespace, name }: EntityMetadata): boolean => `${namespace}.${name}` === parent;
  const written = steps.filter(({ metadata, row }) => row && isParent(metadata));
  const moved = written.flatMap(({ row }) =>
    parentFields.some(field => row!.values[field] !== undefined) ? [row!.id] : []
  );
  const removed = removals.filter(({ metadata }) => isParent(metadata)).flatMap(({ ids }) => [...ids]);
  const { metadata } = written[0];
  const referenced = uniqueConstraintsOf(metadata).find(
    ({ fields }) => fields.length === parentFields.length && fields.every(field => parentFields.includes(field))
  );
  return {
    namespace: metadata.namespace,
    entity: metadata.name,
    index: referenced?.name ?? parentFields.join(', '),
    entityIds: [...removed, ...moved]
  };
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
 * @param schema - 全部实体的元数据，只在既有删除又有写入、换手绕成一圈、或下级可能被带歪时才取
 * @returns 排好的次序，以及要在写入期间拆掉索引的约束；换手绕成一圈、又一条约束也拆不了的，或者下级可能被带歪的，
 *   交回自己会写、会核对的一批
 * @throws {@link AiaoRxUniqueHandoverError} 绕成一圈、一条约束也拆不了，圈上又有要删的行时；交回的那一批两条路都写不对时，
 *   由它自己的 `write` 抛出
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
): Promise<UniqueWritePlan<OrderedWrite<R, T>> | VerifiedWritePlan<R, T>> => {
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
  const early = removed.filter((_, index) => !heldSlot.has(index));
  let plan: UniqueWritePlan<Slot<R, T>>;
  try {
    plan = planUniqueWrites(slots, slot => writes.get(slot), schema, required);
  } catch (error) {
    if (!(error instanceof AiaoRxUniqueHandoverError)) throw error;
    return planTemporaryHandover({ early, slots, writes, required }, schema(), error);
  }
  const order = joinRemovals([...early, ...plan.order]);
  const entities = removals.map(({ metadata }) => metadata);
  const references = carryingReferencesOf(steps, entities);
  if (references.length === 0) return { order, lifted: plan.lifted };
  const rows = slots.map(slot => writes.get(slot));
  const handover = {
    ...splitRemovals(early, plan.order),
    steps,
    lifted: plan.lifted,
    schema: schema(),
    refusal: refusalOf(references[0], removals, steps),
    situation: '它们换了被引用的值',
    obstacle:
      waitsForRemoval(collectHandovers(rows), rows, plan.lifted) ?
        '其中有的号由要删掉的记录占着，它又要等下级离开才能删'
      : undefined
  };
  return { lifted: plan.lifted, write: target => writeVerified({ order, references, handover }, target) };
};
