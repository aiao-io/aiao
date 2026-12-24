import { AiaoRx, getEntityMetadata, type EntityMetadata, type EntityType } from '@aiao/rx';
import type {
  DetailTableTab,
  EntityFormData,
  EntityInstance,
  EntityWriteConflictChoice,
  EntityWriteOutcome,
  FormFieldChangeEvent,
  FormFieldConfig,
  FormMode,
  FormValidationResult,
  RelatedEntityProvider,
  RelationFieldActionContext
} from '@aiao/rx-model';
import {
  buildDetailTabs,
  buildFormFields,
  buildRelationFixedFormData,
  buildRelationFixedQuery,
  createEntityDetailController,
  createEntityDirtyTracker,
  EntityEditSession,
  entityToFormData,
  EntityWriteGuard,
  firstErrorField,
  localizeEntityFormFields,
  localizeEntityMetadata,
  saveEntityDetail,
  saveIssueFieldErrors,
  structuralEqual,
  trackSubmitFocus,
  type EntityDetailController,
  type EntityFormController
} from '@aiao/rx-model';
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import type { TemplateRef } from '@angular/core';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ErrorHandler,
  forwardRef,
  inject,
  Injector,
  input,
  output,
  signal,
  untracked,
  viewChild,
  type EffectCleanupRegisterFn,
  type InputSignal,
  type OnDestroy
} from '@angular/core';
import { Button } from '@ui-sdk/angular/button';
import { Tabs, TabsList, TabsPanel, TabsTab, type TabsValueChange } from '@ui-sdk/angular/tabs';
import { entityDialogContainer } from '../entity-dialog/entity-dialog-container';
import { EntityDialogComponent } from '../entity-dialog/entity-dialog.component';
import { EntityFormComponent } from '../entity-form/rx-entity-form-angular';
import { EntityListComponent } from '../entity-list/entity-list.component';
import { useModelI18n } from '../i18n';
import { EntityIssueSummaryComponent } from './entity-issue-summary';
import { EntityWriteConflictComponent } from './entity-write-conflict';

/** CDK Dialog 传入的数据结构 */
export interface EntityDetailDialogData {
  metadata: EntityMetadata;
  formFields: FormFieldConfig[];
  formData: EntityFormData;
  formMode: FormMode;
  /** 编辑模式：按 id 从 Repository 加载实体实例；缺省时表单数据为纯透传 */
  entityId?: string;
  /** 已打开详情对话框的记录 id 栈（含当前记录），关系 tab 列表据此阻断无限套娃 */
  editChain?: string[];
  relatedEntityProvider?: RelatedEntityProvider;
  /** 渲染可编辑关联字段的扩展操作。 */
  relationFieldAction?: TemplateRef<RelationFieldActionContext>;
  /** 预填充的外键数据（不可编辑），用于级联新增场景 */
  fixedFormData?: EntityFormData;
  /** 委托保存：不创建草稿实体，仅 emit formSubmitted 让调用方处理 */
  delegateSave?: boolean;
  /** 创建链路中的实体类型（namespace:name），用于阻断循环创建 */
  creationChain?: string[];
}

let nextDetailId = 0;

/** 编辑目标：实体类、id、表单模式任一变化都是新目标（数据库经 DI 注入，组件生命周期内不变）。 */
interface EditTarget {
  readonly cls: EntityType | null;
  readonly id: string | undefined;
  readonly mode: FormMode;
}

/** 编辑目标的加载结果：实例、它的编辑会话与失败原因都只属于 `target`，目标一换即失效。 */
interface EditLoad {
  readonly target: EditTarget;
  readonly instance: EntityInstance | null;
  /**
   * 这条记录的编辑会话（US-105）：实例是共享的，宿主数据取打开时的快照，只写用户改过的字段，
   * 换记录、取消与销毁时还原没有落库的写入。编辑的写入守卫也在里面。
   */
  readonly session: EntityEditSession | null;
  readonly error: string | null;
}

const sameEditTarget = (a: EditTarget, b: EditTarget): boolean => a.cls === b.cls && a.id === b.id && a.mode === b.mode;

/**
 * 写入守卫的结局交给详情控制器：已保存即写入；有冲突待选时没有写入（冲突区另行呈现，不记错误）；被拒即保存失败。
 */
const settleWrite = (outcome: EntityWriteOutcome): boolean => {
  if (outcome.kind === 'rejected') throw outcome.error;
  return outcome.kind === 'saved';
};

/** 加载失败：可读原因进错误摘要。 */
const loadErrorMessage = (error: unknown): string =>
  `加载失败：${error instanceof Error ? error.message : String(error)}`;

/**
 * Tab 式实体详情组件：基础表单 Tab + 每个一对多/多对多关系一个表格 Tab；
 * create 模式先生成内存草稿实体，校验通过并保存时才落库；
 * edit 模式按 `entityId`（路由输入或 DIALOG_DATA）从 Repository 加载实例，保存时内部落库。
 * 关系 Tab 内嵌的实体列表可继续打开子实体详情对话框（套娃），由 `editChain` 阻断环。
 *
 * 页签、表单草稿与保存会话（保存中、失败原因、迟到结果作废）都在 `@aiao/rx-model` 的详情控制器里（US-403 AC#14），
 * 默认表单直接用它的 `form`，草稿只有一份；字段错误、摘要与提交失败后的焦点也由它决定（US-105）。
 * 这里负责从库加载实例、草稿实体、写入守卫与冲突区。
 */
@Component({
  selector: 'rx-entity-detail',
  imports: [
    Button,
    EntityFormComponent,
    // 实体列表静态引用本组件（打开详情与新建对话框），两者互相引用
    forwardRef(() => EntityListComponent),
    EntityDialogComponent,
    EntityIssueSummaryComponent,
    EntityWriteConflictComponent,
    Tabs,
    TabsList,
    TabsPanel,
    TabsTab
  ],
  templateUrl: './entity-detail.html',
  styleUrl: './entity-detail.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class EntityDetailComponent implements OnDestroy {
  readonly #modelBinding = useModelI18n();

  readonly #dialogRef = inject(DialogRef, { optional: true });
  readonly #dialogData = inject(DIALOG_DATA, { optional: true }) as EntityDetailDialogData | null;
  readonly #rx = inject(AiaoRx, { optional: true }) as AiaoRx | null;
  readonly #errorHandler = inject(ErrorHandler);
  readonly #injector = inject(Injector);
  /** 保存开始之后用户有没有把焦点移到别处；每次保存开始时重设 */
  #submitFocusMoved!: () => boolean;

  /** 创建模式下的草稿实体实例（立即创建，不保存） */
  #draftEntity: EntityInstance | null = null;
  /** 建草稿那一刻的表单数据：保存成功清掉草稿之后仍是这一份，表单不会因此被重置 */
  readonly #draftBaseline = signal<EntityFormData | null>(null);
  /** 详情控制器：页签、表单草稿与保存会话，构造期按 DIALOG_DATA 建好，之后由 effect 同步输入 */
  readonly #detail: EntityDetailController;
  /** 详情控制器每发布一次递增，带动快照重读 */
  readonly #detailVersion = signal(0);
  readonly #detailSnapshot = computed(() => {
    this.#detailVersion();
    return this.#detail.snapshot;
  });

  /** 未保存输入（`dirtyChange`）的判定：表单字段变化、关系列表的报告与会话边界交给它，这里只接线。 */
  readonly #dirty = createEntityDirtyTracker();
  readonly #releaseDirty = this.#dirty.subscribe(dirty => this.dirtyChange.emit(dirty));

  // 根据 namespace + name 查找对应实体类
  readonly #entityCls = computed<EntityType | null>(() => {
    const rx = this.#rx;
    if (!rx) return null;
    const ns = this.namespace();
    const nm = this.name();
    if (!ns || !nm) return null;
    return (
      rx.config.entities.find(cls => {
        const meta = getEntityMetadata(cls);
        return meta.namespace === ns && meta.name === nm;
      }) ?? null
    );
  });

  /** Dialog / metadata input 传入的实体类（根据 metadata 查找） */
  readonly #entityClsFromDialog = computed<EntityType | null>(() => {
    const rx = this.#rx;
    const meta = this.metadata() ?? this.#dialogData?.metadata;
    if (!rx || !meta) return null;
    return (
      rx.config.entities.find(cls => {
        const m = getEntityMetadata(cls);
        return m.namespace === meta.namespace && m.name === meta.name;
      }) ?? null
    );
  });

  readonly #metadataFromRouteInputs = computed<EntityMetadata | null>(() => {
    const cls = this.#entityCls();
    return cls ? getEntityMetadata(cls) : null;
  });

  readonly #formFieldsFromRouteInputs = computed<FormFieldConfig[] | null>(() => {
    const meta = this.#metadataFromRouteInputs();
    if (!meta) return null;
    return buildFormFields(meta, this.formModeValue, this.modelI18n);
  });

  /** 当前编辑目标；字段都没变时保持同一个对象，加载结果凭对象身份认领目标。 */
  readonly #editTarget = computed<EditTarget>(
    () => ({
      cls: this.#entityCls() ?? this.#entityClsFromDialog(),
      id: this.entityId() ?? this.#dialogData?.entityId,
      mode: this.formModeValue
    }),
    { equal: sameEditTarget }
  );

  /** 最近一次加载结果（带着所属目标），由加载 effect 写入。 */
  readonly #editLoad = signal<EditLoad | null>(null);

  /** 属于当前目标的加载结果：目标一变立即为空，不等旧查询退订、新查询发射。 */
  readonly #currentLoad = computed<EditLoad | null>(() => {
    const load = this.#editLoad();
    return load?.target === this.#editTarget() ? load : null;
  });

  readonly #entityInstance = computed<EntityInstance | null>(() => this.#currentLoad()?.instance ?? null);
  readonly #editSession = computed<EntityEditSession | null>(() => this.#currentLoad()?.session ?? null);
  /** 编辑保存成功或取消后递增：宿主数据从编辑会话重取 */
  readonly #hostRevision = signal(0);

  /**
   * 写入守卫（US-547）：实例加载出来、草稿建出来的那一刻记下预期分支与基线，保存一律经它带前置条件。
   * 实例与草稿换了就换一个守卫，旧的冲突现场随之作废。编辑的守卫在编辑会话里。
   */
  readonly #draftGuard = computed(() => {
    const draft = this.draftEntitySignal();
    return this.#rx && draft ? new EntityWriteGuard(this.#rx, draft, 'create') : null;
  });
  readonly #writeGuard = computed(() =>
    this.isCreateMode() ? this.#draftGuard() : (this.#editSession()?.guard ?? null)
  );
  /** 守卫是可变对象：选定、被拒之后递增，冲突区随之重算 */
  readonly #conflictRevision = signal(0);

  /**
   * 宿主给表单的数据：草稿在（create 模式，或临时切走模式而草稿还留着）时是建草稿那一刻的数据（委托保存时只有固定外键），
   * edit 模式是已加载实例的快照，其余透传。用户的输入在详情控制器的表单草稿里，宿主数据结构变了才重置它。
   */
  readonly #hostFormData = computed<EntityFormData>(() => {
    const fixed = this.fixedFormDataValue;
    const session = this.#editSession();
    const drafting = this.isCreateMode() || this.draftEntitySignal() !== null;
    this.#hostRevision();
    if (session && !drafting) return session.hostData(this.formFieldsValue);
    const base = drafting ? (this.#draftBaseline() ?? {}) : (this.formData() ?? this.#dialogData?.formData ?? {});
    return fixed ? { ...base, ...fixed } : base;
  });

  private readonly summary = viewChild(EntityIssueSummaryComponent);

  /** 加载失败原因（编辑实体查询报错）：实体未就绪期间只剩取消可用，原因需可见。 */
  protected readonly loadError = computed<string | null>(() => this.#currentLoad()?.error ?? null);

  /**
   * 编辑目标未就绪（查询未发射或已失败）：拦截提交，表单内部动作隐藏，tabs 下方只留取消。
   * 没有注入数据库时无从加载，`entityId` 只随表单数据透传，不算等待。
   */
  protected readonly isEditPending = computed(
    () => this.#rx !== null && !this.isCreateMode() && !!this.#editTarget().id && this.#entityInstance() === null
  );

  /** 写入冲突区：没有冲突时为 `null` */
  protected readonly conflictView = computed(() => {
    this.#conflictRevision();
    return this.#writeGuard()?.view(this.formFieldsValue, this.modelI18n) ?? null;
  });
  /** 还有冲突字段待选：保存不可用 */
  protected readonly conflictPending = computed(() => {
    const view = this.conflictView();
    return view !== null && !view.canSave;
  });
  /** 详情控制器的问题清单，摘要按它渲染 */
  protected readonly issues = computed(() => this.#detailSnapshot().issues);
  protected readonly summaryVisible = computed(() => this.#detailSnapshot().summaryVisible);
  /** 存储约束的拒绝归到的字段，交给表单显示在控件旁；表单自己校验出的错误由它自己显示。 */
  protected readonly saveFieldErrors = computed(() => saveIssueFieldErrors(this.issues()));
  /** 交给默认表单的控制器：草稿只有这一份 */
  protected readonly detailForm = computed<EntityFormController>(() => this.#detail.form);

  // 路由参数输入（与 namespace/name/entityId 路由参数绑定）
  readonly namespace = input<string>();
  readonly name = input<string>();
  readonly entityId = input<string>();

  /** 唯一的 radio group name，避免多个 EntityDetailComponent 实例之间的 radio 冲突 */
  readonly tabGroupName = `detail-tabs-${nextDetailId++}`;

  // 直接绑定输入
  readonly metadata: InputSignal<EntityMetadata | undefined> = input<EntityMetadata | undefined>(undefined);
  readonly formFields = input<FormFieldConfig[]>();
  readonly formData = input<EntityFormData>();
  readonly formMode = input<FormMode | undefined>(undefined);
  readonly relatedEntityProvider = input<RelatedEntityProvider>();
  readonly relationFieldAction = input<TemplateRef<RelationFieldActionContext>>();

  /**
   * 已打开详情对话框的记录 id 栈（含当前记录）的 input。
   *
   * @remarks 绑定名是 `editChain`，与 React / Vue 的同名 prop 对齐；同名类成员 `editChain`
   * 是 input 与 DIALOG_DATA 合并后的有效值（main 起就公开），所以 input 以别名声明。
   */
  readonly editChainInput = input<string[] | undefined>(undefined, { alias: 'editChain' });

  /** 预填充的外键数据（不可编辑），用于级联新增场景 */
  readonly fixedFormData = input<EntityFormData>();

  /** 委托保存：不创建草稿实体，仅 emit formSubmitted 让调用方处理 */
  readonly delegateSave = input<boolean>();

  /**
   * 祖先创建链路（实体类型 `namespace:name`）的 input，用于阻断循环创建。
   *
   * @remarks 绑定名是 `creationChain`，与 React / Vue 的同名 prop 对齐；同名类成员 `creationChain`
   * 是追加了当前实体之后的有效链路（main 起就公开），所以 input 以别名声明。
   */
  readonly creationChainInput = input<string[] | undefined>(undefined, { alias: 'creationChain' });

  readonly formSubmitted = output<EntityFormData>();
  /** 新记录实际保存成功后，返回记录 ID。 */
  readonly formCreated = output<string>();
  readonly formCancelled = output<void>();
  readonly fieldChanged = output<FormFieldChangeEvent>();
  readonly validationErrors = output<FormValidationResult>();

  /**
   * 是否有未保存输入，状态变化时输出。
   *
   * @remarks
   * 未保存输入指表单里还没保存的取值（改回原值就不算），以及关系页签里嵌套列表报告的同类输入与本地草稿；
   * 判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`。输入即算，不等失焦。
   * 保存成功、把输入交给宿主（`formSubmitted`）、取消，以及编辑目标换了（旧目标上的输入随表单一起作废）都回到 `false`；
   * 销毁时仍是 `true` 就在 `ngOnDestroy` 里补发 `false`。实体列表据此汇总成自己的 `dirtyChange`。
   */
  readonly dirtyChange = output<boolean>();

  /** 是否使用外部保存模式（create 模式下，保存/取消按钮在 tabs 下面，而非 form 内） */
  readonly isCreateMode = computed(() => this.formModeValue === 'create');

  /** 当前表单编辑数据：详情控制器里的草稿（create 模式下即用户输入） */
  readonly draftFormData = computed<EntityFormData>(() => this.#detailSnapshot().form.data);

  /** 暴露草稿实体给模板（关系 tab 的 entity-list 需要） */
  readonly draftEntitySignal = signal<EntityInstance | null>(null);

  /** 父实体（草稿或已保存实例），用于关系 tab 的 entity-list */
  readonly parentEntityForRelation = computed<EntityInstance | null>(() => {
    return this.draftEntitySignal() ?? this.#entityInstance();
  });

  /** 弹框标题 */
  readonly dialogTitle = computed(() => {
    const meta = this.metadataValue;
    const mode = this.formModeValue;
    const name = meta?.displayName ?? meta?.name ?? '';
    return mode === 'create' ? this.t('text.ec43629967', { p0: name }) : name;
  });

  /** 创建链路：当前实体 + 祖先链路，传递给子 entity-list 以阻断循环创建（祖先链路 input 优先，缺省回退 DIALOG_DATA） */
  readonly creationChain = computed<string[]>(() => {
    const parentChain = this.creationChainInput() ?? this.#dialogData?.creationChain ?? [];
    if (!this.isCreateMode()) return parentChain;
    const meta = this.metadataValue;
    if (!meta) return parentChain;
    const key = `${meta.namespace}:${meta.name}`;
    return parentChain.includes(key) ? parentChain : [...parentChain, key];
  });

  /** 已打开详情对话框的记录 id 栈（input 优先，缺省回退 DIALOG_DATA，含当前记录），关系 tab 列表据此阻断无限套娃 */
  readonly editChain = computed<string[]>(() => this.editChainInput() ?? this.#dialogData?.editChain ?? []);

  /** 当前活动关系 tab 的 relationName（用于子实体注册关系） */
  readonly activeRelationName = computed<string | undefined>(() => {
    const tab = this.activeTab();
    return tab?.type === 'table' ? (tab as DetailTableTab).relationName : undefined;
  });

  readonly tabs = computed(() => {
    const meta = this.metadataValue;
    if (!meta) return [];
    const chain = this.creationChain();

    this.t('detail.basic');
    return buildDetailTabs(meta, this.modelI18n).filter(tab => {
      if (tab.type !== 'table') return true;
      const t = tab as DetailTableTab;
      const key = `${t.relatedNamespace}:${t.relatedEntityName}`;
      return !chain.includes(key);
    });
  });
  /** 当前页签：详情控制器管着，页签内容变了（换实体、创建链路或语言）就回到第一个 */
  readonly activeTabKey = computed<string>(() => this.#detailSnapshot().activeTab);

  readonly activeTab = computed(() => this.tabs().find(t => t.key === this.activeTabKey()));

  // 公开访问器 - 优先级：直接 input > 路由推导 > dialog data。
  // 三者都缺（独立使用且路由参数解析不到实体）时与 React / Vue 一致降级为 undefined / []，
  // 不在模板变更检测里抛 TypeError
  get metadataValue(): EntityMetadata | undefined {
    const source = this.metadata() ?? this.#metadataFromRouteInputs() ?? this.#dialogData?.metadata;
    return source ? localizeEntityMetadata(source, this.modelI18n) : undefined;
  }

  get formFieldsValue(): FormFieldConfig[] {
    const sourceFields = this.formFields() ?? this.#formFieldsFromRouteInputs() ?? this.#dialogData?.formFields ?? [];
    const metadata = this.metadataValue;
    const fields = metadata ? localizeEntityFormFields(metadata, sourceFields, this.modelI18n) : sourceFields;
    const fixed = this.fixedFormDataValue;
    if (!fixed) return fields;
    return fields.map(f => (f.field in fixed ? { ...f, readonly: true } : f));
  }

  /** 表单数据：create 模式是详情控制器里的草稿（含用户输入），其余是宿主数据（已加载实例或透传） */
  get formDataValue(): EntityFormData {
    return this.isCreateMode() ? this.#detailSnapshot().form.data : this.#hostFormData();
  }

  get formModeValue(): FormMode {
    return this.formMode() ?? this.#dialogData?.formMode ?? 'edit';
  }

  get relationFieldActionValue(): TemplateRef<RelationFieldActionContext> | undefined {
    return this.relationFieldAction() ?? this.#dialogData?.relationFieldAction;
  }

  get relatedEntityProviderValue(): RelatedEntityProvider | undefined {
    return this.relatedEntityProvider() ?? this.#dialogData?.relatedEntityProvider;
  }

  /** 预填充外键数据（input 优先，缺省回退 DIALOG_DATA） */
  get fixedFormDataValue(): EntityFormData | undefined {
    return this.fixedFormData() ?? this.#dialogData?.fixedFormData;
  }

  /** 是否委托保存（input 优先，缺省回退 DIALOG_DATA） */
  get delegateSaveValue(): boolean {
    return this.delegateSave() ?? this.#dialogData?.delegateSave ?? false;
  }

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  constructor() {
    // create 模式草稿实体生命周期。DIALOG_DATA 在构造期就齐了：同步建草稿，
    // Dialog.open() 返回时调用方即可读到（React 端 useState 初始化同一时机）。
    this.#ensureDraftEntity(this.formModeValue, this.delegateSaveValue, this.#entityClsFromDialog());
    // 详情控制器同样在构造期按 DIALOG_DATA 建好；独立使用语境的 inputs 由下方 effect 同步
    this.#detail = createEntityDetailController({
      fields: this.formFieldsValue,
      data: untracked(this.#hostFormData),
      mode: this.formModeValue,
      i18n: this.modelI18n,
      relatedEntityProvider: this.relatedEntityProviderValue,
      tabs: untracked(this.tabs)
    });
    const stopDetail = this.#detail.subscribe((snapshot, event) => {
      this.#detailVersion.update(version => version + 1);
      this.#dirty.setSource(
        'unparsed',
        snapshot.form.fieldStates.some(state => 'rawInput' in state)
      );
      if (event.type === 'submitRejected') this.#settleIssueFocus(() => false);
      else if (event.type === 'saveFailed') this.#settleIssueFocus(this.#submitFocusMoved);
    });
    inject(DestroyRef).onDestroy(() => {
      stopDetail();
      this.#detail.dispose();
    });
    effect(() => this.#detail.form.setFields(this.formFieldsValue));
    effect(() => this.#detail.form.setMode(this.formModeValue));
    // provider 常读信号（如关联列表）：在 effect 里重读候选，信号变化即刷新
    effect(() => this.#detail.form.setRelatedEntityProvider(this.relatedEntityProviderValue));
    effect(() => this.#detail.setTabs(this.tabs()));
    // 宿主数据结构相同时不重置已有输入
    effect(() => this.#detail.form.setData(this.#hostFormData()));
    // 编辑目标或草稿换了：开一个新会话，进行中的保存迟到的结果不再关闭对话框、发事件或显示错误
    let sessionTarget = untracked(this.#editTarget);
    let sessionDraft = untracked(this.draftEntitySignal);
    effect(() => {
      const target = this.#editTarget();
      const draft = this.draftEntitySignal();
      if (target === sessionTarget && draft === sessionDraft) return;
      sessionTarget = target;
      sessionDraft = draft;
      untracked(() => this.#detail.open());
    });
    // 独立使用语境的 inputs 要到首次变更检测才写入，由 effect 补建。只追踪与 Vue 端 watch 相同的
    // 触发源（metadata 及其实体类 / formMode / delegateSave），且先读触发源再进 untracked：
    // 草稿存续期间的重跑不会丢依赖；formData / fixedFormData / formFields 只在建草稿那一刻取值，
    // 改动它们不会再建草稿。保存或取消后，触发源再变（换实体、切模式）才开始新一轮创建。
    effect(() => {
      const mode = this.formModeValue;
      const delegateSave = this.delegateSaveValue;
      const cls = this.#entityClsFromDialog();
      untracked(() => this.#ensureDraftEntity(mode, delegateSave, cls));
    });
    // edit 模式按目标加载实例：目标一变（或组件销毁）先作废旧会话、退订旧查询，再订阅新目标
    effect(onCleanup => {
      const target = this.#editTarget();
      untracked(() => this.#loadEditTarget(target, onCleanup));
    });
  }

  /**
   * 取消未保存输入的订阅：仍是 `true` 就补发 `false`。
   * @remarks 放在 `ngOnDestroy` 而不是 `DestroyRef` 回调：Angular 先调 `ngOnDestroy`，再清理模板监听与输出，
   * 这时发出的 `false` 宿主还收得到。
   */
  ngOnDestroy(): void {
    this.#releaseDirty();
  }

  selectTab(key: string): void {
    const targetTab = this.tabs().find(t => t.key === key);
    if (this.isCreateMode() && targetTab?.type === 'table') {
      const result = this.#detail.validate();
      if (!result.valid) {
        this.onValidationErrors(result);
        const errorField = firstErrorField(this.#detail.snapshot.form);
        if (errorField !== undefined) this.focusField(errorField);
        return;
      }
      this.#syncDraftEntity();
    }
    this.#detail.selectTab(key);
  }

  /** 整体替换表单草稿（成为新的取消基线） */
  onFormDataChanged(data: EntityFormData): void {
    this.#detail.form.setData(data);
  }

  onFormSubmitted(data: EntityFormData): void {
    // 表单内部动作已隐藏，回车仍会提交：目标未就绪时既不能写旧实例，也不能当成透传成功
    if (this.isEditPending()) return;
    // create 模式与无实例（纯表单数据透传）保持 delegate 语义：只 emit 由宿主处理；输入交给宿主即不再算未保存
    const session = this.#editSession();
    if (this.isCreateMode() || !session) {
      this.#dirty.reset();
      this.formSubmitted.emit(data);
      return;
    }
    if (this.#detail.snapshot.saving) return;
    // edit 模式内部保存：变更应用到已加载实例并当即落库，经详情控制器收尾，成功后关闭对话框并通知宿主。
    // 保存期间切了目标、取消、换了实例或销毁：迟到的结果属于旧视图，不再关闭对话框、发事件或显示错误；改了草稿也不关闭
    this.#submitFocusMoved = trackSubmitFocus();
    const writing = session.save(data, this.formFieldsValue);
    void saveEntityDetail(
      this.#detail,
      async () => {
        // 先交结局再看会话：视图已经换掉的，失败也要抛出去供诊断
        const written = this.#settleGuard(await writing);
        return written && this.#editSession() === session;
      },
      { metadata: this.metadataValue }
    )
      .then(outcome => {
        if (outcome !== 'saved') return;
        session.refresh();
        this.#hostRevision.update(revision => revision + 1);
        this.#dirty.reset();
        // 先通知再关闭：CDK 对话框关闭即销毁组件，之后的 emit 落在已销毁的 OutputRef 上（NG0953）、宿主收不到。
        this.formSubmitted.emit(data);
        this.#dialogRef?.close('saved');
      })
      .catch(error => this.#errorHandler.handleError(error));
  }

  /** 冲突区里选定一个字段 */
  chooseConflict(field: string, choice: EntityWriteConflictChoice): void {
    this.#writeGuard()?.choose(field, choice);
    this.#conflictRevision.update(revision => revision + 1);
  }

  onFormCancelled(): void {
    this.#detail.cancel();
    this.#editSession()?.cancel();
    this.#hostRevision.update(revision => revision + 1);
    this.#cleanupDraftEntity();
    this.#dirty.reset();
    this.formCancelled.emit();
    this.#dialogRef?.close();
  }

  /**
   * 字段变更：默认表单已把输入写进详情控制器；宿主直接调用传入的变更（控制器里还不是这个值）在这里补写进草稿。
   */
  onFieldChanged(event: FormFieldChangeEvent): void {
    if (!structuralEqual(this.#detail.snapshot.form.data[event.field], event.value))
      this.#detail.setField(event.field, event.value);
    this.#dirty.recordField(event);
    this.fieldChanged.emit(event);
  }

  onValidationErrors(result: FormValidationResult): void {
    this.validationErrors.emit(result);
  }

  /** 外部保存按钮（create 模式）：校验 → 经详情控制器把草稿落库（或 delegate emit）→ 关闭 */
  onSave(): void {
    if (this.#detail.snapshot.saving) return;
    const result = this.#detail.form.submit();
    if (!result.valid) {
      this.onValidationErrors(result.result);
      return;
    }
    const draft = this.#draftEntity;
    const draftGuard = this.#draftGuard();
    if (!draft || !draftGuard) {
      this.#dirty.reset();
      this.formSubmitted.emit(result.data);
      this.#dialogRef?.close();
      return;
    }
    this.#submitFocusMoved = trackSubmitFocus();
    this.#syncDraftEntity();
    const writing = draftGuard.save();
    // 保存期间取消、换了草稿或销毁：迟到的结果属于旧草稿，不再清草稿、关闭对话框或显示错误；改了草稿也不关闭
    void saveEntityDetail(
      this.#detail,
      async () => {
        const written = this.#settleGuard(await writing);
        return written && this.#draftEntity === draft;
      },
      { metadata: this.metadataValue }
    )
      .then(outcome => {
        if (outcome !== 'saved') return;
        this.#draftEntity = null;
        this.draftEntitySignal.set(null);
        this.#dirty.reset();
        this.formCreated.emit(String(draft.id));
        this.#dialogRef?.close('saved');
      })
      .catch(error => this.#errorHandler.handleError(error));
  }

  onCancel(): void {
    this.onFormCancelled();
  }

  /** 关系页签的固定查询（规则见 `buildRelationFixedQuery`，headless 消费方用同一函数）。 */
  buildFixedQuery(tab: DetailTableTab): { combinator: 'and'; rules: unknown[] } | undefined {
    return buildRelationFixedQuery(tab, this.#relationOwnerId());
  }

  /** 关系页签里新建关联记录的固定表单数据（规则见 `buildRelationFixedFormData`）。 */
  buildFixedFormData(tab: DetailTableTab): EntityFormData | undefined {
    return buildRelationFixedFormData(tab, this.#relationOwnerId());
  }

  /** 关系页签里的嵌套列表报告它的未保存输入（对话框里的表单、随父实体保存的本地草稿），按页签各记一个来源。 */
  protected requestTab(change: TabsValueChange): void {
    if (change.value !== null) this.selectTab(change.value);
    if (change.value !== this.activeTabKey()) change.cancel();
  }

  /** 定位到一个字段：切到基础页签并聚焦它的控件 */
  protected focusField(field: string): void {
    this.#detail.focusField(field);
  }

  protected onRelationDirtyChange(tabKey: string, dirty: boolean): void {
    this.#dirty.setSource(`relation:${tabKey}`, dirty);
  }

  /** 关系页签按它过滤：create 模式取内存草稿实体的主键，其余取表单数据里的 `id`。 */
  #relationOwnerId(): unknown {
    return this.#draftEntity?.id ?? (this.formDataValue as Record<string, unknown>)['id'];
  }

  /**
   * create 模式按需建内存草稿实体（不落库）。
   *
   * @remarks 草稿只认 metadata（input 或 DIALOG_DATA）对应的实体类，与 React / Vue 一致：
   * 只给 namespace + name 的路由输入用法不建草稿，保存走 formSubmitted。字段配置先于实例化
   * 求值，它抛错时不会留下半初始化、又因已有草稿而永不重建的状态。
   */
  #ensureDraftEntity(mode: FormMode, delegateSave: boolean, cls: EntityType | null): void {
    if (this.#draftEntity || mode !== 'create' || delegateSave || !cls) return;
    const fields = this.formFieldsValue;
    const merged = { ...(this.formData() ?? this.#dialogData?.formData ?? {}), ...this.fixedFormDataValue };
    const draft = new (cls as new (...args: unknown[]) => unknown)(merged) as EntityInstance;
    this.#draftEntity = draft;
    this.draftEntitySignal.set(draft);
    this.#draftBaseline.set(entityToFormData(draft as Record<string, unknown>, fields));
  }

  /**
   * 订阅编辑目标的实体查询，结果带着目标写回。
   *
   * @remarks 目标切换或组件销毁时由 effect 清理推进代次并退订；迟到的旧结果即便写回，
   * 也因目标身份不符不会显示或被保存。查询失败只记在本目标名下，已加载的实例保留（与 Vue 端一致），
   * 原因进错误摘要。
   */
  #loadEditTarget(target: EditTarget, onCleanup: EffectCleanupRegisterFn): void {
    // 目标换了（或销毁）：旧目标上的输入随表单一起作废，未保存状态跟着清空；进行中的保存由详情控制器的会话作废
    onCleanup(() => this.#dirty.reset());
    const rx = this.#rx;
    const { cls, id } = target;
    if (!rx || !cls || !id) return;
    let loaded: Pick<EditLoad, 'instance' | 'session'> = { instance: null, session: null };
    const subscription = rx.entityManager
      .getRepository(cls)
      .get(id)
      .subscribe({
        next: result => {
          const instance = result as EntityInstance;
          // 同一个实例再次发射（别处存了它）：编辑会话接着用
          if (loaded.instance !== instance) {
            loaded.session?.leave();
            loaded = { instance, session: instance ? new EntityEditSession(rx, instance) : null };
          }
          this.#editLoad.set({ target, ...loaded, error: null });
        },
        error: (error: unknown) => {
          this.#errorHandler.handleError(error);
          this.#editLoad.set({ target, ...loaded, error: loadErrorMessage(error) });
        }
      });
    onCleanup(() => {
      subscription.unsubscribe();
      loaded.session?.leave();
    });
  }

  /** 将表单草稿同步到草稿实体（固定外键已在宿主数据里） */
  #syncDraftEntity(): void {
    if (!this.#draftEntity) return;
    Object.assign(this.#draftEntity, this.#detail.snapshot.form.data);
  }

  /** 清理草稿实体缓存 */
  #cleanupDraftEntity(): void {
    if (!this.#draftEntity || !this.#rx) return;
    this.#rx.entityManager.removeEntityCache(this.#draftEntity);
    this.#draftEntity = null;
    this.draftEntitySignal.set(null);
  }

  /** 写入守卫的结局交给详情控制器之前先让冲突区重算：被拒、有冲突时冲突现场都可能变了 */
  #settleGuard(outcome: EntityWriteOutcome): boolean {
    this.#conflictRevision.update(revision => revision + 1);
    return settleWrite(outcome);
  }

  /** 提交失败、渲染完成之后：目标由详情控制器决定；用户已把焦点移到别处就不抢，由摘要的状态区播报 */
  #settleIssueFocus(moved: () => boolean): void {
    afterNextRender(
      () => {
        const summary = this.summary();
        if (!summary) return;
        const target = moved() ? null : this.#detail.focusIssues();
        if (target === 'summary') summary.focus();
        else if (target === null) summary.announce();
      },
      { injector: this.#injector }
    );
  }
}

/** 打开标准实体新建表单，可在已有实体弹窗里继续使用。 */
export function openEntityCreateDialog(
  dialog: Dialog,
  data: Omit<EntityDetailDialogData, 'formMode'>
): DialogRef<unknown, EntityDetailComponent> {
  return dialog.open(EntityDetailComponent, {
    ...entityDialogContainer,
    width: 'min(720px, calc(100vw - 1rem))',
    minWidth: 'min(400px, calc(100vw - 1rem))',
    maxHeight: 'calc(100dvh - 1rem)',
    panelClass: 'entity-detail-dialog',
    data: { ...data, formMode: 'create' } satisfies EntityDetailDialogData
  });
}
