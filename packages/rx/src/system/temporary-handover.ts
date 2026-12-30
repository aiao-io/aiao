/**
 * @fileoverview 互换、轮换的唯一值所在的索引被外键引用着、拆不得时怎么写：让圈上的一行先占一个临时值。
 *
 * `unique-write-order.ts` 排不开时走这条路；排得开、写完核对却发现下级被带歪了的也走（见 `verified-write-order.ts`），
 * 那时多半没有谁要占临时值，要的是下面这种写法。父行一改被引用的值，数据库就顺手改引用着它的下级，中间多走一步临时值，
 * 就多带动一次。所以不预先排好整批的次序，而是照外键的方向**从上级到下级，一个实体一个实体地写**：写到一个实体时，它的上级
 * 都已经是最后的样子，不会再动它；这时重新读它现在的值，再排它自己的换手。
 *
 * `RESTRICT` 不改下级，而是不让上级改：还引用着旧值的下级先松开，轮到它时再写成最终的值。旧上级要删掉、它的号由别人
 * 接手的，留在这个号上的下级也先松开，否则被级联删掉。
 *
 * 写完在同一个事务里核对：写过的每一列都等于写下的值，没删的行都还在。对不上就抛错，由适配器整批退回。
 *
 * 只收这几种：圈上有要删的行、上级与下级绕回同一个实体（自引用的编号）、只写了外键的一部分而另一部分又被带动，都照旧拒绝。
 */

import { AiaoRxCheckViolationError, AiaoRxUniqueHandoverError, AiaoRxUniqueViolationError } from '../AiaoRxError.js';
import type { AiaoRxEntityId } from '../entity/entity.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import type { EntityForeignKeyMetadata } from '../entity/property-types.interface.js';
import { OnDeleteAction, OnUpdateAction } from '../entity/relation-types.interface.js';
import { comparable, groupByEntity, readRowsById, type CurrentRowsReader, type RowValues } from './current-rows.js';
import { temporaryValuesOf } from './temporary-value.js';
import {
  collectHandovers,
  foreignKeyOn,
  uniqueWriteFieldsOf,
  walkInOrder,
  type Handover,
  type HandoverConcessions,
  type LiftedUniqueConstraint,
  type UniqueWrite
} from './unique-handover.js';

/** 只写一行的几列，不属于任何一条变更：占临时值，或把占过临时值的列写回去。 */
export interface UniqueWriteRowPatch {
  /** 写入的实体 */
  readonly metadata: EntityMetadata;
  /** 写入的行，库里一定有 */
  readonly id: AiaoRxEntityId;
  /** 写下去的字段，JS 形态 */
  readonly values: RowValues;
}

/** 重放里的一步插入或更新；读回结果之类不写行的步骤不给 `row`，它留在原来的相对位置。 */
export interface UniqueWriteStep {
  /** 写入的实体 */
  readonly metadata: EntityMetadata;
  /** 写的是哪一行 */
  readonly row?: {
    /** 主键 */
    readonly id: AiaoRxEntityId;
    /** 写下去的、排次序要看的字段（{@link uniqueWriteFieldsOf}，JS 形态） */
    readonly values: RowValues;
    /** 是不是插入；更新的行库里可以没有，插入的写完一定要有 */
    readonly inserted?: boolean;
  };
}

/** 一步删除：某一组里的几行。 */
export interface UniqueWriteRemovalStep<R> {
  /** 哪一组 */
  readonly removal: R;
  /** 删哪几行 */
  readonly ids: readonly AiaoRxEntityId[];
}

/** 排好的一步：执行一条写入，或者删掉某一组里的几行。 */
export type OrderedWrite<R, T> = { readonly write: T } | UniqueWriteRemovalStep<R>;

/** 边读边写时怎么读写库；都在同一个事务里，一步做完再做下一步。 */
export interface UniqueWriteTarget<R, T> {
  /** 读库里现在的值 */
  readonly read: CurrentRowsReader;
  /** 这一批记齐了数据库的级联改动，写下的外键就是最后的值；见 `SwitchVersionActions.includesCascades` */
  readonly includesCascades: boolean;
  /** 执行一条写入 */
  write(step: T): Promise<void>;
  /** 补写一行的几列 */
  patch(patch: UniqueWriteRowPatch): Promise<void>;
  /** 删掉一组里的几行 */
  remove(removal: R, ids: readonly AiaoRxEntityId[]): Promise<void>;
  /** 写入是不是因为还有记录引用着旧值、外键又不让改而被数据库当场拒绝：是就说出哪条外键；从不当场拒绝的后端不给 */
  restrictedBy?(error: unknown): string | undefined;
  /** 在保存点里做；抛错时先退回开始之前，再上抛 */
  attempt(work: () => Promise<void>): Promise<void>;
  /** 做完把这期间新增的变更日志按行合并（{@link mergeRowChanges}）：临时值不留在日志里 */
  mergeLog(work: () => Promise<void>): Promise<void>;
}

/** 一组删除：同一个实体的若干行 */
interface RemovalOfEntity {
  readonly metadata: EntityMetadata;
}

/** 要经临时值写的一批 */
export interface TemporaryHandover<R, T> {
  /** 最先执行的删除 */
  readonly early: readonly UniqueWriteRemovalStep<R>[];
  /** 按原次序排列的插入与更新 */
  readonly steps: readonly T[];
  /** 等下级离开、最后才执行的删除 */
  readonly late: readonly UniqueWriteRemovalStep<R>[];
  /** 写入期间拆掉了索引的约束，不用排它们的换手 */
  readonly lifted: readonly LiftedUniqueConstraint[];
  /** 全部实体的元数据 */
  readonly schema: readonly EntityMetadata[];
  /** 写到一半不得不拒绝时，照它点名索引与记录 */
  readonly refusal: Pick<AiaoRxUniqueHandoverError, 'namespace' | 'entity' | 'index' | 'entityIds'>;
  /** 点名的几条记录之间是怎么回事，写在原因的开头 */
  readonly situation: string;
  /** 这一批用不了这条路的原因；给了就不动手，直接拒绝 */
  readonly obstacle?: string;
}

/** 上级改了被引用的值，数据库会改下级、或不让改的动作；别的推迟到提交才查，不影响先后 */
export const ACTING: ReadonlySet<unknown> = new Set([
  OnUpdateAction.CASCADE,
  OnUpdateAction.SET_NULL,
  OnUpdateAction.SET_DEFAULT,
  OnUpdateAction.RESTRICT
]);

/** 一条外键：哪个实体的哪几列，引用哪个实体的哪几列 */
export interface Reference {
  readonly child: string;
  readonly fields: readonly string[];
  readonly parent: string;
  readonly parentFields: readonly string[];
  /** 不改下级，而是不让上级改 */
  readonly restricts: boolean;
  /** 把下级的几列都清空 */
  readonly clears: boolean;
  /** 删掉上级时连下级一起删 */
  readonly deletes: boolean;
}

/** 一行要写的 */
export interface PendingRow<T> {
  readonly step: T;
  readonly id: AiaoRxEntityId;
  readonly values: RowValues;
  readonly inserted: boolean;
  /** 动手之前库里的那一行；没有时不给 */
  readonly before?: RowValues;
  /** 占过临时值的列 → 原来的值 */
  displaced: RowValues;
}

/** 同一个实体要写的几行 */
export interface Layer<T> {
  readonly metadata: EntityMetadata;
  readonly entity: string;
  readonly rows: readonly PendingRow<T>[];
}

export const entityKeyOf = ({ namespace, name }: EntityMetadata): string => `${namespace}.${name}`;

/** 两个后端报唯一、CHECK 与非空约束的说法；归一过的错误沿用原来的消息，也认得出 */
const CONSTRAINT_PATTERN = /(?:UNIQUE|CHECK|NOT NULL) constraint failed|violates (?:unique|check|not-null) constraint/i;

/** 写入是不是过不了唯一、CHECK 或非空约束；错误经 worker 或桌面端转发会丢掉别的字段，只认消息 */
export const isConstraintViolation = (error: unknown): error is Error =>
  error instanceof Error && CONSTRAINT_PATTERN.test(error.message);

/** 读出来的缺省与 `null` 是一回事 */
export const isSame = (left: unknown, right: unknown): boolean =>
  comparable(left ?? null) === comparable(right ?? null);

/** 几列合起来的值；含 NULL 就是没有引用，也没人能引用 */
export const keyOf = (fields: readonly string[], row: RowValues): string | undefined => {
  const values = fields.map(field => row[field] ?? null);
  return values.includes(null) ? undefined : JSON.stringify(values.map(comparable));
};

/** 一行写完之后，这几列合起来的值 */
export const finalKeyOf = (
  fields: readonly string[],
  { before, values }: Pick<PendingRow<unknown>, 'before' | 'values'>
): string | undefined => keyOf(fields, { ...before, ...values });

const pick = (row: RowValues, fields: readonly string[]): RowValues =>
  Object.fromEntries(fields.map(field => [field, row[field] ?? null]));

/** 复合外键；关系的外键引用主键，主键不会变 */
export const referencesOf = (child: EntityMetadata): Array<Reference & Pick<EntityForeignKeyMetadata, 'onUpdate'>> =>
  (child.foreignKeys ?? []).map(
    ({ properties, mappedNamespace, mappedEntity, mappedProperties, onUpdate, onDelete }) => ({
      child: entityKeyOf(child),
      fields: properties,
      parent: `${mappedNamespace}.${mappedEntity}`,
      parentFields: mappedProperties,
      restricts: onUpdate === OnUpdateAction.RESTRICT,
      clears: onUpdate === OnUpdateAction.SET_NULL,
      deletes: onDelete === OnDeleteAction.CASCADE,
      onUpdate
    })
  );

/**
 * 从这一批改了的列出发，找出会动到的外键：上级被带动，引用着它的下级也跟着动。
 *
 * @param includesCascades - 级联改动没记齐时，写了但没变的列也算：上级在原设备上动过又改回来，下级那时可能被带动过
 */
const activeReferencesOf = (
  layers: readonly Layer<unknown>[],
  schema: readonly EntityMetadata[],
  includesCascades: boolean
): ReadonlySet<Reference> => {
  const moving = new Set<string>();
  const mark = (entity: string, fields: readonly string[]): void =>
    fields.forEach(field => moving.add(`${entity} ${field}`));
  for (const { entity, rows } of layers) {
    for (const { before, values } of rows) {
      if (!before) continue;
      mark(
        entity,
        Object.keys(values).filter(field => !includesCascades || !isSame(before[field], values[field]))
      );
    }
  }
  const references = schema.flatMap(referencesOf).filter(({ onUpdate }) => ACTING.has(onUpdate));
  const active = new Set<Reference>();
  const isTouched = (reference: Reference): boolean =>
    !active.has(reference) && reference.parentFields.some(field => moving.has(`${reference.parent} ${field}`));
  let touched = references.filter(isTouched);
  while (touched.length > 0) {
    for (const reference of touched) {
      active.add(reference);
      mark(reference.parent, reference.parentFields);
      mark(reference.child, reference.fields);
    }
    touched = references.filter(isTouched);
  }
  return active;
};

/** 每个实体沿会动到的外键往上，走得到哪些实体 */
const ancestorsOf = (references: Iterable<Reference>): ReadonlyMap<string, ReadonlySet<string>> => {
  const ancestors = new Map<string, Set<string>>();
  for (const { child, parent } of references) ancestors.set(child, (ancestors.get(child) ?? new Set()).add(parent));
  for (const above of ancestors.values()) {
    // Set 一边遍历一边追加，走到没有新的上级为止
    for (const entity of above) for (const upper of ancestors.get(entity) ?? []) above.add(upper);
  }
  return ancestors;
};

/** 按绕成一圈的换手挑一行占临时值；一行可以在几条约束上都占，合成一条补写 */
class VacatingConcessions implements HandoverConcessions {
  readonly #writes: readonly UniqueWrite[];
  readonly #movableOf: (index: number, fields: readonly string[]) => string[];
  /** 行的下标 → 要占的临时值 */
  readonly vacated = new Map<number, RowValues>();

  constructor(writes: readonly UniqueWrite[], movableOf: (index: number, fields: readonly string[]) => string[]) {
    this.#writes = writes;
    this.#movableOf = movableOf;
  }

  isWaived({ constraint, holder }: Handover): boolean {
    const vacated = this.vacated.get(holder);
    return vacated !== undefined && constraint!.constraint.fields.some(field => vacated[field] !== undefined);
  }

  breakCycle(cycle: readonly Handover[]): Handover | undefined {
    // 先试收尾的那一条：断在那里，已经走过的都还用得上
    return cycle.toReversed().find(handover => this.#vacate(handover));
  }

  /** 让占着值的那一行占一个临时值；给不出合法的时为 `false` */
  #vacate({ constraint, holder }: Handover): boolean {
    const { metadata, before } = this.#writes[holder];
    const vacated = this.vacated.get(holder);
    const values = temporaryValuesOf(
      metadata,
      { ...before, ...vacated },
      this.#movableOf(holder, constraint!.constraint.fields)
    );
    if (values) this.vacated.set(holder, { ...vacated, ...values });
    return values !== undefined;
  }
}

/** 把一批经临时值写进去；从头到尾只用一次，重写要另造一个。 */
class TemporaryHandoverRun<R extends RemovalOfEntity, T extends UniqueWriteStep> {
  readonly #plan: TemporaryHandover<R, T>;
  readonly #target: UniqueWriteTarget<R, T>;
  readonly #layers: readonly Layer<T>[];
  readonly #active: ReadonlySet<Reference>;
  readonly #ancestors: ReadonlyMap<string, ReadonlySet<string>>;

  constructor(plan: TemporaryHandover<R, T>, target: UniqueWriteTarget<R, T>, layers: readonly Layer<T>[]) {
    this.#plan = plan;
    this.#target = target;
    this.#active = activeReferencesOf(layers, plan.schema, target.includesCascades);
    this.#ancestors = ancestorsOf(this.#active);
    this.#layers = this.#sortByDepth(layers);
  }

  async run(): Promise<void> {
    const { early, steps, late, obstacle } = this.#plan;
    if (obstacle) throw this.#refuse(obstacle);
    for (const layer of this.#layers) await this.#detachHeirs(layer);
    for (const { removal, ids } of early) await this.#target.remove(removal, ids);
    for (const layer of this.#layers) await this.#detachLayer(layer);
    for (const layer of this.#layers) await this.#writeLayer(layer);
    for (const { removal, ids } of late) await this.#target.remove(removal, ids);
    for (const step of steps) if (!step.row) await this.#target.write(step);
    for (const layer of this.#layers) await this.#verifyLayer(layer);
  }

  /** 上级在前。上级走得到的实体，下级都走得到，另外还走得到上级本身，所以走得到的个数就是深浅 */
  #sortByDepth(layers: readonly Layer<T>[]): Layer<T>[] {
    const looped = layers.find(({ entity }) => this.#ancestors.get(entity)?.has(entity));
    if (looped) throw this.#refuse(`而 ${looped.entity} 的外键绕回它自己，写哪一条都会带偏引用着它的记录`);
    const depthOf = ({ entity }: Layer<T>): number => this.#ancestors.get(entity)?.size ?? 0;
    return layers.toSorted((left, right) => depthOf(left) - depthOf(right));
  }

  #refuse(reason: string, cause?: Error): AiaoRxUniqueHandoverError {
    const { refusal, situation } = this.#plan;
    const { namespace, entity, index, entityIds } = refusal;
    return new AiaoRxUniqueHandoverError(namespace, entity, index, entityIds, `${situation}，${reason}`, { cause });
  }

  /**
   * 几列里能占临时值的：引用着它的每个键，这次写入本来就会变。
   *
   * 键不变的，下级不该动；`SET NULL` 的下级被临时值清空之后就回不来了。
   */
  #movableFields(entity: string, { displaced, values }: PendingRow<T>, current: RowValues, fields: readonly string[]) {
    const final = { ...current, ...displaced, ...values };
    const fixed = this.#plan.schema
      .flatMap(referencesOf)
      .filter(
        ({ parent, parentFields }) => parent === entity && keyOf(parentFields, current) === keyOf(parentFields, final)
      )
      .flatMap(({ parentFields }) => parentFields);
    const movable = fields.filter(field => !fixed.includes(field));
    // 先试这条写入本来就要写的列：它自己会把临时值盖掉
    const isWritten = (field: string): boolean => values[field] !== undefined;
    return [...movable.filter(isWritten), ...movable.filter(field => !isWritten(field))];
  }

  async #displace(metadata: EntityMetadata, row: PendingRow<T>, current: RowValues, values: RowValues): Promise<void> {
    row.displaced = { ...pick(current, Object.keys(values)), ...row.displaced };
    await this.#attempt(this.#target.patch({ metadata, id: row.id, values }));
  }

  /**
   * 等一条写入做完；还有不在这一批里的记录引用着旧值、数据库不让改的，说清要先动哪几条。
   *
   * 写的这一行自己违约，适配器已经归一成说得清的错误，照抛。没归一的，是被它带动的下级过不了自己的约束，按换手拒绝。
   */
  async #attempt(writing: Promise<void>): Promise<void> {
    try {
      await writing;
    } catch (error) {
      const foreignKey = this.#target.restrictedBy?.(error);
      const isOwn = error instanceof AiaoRxUniqueViolationError || error instanceof AiaoRxCheckViolationError;
      if (foreignKey === undefined && !isOwn && isConstraintViolation(error)) {
        throw this.#refuse('而换手途中，跟着它们改的别的记录过不了自己的约束', error);
      }
      if (foreignKey === undefined) throw error;
      const { refusal, situation } = this.#plan;
      const { namespace, entity, index, entityIds } = refusal;
      const reason = `${situation}，还有别的记录引用着它们原来的值，${foreignKey} 不让改`;
      const advice =
        '先让那几条记录不再引用它们（清空或改挂到别处）并保存，再重新切换、合并、导入或拉取，成功之后再改回来';
      throw new AiaoRxUniqueHandoverError(namespace, entity, index, entityIds, reason, { cause: error, advice });
    }
  }

  /** 这一批里改了被引用的值的上级 */
  #movedParents({ parent, parentFields }: Reference): PendingRow<T>[] {
    const rows = this.#layers.find(({ entity }) => entity === parent)?.rows ?? [];
    return rows.filter(({ before, values }) => {
      return before && keyOf(parentFields, before) !== finalKeyOf(parentFields, { before, values });
    });
  }

  /** 不让上级改值的外键：还引用着旧值的下级先松开 */
  async #detachLayer(layer: Layer<T>): Promise<void> {
    const references = [...this.#active].filter(({ child, restricts }) => child === layer.entity && restricts);
    for (const reference of references) {
      const left = this.#movedParents(reference).map(({ before }) => keyOf(reference.parentFields, before!));
      await this.#detach(layer, reference, new Set(left));
    }
  }

  /** 旧上级要先删掉、号由别人接手，留在这个号上的下级先松开，免得被级联删掉 */
  async #detachHeirs(layer: Layer<T>): Promise<void> {
    for (const reference of referencesOf(layer.metadata)) {
      const parents = this.#layers.find(({ entity }) => entity === reference.parent);
      const removals = this.#plan.early.filter(({ removal }) => entityKeyOf(removal.metadata) === reference.parent);
      if (!reference.deletes || !parents || removals.length === 0) continue;
      const taken = new Set(parents.rows.map(row => finalKeyOf(reference.parentFields, row)));
      const removed = removals.flatMap(({ ids }) => ids.map(id => ({ id })));
      const leaving = await readLayer(this.#target.read, parents.metadata, removed);
      const inherited = leaving.map(row => row && keyOf(reference.parentFields, row)).filter(key => taken.has(key));
      const heirs = layer.rows.filter(({ values }) => reference.fields.some(field => values[field] !== undefined));
      await this.#detach({ ...layer, rows: heirs }, reference, new Set(inherited));
    }
  }

  /** 照这条外键引用着 `keys` 里的号的几行先松开；给不出合适的值时照旧，由数据库或写完的核对判断 */
  async #detach(
    { metadata, entity, rows }: Layer<T>,
    { fields }: Pick<Reference, 'fields'>,
    keys: ReadonlySet<string | undefined>
  ): Promise<void> {
    const referenced = this.#plan.schema.flatMap(referencesOf).filter(({ parent }) => parent === entity);
    const free = fields.filter(field => !referenced.some(upper => upper.parentFields.includes(field)));
    for (const row of rows) {
      const current = { ...row.before, ...row.displaced };
      const held = keyOf(fields, current);
      if (held === undefined || !keys.has(held)) continue;
      const values =
        temporaryValuesOf(metadata, current, free, true) ??
        temporaryValuesOf(metadata, current, this.#movableFields(entity, row, current, fields));
      if (values) await this.#displace(metadata, row, current, values);
    }
  }

  /** 写一个实体的几行；它的上级都写完了，不会再动它 */
  async #writeLayer(layer: Layer<T>): Promise<void> {
    const { metadata, entity, rows } = layer;
    const current = await readLayer(this.#target.read, metadata, rows);
    rows.forEach((row, index) => this.#settleForeignKeys(entity, row, current[index]));
    const writes = rows.map((row, index): UniqueWrite => {
      return { metadata, id: row.id, before: current[index], values: { ...row.displaced, ...row.values } };
    });
    const isLifted = ({ constraint }: Handover): boolean =>
      this.#plan.lifted.some(
        lifted => lifted.metadata === metadata && lifted.constraint.name === constraint!.constraint.name
      );
    const concessions = new VacatingConcessions(writes, (index, fields) =>
      this.#movableFields(entity, rows[index], current[index]!, fields)
    );
    const handovers = collectHandovers(writes).filter(handover => !isLifted(handover));
    const walk = walkInOrder(rows.length, handovers, concessions);
    if ('cycle' in walk) throw this.#refuseCycle(walk.cycle, writes);
    for (const [index, values] of concessions.vacated)
      await this.#displace(metadata, rows[index], current[index]!, values);
    for (const index of walk.order) await this.#writeRow(metadata, rows[index]);
  }

  async #writeRow(metadata: EntityMetadata, { step, id, values, displaced }: PendingRow<T>): Promise<void> {
    // 占过临时值的列自己不写：连同这一行别的列一次写成最终的值，只改回那一列，又会占着刚让出来的旧值，或过不了 CHECK
    if (Object.keys(displaced).some(field => values[field] === undefined)) {
      await this.#attempt(this.#target.patch({ metadata, id, values: { ...displaced, ...values } }));
    }
    await this.#attempt(this.#target.write(step));
  }

  /** 跟着上级改的外键写成什么：级联记齐了的照这一批，没写的列保持原值；没记齐的，说不准就拒绝 */
  #settleForeignKeys(entity: string, row: PendingRow<T>, stored: RowValues | undefined): void {
    // 先松开的下级，占着的是平台写的值，不算上级带动的
    const current = stored && { ...stored, ...row.displaced };
    for (const reference of this.#active) {
      const written = reference.fields.filter(field => row.values[field] !== undefined);
      if (reference.child !== entity || reference.restricts || written.length === 0) continue;
      if (!this.#target.includesCascades) {
        this.#requireCertain(reference, row, current);
        continue;
      }
      const kept = reference.fields.filter(field => !written.includes(field) && current && row.before);
      const moved = kept.filter(field => !isSame(row.before![field], current![field]));
      row.displaced = { ...pick(row.before ?? {}, moved), ...row.displaced };
    }
  }

  /**
   * 服务端的级联改动不进日志：先挂到某个号、上级后来又改了号的下级，拉来的还是旧号，和换手之后才挂上去的一模一样；
   * 只写了一部分列的，别的列在那之前被级联改过没有，也看不出来。
   *
   * 上级没在这一批里动过号的，没有这个疑问。下级跟着上级正好到了要写的号的，照普通的互换写：它与别处的级联改动记进了
   * 日志的那种一字不差，分不出来，而那种最常见。
   */
  #requireCertain(reference: Reference, { id, before, values }: PendingRow<T>, current: RowValues | undefined): void {
    const { child, fields } = reference;
    const isWritten = (field: string): boolean => values[field] !== undefined;
    const isMoved = (field: string): boolean => !isSame(before?.[field], current?.[field]);
    const hasFollowed =
      fields.some(isMoved) && fields.every(field => !isWritten(field) || isSame(current?.[field], values[field]));
    const isStale = !hasFollowed && this.#isDisturbed(reference, { ...before, ...values }, fields);
    const kept = before ? fields.filter(field => !isWritten(field)) : [];
    if (!isStale && !kept.some(isMoved) && !(kept.length > 0 && this.#isDisturbed(reference, before!, kept))) return;
    throw this.#refuse(
      `而 ${child} 的记录 ${id} 引用的号又换了主人，这批变更没有说清它该跟着原来的上级，还是挂到新来的下面`
    );
  }

  /**
   * 照 `child` 挂着的上级，在这一批里动没动过号：改走的、改走又改回来的都算；是再上一层带着它动的也算。
   *
   * @param fields - 只看上级动没动这几列对应的列；`SET NULL` 动哪一列都整个清空
   */
  #isDisturbed(reference: Reference, child: RowValues, fields: readonly string[]): boolean {
    const { parent, parentFields, clears } = reference;
    // 清空了的列不知道清空之前是什么，剩下的列对得上就算
    const known = reference.fields
      .map((field, index) => [parentFields[index], child[field] ?? null] as const)
      .filter(([, value]) => value !== null);
    if (known.length === 0) return false;
    const watched = parentFields.filter((_, index) => clears || fields.includes(reference.fields[index]));
    const rows = this.#layers.find(({ entity }) => entity === parent)?.rows ?? [];
    const isTouched = ({ before, values }: PendingRow<T>): boolean =>
      before !== undefined &&
      watched.some(field => values[field] !== undefined) &&
      known.every(([field, value]) => isSame(before[field], value));
    if (rows.some(isTouched)) return true;
    const uppers = [...this.#active].filter(upper => upper.child === parent && !upper.restricts);
    return uppers.some(upper => this.#isDisturbed(upper, Object.fromEntries(known), watched));
  }

  #refuseCycle(cycle: readonly Handover[], writes: readonly UniqueWrite[]): AiaoRxUniqueHandoverError {
    const { metadata, constraint } = cycle[0].constraint!;
    const pinned = foreignKeyOn({ metadata, constraint }, this.#plan.schema);
    return new AiaoRxUniqueHandoverError(
      metadata.namespace,
      metadata.name,
      constraint.name,
      cycle.map(({ claimant }) => writes[claimant].id),
      `它们互相占着对方要的值，${pinned ? `而${pinned} 引用着这条索引，不能暂时拆开，` : ''}这几列又给不出合法的临时值`
    );
  }

  /** 写过的每一列都等于写下的值，没删的行都还在；对不上就拒绝，不能静默写错 */
  async #verifyLayer({ metadata, entity, rows }: Layer<T>): Promise<void> {
    const stored = await readLayer(this.#target.read, metadata, rows);
    rows.forEach(({ id, before, inserted, displaced, values }, index) => {
      const current = stored[index];
      if (!current) {
        if (before || inserted) throw this.#refuse(`而写完核对时，${entity} 的记录 ${id} 不见了`);
        return;
      }
      const expected = { ...displaced, ...values };
      const wrong = Object.keys(expected).find(field => !isSame(current[field], expected[field]));
      if (wrong) throw this.#refuse(`而写完核对时，${entity} 的记录 ${id} 的 ${wrong} 不是要写的值`);
    });
  }
}

/** 读几行现在的值，下标与 `rows` 对应 */
export const readLayer = async (
  read: CurrentRowsReader,
  metadata: EntityMetadata,
  rows: ReadonlyArray<{ readonly id: AiaoRxEntityId }>
): Promise<Array<RowValues | undefined>> => {
  const ids = rows.map(({ id }) => id);
  const current = await readRowsById(read, metadata, ids, uniqueWriteFieldsOf(metadata));
  return ids.map(id => current.get(String(id)));
};

/** 按实体分好要写的几行，连同它们现在的值 */
export const readLayers = async <T extends UniqueWriteStep>(
  steps: readonly T[],
  read: CurrentRowsReader
): Promise<Layer<T>[]> => {
  const layers: Layer<T>[] = [];
  const written = steps.flatMap(step => (step.row ? [{ step, metadata: step.metadata, ...step.row }] : []));
  for (const [metadata, group] of groupByEntity(written)) {
    const before = await readLayer(read, metadata, group);
    const rows = group.map(({ step, id, values, inserted = false }, index) => {
      return { step, id, values, inserted, before: before[index], displaced: {} };
    });
    layers.push({ metadata, entity: entityKeyOf(metadata), rows });
  }
  return layers;
};

/**
 * 把一批经临时值写进去，写完核对。
 *
 * @param plan - 要写的一批
 * @param target - 怎么读写库；失败时由调用方整批退回，退回之后可以重写
 * @throws {@link AiaoRxUniqueHandoverError} 这条路也写不对时；这时库里可能写了一半
 */
export const writeTemporaryHandover = async <R extends RemovalOfEntity, T extends UniqueWriteStep>(
  plan: TemporaryHandover<R, T>,
  target: UniqueWriteTarget<R, T>
): Promise<void> => {
  const layers = await readLayers(plan.steps, target.read);
  await target.mergeLog(() => new TemporaryHandoverRun(plan, target, layers).run());
};
