/** 无详情页外壳依赖的实体详情状态。 */
import {
  EntityFormController,
  type EntityFormControllerOptions,
  type EntityFormSnapshot,
  type EntityFormSubmitResult
} from '../entity-form/headless.js';
import { structuralEqual } from '../structural-equal.js';
import type { DetailTab } from './interfaces.js';

/** 详情页模式、Tab、表单草稿和保存生命周期快照。 */
export interface EntityDetailSnapshot {
  readonly mode: 'view' | 'edit' | 'create';
  readonly activeTab: string;
  readonly tabs: readonly DetailTab[];
  /** 同一详情草稿的表单快照。 */
  readonly form: EntityFormSnapshot;
  readonly saving: boolean;
  readonly error: unknown;
  readonly open: boolean;
}

/** 详情表单输入及初始 Tab 与打开状态。 */
export interface EntityDetailControllerOptions extends EntityFormControllerOptions {
  readonly tabs?: readonly DetailTab[];
  readonly activeTab?: string;
  readonly open?: boolean;
}

type DetailListener = (snapshot: EntityDetailSnapshot, event: { readonly type: string }) => void;

/**
 * 保存的落库回调：收到通过校验的提交结果；返回 `false` 表示这次没有写入（如还有写入冲突待用户选择），
 * 保存随即结束、详情保持打开、不记错误；抛错即保存失败。
 */
export type EntityDetailSaveHandler = (
  result: Extract<EntityFormSubmitResult, { valid: true }>
) => void | boolean | Promise<void | boolean>;

/** 一次保存的结局：已保存、未通过校验、没有写入（回调返回 `false`）或会话已切换。失败另以抛错报告。 */
export type EntityDetailSaveOutcome = 'saved' | 'invalid' | 'declined' | 'superseded';

/** 详情页的 Tab、草稿、保存与取消状态。 */
export class EntityDetailController {
  #tabs: DetailTab[];
  readonly #listeners = new Set<DetailListener>();
  #activeTab: string;
  #saving = false;
  #error: unknown = null;
  #open: boolean;
  #snapshot: EntityDetailSnapshot;
  #unsubscribeForm: () => void;
  #session = 0;
  #savePromise: Promise<EntityFormSubmitResult> | undefined;
  #disposed = false;
  /** 同一详情实例使用的共享表单控制器。 */
  readonly form: EntityFormController;

  /** 读取详情页当前状态。 */
  get snapshot(): EntityDetailSnapshot {
    return this.#snapshot;
  }

  constructor(options: EntityDetailControllerOptions) {
    this.form = new EntityFormController(options);
    this.#tabs = [...(options.tabs ?? [])];
    this.#activeTab = options.activeTab ?? this.#tabs[0]?.key ?? 'basic';
    this.#open = options.open ?? true;
    this.#snapshot = this.#buildSnapshot();
    this.#unsubscribeForm = this.form.subscribe((_snapshot, event) => {
      // 重新校验（含语言变化后刷新文案）与关系候选刷新都不改草稿，不能让进行中的保存会话失效；
      // 草稿变了（输入、解析失败、重置、提交、取消），上一次保存的失败原因随之作废
      if (event.type !== 'validationChanged' && event.type !== 'relatedItemsChanged') {
        this.#session++;
        this.#error = null;
      }
      this.#publish('formChanged');
    });
  }
  /** 订阅详情状态事件，返回取消订阅函数。 */
  subscribe(listener: DetailListener): () => void {
    if (this.#disposed) return () => undefined;
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  /**
   * 替换页签（如元数据、创建链路或语言变了）；与当前页签结构相同时不做任何事。
   * @remarks 页签变了就回到第一个页签（没有页签时为 `basic`），与默认详情组件原来的规则一致，发出 `tabsChanged`。
   */
  setTabs(tabs: readonly DetailTab[]): void {
    this.#assertActive();
    if (structuralEqual(this.#tabs, tabs)) return;
    this.#tabs = [...tabs];
    this.#activeTab = this.#tabs[0]?.key ?? 'basic';
    this.#publish('tabsChanged');
  }
  /** 激活已声明的 Tab，未知 key 会抛错。 */
  selectTab(key: string): void {
    this.#assertActive();
    if (!this.#tabs.some(tab => tab.key === key)) throw new Error(`Unknown detail tab: ${key}`);
    this.#activeTab = key;
    this.#publish('tabChanged');
  }
  /** 沿用表单的严格解析和只读约束修改字段。 */
  setField(field: string, value: unknown): ReturnType<EntityFormController['setField']> {
    this.#assertActive();
    return this.form.setField(field, value);
  }
  /** 校验当前草稿并同步字段错误。 */
  validate(): ReturnType<EntityFormController['validate']> {
    this.#assertActive();
    return this.form.validate();
  }
  /** 恢复最近宿主输入，并使正在保存的旧会话失效。 */
  cancel(): void {
    this.#assertActive();
    this.#session++;
    this.form.cancel();
    this.#publish('cancelled');
  }
  /**
   * 持久化当前草稿；重入、过期会话和销毁后的迟到结果均不会回写界面。
   * @remarks `onSave` 返回 `false` 时这次没有写入：保存结束、详情保持打开、不记错误，发出 `saveDeclined`。
   */
  async save(onSave?: EntityDetailSaveHandler): Promise<EntityFormSubmitResult> {
    this.#assertActive();
    if (this.#savePromise) throw new Error('EntityDetailController save already in progress');
    const result = this.form.submit();
    if (!result.valid) return result;
    const session = this.#session;
    this.#saving = true;
    this.#error = null;
    this.#publish('saving');
    const operation = (async (): Promise<EntityFormSubmitResult> => {
      try {
        // 让 savePromise 先登记，onSave 内部再次调用 save() 也会被拒绝。
        await Promise.resolve();
        const written = await onSave?.(result);
        if (this.#disposed) return result;
        if (session !== this.#session) {
          this.#saving = false;
          this.#publish('saveSuperseded');
          return result;
        }
        if (written === false) {
          this.#saving = false;
          this.#publish('saveDeclined');
          return result;
        }
        this.#saving = false;
        this.#open = false;
        this.form.setData(result.data);
        this.#publish('saved');
        return result;
      } catch (error) {
        if (this.#disposed) throw error;
        this.#saving = false;
        // 与迟到成功同一判据：会话已切换时错误只交给原调用方，不写进当前会话的错误面板
        const current = session === this.#session;
        if (current) this.#error = error;
        this.#publish(current ? 'saveFailed' : 'saveSuperseded');
        throw error;
      }
    })();
    this.#savePromise = operation;
    try {
      return await operation;
    } finally {
      if (this.#savePromise === operation) this.#savePromise = undefined;
    }
  }
  /** 关闭当前详情会话，使迟到保存不能关闭后续会话。 */
  close(): void {
    this.#assertActive();
    this.#session++;
    this.#open = false;
    this.#publish('closed');
  }
  /** 打开一个新的详情会话：进行中的保存迟到的结果不再生效，上一次保存的失败原因随之作废。 */
  open(): void {
    this.#assertActive();
    this.#session++;
    this.#open = true;
    this.#error = null;
    this.#publish('opened');
  }
  /** 释放表单订阅和资源，阻止迟到任务更新。 */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#session++;
    this.#unsubscribeForm();
    this.#listeners.clear();
    this.form.dispose();
  }
  #buildSnapshot(): EntityDetailSnapshot {
    return {
      mode: this.form.snapshot.mode,
      activeTab: this.#activeTab,
      tabs: this.#tabs,
      form: this.form.snapshot,
      saving: this.#saving,
      error: this.#error,
      open: this.#open
    };
  }
  #publish(type: string): void {
    if (this.#disposed) return;
    this.#snapshot = this.#buildSnapshot();
    for (const listener of this.#listeners) listener(this.#snapshot, { type });
  }

  #assertActive(): void {
    if (this.#disposed) throw new Error('EntityDetailController has been disposed');
  }
}

/**
 * 保存详情并给出这次保存的结局。
 *
 * @param detail - 详情控制器
 * @param onSave - 落库回调，返回 `false` 表示没有写入
 * @returns `saved` 只在这次保存真正写入、会话也没有切换时出现，宿主据此关闭弹窗或通知；失败时照旧抛错
 *
 * @example
 * ```typescript
 * if ((await saveEntityDetail(detail, persist)) === 'saved') dialog.close('saved');
 * ```
 */
export async function saveEntityDetail(
  detail: EntityDetailController,
  onSave: EntityDetailSaveHandler
): Promise<EntityDetailSaveOutcome> {
  let outcome: EntityDetailSaveOutcome = 'invalid';
  const settle: Readonly<Record<string, EntityDetailSaveOutcome>> = {
    saved: 'saved',
    saveDeclined: 'declined',
    saveSuperseded: 'superseded'
  };
  const unsubscribe = detail.subscribe((_snapshot, event) => {
    outcome = settle[event.type] ?? outcome;
  });
  try {
    await detail.save(onSave);
    return outcome;
  } finally {
    unsubscribe();
  }
}

/** 创建共享表单草稿和详情生命周期控制器。 */
export function createEntityDetailController(options: EntityDetailControllerOptions): EntityDetailController {
  return new EntityDetailController(options);
}
/** 详情控制器工厂的 headless 别名。 */
export const createEntityDetailHeadless = createEntityDetailController;
