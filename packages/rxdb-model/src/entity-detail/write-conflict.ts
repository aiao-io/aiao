/**
 * @fileoverview 实体表单的写入冲突（US-547）：保存被拒时保留输入，按字段并排给出原值、当前值与我的修改。
 *
 * @remarks
 * 判定与文案只在这里一份，三端 `EntityDetail` 只渲染。写入前置条件本身在 `@aiao/rxdb-plugin-working-tree`（US-333）：
 *
 * - 打开表单时记下预期分支（`workingTree.status()` 的分支与激活次数）；编辑模式另拍下这条记录的基线。
 * - 保存带着两者走 `entityManager.save(entity, preconditions)`；落库事务里对不上整笔拒绝。
 * - 基线已变（`WorkingTreeRecordBaselineChangedError`）：进入冲突选择，逐字段选「保留当前值」或「使用我的修改」，
 *   全部选定后以拒绝时读到的记录为新基线再保存；其间又被改了，再次被拒、回到冲突选择，已有的选择保留。
 * - 预期分支不符（`StaleActiveBranchError`）：不进冲突选择，由 {@link formatEntitySaveError} 写明原因，输入原样保留。
 * - 用户明确切回表单打开时的那条分支（宿主的「切回」出路）：宿主调 {@link renewEntityWriteExpectations}，打开在这条分支上的表单
 *   按切回之后的激活次数重新记下预期分支（宿主确认打开着的表单都是本页的，传 `anyBranch`：打开时的读数晚于另一个标签页的切换时，
 *   记下的是别的分支，照样重记）；没有这一步的往返切换照样被拒。
 *
 * 库没启用提交能力（没有捕获钩子）时不带前置条件，保存与没有本功能时一致。
 *
 * 错误类按 `name` 认：本包只以类型引用能力插件（可选 peer），不在运行时依赖它。
 */

import { getEntityStatus, type RxDB, type WorkingTreeExpectedBranch, type WorkingTreeRecordBaseline } from '@aiao/rxdb';
import type {
  StaleActiveBranchError,
  WorkingTreeRecordBaselineChangedError,
  WorkingTreeRecordConflict,
  WorkingTreeRecordFieldConflict
} from '@aiao/rxdb-plugin-working-tree';
import { isEqual } from '@aiao/utils';
import type { FormFieldConfig } from '../entity-form/interfaces.js';
import { formatEntityFieldValue } from '../entity-value.utils.js';
import { modelText, type ModelI18n } from '../i18n.js';

/**
 * 冲突字段上的选择：`current` 保留库里此刻的值，`mine` 使用我的修改
 *
 * @public
 */
export type EntityWriteConflictChoice = 'current' | 'mine';

/**
 * 冲突区里一个字段的呈现
 *
 * @public
 */
export interface EntityWriteConflictField {
  /** 字段名，与表单字段配置的 `field` 相同 */
  readonly field: string;

  /** 字段显示名；表单里没有这个字段时为字段名 */
  readonly displayName: string;

  /** 打开表单（或上次选定）时读出的值，已按字段类型格式化 */
  readonly original: string;

  /** 库里此刻的值，已格式化 */
  readonly current: string;

  /** 我的修改，已格式化 */
  readonly mine: string;

  /** 已选定的一项；还没选为 `null` */
  readonly choice: EntityWriteConflictChoice | null;
}

/**
 * 冲突区的整体呈现
 *
 * @public
 */
export interface EntityWriteConflictView {
  /** 冲突区标题 */
  readonly title: string;

  /** 冲突字段，按库返回的顺序 */
  readonly fields: readonly EntityWriteConflictField[];

  /** 还没选定的字段数 */
  readonly pendingCount: number;

  /** 「还有 N 个字段待选」；全部选定后为空串 */
  readonly pendingMessage: string;

  /** 全部选定后才能保存 */
  readonly canSave: boolean;

  /** 第一个待选字段；全部选定后为 `null`。冲突区出现时焦点移到这里 */
  readonly firstPendingField: string | null;

  /** 各项标签 */
  readonly labels: {
    readonly original: string;
    readonly current: string;
    readonly mine: string;
    readonly keepCurrent: string;
    readonly useMine: string;
  };
}

/**
 * 一次保存的结局
 *
 * - `saved`：落库成功
 * - `conflict`：记录基线已变，冲突区待选（{@link EntityWriteGuard.view}）
 * - `rejected`：其余拒绝（预期分支不符、唯一键、校验、权限、记录已被删……），`error` 交给 {@link formatEntitySaveError}
 *
 * @public
 */
export type EntityWriteOutcome =
  { readonly kind: 'saved' } | { readonly kind: 'conflict' } | { readonly kind: 'rejected'; readonly error: unknown };

/** 拒绝时这条记录的冲突现场 */
interface ConflictState {
  readonly fields: readonly WorkingTreeRecordFieldConflict[];
  readonly current: WorkingTreeRecordBaseline;
}

/**
 * 是不是能力插件的「记录基线已变」
 *
 * @param error - 保存抛出的错误
 *
 * @public
 */
export const isRecordBaselineChangedError = (error: unknown): error is WorkingTreeRecordBaselineChangedError =>
  error instanceof Error && error.name === 'WorkingTreeRecordBaselineChangedError';

/**
 * 是不是能力插件的「预期分支不符」
 *
 * @param error - 保存抛出的错误
 *
 * @public
 */
export const isStaleActiveBranchError = (error: unknown): error is StaleActiveBranchError =>
  error instanceof Error && error.name === 'StaleActiveBranchError';

/** 读出时的基线：落库值的深拷贝（与插件的 `captureWorkingTreeWriteBaseline()` 同口径） */
const baselineOf = (entity: object): WorkingTreeRecordBaseline =>
  structuredClone({ ...(getEntityStatus(entity).origin as Record<string, unknown>) });

/** 此刻的预期分支 */
const readExpectedBranch = async (rxdb: RxDB): Promise<WorkingTreeExpectedBranch> => {
  const status = await rxdb.workingTree.status();
  return { branchId: status.branchId, activationRevision: status.activationRevision };
};

/** 实体实例自带的保存（`EntityBase.save`） */
interface SavableEntity {
  save(): Promise<unknown>;
}

/** 每个库上打开着的守卫（弱引用：表单关掉、守卫被回收之后自然消失），供 {@link renewEntityWriteExpectations} 逐个重新记下预期分支 */
const openGuards = new WeakMap<RxDB, Set<WeakRef<EntityWriteGuard>>>();

/**
 * 用户明确切回表单打开时的那条分支之后，重新记下打开着的表单的预期分支
 *
 * @param rxdb - 表单所在的库
 *
 * @remarks
 * 另一个标签页切走、本页有未保存的输入时，宿主给出「切回原分支」的出路（ADMIN-US-250 AC#2）。切回本身是一次激活，激活次数随之变了，
 * 打开时记下的预期分支按 C13 核对不过；用户既然明确选了回到这条分支，表单就是为它填的，切回之后的位置就是它的预期位置。
 * 默认只动打开在此刻这条分支上的表单：在别的分支上打开的照旧按预期分支不符被拒。没有用户这一步的往返切换（甲 → 乙 → 甲）不调用本函数，
 * 保存照旧被拒。记录基线不动：切走期间这条记录被改了，保存照样进冲突选择。
 *
 * 打开时的预期分支靠一次异步读取记下：页面负载高时读数可能晚于另一个标签页的切换，记下的就是切走之后的（别的）位置，按默认的筛法
 * 这张表单永远「不是为这条分支填的」。宿主知道这个库上打开着的表单都是本页的、只会开在本页所在的那条分支上时，传 `anyBranch` 让它们
 * 不按记下的分支筛，一律按此刻的位置重记。
 *
 * @param options.anyBranch - 宿主确认打开着的表单都是为库此刻所在的分支填的（用户明确选了回到本页的分支，或本机副本修复结束时回到了
 *   本页打开着的分支）：不按打开时记下的分支筛，全部重记
 *
 * @example
 * ```ts
 * await tasks.resume(context); // 宿主切回原分支
 * await renewEntityWriteExpectations(rxdb, { anyBranch: true });
 * ```
 *
 * @public
 */
export async function renewEntityWriteExpectations(
  rxdb: RxDB,
  options: { readonly anyBranch?: boolean } = {}
): Promise<void> {
  const guards = openGuards.get(rxdb);
  const alive = [...(guards ?? [])].flatMap(ref => ref.deref() ?? []);
  if (!alive.length) return;
  const position = await readExpectedBranch(rxdb);
  await Promise.all(alive.map(guard => guard.renewExpectedBranch(position, options.anyBranch)));
}

/**
 * 一个表单会话的写入守卫
 *
 * @remarks
 * 打开表单（建草稿或加载出实例）时造一个，保存一律经 {@link save}。守卫记住打开时的预期分支与基线，
 * 被拒之后保留冲突现场与已有的选择，直到保存成功。
 *
 * @example
 * ```ts
 * const guard = new EntityWriteGuard(rxdb, instance, 'edit');
 * const outcome = await guard.save();
 * if (outcome.kind === 'conflict') render(guard.view(fields, i18n));
 * ```
 *
 * @public
 */
export class EntityWriteGuard {
  readonly #rxdb: RxDB;
  readonly #entity: object;
  /** 打开时的预期分支；库没启用提交能力时为 `undefined`，保存走实体自带的 `save()`，与没有本功能时一致 */
  #expected: Promise<WorkingTreeExpectedBranch> | undefined;
  /** 宿主明确续期过（用户选了「切回原分支」）：续期之后同分支又发生一次激活（另一个标签页跟随）时保存可以自愈重试一次 */
  #renewed = false;
  #baseline: WorkingTreeRecordBaseline | undefined;
  #conflict: ConflictState | null = null;
  readonly #choices = new Map<string, EntityWriteConflictChoice>();

  /** 有待处理的冲突 */
  get hasConflict(): boolean {
    return this.#conflict !== null;
  }

  /** 冲突字段都已选定（没有冲突时为 `true`） */
  get canSave(): boolean {
    return this.#conflict === null || this.#conflict.fields.every(field => this.#choices.has(field.field));
  }

  /**
   * @param rxdb - 实体所在的库
   * @param entity - 表单编辑的实体（草稿或已加载的实例）
   * @param mode - `edit` 拍下基线；`create` 只核对预期分支
   */
  constructor(rxdb: RxDB, entity: object, mode: 'create' | 'edit') {
    this.#rxdb = rxdb;
    this.#entity = entity;
    const capability = rxdb.workingTreeCaptureHook !== undefined;
    this.#expected = capability ? readExpectedBranch(rxdb) : undefined;
    this.#baseline = mode === 'edit' && capability ? baselineOf(entity) : undefined;
    if (!capability) return;
    const guards = openGuards.get(rxdb) ?? new Set<WeakRef<EntityWriteGuard>>();
    for (const ref of guards) if (!ref.deref()) guards.delete(ref);
    guards.add(new WeakRef(this));
    openGuards.set(rxdb, guards);
  }

  /**
   * 库回到这张表单打开时的那条分支之后，按此刻的激活次数重新记下预期分支（{@link renewEntityWriteExpectations} 调用）
   *
   * @param position - 库此刻的位置
   * @param anyBranch - 宿主确认这张表单是为此刻的分支填的：不看打开时记下的分支
   *
   * @remarks
   * 默认打开时记下的分支与此刻的不是同一条时不动：表单不是为这条分支填的。
   */
  async renewExpectedBranch(position: WorkingTreeExpectedBranch, anyBranch = false): Promise<void> {
    const expected = this.#expected;
    if (!expected || (!anyBranch && (await expected).branchId !== position.branchId)) return;
    this.#expected = Promise.resolve(position);
    this.#renewed = true;
  }

  /**
   * 选定一个冲突字段
   *
   * @param field - 字段名
   * @param choice - 保留当前值或使用我的修改
   *
   * @remarks
   * 选择只记下，保存时才落到实体上：选错了可以改，取消表单时实体不会被半截改动污染。
   */
  choose(field: string, choice: EntityWriteConflictChoice): void {
    this.#choices.set(field, choice);
  }

  /**
   * 冲突区的呈现
   *
   * @param formFields - 表单字段配置（取显示名、类型与格式）
   * @param i18n - 文案运行时
   * @returns 没有冲突时为 `null`
   */
  view(formFields: readonly FormFieldConfig[], i18n?: ModelI18n): EntityWriteConflictView | null {
    const conflict = this.#conflict;
    if (!conflict) return null;
    const empty = modelText('detail.conflict.empty', undefined, i18n);
    const fields = conflict.fields.map(item => {
      const config = formFields.find(candidate => candidate.field === item.field);
      const format = (value: unknown): string =>
        formatEntityFieldValue(config?.type ?? 'string', value, config?.format) || empty;
      return {
        field: item.field,
        displayName: config?.displayName ?? item.field,
        original: format(item.baseline),
        current: format(item.current),
        mine: format(item.mine),
        choice: this.#choices.get(item.field) ?? null
      };
    });
    const pending = fields.filter(field => field.choice === null);
    return {
      title: modelText('detail.conflict.title', undefined, i18n),
      fields,
      pendingCount: pending.length,
      pendingMessage: pending.length > 0 ? modelText('detail.conflict.pending', { count: pending.length }, i18n) : '',
      canSave: pending.length === 0,
      firstPendingField: pending[0]?.field ?? null,
      labels: {
        original: modelText('detail.conflict.original', undefined, i18n),
        current: modelText('detail.conflict.current', undefined, i18n),
        mine: modelText('detail.conflict.mine', undefined, i18n),
        keepCurrent: modelText('detail.conflict.keepCurrent', undefined, i18n),
        useMine: modelText('detail.conflict.useMine', undefined, i18n)
      }
    };
  }

  /**
   * 带前置条件保存
   *
   * @returns 见 {@link EntityWriteOutcome}；冲突还没全部选定时直接回 `conflict`，不发写
   *
   * @remarks
   * 有冲突时先把选择落到实体上：「保留当前值」把字段改回拒绝时读到的值，「使用我的修改」不动；
   * 基线换成拒绝时读到的整条记录。两种都还走同一条前置条件，所以选定之后记录又被改了会再次被拒，不会静默覆盖。
   */
  async save(): Promise<EntityWriteOutcome> {
    if (!this.canSave) return { kind: 'conflict' };
    this.#applyChoices();
    let renewed = false;
    for (;;) {
      try {
        await this.#write();
        break;
      } catch (error) {
        // 宿主明确续期过（用户选了「切回原分支」）、库此刻还在表单打开时的那条分支上，只是激活次数又变了一次
        // （另一个标签页跟随切回）：按此刻的激活次数重试一次。没有明确续期的照旧拒绝——甲 → 乙 → 甲 的往返切换保护不变
        if (isStaleActiveBranchError(error) && this.#renewed && !renewed && (await this.#renewExpectedOnSameBranch())) {
          renewed = true;
          continue;
        }
        // 只是别人改了我没动的字段：已取当前值、基线前移，带新基线再写一次（再被拒照样分流）
        if (!this.#mergedUntouched(error)) return this.#reject(error);
      }
    }
    this.#conflict = null;
    this.#choices.clear();
    if (this.#baseline) this.#baseline = baselineOf(this.#entity);
    return { kind: 'saved' };
  }

  /**
   * 库还在表单打开时的那条分支上：按此刻的位置（激活次数）重新记下预期分支。
   *
   * @returns 是否续期了
   */
  async #renewExpectedOnSameBranch(): Promise<boolean> {
    const expected = this.#expected;
    if (!expected) return false;
    const openBranch = (await expected).branchId;
    const position = await readExpectedBranch(this.#rxdb);
    if (position.branchId !== openBranch) return false;
    this.#expected = Promise.resolve(position);
    return true;
  }

  /** 把冲突区的选择落到实体上，基线前移到拒绝时读到的记录 */
  #applyChoices(): void {
    const conflict = this.#conflict;
    if (!conflict) return;
    const target = this.#entity as Record<string, unknown>;
    for (const item of conflict.fields) {
      if (this.#choices.get(item.field) === 'current') target[item.field] = item.current;
    }
    this.#baseline = conflict.current;
  }

  /**
   * 发出这次写
   *
   * @remarks
   * 没启用提交能力时同步调实体自带的 `save()`，不先等一轮：保存的时点与没有本功能时逐字一致。
   */
  #write(): Promise<unknown> {
    const expected = this.#expected;
    if (!expected) return (this.#entity as SavableEntity).save();
    return expected.then(expectedBranch =>
      this.#rxdb.entityManager.save(this.#entity as never, {
        expectedBranch,
        baselines: this.#baseline ? new Map([[this.#entity, this.#baseline]]) : undefined
      })
    );
  }

  /**
   * 能安全合并的拒绝（US-547 AC#5「不冲突的字段能安全合并时自动合并」）：表单会把没改过的字段原样一并写出，别人改了的字段里我的值等于原值的
   * 不是冲突——取当前值。冲突的字段都是这种时，基线前移到拒绝时读到的记录并交回 true（调用方再写一次）；有真冲突时只把我没动过的字段改成
   * 当前值，交回 false，冲突区只问真冲突的字段。
   */
  #mergedUntouched(error: unknown): boolean {
    const conflict = this.#ownConflict(error);
    if (!conflict?.current) return false;
    const target = this.#entity as Record<string, unknown>;
    const untouched = conflict.fields.filter(field => isEqual(field.mine, field.baseline));
    for (const field of untouched) target[field.field] = field.current;
    if (untouched.length < conflict.fields.length) return false;
    this.#baseline = conflict.current;
    return true;
  }

  /** 这条记录自己的「基线已变」冲突；不是或别的记录的为 undefined */
  #ownConflict(error: unknown): WorkingTreeRecordConflict | undefined {
    const id = (this.#entity as { id?: unknown }).id;
    return isRecordBaselineChangedError(error) ?
        error.conflicts.find(item => item.entityId === id && item.reason === 'changed')
      : undefined;
  }

  /** 拒绝分流：本条记录的基线已变进入冲突选择（我没动过的字段已在 {@link EntityWriteGuard.#mergedUntouched} 里取了当前值，不再问），其余原样交回 */
  #reject(error: unknown): EntityWriteOutcome {
    const conflict = this.#ownConflict(error);
    if (!conflict?.current) return { kind: 'rejected', error };
    const open = conflict.fields.filter(field => !isEqual(field.mine, field.baseline));
    const fields = new Set(open.map(field => field.field));
    for (const field of [...this.#choices.keys()]) if (!fields.has(field)) this.#choices.delete(field);
    this.#conflict = { fields: open, current: conflict.current };
    return { kind: 'conflict' };
  }
}
