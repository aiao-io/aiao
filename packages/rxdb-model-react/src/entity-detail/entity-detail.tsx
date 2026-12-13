import { Button } from '@ui-sdk/react/button';
import { useModelI18n } from '../i18n.js';
/**
 * @fileoverview Tab 式实体详情组件（Angular `EntityDetailComponent` 的 React 移植）。
 *
 * 语义与 Angular 侧一致：基础表单 Tab + 每个一对多/多对多关系一个表格 Tab；
 * create 模式先生成内存草稿实体，校验通过并保存时才落库；edit 模式按 `entityId`
 * 从 Repository 加载实例，保存时内部落库；关系 Tab 内嵌的实体列表可继续打开子实体
 * 详情对话框（套娃），由 `editChain` 阻断环。
 *
 * Angular 侧「路由输入 + DIALOG_DATA」两个通道在 React 合并为同一组 props
 * （对话框数据 = props）；`DialogRef.close(result)` 由 {@link DialogContext} 提供。
 * RxDB 经 `useRxDBOptional` 获取（Angular 侧 `inject(RxDB, {optional: true})` 等价物），
 * `useHasRxDBProvider` 区分「没有 Provider」（独立表单，数据只透传）与「有 Provider 但库未到」（等待）。
 *
 * @module entity-detail
 */
import { getEntityMetadata, RelationKind, type EntityMetadata, type EntityType, type RxDB } from '@aiao/rxdb';
import type {
  DetailTableTab,
  EntityFormData,
  EntityWriteConflictChoice,
  EntityWriteOutcome,
  FormFieldChangeEvent,
  FormFieldConfig,
  FormMode,
  FormValidationResult,
  RelatedEntityProvider
} from '@aiao/rxdb-model';
import {
  buildDetailTabs,
  buildFormFields,
  cn,
  createEntityDirtyTracker,
  entityToFormData,
  EntityWriteGuard,
  formatEntitySaveError,
  formDataToEntityChanges,
  localizeEntityFormFields,
  localizeEntityMetadata,
  refreshFormValidationResult,
  revalidateFormField,
  validateForm
} from '@aiao/rxdb-model';
import { useHasRxDBProvider, useRxDBOptional } from '@aiao/rxdb-react';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { Dialog, DialogContext } from '../dialog/dialog';
import { EntityDialog } from '../entity-dialog/entity-dialog';
import { EntityForm, type EntityFormProps } from '../entity-form/entity-form';
import { EntityList, type EntityInstance } from '../entity-list/entity-list';
import './entity-detail.css';
import { EntityWriteConflict } from './entity-write-conflict';

/** 编辑目标：数据库、实体类、id、表单模式任一变化都是新目标。 */
interface EditTarget {
  readonly rxdb: RxDB | undefined;
  readonly cls: EntityType | null;
  readonly id: string | undefined;
  readonly mode: FormMode;
}

/** 编辑目标的加载状态：实例与失败原因都只属于 `target`，目标一换整体复位。 */
interface EditLoad {
  readonly target: EditTarget;
  readonly instance: EntityInstance | null;
  readonly error: string | null;
}

const isSameEditTarget = (current: EditTarget, next: EditTarget): boolean =>
  current.rxdb === next.rxdb && current.cls === next.cls && current.id === next.id && current.mode === next.mode;

/** 界面上正在编辑的会话：编辑目标、已加载实例与 create 草稿。 */
interface ShownEdit extends Pick<EditLoad, 'target' | 'instance'> {
  readonly draft: EntityInstance | null;
}

/** create 草稿与建它的库：换库后当前库已不是草稿的库，清理只能回到它自己的库（Vue 侧 draftDatabase 同语义）。 */
interface DraftSession {
  readonly entity: EntityInstance;
  readonly database: RxDB;
}

/** 草稿从建它的库的实体缓存里移除（取消、换库时）：未落库的草稿不该留在那个库里。 */
const releaseDraft = ({ entity, database }: DraftSession): void => {
  database.entityManager.removeEntityCache(entity);
};

/** 加载失败：可读原因进错误面板（与保存失败同形）。 */
const loadErrorMessage = (error: unknown): string =>
  `加载失败：${error instanceof Error ? error.message : String(error)}`;

/** CDK Dialog 传入的数据结构（React 侧 = EntityDetail 的 props）。 */
export interface EntityDetailDialogData {
  metadata: EntityMetadata;
  formFields: FormFieldConfig[];
  formData: EntityFormData;
  formMode: FormMode;
  /** 编辑模式：按 id 从 Repository 加载实体实例；缺省时表单数据为纯透传 */
  entityId?: string;
  /** 已打开详情对话框的记录 id 栈（含当前记录），关系 tab 列表据此阻断无限套娃 */
  editChain?: string[];
  /** 关系字段下拉的候选来源；候选变化时传入新的 provider 才会重算（见 `EntityForm` 同名 prop） */
  relatedEntityProvider?: RelatedEntityProvider;
  /** 渲染可编辑关联字段的扩展操作。 */
  relationFieldAction?: EntityFormProps['relationFieldAction'];
  /** 预填充的外键数据（不可编辑），用于级联新增场景 */
  fixedFormData?: EntityFormData;
  /** 委托保存：不创建草稿实体，仅 emit formSubmitted 让调用方处理 */
  delegateSave?: boolean;
  /** 创建链路中的实体类型（namespace:name），用于阻断循环创建 */
  creationChain?: string[];
}

/** {@link EntityDetail} 的 props（对话框数据 + 路由输入 + 事件回调）。 */
export interface EntityDetailProps extends Partial<EntityDetailDialogData> {
  /** 实体命名空间（路由输入通道；与 metadata 二选一）。 */
  namespace?: string;
  /** 实体名（路由输入通道）。 */
  name?: string;
  /** 表单提交。 */
  onFormSubmitted?: (data: EntityFormData) => void;
  /** 新记录实际保存成功后，返回记录 ID。 */
  onFormCreated?: (id: string) => void;
  /** 表单取消。 */
  onFormCancelled?: () => void;
  /** 字段变更。 */
  onFieldChanged?: (event: FormFieldChangeEvent) => void;
  /** 校验失败。 */
  onValidationErrors?: (result: FormValidationResult) => void;
  /**
   * 是否有未保存输入，状态变化时触发。
   *
   * @remarks
   * 未保存输入指表单里还没保存的取值（改回原值就不算），以及关系页签里嵌套列表报告的同类输入与本地草稿；
   * 判定在 `@aiao/rxdb-model` 的 `EntityDirtyTracker`。保存成功、把输入交给宿主（`onFormSubmitted`）、取消，
   * 以及编辑目标换了（换记录、换库、换模式，旧目标上的输入随表单一起作废）都回到 `false`；卸载时仍是 `true` 就补发 `false`。
   * 实体列表据此汇总成自己的 `onDirtyChange`。
   */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * Tab 式实体详情组件：基础表单 Tab + 关系表格 Tab。
 */
export function EntityDetail({
  namespace,
  name,
  entityId,
  metadata,
  formFields,
  formData,
  formMode,
  relatedEntityProvider,
  relationFieldAction,
  fixedFormData,
  delegateSave,
  creationChain,
  editChain,
  onFormSubmitted,
  onFormCreated,
  onFormCancelled,
  onFieldChanged,
  onValidationErrors,
  onDirtyChange
}: EntityDetailProps): JSX.Element {
  const { t, runtime: modelI18n } = useModelI18n();

  const rxdb = useRxDBOptional();
  /** 组件树里有没有 Provider：没有时按独立表单运行，有但库未到（含 source 创建失败）时按未就绪处理。 */
  const hasProvider = useHasRxDBProvider();
  const dialog = useContext(DialogContext);

  /** 唯一的 radio group name，避免多个 EntityDetail 实例之间的 radio 冲突。 */

  // 根据 namespace + name 查找对应实体类
  const entityCls = useMemo<EntityType | null>(() => {
    if (!rxdb) return null;
    if (!namespace || !name) return null;
    return (
      rxdb.config.entities.find(cls => {
        const meta = getEntityMetadata(cls);
        return meta.namespace === namespace && meta.name === name;
      }) ?? null
    );
  }, [rxdb, namespace, name]);

  // 对话框数据通道的实体类（根据 metadata 查找）
  const entityClsFromDialog = useMemo<EntityType | null>(() => {
    if (!rxdb || !metadata) return null;
    return (
      rxdb.config.entities.find(cls => {
        const m = getEntityMetadata(cls);
        return m.namespace === metadata.namespace && m.name === metadata.name;
      }) ?? null
    );
  }, [rxdb, metadata]);

  const formModeValue: FormMode = formMode ?? 'edit';
  const isCreateMode = formModeValue === 'create';

  // 编辑模式：按目标从 Repository 加载实体实例（Angular 侧加载 effect、Vue 侧 watch 同语义）。
  // 目标一变，渲染期立即复位加载状态，不等旧订阅退订、新查询发射：旧实例从这一帧起既不显示也不能被保存
  const nextTarget: EditTarget = { rxdb, cls: entityCls ?? entityClsFromDialog, id: entityId, mode: formModeValue };
  const [editLoad, setEditLoad] = useState<EditLoad>(() => ({ target: nextTarget, instance: null, error: null }));
  if (!isSameEditTarget(editLoad.target, nextTarget)) {
    setEditLoad({ target: nextTarget, instance: null, error: null });
  }
  const { target: editTarget, instance: entityInstance, error: loadError } = editLoad;

  useEffect(() => {
    const { rxdb: database, cls, id } = editTarget;
    if (!database || !cls || !id) return;
    // 结果只写回发起查询的目标：目标已换时，旧查询迟到的结果原样丢弃
    const settle = (update: (load: EditLoad) => EditLoad): void =>
      setEditLoad(load => (load.target === editTarget ? update(load) : load));
    const subscription = database.entityManager
      .getRepository(cls)
      .get(id)
      .subscribe({
        next: inst => settle(load => (load.instance === inst ? load : { ...load, instance: inst as EntityInstance })),
        // 已加载的实例保留（与 Vue 端一致），失败原因进错误面板
        error: (error: unknown) => {
          console.error(error);
          settle(load => ({ ...load, error: loadErrorMessage(error) }));
        }
      });
    return () => subscription.unsubscribe();
  }, [editTarget]);

  // ── 未保存输入（onDirtyChange）：判定在共享的 EntityDirtyTracker，这里只把表单字段变化、关系列表的报告与会话边界交给它 ──
  // 回调经 ref 读最新值；订阅随 effect 建立与清理，卸载、StrictMode 回放与 <Activity> 隐藏时仍有未保存输入就补发 false
  const [dirtyTracker] = useState(createEntityDirtyTracker);
  const onDirtyChangeRef = useRef(onDirtyChange);
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  }, [onDirtyChange]);
  useEffect(() => dirtyTracker.subscribe(dirty => onDirtyChangeRef.current?.(dirty)), [dirtyTracker]);
  // 编辑目标换了（换记录、换库、换模式）：旧目标上的输入随表单一起作废，未保存状态跟着清空。
  // 例外是 create 模式里库首次就绪：等库期间的输入会并进随后建的草稿（见下方 draftTrigger），仍是未保存输入
  const dirtyTargetRef = useRef(editTarget);
  useEffect(() => {
    const previous = dirtyTargetRef.current;
    dirtyTargetRef.current = editTarget;
    const draftArrived = previous.mode === 'create' && editTarget.mode === 'create' && previous.rxdb === undefined;
    if (previous !== editTarget && !draftArrived) dirtyTracker.reset();
  }, [dirtyTracker, editTarget]);

  /**
   * 编辑目标未就绪（有 Provider 但库未到或 source 创建失败、查询未发射或已失败）：拦截提交，表单内部动作隐藏，
   * tabs 下方只留取消。没有 Provider 时无从加载，`entityId` 只随表单数据透传，不算等待（Vue / Angular 同语义）。
   */
  const isEditPending = hasProvider && !isCreateMode && !!entityId && !entityInstance;

  /**
   * create 草稿在等库（有 Provider 但库未到，含 source 创建失败）：保存禁用，界面先显示宿主初始值与已有输入，
   * 到货后并进草稿。没有 Provider 时按独立表单透传、delegateSave 本就不建草稿，都不算等待（Vue 侧同语义）。
   */
  const isCreatePending = hasProvider && !rxdb && !delegateSave;

  /** create 模式（对话框数据通道）按宿主初始值与已有输入在当前库上建内存草稿，不保存；条件不齐时返回 null。 */
  const createDraft = (input: EntityFormData): DraftSession | null => {
    if (formMode !== 'create' || delegateSave) return null;
    if (!metadata) return null;
    if (!rxdb) return null;
    const cls = entityClsFromDialog;
    if (!cls || typeof cls !== 'function') return null;
    // 经当前库建：同一实体类登记在多个库上（换库那一刻新旧库都在）时 `new cls()` 无从选库
    const entity = rxdb.entityManager.instantiate(cls, { ...formData, ...input, ...fixedFormData }) as EntityInstance;
    return { entity, database: rxdb };
  };

  // 条件齐备时首帧即建（与 Angular 构造期同一时机）
  const [draftSession, setDraftSession] = useState<DraftSession | null>(() => createDraft({}));
  const draftEntity = draftSession?.entity ?? null;

  /** 当前表单编辑数据（create 模式下跟踪用户输入）。 */
  const [draftFormData, setDraftFormData] = useState<EntityFormData>(() => {
    if (!draftSession) return {};
    return entityToFormData(draftSession.entity as Record<string, unknown>, formFields ?? []);
  });

  /** 校验错误面板：最近一次提交的校验结果（Angular/Vue 同语义）。 */
  const [formErrors, setFormErrors] = useState<FormValidationResult | null>(null);
  /** 保存失败原因（校验错误以外的落库错误）。 */
  const [saveError, setSaveError] = useState<{ cause: unknown } | null>(null);
  /** 关系列表装配代次：换库时递增，关系 tab 的列表随之重建，旧库的列表状态不带进新库（Vue 侧 relationListKey）。 */
  const [relationListKey, setRelationListKey] = useState(0);

  // 首帧条件不齐（异步 rxdb source 首帧读到 undefined；metadata / formMode / delegateSave 后到）或换库时补建。
  // 渲染期比对 Angular effect / Vue watch 的同一组触发源（formMode / delegateSave / 实体类 / 数据库），
  // 变化且尚无草稿才建：formData / fixedFormData / formFields 只在建草稿那一刻取值，
  // 保存或取消清空后要等触发源再变才开始新一轮
  const [draftTrigger, setDraftTrigger] = useState({ formMode, delegateSave, cls: entityClsFromDialog, rxdb });
  if (
    draftTrigger.formMode !== formMode ||
    draftTrigger.delegateSave !== delegateSave ||
    draftTrigger.cls !== entityClsFromDialog ||
    draftTrigger.rxdb !== rxdb
  ) {
    setDraftTrigger({ formMode, delegateSave, cls: entityClsFromDialog, rxdb });
    // 换库（换成另一个实例或未就绪；Vue 侧 watch(rxdb) 同语义）：旧草稿属于旧库，从旧库移除，输入与错误面板
    // 一并清掉，关系列表重新装配。首次就绪（undefined → 实例）不算换库，等待期间的输入要并进随后建的草稿
    const switched = draftTrigger.rxdb !== undefined && draftTrigger.rxdb !== rxdb;
    if (switched) {
      if (draftSession) releaseDraft(draftSession);
      setDraftSession(null);
      setDraftFormData({});
      setFormErrors(null);
      setSaveError(null);
      setRelationListKey(key => key + 1);
    }
    const hasDraft = draftSession !== null && !switched;
    const draft = hasDraft ? null : createDraft(switched ? {} : draftFormData);
    if (draft) {
      setDraftSession(draft);
      setDraftFormData(entityToFormData(draft.entity as Record<string, unknown>, formFields ?? []));
    }
  }

  /**
   * 界面上正在编辑的会话（目标 + 实例 + create 草稿）：异步保存收尾时，会话仍是提交时那一组，才关闭对话框、
   * 发事件、写错误面板。目标含数据库，换库即失效。在 layout effect 里同步，新目标提交的同一帧旧会话即失效，
   * 不留到 passive effect 才生效的空档；卸载或被 `<Activity>` 隐藏时清空，重显时恢复。
   */
  const shownEditRef = useRef<ShownEdit | null>(null);
  useLayoutEffect(() => {
    shownEditRef.current = { target: editTarget, instance: entityInstance, draft: draftEntity };
    return () => {
      shownEditRef.current = null;
    };
  }, [editTarget, entityInstance, draftEntity]);
  /** 取消代次：取消之后，进行中的保存迟到的结果同样不再关闭对话框或发事件。 */
  const cancelGenerationRef = useRef(0);

  /**
   * 写入守卫（US-547）：实例加载出来、草稿建出来的那一刻记下预期分支与基线，保存一律经它带前置条件。
   * 实例与草稿换了就换一个守卫，旧的冲突现场随之作废。
   */
  const editGuard = useMemo(
    () => (editTarget.rxdb && entityInstance ? new EntityWriteGuard(editTarget.rxdb, entityInstance, 'edit') : null),
    [editTarget.rxdb, entityInstance]
  );
  const draftGuard = useMemo(
    () => (draftSession ? new EntityWriteGuard(draftSession.database, draftSession.entity, 'create') : null),
    [draftSession]
  );
  const writeGuard = isCreateMode ? draftGuard : editGuard;
  /** 守卫是可变对象：选定、被拒之后递增，触发重渲染 */
  const [, setConflictRevision] = useState(0);
  const chooseConflict = useCallback(
    (field: string, choice: EntityWriteConflictChoice): void => {
      writeGuard?.choose(field, choice);
      setConflictRevision(revision => revision + 1);
    },
    [writeGuard]
  );
  /** 保存被拒：基线已变进入冲突区（不写错误行），其余进错误行 */
  const settleRejection = useCallback((outcome: Exclude<EntityWriteOutcome, { kind: 'saved' }>): void => {
    setSaveError(outcome.kind === 'rejected' ? { cause: outcome.error } : null);
    setConflictRevision(revision => revision + 1);
  }, []);

  const [activeTabKey, setActiveTabKey] = useState('basic');

  const metadataValue = useMemo<EntityMetadata | undefined>(() => {
    void t;
    const source = metadata ?? (entityCls ? getEntityMetadata(entityCls) : undefined);
    return source ? localizeEntityMetadata(source, modelI18n) : undefined;
  }, [metadata, entityCls, modelI18n, t]);

  const formFieldsValue: FormFieldConfig[] = useMemo(() => {
    t('common.actions');

    const sourceFields =
      formFields ??
      (entityCls && metadataValue ? buildFormFields(metadataValue, formModeValue, modelI18n) : undefined) ??
      [];
    const fields = metadataValue ? localizeEntityFormFields(metadataValue, sourceFields, modelI18n) : sourceFields;
    const fixed = fixedFormData;
    if (!fixed) return fields;
    return fields.map(f => (f.field in fixed ? { ...f, readonly: true } : f));
  }, [formFields, entityCls, metadataValue, formModeValue, fixedFormData, modelI18n, t]);

  const formDataValue: EntityFormData = useMemo(() => {
    if (isCreateMode) {
      // 等库期间草稿尚未建出，宿主初始值先于草稿显示；其余情况界面与提交都只用 draftFormData（Vue 侧同口径）
      const draft = isCreatePending ? { ...formData, ...draftFormData } : draftFormData;
      const fixed = fixedFormData;
      return fixed ? { ...draft, ...fixed } : draft;
    }
    const inst = entityInstance;
    if (inst) return entityToFormData(inst as Record<string, unknown>, formFieldsValue ?? []);
    const base = formData ?? {};
    const fixed = fixedFormData;
    return fixed ? { ...base, ...fixed } : base;
  }, [isCreateMode, isCreatePending, draftFormData, fixedFormData, entityInstance, formFieldsValue, formData]);

  const displayedFormErrors = formErrors ? refreshFormValidationResult(formErrors, formFieldsValue, modelI18n) : null;
  /** 写入冲突区（US-547）：没有冲突时为 `null`；还有字段待选时保存不可用 */
  const conflictView = writeGuard?.view(formFieldsValue, modelI18n) ?? null;
  const conflictPending = conflictView !== null && !conflictView.canSave;

  /** 弹框标题。 */
  const dialogTitle = (() => {
    const meta = metadataValue;
    const mode = formModeValue;
    const title = meta?.displayName ?? meta?.name ?? '';
    return mode === 'create' ? t('text.ec43629967', { p0: title }) : title;
  })();

  /** 创建链路：当前实体 + 祖先链路，传递给子 entity-list 以阻断循环创建。 */
  const creationChainValue = useMemo<string[]>(() => {
    const parentChain = creationChain ?? [];
    if (!isCreateMode) return parentChain;
    if (!metadataValue) return parentChain;
    const key = `${metadataValue.namespace}:${metadataValue.name}`;
    return parentChain.includes(key) ? parentChain : [...parentChain, key];
  }, [creationChain, isCreateMode, metadataValue]);

  const editChainValue = editChain ?? [];

  /** 当前活动关系 tab 的 relationName（用于子实体注册关系）。 */
  const tabs = useMemo(() => {
    if (!metadataValue) return [];
    const chain = creationChainValue;

    t('detail.basic');
    return buildDetailTabs(metadataValue, modelI18n).filter(tab => {
      if (tab.type !== 'table') return true;
      const t = tab as DetailTableTab;
      const key = `${t.relatedNamespace}:${t.relatedEntityName}`;
      return !chain.includes(key);
    });
  }, [t, metadataValue, creationChainValue, modelI18n]);

  // tabs 变化时活动 tab 重置为首个（Angular 侧 linkedSignal 同语义；渲染期调整状态）
  const [prevTabs, setPrevTabs] = useState(tabs);
  if (prevTabs !== tabs) {
    setPrevTabs(tabs);
    setActiveTabKey(tabs[0]?.key ?? 'basic');
  }

  /** 父实体（草稿或已保存实例），用于关系 tab 的 entity-list。 */
  const parentEntityForRelation = draftEntity ?? entityInstance ?? null;

  /** 将表单数据同步到草稿实体。 */
  const syncDraftEntity = useCallback((): void => {
    if (!draftEntity) return;
    const data = draftFormData;
    const fixed = fixedFormData;
    const merged = fixed ? { ...data, ...fixed } : data;
    Object.assign(draftEntity, merged);
  }, [draftEntity, draftFormData, fixedFormData]);

  const syncDraftEntityRef = useRef(syncDraftEntity);
  useEffect(() => {
    syncDraftEntityRef.current = syncDraftEntity;
  }, [syncDraftEntity]);

  /** 校验失败：错误面板展示 + 转发宿主（Angular/Vue 同语义，US-104）。 */
  const handleValidationErrors = useCallback(
    (result: FormValidationResult): void => {
      setFormErrors(result);
      setSaveError(null);
      onValidationErrors?.(result);
    },
    [onValidationErrors]
  );

  /** 切 tab：create 模式切到关系 tab 前先校验界面上的数据并同步草稿（Angular / Vue 侧同语义）。 */
  const selectTab = useCallback(
    (key: string): boolean => {
      const targetTab = tabs.find(t => t.key === key);
      if (isCreateMode && targetTab?.type === 'table') {
        // 校验的是界面显示的数据：等库期间它含宿主初始值，与 draftFormData 不同
        const result = validateForm(formFieldsValue, formDataValue, modelI18n);
        if (!result.valid) {
          handleValidationErrors(result);
          return false;
        }
        syncDraftEntityRef.current();
      }
      setActiveTabKey(key);
      return true;
    },
    [tabs, isCreateMode, formFieldsValue, formDataValue, handleValidationErrors, modelI18n]
  );

  /** 清理草稿实体缓存：从建它的那个库移除（Angular 侧 #cleanupDraftEntity、Vue 侧 cleanupDraftEntity 同语义）。 */
  const cleanupDraftEntity = useCallback((): void => {
    if (!draftSession) return;
    releaseDraft(draftSession);
    setDraftSession(null);
  }, [draftSession]);

  /** 表单提交：create 模式 delegate 语义只 emit；edit 模式内部保存并关闭（'saved'）。输入交给宿主或保存成功即不再算未保存。 */
  const handleFormSubmitted = useCallback(
    (data: EntityFormData): void => {
      // 表单内部动作已隐藏，回车仍会提交：目标未就绪时既不能写旧实例，也不能当成透传成功
      if (isEditPending) return;
      if (isCreateMode) {
        dirtyTracker.reset();
        onFormSubmitted?.(data);
        return;
      }
      const inst = entityInstance;
      const guard = editGuard;
      if (!inst || !guard) {
        dirtyTracker.reset();
        onFormSubmitted?.(data);
        return;
      }
      const changes = formDataToEntityChanges(inst as Record<string, unknown>, data, formFieldsValue);
      Object.assign(inst as Record<string, unknown>, changes);
      const cancels = cancelGenerationRef.current;
      // 保存期间切了目标、取消或卸载：迟到的结果属于旧视图，不再关闭对话框、发事件或写错误面板
      const isCurrent = (): boolean =>
        cancels === cancelGenerationRef.current &&
        shownEditRef.current?.target === editTarget &&
        shownEditRef.current.instance === inst;
      void guard.save().then(outcome => {
        if (!isCurrent()) return;
        if (outcome.kind !== 'saved') {
          settleRejection(outcome);
          return;
        }
        dirtyTracker.reset();
        // 先通知再关闭，与 Angular / Vue 同序：那两端关闭即卸载组件，之后的输出会被丢弃；三端的宿主看到同一个先后。
        onFormSubmitted?.(data);
        dialog?.close('saved');
      });
    },
    [
      isEditPending,
      isCreateMode,
      entityInstance,
      editGuard,
      editTarget,
      formFieldsValue,
      dialog,
      dirtyTracker,
      onFormSubmitted,
      settleRejection
    ]
  );

  /** 表单取消：作废进行中的保存，清理草稿缓存并 emit formCancelled；输入随之作废。 */
  const handleFormCancelled = useCallback((): void => {
    cancelGenerationRef.current++;
    cleanupDraftEntity();
    dirtyTracker.reset();
    onFormCancelled?.();
    dialog?.close();
  }, [cleanupDraftEntity, dirtyTracker, onFormCancelled, dialog]);

  const handleFieldChanged = useCallback(
    (event: FormFieldChangeEvent): void => {
      if (isCreateMode) {
        setDraftFormData(d => ({ ...d, [event.field]: event.value }));
      }
      setFormErrors(errors => revalidateFormField(errors, formFieldsValue, event, modelI18n));
      setSaveError(null);
      dirtyTracker.recordField(event);
      onFieldChanged?.(event);
    },
    [isCreateMode, dirtyTracker, onFieldChanged, formFieldsValue, modelI18n]
  );

  /** 外部保存按钮（create 模式）：校验 → 草稿落库（或 delegate emit）→ 关闭。 */
  const handleSave = useCallback((): void => {
    // 等库期间按钮已禁用，这里再拦一道：草稿还没建出来，不能当成透传成功（Vue 侧同语义）
    if (isCreatePending) return;
    const merged = formDataValue;
    const result = validateForm(formFieldsValue, merged, modelI18n);
    if (!result.valid) {
      handleValidationErrors(result);
      return;
    }
    if (draftEntity && draftGuard) {
      syncDraftEntityRef.current();
      const cancels = cancelGenerationRef.current;
      // 与编辑保存同一套判据：保存期间取消、换库、草稿被换或卸载，迟到的结果属于旧草稿，
      // 不再关闭对话框、写错误面板，也不清掉新草稿
      const isCurrent = (): boolean =>
        cancels === cancelGenerationRef.current &&
        shownEditRef.current?.target === editTarget &&
        shownEditRef.current.draft === draftEntity;
      void draftGuard.save().then(outcome => {
        if (!isCurrent()) return;
        if (outcome.kind !== 'saved') {
          settleRejection(outcome);
          return;
        }
        setDraftSession(null);
        dirtyTracker.reset();
        onFormCreated?.(String(draftEntity.id));
        dialog?.close('saved');
      });
    } else {
      dirtyTracker.reset();
      onFormSubmitted?.(merged);
      dialog?.close();
    }
  }, [
    isCreatePending,
    formFieldsValue,
    formDataValue,
    draftEntity,
    draftGuard,
    editTarget,
    dialog,
    dirtyTracker,
    onFormSubmitted,
    onFormCreated,
    handleValidationErrors,
    settleRejection,
    modelI18n
  ]);

  /** 取消按钮（create 模式页脚）。 */
  const handleCancel = useCallback((): void => {
    handleFormCancelled();
  }, [handleFormCancelled]);

  /** 关系 tab 的固定查询（O2M 外键 / M2M 映射属性）。 */
  const buildFixedQuery = useCallback(
    (tab: DetailTableTab): { combinator: 'and'; rules: unknown[] } | undefined => {
      const entityId = draftEntity?.id ?? (formDataValue as Record<string, unknown>)['id'];
      if (!entityId) return undefined;

      if (tab.relationKind === RelationKind.ONE_TO_MANY && tab.foreignKeyField) {
        return { combinator: 'and', rules: [{ field: tab.foreignKeyField, operator: '=', value: entityId }] };
      }

      if (tab.relationKind === RelationKind.MANY_TO_MANY && tab.mappedProperty) {
        return { combinator: 'and', rules: [{ field: `${tab.mappedProperty}.id`, operator: '=', value: entityId }] };
      }

      return undefined;
    },
    [draftEntity, formDataValue]
  );

  /** 关系 tab 的固定表单数据（O2M 外键预填）。 */
  const buildFixedFormData = useCallback(
    (tab: DetailTableTab): EntityFormData | undefined => {
      const entityId = draftEntity?.id ?? (formDataValue as Record<string, unknown>)['id'];
      if (!entityId) return undefined;

      if (tab.relationKind === RelationKind.ONE_TO_MANY && tab.foreignKeyField) {
        return { [tab.foreignKeyField]: entityId };
      }

      return undefined;
    },
    [draftEntity, formDataValue]
  );

  return (
    <div className='rxdb-entity-detail'>
      <EntityDialog title={dialogTitle} onCloseRequested={handleCancel}>
        <Tabs
          value={activeTabKey}
          onValueChange={(key, details) => {
            if (key === null || !selectTab(key)) details.cancel();
          }}
          className='flex min-h-0 flex-1 flex-col'
        >
          <TabsList aria-label={dialogTitle} className='tabs tabs-border shrink-0 flex-nowrap overflow-x-auto'>
            {tabs.map(tab => (
              <TabsTab
                key={tab.key}
                value={tab.key}
                aria-label={tab.label}
                className={cn('tab', tab.key === activeTabKey && 'tab-active')}
              >
                {tab.label}
              </TabsTab>
            ))}
          </TabsList>
          {tabs.map(tab => (
            <TabsPanel
              key={tab.key}
              value={tab.key}
              keepMounted
              className={cn(
                'border-base-300 bg-base-100 flex min-h-0 w-full flex-col border-t',
                tab.type === 'form' ? 'flex-1 overflow-auto p-4' : 'h-[70dvh] flex-auto overflow-hidden'
              )}
            >
              {/* 关系列表要读库：库未到或没有 Provider 时不装配（Vue 侧 v-if 同语义），换库按代次重建 */}
              {tab.type === 'form' ?
                <EntityForm
                  data={formDataValue}
                  fieldErrors={displayedFormErrors?.errors}
                  fields={formFieldsValue}
                  mode={formModeValue}
                  relatedEntityProvider={relatedEntityProvider}
                  relationFieldAction={relationFieldAction}
                  showActions={!isCreateMode && !isEditPending}
                  submitDisabled={conflictPending}
                  onFieldChanged={handleFieldChanged}
                  onFormCancelled={handleFormCancelled}
                  onFormSubmitted={handleFormSubmitted}
                  onValidationErrors={handleValidationErrors}
                />
              : rxdb && (
                  <EntityList
                    key={relationListKey}
                    creationChain={creationChainValue}
                    draftParentEntity={draftEntity}
                    editChain={editChainValue}
                    fixedFormData={buildFixedFormData(tab)}
                    fixedQuery={buildFixedQuery(tab)}
                    name={tab.relatedEntityName}
                    namespace={tab.relatedNamespace}
                    parentEntity={parentEntityForRelation}
                    parentRelationName={tab.relationName}
                    relationKind={tab.relationKind}
                    onDirtyChange={dirty => dirtyTracker.setSource(`relation:${tab.key}`, dirty)}
                  />
                )
              }
            </TabsPanel>
          ))}
        </Tabs>

        {conflictView !== null && <EntityWriteConflict view={conflictView} onChoose={chooseConflict} />}

        {(saveError !== null || loadError !== null) && (
          <div
            className='border-base-300 flex shrink-0 flex-col gap-1 border-t px-4 py-3 text-sm'
            data-testid='entity-detail-errors'
            role='alert'
          >
            {saveError !== null && (
              <span className='text-error'>
                {formatEntitySaveError(saveError.cause, metadataValue, formFieldsValue, modelI18n)}
              </span>
            )}
            {loadError !== null && <span className='text-error'>{loadError}</span>}
          </div>
        )}

        {/* 保存/取消按钮在 tabs 下方：create 模式两者都有；编辑实体未就绪（加载中或失败）时只留取消 */}
        {(isCreateMode || isEditPending) && (
          <div className='border-base-300 flex shrink-0 justify-end gap-2 border-t px-4 py-3'>
            <Button className='btn btn-ghost' data-detail-cancel='true' onClick={handleCancel} type='button'>
              {t('common.cancel')}
            </Button>
            {isCreateMode && (
              <Button
                className='btn btn-primary'
                data-detail-save='true'
                disabled={isCreatePending || conflictPending}
                onClick={handleSave}
                type='button'
              >
                {t('common.save')}
              </Button>
            )}
          </div>
        )}
      </EntityDialog>
    </div>
  );
}

/** 实体新建弹窗的输入与关闭事件。 */
export interface EntityCreateDialogProps extends Omit<EntityDetailProps, 'formMode'> {
  /** 弹窗关闭时通知宿主，已保存时结果为 `'saved'`。 */
  onClose: (result?: unknown) => void;
}

/** 打开标准实体新建表单，可在已有实体弹窗里继续使用。 */
export function EntityCreateDialog({ onClose, ...detail }: EntityCreateDialogProps): JSX.Element {
  return (
    <Dialog
      open
      onClose={onClose}
      width='min(720px, calc(100vw - 1rem))'
      minWidth='min(400px, calc(100vw - 1rem))'
      maxHeight='calc(100dvh - 1rem)'
      className='entity-detail-dialog'
    >
      <EntityDetail {...detail} formMode='create' />
    </Dialog>
  );
}
