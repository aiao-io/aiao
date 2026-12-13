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
 */
import { getEntityMetadata, RelationKind, type EntityMetadata, type EntityType, type RxDB } from '@aiao/rxdb';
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
} from '@aiao/rxdb-model';
import {
  buildDetailTabs,
  buildFormFields,
  createEntityDirtyTracker,
  entityToFormData,
  EntityWriteGuard,
  formDataToEntityChanges,
  formatEntitySaveError,
  localizeEntityFormFields,
  localizeEntityMetadata,
  refreshFormValidationResult,
  revalidateFormField,
  validateForm
} from '@aiao/rxdb-model';
import { injectRxDBRef } from '@aiao/rxdb-vue';
import { Button } from '@ui-sdk/vue/button';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/vue/tabs';
import type { Subscription } from 'rxjs';
import { computed, inject, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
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
   * 判定在 `@aiao/rxdb-model` 的 `EntityDirtyTracker`。保存成功、把输入交给宿主（`formSubmitted`）、取消，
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

const databaseRef = injectRxDBRef(true);
const rxdb = computed(() => databaseRef?.value);
const relationListKey = ref(0);
let editGeneration = 0;
watch(
  rxdb,
  (_database, previous) => {
    editGeneration++;
    relationListKey.value++;
    if (!previous) return;
    cleanupDraftEntity();
    draftFormData.value = {};
    editFormChanges.value = {};
    formErrors.value = null;
    saveError.value = null;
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
/** 保存失败原因（校验错误以外的落库错误）。 */
const saveError = ref<string | null>(null);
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
let draftDatabase: RxDB | undefined;
const editFormChanges = ref<EntityFormData>({});
watch(
  [() => props.namespace ?? props.metadata?.namespace, () => props.name ?? props.metadata?.name, () => props.entityId],
  () => {
    editGeneration++;
    editFormChanges.value = {};
    // 换了编辑目标：旧目标上的输入随之作废，未保存状态跟着清空
    dirtyTracker.reset();
  },
  { flush: 'sync' }
);

// 根据 namespace + name 查找对应实体类
const entityCls = computed<EntityType | null>(() => {
  const database = rxdb.value;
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
  const database = rxdb.value;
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
  () => [rxdb.value, entityCls.value ?? entityClsFromDialog.value, props.entityId, props.formMode ?? 'edit'] as const,
  ([database, cls, id], _old, onCleanup) => {
    editGeneration++;
    entityInstance.value = null;
    loadError.value = null;
    let cancelled = false;
    let subscription: Subscription | undefined;
    onCleanup(() => {
      editGeneration++;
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
const isCreatePending = computed(() => databaseRef !== undefined && !rxdb.value && !props.delegateSave);

/** 当前表单编辑数据（create 模式下跟踪用户输入） */
const draftFormData = ref<EntityFormData>({});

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
  const database = rxdb.value;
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

/** 保存被拒：基线已变进入冲突区（不写错误行），其余进错误行 */
const settleRejection = (outcome: Exclude<EntityWriteOutcome, { kind: 'saved' }>): void => {
  saveError.value = outcome.kind === 'rejected' ? saveErrorMessage(outcome.error) : null;
  conflictRevision.value++;
};

const formDataValue = computed<EntityFormData>(() => {
  if (isCreateMode.value) {
    // 等待数据库期间草稿尚未建出，宿主初始值先于草稿显示；其余情况界面与提交都只用 draftFormData
    const draft = isCreatePending.value ? { ...props.formData, ...draftFormData.value } : draftFormData.value;
    const fixed = props.fixedFormData;
    return fixed ? { ...draft, ...fixed } : draft;
  }
  const inst = entityInstance.value;
  const base = inst ? entityToFormData(inst as Record<string, unknown>, formFieldsValue.value) : props.formData;
  const changes = databaseRef && props.entityId ? editFormChanges.value : {};
  const fixed = props.fixedFormData;
  return { ...base, ...changes, ...fixed };
});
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

const activeTabKey = ref<string>('basic');
watch(
  tabs,
  nextTabs => {
    activeTabKey.value = nextTabs[0]?.key ?? 'basic';
  },
  { immediate: true }
);

const activeTab = computed(() => tabs.value.find(t => t.key === activeTabKey.value));

// ── create 模式草稿实体生命周期（等价 Angular 构造器） ────────────────

watch(
  () => [props.metadata, formModeValue.value, props.delegateSave, entityClsFromDialog.value, rxdb.value] as const,
  ([meta, mode, delegateSave, cls, database]) => {
    if (draftEntity.value) return;
    if (mode !== 'create') return;
    if (delegateSave) return;
    if (!meta || !cls || !database) return;
    const merged = { ...props.formData, ...draftFormData.value, ...props.fixedFormData };
    const inst = database.entityManager.instantiate(cls, merged) as EntityInstance;
    draftDatabase = database;
    draftEntity.value = inst;
    draftFormData.value = entityToFormData(inst as Record<string, unknown>, formFieldsValue.value);
  },
  { immediate: true }
);

/** 切换 tab：create 模式下切到表格 tab 前校验草稿 */
const selectTab = (key: string): void => {
  const targetTab = tabs.value.find(t => t.key === key);
  if (isCreateMode.value && targetTab?.type === 'table') {
    const result = validateForm(formFieldsValue.value, formDataValue.value, modelI18n);
    if (!result.valid) {
      onValidationErrors(result);
      return;
    }
    syncDraftEntity();
  }
  activeTabKey.value = key;
};

const requestTab = (key: string | null, details: { cancel(): void }): void => {
  if (key !== null) selectTab(key);
  if (key !== activeTabKey.value) details.cancel();
};

const onFormDataChanged = (data: EntityFormData): void => {
  draftFormData.value = data;
};

/** 保存成功后清掉已落库的覆盖项：字段值仍与提交时相同才清，保存期间再次输入的字段与新字段保留到下一次提交 */
const settleEditChanges = (submitted: EntityFormData): void => {
  editFormChanges.value = Object.fromEntries(
    Object.entries(editFormChanges.value).filter(
      ([field, value]) => !(field in submitted && submitted[field] === value)
    )
  );
};

const onFormSubmitted = (data: EntityFormData): void => {
  if (isEditPending.value) return;
  // create 模式与无实例（纯表单数据透传）保持 delegate 语义：只 emit 由宿主处理；输入交给宿主即不再算未保存
  if (isCreateMode.value) {
    dirtyTracker.reset();
    emit('formSubmitted', data);
    return;
  }
  const inst = entityInstance.value;
  const guard = editGuard.value;
  if (!inst || !guard) {
    dirtyTracker.reset();
    emit('formSubmitted', data);
    return;
  }
  // edit 模式内部保存：变更应用到已加载实例并落库，成功后关闭对话框并通知宿主
  const changes = formDataToEntityChanges(inst as Record<string, unknown>, data, formFieldsValue.value);
  Object.assign(inst as Record<string, unknown>, changes);
  const database = rxdb.value;
  const generation = editGeneration;
  const submitted = editFormChanges.value;
  const isCurrent = (): boolean =>
    generation === editGeneration && entityInstance.value === inst && rxdb.value === database;
  void guard.save().then(outcome => {
    if (!isCurrent()) return;
    if (outcome.kind !== 'saved') {
      settleRejection(outcome);
      return;
    }
    settleEditChanges(submitted);
    dirtyTracker.reset();
    // 先通知再关闭：对话框关闭会卸载本组件，Vue 对已卸载实例的 emit 直接丢弃，宿主就收不到这次保存。
    emit('formSubmitted', data);
    dialogContext?.close('saved');
  });
};

const onFormCancelled = (): void => {
  editGeneration++;
  editFormChanges.value = {};
  cleanupDraftEntity();
  dirtyTracker.reset();
  emit('formCancelled');
  dialogContext?.close();
};

const onFieldChanged = (event: FormFieldChangeEvent): void => {
  if (isCreateMode.value) {
    draftFormData.value = { ...draftFormData.value, [event.field]: event.value };
  } else if (databaseRef && props.entityId) {
    editFormChanges.value = { ...editFormChanges.value, [event.field]: event.value };
  }
  formErrors.value = revalidateFormField(formErrors.value, formFieldsValue.value, event, modelI18n);
  saveError.value = null;
  dirtyTracker.recordField(event);
  emit('fieldChanged', event);
};

const onValidationErrors = (result: FormValidationResult): void => {
  formErrors.value = result;
  saveError.value = null;
  emit('validationErrors', result);
};

/** 外部保存按钮（create 模式） */
const onSave = (): void => {
  if (isCreatePending.value) return;
  const merged = formDataValue.value;
  const result = validateForm(formFieldsValue.value, merged, modelI18n);
  if (!result.valid) {
    onValidationErrors(result);
    return;
  }
  const guard = draftGuard.value;
  if (draftEntity.value && guard) {
    syncDraftEntity();
    const draft = draftEntity.value;
    const database = rxdb.value;
    const generation = editGeneration;
    const isCurrent = (): boolean =>
      generation === editGeneration && draftEntity.value === draft && rxdb.value === database;
    void guard.save().then(outcome => {
      if (!isCurrent()) return;
      if (outcome.kind !== 'saved') {
        settleRejection(outcome);
        return;
      }
      draftEntity.value = null;
      draftDatabase = undefined;
      dirtyTracker.reset();
      emit('formCreated', String(draft.id));
      dialogContext?.close('saved');
    });
  } else {
    dirtyTracker.reset();
    emit('formSubmitted', merged);
    dialogContext?.close();
  }
};

const onCancel = (): void => {
  onFormCancelled();
};

const buildFixedQuery = (tab: DetailTableTab): { combinator: 'and'; rules: unknown[] } | undefined => {
  const entityId = draftEntity.value?.id ?? (formDataValue.value as Record<string, unknown>)['id'];
  if (!entityId) return undefined;

  if (tab.relationKind === RelationKind.ONE_TO_MANY && tab.foreignKeyField) {
    return { combinator: 'and', rules: [{ field: tab.foreignKeyField, operator: '=', value: entityId }] };
  }

  if (tab.relationKind === RelationKind.MANY_TO_MANY && tab.mappedProperty) {
    return { combinator: 'and', rules: [{ field: `${tab.mappedProperty}.id`, operator: '=', value: entityId }] };
  }

  return undefined;
};

const buildFixedFormData = (tab: DetailTableTab): EntityFormData | undefined => {
  const entityId = draftEntity.value?.id ?? (formDataValue.value as Record<string, unknown>)['id'];
  if (!entityId) return undefined;

  if (tab.relationKind === RelationKind.ONE_TO_MANY && tab.foreignKeyField) {
    return { [tab.foreignKeyField]: entityId };
  }

  return undefined;
};

/** 将表单数据同步到草稿实体 */
const syncDraftEntity = (): void => {
  if (!draftEntity.value) return;
  const data = draftFormData.value;
  const fixed = props.fixedFormData;
  const merged = fixed ? { ...data, ...fixed } : data;
  Object.assign(draftEntity.value, merged);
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
  <div class="rxdb-entity-detail">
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
            v-if="tab.type === 'table' && rxdb"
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
.rxdb-entity-detail {
  display: flex;
  flex-direction: column;
  height: 100%;
  max-height: inherit;
  overflow: hidden;
}
</style>
