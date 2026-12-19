<script lang="ts" setup>
const { t, runtime: modelI18n } = useModelI18n();

import { useModelI18n } from '../i18n';

/**
 * Tab 式实体详情组件（对齐 Angular 侧 `EntityDetailComponent`）。
 *
 * 基础表单 Tab + 每个一对多/多对多关系一个表格 Tab；
 * create 模式先生成内存草稿实体，校验通过并保存时才落库；
 * edit 模式按 `entityId`（props 或对话框数据）从 Repository 加载实例，保存时内部落库。
 * 关系 Tab 内嵌的实体列表可继续打开子实体详情对话框（套娃），由 `editChain` 阻断环。
 *
 * 对话框关闭经注入的 {@link ENTITY_DIALOG_CONTEXT}（CDK `DialogRef` 的包内替代）：
 * 无对话框语境时组件以独立表单形态运行，不主动关闭任何宿主。
 *
 * 页签、表单草稿与保存会话（保存中、失败原因、迟到结果作废）都在 `@aiao/rx-model` 的详情控制器里（US-403 AC#14），
 * 默认表单直接用它的 `form`，草稿只有一份；这里负责从库加载实例、草稿实体、写入守卫与冲突区。
 */
import { getEntityMetadata, type EntityMetadata, type EntityType, type AiaoRx } from '@aiao/rx';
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
  entityToFormData,
  EntityWriteGuard,
  formDataToEntityChanges,
  formatEntitySaveError,
  localizeEntityFormFields,
  localizeEntityMetadata,
  refreshFormValidationResult,
  revalidateFormField,
  saveEntityDetail,
  structuralEqual
} from '@aiao/rx-model';
import { injectAiaoRxRef } from '@aiao/rx-vue';
import { Button } from '@ui-sdk/vue/button';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/vue/tabs';
import type { Subscription } from 'rxjs';
import { computed, inject, onBeforeUnmount, ref, shallowRef, watch, watchEffect } from 'vue';
import { ENTITY_DIALOG_CONTEXT } from '../entity-dialog/dialog-context';
import EntityDialog from '../entity-dialog/EntityDialog.vue';
import EntityForm from '../entity-form/EntityForm.vue';
import EntityList from '../entity-list/EntityList.vue';
import EntityWriteConflict from './EntityWriteConflict.vue';

let nextDetailId = 0;

const props = withDefaults(
  defineProps<{
    /** 实体命名空间（路由输入；缺省时由 metadata / 对话框数据定位实体） */
    namespace?: string;
    /** 实体名（路由输入） */
    name?: string;
    /** 实体 id（路由输入） */
    entityId?: string;
    /** 直接绑定的实体元数据 */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    metadata?: EntityMetadata;
    /** 直接绑定的表单字段 */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    formFields?: FormFieldConfig[];
    /** 直接绑定的表单数据 */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    formData?: EntityFormData;
    /** 直接绑定的表单模式 */
    formMode?: FormMode;
    /** 关系实体候选提供者 */
    relatedEntityProvider?: RelatedEntityProvider;
    /** 已打开详情对话框的记录 id 栈（含当前记录），关系 tab 列表据此阻断无限套娃 */
    editChain?: string[];
    /** 预填充的外键数据（不可编辑），用于级联新增场景 */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    fixedFormData?: EntityFormData;
    /** 委托保存：不创建草稿实体，仅 emit formSubmitted 让调用方处理 */
    delegateSave?: boolean;
    /** 创建链路中的实体类型（namespace:name），用于阻断循环创建 */
    creationChain?: string[];
  }>(),
  {
    namespace: undefined,
    name: undefined,
    entityId: undefined,
    formMode: undefined,
    relatedEntityProvider: undefined,
    editChain: () => [],
    delegateSave: false,
    creationChain: () => []
  }
);

const emit = defineEmits<{
  /** 表单提交（create / 无实例透传路径） */
  formSubmitted: [data: EntityFormData];
  /** 新记录实际保存成功后，返回记录 ID。 */
  formCreated: [id: string];
  /** 表单取消 */
  formCancelled: [];
  /** 字段变更 */
  fieldChanged: [event: FormFieldChangeEvent];
  /** 校验错误 */
  validationErrors: [result: FormValidationResult];
  /**
   * 是否有未保存输入，状态变化时触发（模板里写作 `@dirty-change`）。
   *
   * 未保存输入指表单里还没保存的取值（改回原值就不算），以及关系页签里嵌套列表报告的同类输入与本地草稿；
   * 判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`。保存成功、把输入交给宿主（`formSubmitted`）、取消，
   * 以及编辑目标换了（换记录、换库，旧目标上的输入随之作废）都回到 `false`；卸载时仍是 `true` 就在 `onBeforeUnmount` 里补发 `false`。
   * 实体列表据此汇总成自己的 `dirty-change`。
   */
  dirtyChange: [dirty: boolean];
}>();

// ── 未保存输入（dirty-change）：判定在共享的 EntityDirtyTracker，表单字段变化、关系列表的报告与会话边界交给它，这里只接线 ──
const dirtyTracker = createEntityDirtyTracker();
const releaseDirty = dirtyTracker.subscribe(dirty => emit('dirtyChange', dirty));
onBeforeUnmount(releaseDirty);

const dialogContext = inject(ENTITY_DIALOG_CONTEXT, undefined);

// ── 详情控制器（US-403 AC#14）：页签、表单草稿与保存会话都在这里，默认表单直接用它的 `form` ──
// 字段、模式、候选、页签与宿主数据由下方 watch 同步；控制器随组件卸载释放
const detail = createEntityDetailController({ fields: [], data: {}, mode: props.formMode ?? 'edit', i18n: modelI18n });
const detailSnapshot = shallowRef(detail.snapshot);
const stopDetail = detail.subscribe(() => (detailSnapshot.value = detail.snapshot));
onBeforeUnmount(() => {
  stopDetail();
  detail.dispose();
});

const databaseRef = injectAiaoRxRef(true);
const rx = computed(() => databaseRef?.value);
const relationListKey = ref(0);
watch(
  rx,
  (_database, previous) => {
    relationListKey.value++;
    // 首次就绪只开新会话；换库时旧草稿属于旧库，输入、错误面板与未保存状态一并作废
    if (!previous) {
      detail.open();
      return;
    }
    cleanupDraftEntity();
    draftBaseline.value = null;
    detail.cancel();
    formErrors.value = null;
    dirtyTracker.reset();
  },
  { flush: 'sync' }
);

/** 统一错误处理（Angular ErrorHandler 的最小等价） */
const handleError = (error: unknown): void => {
  console.error('[EntityDetail]', error);
};

/** 校验错误面板：最近一次提交的校验结果（React/Angular 同语义，US-104）。 */
const formErrors = ref<FormValidationResult | null>(null);
/** 保存失败原因（校验错误以外的落库错误）：属于详情控制器的保存会话，草稿一变即作废。 */
const saveError = computed<string | null>(() => {
  const error = detailSnapshot.value.error;
  return error === null ? null : saveErrorMessage(error);
});
/** 加载失败原因（编辑实体查询报错）：实体未就绪期间只剩取消可用，原因需可见。 */
const loadError = ref<string | null>(null);

/** 落库失败：可读原因进错误面板（不再只进 console，US-104）。 */
const saveErrorMessage = (error: unknown): string =>
  formatEntitySaveError(error, metadataValue.value, formFieldsValue.value, modelI18n);

/** 加载失败：可读原因进错误面板（与保存失败同形）。 */
const loadErrorMessage = (error: unknown): string =>
  `加载失败：${error instanceof Error ? error.message : String(error)}`;

/** create 模式下的草稿实体实例（立即创建，不保存） */
const draftEntity = shallowRef<EntityInstance | null>(null);
let draftDatabase: AiaoRx | undefined;
/** 建草稿那一刻的表单数据：保存成功清掉草稿之后仍是这一份，表单不会因此被重置 */
const draftBaseline = shallowRef<EntityFormData | null>(null);
watch(
  [() => props.namespace ?? props.metadata?.namespace, () => props.name ?? props.metadata?.name, () => props.entityId],
  () => {
    // 换了编辑目标：开新会话，旧目标上的输入随之作废，未保存状态跟着清空
    detail.cancel();
    dirtyTracker.reset();
  },
  { flush: 'sync' }
);

// 根据 namespace + name 查找对应实体类
const entityCls = computed<EntityType | null>(() => {
  const database = rx.value;
  if (!database) return null;
  const ns = props.namespace;
  const nm = props.name;
  if (!ns || !nm) return null;
  return (
    database.config.entities.find(cls => {
      const meta = getEntityMetadata(cls);
      return meta.namespace === ns && meta.name === nm;
    }) ?? null
  );
});

/** 对话框传入的实体类（根据 metadata prop 查找） */
const entityClsFromDialog = computed<EntityType | null>(() => {
  const meta = props.metadata;
  const database = rx.value;
  if (!database || !meta) return null;
  return (
    database.config.entities.find(cls => {
      const m = getEntityMetadata(cls);
      return m.namespace === meta.namespace && m.name === meta.name;
    }) ?? null
  );
});

const metadataFromRouteInputs = computed<EntityMetadata | null>(() => {
  const cls = entityCls.value;
  return cls ? getEntityMetadata(cls) : null;
});

const formFieldsFromRouteInputs = computed<FormFieldConfig[] | null>(() => {
  const meta = metadataFromRouteInputs.value;
  if (!meta) return null;
  return buildFormFields(meta, formModeValue.value, modelI18n);
});

/** 编辑模式按 id 加载实体实例（等价 Angular 的 toSignal(switchMap(get(id)))） */
const entityInstance = shallowRef<EntityInstance | null>(null);
watch(
  () => [rx.value, entityCls.value ?? entityClsFromDialog.value, props.entityId, props.formMode ?? 'edit'] as const,
  ([database, cls, id], _old, onCleanup) => {
    // 新的加载目标：进行中的保存迟到的结果不再关闭对话框、发事件或写错误面板
    detail.open();
    entityInstance.value = null;
    loadError.value = null;
    let cancelled = false;
    let subscription: Subscription | undefined;
    onCleanup(() => {
      cancelled = true;
      subscription?.unsubscribe();
      entityInstance.value = null;
    });
    if (!cls || !id || !database) return;
    subscription = database.entityManager
      .getRepository(cls)
      .get(id)
      .subscribe({
        next: inst => {
          if (!cancelled) entityInstance.value = inst as EntityInstance;
        },
        error: error => {
          if (cancelled) return;
          handleError(error);
          loadError.value = loadErrorMessage(error);
        }
      });
  },
  { immediate: true }
);

/** 唯一的 radio group name，避免多个 EntityDetail 实例之间的 radio 冲突 */
const tabGroupName = `detail-tabs-${nextDetailId++}`;

const formModeValue = computed<FormMode>(() => props.formMode ?? 'edit');

/** 是否使用外部保存模式（create 模式下，保存/取消按钮在 tabs 下面，而非 form 内） */
const isCreateMode = computed(() => formModeValue.value === 'create');
const isEditPending = computed(
  () => databaseRef !== undefined && !isCreateMode.value && !!props.entityId && !entityInstance.value
);
const isCreatePending = computed(() => databaseRef !== undefined && !rx.value && !props.delegateSave);

/** 当前表单编辑数据：详情控制器里的草稿（create 模式下即用户输入） */
const draftFormData = computed<EntityFormData>(() => detailSnapshot.value.form.data);

/** 父实体（草稿或已保存实例），用于关系 tab 的 entity-list */
const parentEntityForRelation = computed<EntityInstance | null>(
  () => draftEntity.value ?? (entityInstance.value as EntityInstance | null) ?? null
);

/** 弹框标题 */
const dialogTitle = computed(() => {
  const meta = metadataValue.value;
  const mode = formModeValue.value;
  const name = meta?.displayName ?? meta?.name ?? '';
  return mode === 'create' ? t('text.ec43629967', { p0: name }) : name;
});

/** 创建链路：当前实体 + 祖先链路，传递给子 entity-list 以阻断循环创建 */
const creationChain = computed<string[]>(() => {
  const parentChain = props.creationChain;
  if (!isCreateMode.value) return parentChain;
  const meta = metadataValue.value;
  if (!meta) return parentChain;
  const key = `${meta.namespace}:${meta.name}`;
  return parentChain.includes(key) ? parentChain : [...parentChain, key];
});

/** 已打开详情对话框的记录 id 栈（props 透传，含当前记录） */
const editChain = computed<string[]>(() => props.editChain);

/** 当前活动关系 tab 的 relationName（用于子实体注册关系） */
const activeRelationName = computed<string | undefined>(() => {
  const tab = activeTab.value;
  return tab?.type === 'table' ? (tab as DetailTableTab).relationName : undefined;
});

const formFieldsValue = computed<FormFieldConfig[]>(() => {
  const sourceFields = props.formFields ?? formFieldsFromRouteInputs.value ?? [];
  const metadata = metadataValue.value;
  const fields = metadata ? localizeEntityFormFields(metadata, sourceFields, modelI18n) : sourceFields;
  const fixed = props.fixedFormData;
  if (!fixed) return fields;
  return fields.map(f => (f.field in fixed ? { ...f, readonly: true } : f));
});

/**
 * 写入守卫（US-547）：实例加载出来、草稿建出来的那一刻记下预期分支与基线，保存一律经它带前置条件。
 * 实例与草稿换了就换一个守卫，旧的冲突现场随之作废。
 */
const editGuard = computed(() => {
  const inst = entityInstance.value;
  const database = rx.value;
  return database && inst ? new EntityWriteGuard(database, inst, 'edit') : null;
});
const draftGuard = computed(() => {
  const draft = draftEntity.value;
  return draftDatabase && draft ? new EntityWriteGuard(draftDatabase, draft, 'create') : null;
});
/** 守卫是可变对象：选定、被拒之后递增，冲突区随之重算 */
const conflictRevision = ref(0);
/** 写入冲突区：没有冲突时为 `null` */
const conflictView = computed(() => {
  void conflictRevision.value;
  const guard = isCreateMode.value ? draftGuard.value : editGuard.value;
  return guard?.view(formFieldsValue.value, modelI18n) ?? null;
});
/** 还有冲突字段待选：保存不可用 */
const conflictPending = computed(() => conflictView.value !== null && !conflictView.value.canSave);

/** 冲突区里选定一个字段 */
const chooseConflict = (field: string, choice: EntityWriteConflictChoice): void => {
  const guard = isCreateMode.value ? draftGuard.value : editGuard.value;
  guard?.choose(field, choice);
  conflictRevision.value++;
};

/**
 * 写入守卫的结局交给详情控制器之前先让冲突区重算：被拒、有冲突时冲突现场都可能变了。
 * 已保存即写入；有冲突待选时没有写入（冲突区另行呈现，不记错误）；被拒即保存失败。
 */
const settleGuard = (outcome: EntityWriteOutcome): boolean => {
  conflictRevision.value++;
  if (outcome.kind === 'rejected') throw outcome.error;
  return outcome.kind === 'saved';
};

/**
 * 宿主给表单的数据：草稿在（create 模式，或临时切走模式而草稿还留着）时是建草稿那一刻的数据（等库期间是宿主初始值，
 * 委托保存时只有固定外键），edit 模式是已加载实例，其余透传。用户的输入在详情控制器的表单草稿里。
 */
const hostFormData = computed<EntityFormData>(() => {
  const inst = entityInstance.value;
  const createBase = draftBaseline.value ?? (isCreatePending.value ? props.formData : {});
  const editBase = inst ? entityToFormData(inst as Record<string, unknown>, formFieldsValue.value) : props.formData;
  const drafting = isCreateMode.value || draftEntity.value !== null;
  return { ...(drafting ? createBase : editBase), ...props.fixedFormData };
});

/** 界面上的表单数据：详情控制器里的草稿（含用户输入）。 */
const formDataValue = computed<EntityFormData>(() => detailSnapshot.value.form.data);
const displayedFormErrors = computed(() =>
  formErrors.value ? refreshFormValidationResult(formErrors.value, formFieldsValue.value, modelI18n) : null
);
defineSlots<{
  relationFieldAction?(context: RelationFieldActionContext): unknown;
}>();

const relatedEntityProviderValue = computed<RelatedEntityProvider | undefined>(() => props.relatedEntityProvider);

// 公开访问器 - 优先级：直接 props > 路由推导
const metadataValue = computed<EntityMetadata | undefined>(() => {
  const source = props.metadata ?? metadataFromRouteInputs.value ?? undefined;
  return source ? localizeEntityMetadata(source, modelI18n) : undefined;
});

const tabs = computed(() => {
  const meta = metadataValue.value;
  if (!meta) return [];
  const chain = creationChain.value;

  t('detail.basic');
  return buildDetailTabs(meta, modelI18n).filter(tab => {
    if (tab.type !== 'table') return true;
    const t = tab as DetailTableTab;
    const key = `${t.relatedNamespace}:${t.relatedEntityName}`;
    return !chain.includes(key);
  });
});

// 字段、模式、候选、页签与宿主数据同步进详情控制器；页签内容变了（换实体、创建链路或语言）就回到第一个
watch(formFieldsValue, fields => detail.form.setFields(fields), { immediate: true });
watch(formModeValue, mode => detail.form.setMode(mode), { immediate: true });
// provider 常读 ref（如关联列表）：在 watchEffect 里重读候选，provider 不换新也能跟随数据源刷新
watchEffect(() => detail.form.setRelatedEntityProvider(props.relatedEntityProvider));
watch(tabs, nextTabs => detail.setTabs(nextTabs), { immediate: true });
// 宿主数据变了（建出草稿、实例加载到达）重置表单；同一编辑目标上已有的输入接着保留（等库、等实例期间的编辑不丢）
watch(
  hostFormData,
  host => {
    const { data, initialData, fields } = detail.snapshot.form;
    const known = new Set(fields.map(field => field.field));
    const edits = Object.keys(data).filter(
      field => known.has(field) && !structuralEqual(data[field], initialData[field])
    );
    detail.form.setData(host);
    for (const field of edits) detail.form.setField(field, data[field]);
  },
  { immediate: true }
);

const activeTabKey = computed<string>(() => detailSnapshot.value.activeTab);

const activeTab = computed(() => tabs.value.find(t => t.key === activeTabKey.value));

// ── create 模式草稿实体生命周期（等价 Angular 构造器） ────────────────

watch(
  () => [props.metadata, formModeValue.value, props.delegateSave, entityClsFromDialog.value, rx.value] as const,
  ([meta, mode, delegateSave, cls, database]) => {
    if (draftEntity.value) return;
    if (mode !== 'create') return;
    if (delegateSave) return;
    if (!meta || !cls || !database) return;
    const merged = { ...props.formData, ...detail.snapshot.form.data, ...props.fixedFormData };
    const inst = database.entityManager.instantiate(cls, merged) as EntityInstance;
    draftDatabase = database;
    draftEntity.value = inst;
    draftBaseline.value = entityToFormData(inst as Record<string, unknown>, formFieldsValue.value);
  },
  { immediate: true }
);

/** 切换 tab：create 模式下切到表格 tab 前校验草稿 */
const selectTab = (key: string): void => {
  const targetTab = tabs.value.find(t => t.key === key);
  if (isCreateMode.value && targetTab?.type === 'table') {
    const result = detail.validate();
    if (!result.valid) {
      onValidationErrors(result);
      return;
    }
    syncDraftEntity();
  }
  detail.selectTab(key);
};

const requestTab = (key: string | null, details: { cancel(): void }): void => {
  if (key !== null) selectTab(key);
  if (key !== activeTabKey.value) details.cancel();
};

/** 整体替换表单草稿（成为新的取消基线） */
const onFormDataChanged = (data: EntityFormData): void => {
  detail.form.setData(data);
};

const onFormSubmitted = (data: EntityFormData): void => {
  if (isEditPending.value) return;
  // create 模式与无实例（纯表单数据透传）保持 delegate 语义：只 emit 由宿主处理；输入交给宿主即不再算未保存
  const inst = entityInstance.value;
  const guard = editGuard.value;
  if (isCreateMode.value || !inst || !guard) {
    dirtyTracker.reset();
    emit('formSubmitted', data);
    return;
  }
  if (detail.snapshot.saving) return;
  // edit 模式内部保存：变更应用到已加载实例并当即落库，经详情控制器收尾，成功后关闭对话框并通知宿主。
  // 保存期间切了目标、换库、取消、改了草稿或换了实例：迟到的结果属于旧视图，不再关闭对话框、发事件或写错误面板
  Object.assign(inst as Record<string, unknown>, formDataToEntityChanges(inst, data, formFieldsValue.value));
  const database = rx.value;
  const writing = guard.save();
  void saveEntityDetail(detail, async () => {
    const outcome = await writing;
    return entityInstance.value === inst && rx.value === database && settleGuard(outcome);
  })
    .then(outcome => {
      if (outcome !== 'saved') return;
      dirtyTracker.reset();
      // 先通知再关闭：对话框关闭会卸载本组件，Vue 对已卸载实例的 emit 直接丢弃，宿主就收不到这次保存。
      emit('formSubmitted', data);
      dialogContext?.close('saved');
    })
    .catch(handleError);
};

const onFormCancelled = (): void => {
  detail.cancel();
  cleanupDraftEntity();
  dirtyTracker.reset();
  emit('formCancelled');
  dialogContext?.close();
};

/** 字段变更：默认表单已把输入写进详情控制器；宿主直接调用传入的变更（控制器里还不是这个值）在这里补写进草稿。 */
const onFieldChanged = (event: FormFieldChangeEvent): void => {
  if (!structuralEqual(detail.snapshot.form.data[event.field], event.value)) detail.setField(event.field, event.value);
  formErrors.value = revalidateFormField(formErrors.value, formFieldsValue.value, event, modelI18n);
  dirtyTracker.recordField(event);
  emit('fieldChanged', event);
};

const onValidationErrors = (result: FormValidationResult): void => {
  formErrors.value = result;
  emit('validationErrors', result);
};

/** 外部保存按钮（create 模式）：校验 → 经详情控制器把草稿落库（或 delegate emit）→ 关闭 */
const onSave = (): void => {
  if (isCreatePending.value || detail.snapshot.saving) return;
  const result = detail.validate();
  if (!result.valid) {
    onValidationErrors(result);
    return;
  }
  const draft = draftEntity.value;
  const guard = draftGuard.value;
  if (!draft || !guard) {
    dirtyTracker.reset();
    emit('formSubmitted', formDataValue.value);
    dialogContext?.close();
    return;
  }
  syncDraftEntity();
  const database = rx.value;
  const writing = guard.save();
  // 保存期间取消、换库、换了草稿或改了草稿：迟到的结果属于旧草稿，不再清草稿、关闭对话框或写错误面板
  void saveEntityDetail(detail, async () => {
    const outcome = await writing;
    return draftEntity.value === draft && rx.value === database && settleGuard(outcome);
  })
    .then(outcome => {
      if (outcome !== 'saved') return;
      draftEntity.value = null;
      draftDatabase = undefined;
      dirtyTracker.reset();
      emit('formCreated', String(draft.id));
      dialogContext?.close('saved');
    })
    .catch(handleError);
};

const onCancel = (): void => {
  onFormCancelled();
};

/** 关系页签按它过滤：create 模式取内存草稿实体的主键，其余取表单数据里的 `id`。 */
const relationOwnerId = (): unknown => draftEntity.value?.id ?? (formDataValue.value as Record<string, unknown>)['id'];

/** 关系页签的固定查询（规则见 `buildRelationFixedQuery`，headless 消费方用同一函数）。 */
const buildFixedQuery = (tab: DetailTableTab): { combinator: 'and'; rules: unknown[] } | undefined =>
  buildRelationFixedQuery(tab, relationOwnerId());

/** 关系页签里新建关联记录的固定表单数据（规则见 `buildRelationFixedFormData`）。 */
const buildFixedFormData = (tab: DetailTableTab): EntityFormData | undefined =>
  buildRelationFixedFormData(tab, relationOwnerId());

/** 将表单草稿同步到草稿实体（固定外键已在宿主数据里） */
const syncDraftEntity = (): void => {
  if (!draftEntity.value) return;
  Object.assign(draftEntity.value, detail.snapshot.form.data);
};

/** 清理草稿实体缓存 */
const cleanupDraftEntity = (): void => {
  if (!draftEntity.value || !draftDatabase) return;
  draftDatabase.entityManager.removeEntityCache(draftEntity.value);
  draftEntity.value = null;
  draftDatabase = undefined;
};

onBeforeUnmount(cleanupDraftEntity);

defineExpose({
  dialogTitle,
  isCreateMode,
  draftEntity,
  draftFormData,
  metadataValue,
  formFieldsValue,
  formDataValue,
  formModeValue,
  relatedEntityProviderValue,
  tabs,
  activeTabKey,
  activeTab,
  activeRelationName,
  creationChain,
  editChain,
  parentEntityForRelation,
  tabGroupName,
  selectTab,
  onFormDataChanged,
  onFormSubmitted,
  onFormCancelled,
  onFieldChanged,
  onValidationErrors,
  onSave,
  onCancel,
  buildFixedQuery,
  buildFixedFormData,
  entityInstance
});
</script>

<template>
  <div class="rx-entity-detail">
    <EntityDialog
      :title="dialogTitle ?? ''"
      @close-requested="onCancel"
    >
      <Tabs
        :value="activeTabKey"
        class="flex min-h-0 flex-1 flex-col"
        @value-change="requestTab"
      >
        <TabsList
          :aria-label="dialogTitle"
          class="tabs tabs-border shrink-0 flex-nowrap overflow-x-auto"
        >
          <TabsTab
            v-for="tab in tabs"
            :key="tab.key"
            :aria-label="tab.label"
            :value="tab.key"
            class="tab"
            :class="{ 'tab-active': tab.key === activeTabKey }"
            >{{ tab.label }}</TabsTab
          >
        </TabsList>
        <TabsPanel
          v-for="tab in tabs"
          :key="tab.key"
          :value="tab.key"
          class="border-base-300 bg-base-100 flex min-h-0 w-full flex-col border-t"
          :class="tab.type === 'form' ? 'flex-1 overflow-auto p-4' : 'h-[70dvh] flex-auto overflow-hidden'"
          keep-mounted
        >
          <EntityForm
            v-if="tab.type === 'form'"
            :controller="detail.form"
            :data="formDataValue"
            :field-errors="displayedFormErrors?.errors"
            :fields="formFieldsValue"
            :mode="formModeValue"
            :related-entity-provider="relatedEntityProviderValue"
            :show-actions="!isCreateMode && !isEditPending"
            :submit-disabled="conflictPending"
            @field-changed="onFieldChanged"
            @form-cancelled="onFormCancelled"
            @form-submitted="onFormSubmitted"
            @validation-errors="onValidationErrors"
          >
            <template
              v-if="$slots.relationFieldAction"
              #relationFieldAction="context"
            >
              <slot
                name="relationFieldAction"
                v-bind="context"
              />
            </template>
          </EntityForm>
          <EntityList
            v-if="tab.type === 'table' && rx"
            :key="relationListKey"
            :creation-chain="creationChain"
            :draft-parent-entity="draftEntity"
            :edit-chain="editChain"
            :fixed-form-data="buildFixedFormData(tab as DetailTableTab)"
            :fixed-query="buildFixedQuery(tab as DetailTableTab)"
            :name="(tab as DetailTableTab).relatedEntityName"
            :namespace="(tab as DetailTableTab).relatedNamespace"
            :parent-entity="parentEntityForRelation"
            :parent-relation-name="(tab as DetailTableTab).relationName"
            :relation-kind="(tab as DetailTableTab).relationKind"
            @dirty-change="(dirty: boolean) => dirtyTracker.setSource(`relation:${tab.key}`, dirty)"
          />
        </TabsPanel>
      </Tabs>

      <EntityWriteConflict
        v-if="conflictView"
        :view="conflictView"
        @choose="chooseConflict"
      />

      <div
        v-if="saveError !== null || loadError !== null"
        class="border-base-300 flex shrink-0 flex-col gap-1 border-t px-4 py-3 text-sm"
        data-testid="entity-detail-errors"
        role="alert"
      >
        <span
          v-if="saveError !== null"
          class="text-error"
          >{{ saveError }}</span
        >
        <span
          v-if="loadError !== null"
          class="text-error"
          >{{ loadError }}</span
        >
      </div>

      <!-- 保存/取消按钮在 tabs 下方：create 模式两者都有；编辑实体未就绪（加载中或失败）时只留取消 -->
      <div
        v-if="isCreateMode || isEditPending"
        class="border-base-300 flex shrink-0 justify-end gap-2 border-t px-4 py-3"
      >
        <Button
          class="btn"
          type="button"
          @click="onCancel"
        >
          {{ t('common.cancel') }}
        </Button>
        <Button
          v-if="isCreateMode"
          class="btn btn-primary"
          :disabled="isCreatePending || conflictPending"
          type="button"
          @click="onSave"
        >
          {{ t('common.save') }}
        </Button>
      </div>
    </EntityDialog>
  </div>
</template>

<style scoped>
.rx-entity-detail {
  display: flex;
  flex-direction: column;
  height: 100%;
  max-height: inherit;
  overflow: hidden;
}
</style>
