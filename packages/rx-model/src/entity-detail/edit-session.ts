/**
 * @fileoverview 编辑表单与共享实例之间的往来（US-105）。
 *
 * @remarks
 * 三端 `EntityDetail` 编辑的是身份缓存里的共享实例：保存前先把表单的值写进实例，再由 {@link EntityWriteGuard} 落库。
 * 被拒之后值还留在实例上（US-547 的冲突流程要读它），于是有三件事要管，都只在这里一份：
 *
 * - 宿主数据取打开时的快照，不现读实例：否则切语言会把没落库的值当成宿主数据，提示丢失、取消也退不回去。
 * - 只写用户改过的字段：拿整张表单与实例比，会把别处刚保存的改动写回表单打开时的旧值。
 * - 离开表单时还原写进去、又没有落库的字段：列表与重新打开的表单不该看到没保存的值。
 */
import { getEntityStatus, type AiaoRx } from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { entityToFormData, formDataToEntityChanges } from '../entity-form/form-data.js';
import type { EntityFormData, FormFieldConfig } from '../entity-form/interfaces.js';
import { cloneStructured } from '../structural-equal.js';
import { EntityWriteGuard, type EntityWriteOutcome } from './write-conflict.js';

/** 表单写进实例、还没落库的一个字段 */
interface UnsavedWrite {
  /** 最近写它的那次编辑：由它负责还原 */
  owner: EntityEditSession;
  /** 写进去的值 */
  readonly value: unknown;
  /** 第一次写之前的值 */
  readonly before: unknown;
  /** 第一次写之前就与落库值不同：别处还有没保存的改动 */
  readonly local: boolean;
}

/** 一个实例上由表单写进去、还没落库的字段 */
interface UnsavedWrites {
  /** 第一次写之前实例是否已有未保存改动 */
  readonly modified: boolean;
  readonly fields: Map<string, UnsavedWrite>;
}

/** 按实例登记而不是各记各的：同一条记录可能开着几张表单，后开的不该把先写进去的值当成原值 */
const unsavedWrites = new WeakMap<object, UnsavedWrites>();

/**
 * 一条记录的一次编辑
 *
 * @remarks 加载出实例时造一个，实例或库换了就换新的；旧的要调 {@link leave}。
 *
 * @example
 * ```ts
 * const session = new EntityEditSession(rx, instance);
 * detail.form.setData(session.hostData(fields));
 * const outcome = await session.save(data, fields);
 * if (outcome.kind === 'saved') session.refresh();
 * // 取消（表单可能仍开着）用 cancel()；换记录或组件卸载时：
 * session.leave();
 * ```
 *
 * @public
 */
export class EntityEditSession {
  readonly #entity: Record<string, unknown>;
  /** 打开时（或最近一次 {@link refresh} 时）已落库的字段值 */
  #opened: Record<string, unknown>;
  /** 之后由这张表单提交并落库的字段值；判断「用户改过」以它为准 */
  #landed: Record<string, unknown> = {};
  #saving = false;
  #left = false;

  /** 这次编辑的写入守卫：冲突区读它，选择也交给它 */
  readonly guard: EntityWriteGuard;

  /**
   * @param rx - 实体所在的库
   * @param entity - 已加载的实例
   */
  constructor(rx: AiaoRx, entity: object) {
    this.#entity = entity as Record<string, unknown>;
    this.#opened = this.#committed();
    this.guard = new EntityWriteGuard(rx, entity, 'edit');
  }

  /**
   * 交给表单的宿主数据
   *
   * @param fields - 表单字段配置；打开之后才加进来的字段同样取打开时的值
   */
  hostData(fields: FormFieldConfig[]): EntityFormData {
    // 取值器（由其他字段算出来的展示值）不是实例自己的属性，第一次用到时补进快照
    for (const { field } of fields)
      if (!Object.hasOwn(this.#opened, field)) this.#opened[field] = cloneStructured(this.#entity[field]);
    return entityToFormData(this.#opened, fields);
  }

  /**
   * 把用户的改动写进实例并落库
   *
   * @param data - 通过校验的表单数据
   * @param fields - 表单字段配置
   * @returns 写入守卫的结局
   */
  async save(data: EntityFormData, fields: FormFieldConfig[]): Promise<EntityWriteOutcome> {
    this.#write(data, fields);
    this.#saving = true;
    this.#left = false;
    // 写入途中取消，表单已退回旧值：落库的值记进换下来的那一份，不参与之后的判断
    const landed = this.#landed;
    try {
      const outcome = await this.guard.save();
      if (outcome.kind === 'saved') this.#settle(landed);
      return outcome;
    } finally {
      this.#saving = false;
      if (this.#left) this.#undo(this.#owned());
    }
  }

  /**
   * 从实例重取宿主数据：保存有效、表单仍开着时调用
   *
   * @remarks
   * 取实例而不是提交的数据：冲突区选「保留当前值」时两者不同。写进实例还没落库的字段取写之前的值。
   * 保存期间又改过草稿的不要调用，否则后续编辑会被重置。
   */
  refresh(): void {
    this.#opened = this.#committed();
    this.#landed = {};
  }

  /**
   * 取消编辑而表单可能仍开着：还原没有落库的写入，宿主数据退回打开时的样子
   *
   * @remarks 这张表单有写入已经落库的（保存期间又改过草稿），改取实例上的值：退回打开时的旧值，下次保存会把它当成用户的修改写回去。
   */
  cancel(): void {
    this.leave();
    if (Object.keys(this.#landed).length > 0) this.refresh();
    this.#landed = {};
  }

  /**
   * 离开这次编辑（换记录、组件卸载）：还原这张表单写进去、又没有落库的字段
   *
   * @remarks
   * 可以重复调用。写入还没有结果时等它结束再定：已落库的保留，被拒的还原。
   * 同一字段后来又由另一张表单写过的不动，由那张表单负责。
   */
  leave(): void {
    this.#left = this.#saving;
    if (!this.#saving) this.#undo(this.#owned());
  }

  /** 实例的字段值，表单写进去还没落库的换成还原后的值 */
  #committed(): Record<string, unknown> {
    const values = { ...this.#entity };
    for (const [field, write] of unsavedWrites.get(this.#entity)?.fields ?? [])
      values[field] = this.#undone(field, write);
    return cloneStructured(values);
  }

  /** 只写用户改过的字段；之前写进去、又改回原值的没有净改动，撤回写入，不拿表单里的旧值覆盖别处的新值 */
  #write(data: EntityFormData, fields: FormFieldConfig[]): void {
    const base = { ...this.hostData(fields), ...this.#landed };
    const edited = Object.keys(formDataToEntityChanges(base, data, fields));
    this.#undo(this.#owned().filter(field => !edited.includes(field)));
    if (edited.length === 0) return;
    const changes = formDataToEntityChanges(
      this.#entity,
      data,
      fields.filter(({ field }) => edited.includes(field))
    );
    const status = getEntityStatus(this.#entity);
    const origin = status.origin as Record<string, unknown>;
    const writes = unsavedWrites.get(this.#entity) ?? { modified: status.modified, fields: new Map() };
    unsavedWrites.set(this.#entity, writes);
    for (const field of edited) {
      const current = this.#entity[field];
      const known = writes.fields.get(field);
      // 登记之后又被别处改过的，从别处的值重新记起
      const previous = known && isEqual(current, known.value) ? known : undefined;
      if (field in changes) this.#entity[field] = changes[field];
      else if (!previous) continue;
      writes.fields.set(field, {
        owner: this,
        value: this.#entity[field],
        before: previous ? previous.before : current,
        local: previous ? previous.local : !isEqual(current, origin[field])
      });
    }
  }

  /** 这次写入已落库。记提交的值而不是实例上的值：冲突区选了「保留当前值」的，表单里仍是提交的值，不算又改过 */
  #settle(landed: Record<string, unknown>): void {
    const writes = unsavedWrites.get(this.#entity);
    if (!writes) return;
    const origin = getEntityStatus(this.#entity).origin as Record<string, unknown>;
    for (const [field, { owner, value }] of writes.fields) {
      if (owner === this) landed[field] = cloneStructured(value);
      // 落库的是整个实例，别的表单写进去的可能一起落了库
      else if (!isEqual(this.#entity[field], origin[field])) continue;
      writes.fields.delete(field);
    }
    if (writes.fields.size === 0) unsavedWrites.delete(this.#entity);
  }

  /** 由这次编辑负责还原的字段 */
  #owned(): string[] {
    return [...(unsavedWrites.get(this.#entity)?.fields ?? [])]
      .filter(([, { owner }]) => owner === this)
      .map(([field]) => field);
  }

  /** 还原后的值；之后又被别处改过的已经不是表单写的值，保持不动 */
  #undone(field: string, { value, before, local }: UnsavedWrite): unknown {
    if (!isEqual(this.#entity[field], value)) return this.#entity[field];
    return local ? before : cloneStructured((getEntityStatus(this.#entity).origin as Record<string, unknown>)[field]);
  }

  #undo(fields: readonly string[]): void {
    const writes = unsavedWrites.get(this.#entity);
    if (!writes) return;
    for (const field of fields) {
      this.#entity[field] = this.#undone(field, writes.fields.get(field)!);
      writes.fields.delete(field);
    }
    if (writes.fields.size > 0) return;
    unsavedWrites.delete(this.#entity);
    const status = getEntityStatus(this.#entity);
    if (!writes.modified && Object.keys(status.patch).length === 0) status.modified = false;
  }
}
