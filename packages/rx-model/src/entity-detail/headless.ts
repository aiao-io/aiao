/** 无详情页外壳依赖的实体详情状态。 */
import type { EntityMetadata } from '@aiao/rx';
import type { Unsubscribable } from 'rxjs';
import { isEditableField } from '../entity-form/editable-field.js';
import type { FormIssue } from '../entity-form/form-issues.js';
import {
  EntityFormController,
  type EntityFormControllerOptions,
  type EntityFormEvent,
  type EntityFormSnapshot,
  type EntityFormSubmitResult,
  type EntityFormValidationEvent
} from '../entity-form/headless.js';
import type { FormValidationResult } from '../entity-form/interfaces.js';
import { buildFormIssues, issueFocusField } from '../entity-form/issue-list.js';
import { onModelI18nChange } from '../i18n-watch.js';
import type { ModelI18n } from '../i18n.js';
import { cloneStructured, structuralEqual } from '../structural-equal.js';
import type { DetailTab } from './interfaces.js';
import { attributeEntitySaveFailure, type EntitySaveFailure } from './save-failure.js';
import { saveFailureIssue } from './save-issue.js';

/** 详情页模式、Tab、表单草稿和保存生命周期快照。 */
export interface EntityDetailSnapshot {
  readonly mode: 'view' | 'edit' | 'create';
  readonly activeTab: string;
  readonly tabs: readonly DetailTab[];
  /** 同一详情草稿的表单快照。 */
  readonly form: EntityFormSnapshot;
  readonly saving: boolean;
  /** 当前会话保存失败的原始异常；没有失败时为 `null`。 */
  readonly error: unknown;
  /** 当前会话保存失败的归因；没有失败、或失败已随修改清除时为 `null`。 */
  readonly saveFailure: EntitySaveFailure | null;
  /** 还没解决的问题：已展示的校验错误与保存失败，按表单顺序，表单级的在最后。 */
  readonly issues: readonly FormIssue[];
  /**
   * 是否显示错误摘要。
   * @remarks 只在提交失败那一刻出现，条件是问题不止一条单字段问题；修到只剩一条单字段问题或清零时收起，下次提交失败才可能再出现。
   * 有两个例外，都是因为字段旁的提示看不见：提交失败时停在关系页签上，单字段问题也出现；
   * 相关字段后来变成只读或隐藏，保存失败只剩表单级提示时也会出现。
   */
  readonly summaryVisible: boolean;
  readonly open: boolean;
}

/** 详情表单输入及初始 Tab 与打开状态。 */
export interface EntityDetailControllerOptions extends EntityFormControllerOptions {
  readonly tabs?: readonly DetailTab[];
  readonly activeTab?: string;
  readonly open?: boolean;
}

/** `result` 只有 `submitRejected` 才带：表单校验没有通过的结果。 */
type DetailListener = (
  snapshot: EntityDetailSnapshot,
  event: { readonly type: string; readonly result?: FormValidationResult }
) => void;

/**
 * 保存的落库回调：收到通过校验的提交结果；返回 `false` 表示这次没有写入（如还有写入冲突待用户选择），
 * 保存随即结束、详情保持打开、不记错误；抛错即保存失败。
 */
export type EntityDetailSaveHandler = (
  result: Extract<EntityFormSubmitResult, { valid: true }>
) => void | boolean | Promise<void | boolean>;

/** 一次保存的附加输入。 */
export interface EntityDetailSaveOptions {
  /**
   * 表单正在编辑的实体，用来把存储约束的拒绝归到字段。
   * @remarks 只在这次保存里使用，控制器不长期持有；不传时约束错误按表单级提示。
   */
  readonly metadata?: EntityMetadata;
}

/** 一次保存的结局：已保存、未通过校验、没有写入（回调返回 `false`）或会话已切换。失败另以抛错报告。 */
export type EntityDetailSaveOutcome = 'saved' | 'invalid' | 'declined' | 'superseded';

/** 摘要接管的情形：有问题，又不能直接定位到唯一的字段 */
const needsSummary = (issues: readonly FormIssue[]): boolean =>
  issues.length > 0 && issueFocusField(issues) === undefined;

/** 表单级问题只有摘要能显示 */
const hasFormLevelIssue = (issues: readonly FormIssue[]): boolean => issues.some(issue => issue.fields.length === 0);

/**
 * 详情页的 Tab、草稿、保存与取消状态。
 * @remarks
 * 「换会话」与「改草稿」分开计。换数据、换模式、取消、`open()` 与 `close()` 开始新会话：问题清空，迟到的保存结果不再生效。
 * 改草稿不换会话：只清除与被改字段相关的保存失败，没有归到字段的失败改任意字段即清除；字段配置、语言、关系候选变化两者都不算。
 */
export class EntityDetailController {
  #tabs: DetailTab[];
  readonly #listeners = new Set<DetailListener>();
  #activeTab: string;
  #saving = false;
  #failure: EntitySaveFailure | null = null;
  /** 最近一次提交失败要求出摘要，且从那以后问题一直没有修到不需要它 */
  #summary = false;
  #open: boolean;
  #snapshot: EntityDetailSnapshot;
  #unsubscribeForm: () => void;
  readonly #i18n?: ModelI18n;
  readonly #language: Unsubscribable;
  #session = 0;
  /** 草稿改过的次数 */
  #draft = 0;
  /** 当前会话最近一次失败的提交发出时草稿改过的次数；之后又改过草稿就不再移动焦点，没有提交失败过时为 `null` */
  #failedDraft: number | null = null;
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
    this.#i18n = options.i18n;
    this.#tabs = [...(options.tabs ?? [])];
    this.#activeTab = options.activeTab ?? this.#tabs[0]?.key ?? 'basic';
    this.#open = options.open ?? true;
    this.#snapshot = this.#buildSnapshot();
    this.#unsubscribeForm = this.form.subscribe((_snapshot, event) => this.#onFormEvent(event));
    // 回调不能写在构造函数里：与上面引用 this 的箭头函数共用一个上下文，会让翻译运行时持有本实例（见 onModelI18nChange）
    this.#language = onModelI18nChange(options.i18n, this, EntityDetailController.#refreshSaveIssue);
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
  /**
   * 定位字段：先切到表单页签，再请求表单聚焦（`focusRequested`）。
   * @throws 字段不存在时抛错；只读、隐藏的字段与查看模式下既不切页签也不定位。
   */
  focusField(field: string): void {
    this.#assertActive();
    const state = this.form.getFieldState(field);
    if (state && !state.readonly && isEditableField(state.config)) this.#showForm();
    this.form.requestFocus(field);
  }
  /**
   * 提交失败后移动焦点；在 `submitRejected`、`saveFailed` 之后、界面渲染完成时调用。
   * @returns `field` 表示已请求聚焦唯一出错的字段；`summary` 表示应由调用方聚焦摘要；`null` 表示不要动焦点：
   * 当前会话没有提交失败过、问题已经清零、摘要没有显示，或提交之后用户又改过草稿。
   */
  focusIssues(): 'field' | 'summary' | null {
    this.#assertActive();
    if (this.#draft !== this.#failedDraft) return null;
    const { issues, summaryVisible } = this.#snapshot;
    const field = issueFocusField(issues);
    if (field === undefined) return summaryVisible ? 'summary' : null;
    this.focusField(field);
    return 'field';
  }
  /** 恢复最近宿主输入，并使正在保存的旧会话失效。 */
  cancel(): void {
    this.#assertActive();
    this.#startSession();
    this.form.cancel();
    this.#publish('cancelled');
  }
  /**
   * 持久化当前草稿；重入、过期会话和销毁后的迟到结果均不会回写界面。
   * @remarks `onSave` 返回 `false` 时这次没有写入：保存结束、详情保持打开、不记错误，发出 `saveDeclined`。
   * 失败照旧抛给调用方；仍属于当前会话时另记进快照的 `error`、`saveFailure` 与 `issues`，发出 `saveFailed`。
   * 保存期间改过草稿的：归到字段的失败只在这些字段仍是提交时的值才记，没有归到字段的照常记。
   */
  async save(onSave?: EntityDetailSaveHandler, options: EntityDetailSaveOptions = {}): Promise<EntityFormSubmitResult> {
    this.#assertActive();
    if (this.#savePromise) throw new Error('EntityDetailController save already in progress');
    const result = this.form.submit();
    if (!result.valid) return result;
    const session = this.#session;
    const draft = this.#draft;
    // 落库回调拿到的是同一个对象，可能就地改写它
    const submitted = cloneStructured(result.data);
    this.#saving = true;
    this.#publish('saving');
    const operation = (async (): Promise<EntityFormSubmitResult> => {
      try {
        // 让 savePromise 先登记，onSave 内部再次调用 save() 也会被拒绝。
        await Promise.resolve();
        const written = await onSave?.(result);
        if (this.#disposed) return result;
        if (session !== this.#session || draft !== this.#draft) {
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
        const failure = attributeEntitySaveFailure(error, submitted, options.metadata);
        // 会话已切换，或相关字段已经不是提交时的值：错误只交给原调用方，不给不同的新值挂上旧失败
        const current = session === this.#session && (draft === this.#draft || this.#stillApplies(failure));
        if (current) this.#recordFailure(failure, draft);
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
  /** 关闭当前详情会话，使迟到保存不能关闭后续会话；已展示的问题随之清空。 */
  close(): void {
    this.#assertActive();
    this.#startSession();
    this.#open = false;
    this.form.resetVisibility();
    this.#publish('closed');
  }
  /** 打开一个新的详情会话：进行中的保存迟到的结果不再生效，上一次会话已展示的问题随之清空。 */
  open(): void {
    this.#assertActive();
    this.#startSession();
    this.#open = true;
    this.form.resetVisibility();
    this.#publish('opened');
  }
  /** 释放表单订阅和资源，阻止迟到任务更新。 */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#session++;
    this.#language.unsubscribe();
    this.#unsubscribeForm();
    this.#listeners.clear();
    this.form.dispose();
  }

  /** 表单只在有校验错误时才因语言变化发事件；只有保存失败时由这里更新文案 */
  static #refreshSaveIssue(detail: EntityDetailController): void {
    if (detail.#failure) detail.#publish('issuesChanged');
  }

  #onFormEvent(event: EntityFormEvent | EntityFormValidationEvent): void {
    switch (event.type) {
      case 'focusRequested':
        return;
      case 'reset':
        if (event.reason !== 'fields') this.#startSession();
        break;
      case 'cancelled':
        this.#startSession();
        break;
      case 'fieldChanged':
        this.#draftChanged(event.event.field);
        break;
      case 'validationErrors':
        for (const { field } of event.result.errors) this.#draftChanged(field);
        break;
      case 'submitted':
        this.#failure = null;
        break;
      case 'submitRejected':
        this.#recordFailure(null, this.#draft);
        this.#publish(event.type, event.result);
        return;
    }
    this.#publish('formChanged');
  }

  #startSession(): void {
    this.#session++;
    this.#failure = null;
    this.#failedDraft = null;
  }

  /** 改了草稿：没有归到可编辑字段的失败、与这个字段相关的失败随之清除 */
  #draftChanged(field: string): void {
    this.#draft++;
    const located = this.#saveIssue()?.fields.length;
    if (!located || this.#failure?.fields.includes(field)) this.#failure = null;
  }

  /** 保存期间改过草稿之后，这次失败对现在的草稿是否仍然成立 */
  #stillApplies(failure: EntitySaveFailure): boolean {
    if (this.#issueOf(failure).fields.length === 0) return true;
    return failure.fields.every(name => {
      const state = this.form.getFieldState(name);
      return !state || (!('rawInput' in state) && structuralEqual(state.value, failure.submitted[name]));
    });
  }

  /** 一次提交失败：记下归因（校验没通过时没有），从这一刻起可以出摘要、移焦点 */
  #recordFailure(failure: EntitySaveFailure | null, draft: number): void {
    this.#failure = failure;
    this.#failedDraft = draft;
    this.#summary = true;
  }

  #issueOf(failure: EntitySaveFailure): FormIssue {
    return saveFailureIssue(failure, this.form.snapshot.fields, this.#i18n);
  }

  #saveIssue(): FormIssue | null {
    return this.#failure && this.#issueOf(this.#failure);
  }

  /** 切到表单页签；已经在表单页签时不动 */
  #showForm(): void {
    if (this.#tabs.some(tab => tab.key === this.#activeTab && tab.type === 'form')) return;
    const tab = this.#tabs.find(({ type }) => type === 'form');
    if (tab) this.selectTab(tab.key);
  }

  /** 停在关系页签上，看不到字段旁的提示；没有页签时就是停在表单上 */
  #formCovered(): boolean {
    return this.#tabs.some(tab => tab.key === this.#activeTab && tab.type !== 'form');
  }

  /** 提交失败后要不要摘要：不能直接定位到唯一字段，或者字段旁的提示此刻看不见 */
  #wantsSummary(issues: readonly FormIssue[]): boolean {
    return needsSummary(issues) || (issues.length > 0 && this.#formCovered());
  }

  #buildSnapshot(): EntityDetailSnapshot {
    const form = this.form.snapshot;
    const issues = buildFormIssues(form.fields, form.visibleErrors, this.#saveIssue());
    return {
      mode: form.mode,
      activeTab: this.#activeTab,
      tabs: this.#tabs,
      form,
      saving: this.#saving,
      error: this.#failure ? this.#failure.cause : null,
      saveFailure: this.#failure,
      issues,
      summaryVisible: hasFormLevelIssue(issues) || (this.#summary && this.#wantsSummary(issues)),
      open: this.#open
    };
  }

  #publish(type: string, result?: FormValidationResult): void {
    if (this.#disposed) return;
    this.#snapshot = this.#buildSnapshot();
    this.#summary = this.#snapshot.summaryVisible;
    for (const listener of this.#listeners) listener(this.#snapshot, { type, ...(result && { result }) });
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
 * @param options - 附加输入；传 `metadata` 才能把存储约束的拒绝归到字段
 * @returns `saved` 只在这次保存真正写入、会话也没有切换时出现，宿主据此关闭弹窗或通知；失败时照旧抛错
 *
 * @example
 * ```typescript
 * const metadata = getEntityMetadata(Asset);
 * if ((await saveEntityDetail(detail, persist, { metadata })) === 'saved') dialog.close('saved');
 * ```
 */
export async function saveEntityDetail(
  detail: EntityDetailController,
  onSave: EntityDetailSaveHandler,
  options?: EntityDetailSaveOptions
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
    await detail.save(onSave, options);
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
