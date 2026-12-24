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
 * AiaoRx 经 `useAiaoRxOptional` 获取（Angular 侧 `inject(AiaoRx, {optional: true})` 等价物），
 * `useHasAiaoRxProvider` 区分「没有 Provider」（独立表单，数据只透传）与「有 Provider 但库未到」（等待）。
 *
 * 页签、表单草稿与保存会话（保存中、失败原因、迟到结果作废）都在 `@aiao/rx-model` 的详情控制器里（US-403 AC#14），
 * 默认表单直接用它的 `form`，草稿只有一份；字段错误、摘要与提交失败后的焦点也由它决定（US-105）。
 * 这里负责从库加载实例、草稿实体、写入守卫与冲突区。
 *
 * @module entity-detail
 */
import { getEntityMetadata, type AiaoRx, type EntityMetadata, type EntityType } from '@aiao/rx';
import type {
  DetailTableTab,
  EntityFormData,
  EntityFormFieldSnapshot,
  EntityWriteConflictChoice,
  EntityWriteOutcome,
  FormFieldChangeEvent,
  FormFieldConfig,
  FormMode,
  FormValidationResult,
  RelatedEntityProvider
} from '@aiao/rx-model';
import {
  buildDetailTabs,
  buildFormFields,
  buildRelationFixedFormData,
  buildRelationFixedQuery,
  cn,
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
  trackSubmitFocus
} from '@aiao/rx-model';
import { useAiaoRxOptional, useHasAiaoRxProvider } from '@aiao/rx-react';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { useAfterRender } from '../after-render.js';
import { useExternalControllerSnapshot } from '../controller-store.js';
import { Dialog, DialogContext } from '../dialog/dialog';
import { EntityDialog } from '../entity-dialog/entity-dialog';
import { EntityForm, type EntityFormProps } from '../entity-form/entity-form';
import { EntityList, type EntityInstance } from '../entity-list/entity-list';
import './entity-detail.css';
import { EntityIssueSummary, type EntityIssueSummaryHandle } from './entity-issue-summary';
import { EntityWriteConflict } from './entity-write-conflict';

/** 编辑目标：数据库、实体类、id、表单模式任一变化都是新目标。 */
interface EditTarget {
  readonly rx: AiaoRx | undefined;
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
  current.rx === next.rx && current.cls === next.cls && current.id === next.id && current.mode === next.mode;

/** create 草稿、建它的库与建草稿那一刻的表单数据：换库后当前库已不是草稿的库，清理只能回到它自己的库（Vue 侧 draftDatabase 同语义）。 */
interface DraftSession {
  readonly entity: EntityInstance;
  readonly database: AiaoRx;
  readonly data: EntityFormData;
}

/** 草稿从建它的库的实体缓存里移除（取消、换库时）：未落库的草稿不该留在那个库里。 */
const releaseDraft = ({ entity, database }: DraftSession): void => {
  database.entityManager.removeEntityCache(entity);
};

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
   * 判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`。保存成功、把输入交给宿主（`onFormSubmitted`）、取消，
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

  const rx = useAiaoRxOptional();
  /** 组件树里有没有 Provider：没有时按独立表单运行，有但库未到（含 source 创建失败）时按未就绪处理。 */
  const hasProvider = useHasAiaoRxProvider();
  const dialog = useContext(DialogContext);

  /** 唯一的 radio group name，避免多个 EntityDetail 实例之间的 radio 冲突。 */

  // 根据 namespace + name 查找对应实体类
  const entityCls = useMemo<EntityType | null>(() => {
    if (!rx) return null;
    if (!namespace || !name) return null;
    return (
      rx.config.entities.find(cls => {
        const meta = getEntityMetadata(cls);
        return meta.namespace === namespace && meta.name === name;
      }) ?? null
    );
  }, [rx, namespace, name]);

  // 对话框数据通道的实体类（根据 metadata 查找）
  const entityClsFromDialog = useMemo<EntityType | null>(() => {
    if (!rx || !metadata) return null;
    return (
      rx.config.entities.find(cls => {
        const m = getEntityMetadata(cls);
        return m.namespace === metadata.namespace && m.name === metadata.name;
      }) ?? null
    );
  }, [rx, metadata]);

  const formModeValue: FormMode = formMode ?? 'edit';
  const isCreateMode = formModeValue === 'create';

  // 编辑模式：按目标从 Repository 加载实体实例（Angular 侧加载 effect、Vue 侧 watch 同语义）。
  // 目标一变，渲染期立即复位加载状态，不等旧订阅退订、新查询发射：旧实例从这一帧起既不显示也不能被保存
  const nextTarget: EditTarget = { rx, cls: entityCls ?? entityClsFromDialog, id: entityId, mode: formModeValue };
  const [editLoad, setEditLoad] = useState<EditLoad>(() => ({ target: nextTarget, instance: null, error: null }));
  if (!isSameEditTarget(editLoad.target, nextTarget)) {
    setEditLoad({ target: nextTarget, instance: null, error: null });
  }
  const { target: editTarget, instance: entityInstance, error: loadError } = editLoad;

  useEffect(() => {
    const { rx: database, cls, id } = editTarget;
    if (!database || !cls || !id) return;
    // 结果只写回发起查询的目标：目标已换时，旧查询迟到的结果原样丢弃
    const settle = (update: (load: EditLoad) => EditLoad): void =>
      setEditLoad(load => (load.target === editTarget ? update(load) : load));
    const subscription = database.entityManager
      .getRepository(cls)
      .get(id)
      .subscribe({
        next: inst => settle(load => (load.instance === inst ? load : { ...load, instance: inst as EntityInstance })),
        // 已加载的实例保留（与 Vue 端一致），失败原因进错误摘要
        error: (error: unknown) => {
          console.error(error);
          settle(load => ({ ...load, error: loadErrorMessage(error) }));
        }
      });
    return () => subscription.unsubscribe();
  }, [editTarget]);

  // ── 详情控制器（US-403 AC#14）：页签、表单草稿与保存会话都在这里，默认表单直接用它的 `form` ──
  // 字段、模式、候选、页签与宿主数据都在绘制前同步（见下方 layout effects）
  const [detail] = useState(() =>
    createEntityDetailController({
      fields: [],
      data: {},
      mode: formMode ?? 'edit',
      i18n: modelI18n,
      relatedEntityProvider
    })
  );
  const detailSnapshot = useExternalControllerSnapshot(detail);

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
    const draftArrived = previous.mode === 'create' && editTarget.mode === 'create' && previous.rx === undefined;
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
  const isCreatePending = hasProvider && !rx && !delegateSave;

  /** create 模式（对话框数据通道）按宿主初始值与已有输入在当前库上建内存草稿，不保存；条件不齐时返回 null。 */
  const createDraft = (input: EntityFormData): DraftSession | null => {
    if (formMode !== 'create' || delegateSave) return null;
    if (!metadata) return null;
    if (!rx) return null;
    const cls = entityClsFromDialog;
    if (!cls || typeof cls !== 'function') return null;
    // 经当前库建：同一实体类登记在多个库上（换库那一刻新旧库都在）时 `new cls()` 无从选库
    const entity = rx.entityManager.instantiate(cls, { ...formData, ...input, ...fixedFormData }) as EntityInstance;
    return { entity, database: rx, data: entityToFormData(entity as Record<string, unknown>, formFields ?? []) };
  };

  // 条件齐备时首帧即建（与 Angular 构造期同一时机）
  const [draftSession, setDraftSession] = useState<DraftSession | null>(() => createDraft({}));
  const draftEntity = draftSession?.entity ?? null;
  /** 建草稿那一刻的表单数据：保存成功清掉草稿之后仍是这一份，表单不会因此被重置 */
  const [draftBaseline, setDraftBaseline] = useState<EntityFormData | null>(() => draftSession?.data ?? null);
  /** 等库期间没通过解析的输入：不在草稿的取值里，库首次就绪、草稿刚建出来时另外重放一次 */
  const [waitingInputs, setWaitingInputs] = useState<readonly EntityFormFieldSnapshot[]>([]);

  /** 关系列表装配代次：换库时递增，关系 tab 的列表随之重建，旧库的列表状态不带进新库（Vue 侧 relationListKey）。 */
  const [relationListKey, setRelationListKey] = useState(0);

  // 首帧条件不齐（异步 rx source 首帧读到 undefined；metadata / formMode / delegateSave 后到）或换库时补建。
  // 渲染期比对 Angular effect / Vue watch 的同一组触发源（formMode / delegateSave / 实体类 / 数据库），
  // 变化且尚无草稿才建：formData / fixedFormData / formFields 只在建草稿那一刻取值，
  // 保存或取消清空后要等触发源再变才开始新一轮
  const [draftTrigger, setDraftTrigger] = useState({ formMode, delegateSave, cls: entityClsFromDialog, rx });
  if (
    draftTrigger.formMode !== formMode ||
    draftTrigger.delegateSave !== delegateSave ||
    draftTrigger.cls !== entityClsFromDialog ||
    draftTrigger.rx !== rx
  ) {
    setDraftTrigger({ formMode, delegateSave, cls: entityClsFromDialog, rx });
    // 换库（换成另一个实例或未就绪；Vue 侧 watch(rx) 同语义）：旧草稿属于旧库，从旧库移除，输入与错误
    // 一并清掉，关系列表重新装配。首次就绪（undefined → 实例）不算换库，等待期间的输入要并进随后建的草稿
    const switched = draftTrigger.rx !== undefined && draftTrigger.rx !== rx;
    if (switched) {
      if (draftSession) releaseDraft(draftSession);
      setDraftSession(null);
      setDraftBaseline(null);
      setRelationListKey(key => key + 1);
    }
    const hasDraft = draftSession !== null && !switched;
    const draft = hasDraft ? null : createDraft(switched ? {} : detailSnapshot.form.data);
    if (draft) {
      setDraftSession(draft);
      setDraftBaseline(draft.data);
      if (draftTrigger.rx === undefined)
        setWaitingInputs(detailSnapshot.form.fieldStates.filter(state => 'rawInput' in state));
    }
  }

  /**
   * 写入守卫（US-547）：实例加载出来、草稿建出来的那一刻记下预期分支与基线，保存一律经它带前置条件。
   * 实例与草稿换了就换一个守卫，旧的冲突现场随之作废。编辑的守卫在编辑会话里（US-105）：实例是共享的，
   * 宿主数据取打开时的快照，只写用户改过的字段，离开时还原没有落库的写入。
   */
  const editSession = useMemo(
    () => (editTarget.rx && entityInstance ? new EntityEditSession(editTarget.rx, entityInstance) : null),
    [editTarget.rx, entityInstance]
  );
  useEffect(() => () => editSession?.leave(), [editSession]);
  /** 编辑保存成功或取消后递增：宿主数据从编辑会话重取 */
  const [hostRevision, setHostRevision] = useState(0);
  const draftGuard = useMemo(
    () => (draftSession ? new EntityWriteGuard(draftSession.database, draftSession.entity, 'create') : null),
    [draftSession]
  );
  const writeGuard = isCreateMode ? draftGuard : (editSession?.guard ?? null);
  /** 守卫是可变对象：选定之后递增，触发重渲染；保存的每种结局都由详情控制器发布，随之重渲染 */
  const [, setConflictRevision] = useState(0);
  const chooseConflict = useCallback(
    (field: string, choice: EntityWriteConflictChoice): void => {
      writeGuard?.choose(field, choice);
      setConflictRevision(revision => revision + 1);
    },
    [writeGuard]
  );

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

  /**
   * 宿主给表单的数据：草稿在（create 模式，或临时切走模式而草稿还留着）时是建草稿那一刻的数据（等库期间是宿主初始值，
   * 委托保存时只有固定外键），edit 模式是已加载实例的快照，其余透传。用户的输入在详情控制器的表单草稿里，宿主数据变了才重置它。
   */
  const hostFormData: EntityFormData = useMemo(() => {
    void hostRevision;
    const fixed = fixedFormData;
    const drafting = isCreateMode || draftEntity !== null;
    if (editSession && !drafting) return editSession.hostData(formFieldsValue);
    const createBase = draftBaseline ?? (isCreatePending ? formData : {});
    const base = (drafting ? createBase : formData) ?? {};
    return fixed ? { ...base, ...fixed } : base;
  }, [
    isCreateMode,
    isCreatePending,
    draftEntity,
    draftBaseline,
    fixedFormData,
    editSession,
    hostRevision,
    formFieldsValue,
    formData
  ]);

  // 字段、模式、候选与宿主数据在绘制前同步进详情控制器；宿主数据结构相同时不重置已有输入
  useLayoutEffect(() => detail.form.setFields(formFieldsValue), [detail, formFieldsValue]);
  useLayoutEffect(() => detail.form.setMode(formModeValue), [detail, formModeValue]);
  useLayoutEffect(() => detail.form.setRelatedEntityProvider(relatedEntityProvider), [detail, relatedEntityProvider]);
  // 等库期间的 waitingInputs 只重放一次：effect 重跑（<Activity> 重显）或之后换记录都不再带上它
  const replayedInputsRef = useRef(waitingInputs);
  useLayoutEffect(() => {
    const replay = replayedInputsRef.current === waitingInputs ? [] : waitingInputs;
    replayedInputsRef.current = waitingInputs;
    // 重置与重放之间输入仍在，不向宿主报一次「没有未保存输入」
    dirtyTracker.setSource('replay', replay.length > 0);
    detail.form.setData(hostFormData);
    for (const { config, rawInput } of replay) detail.form.setField(config.field, rawInput);
    dirtyTracker.setSource('replay', false);
  }, [detail, hostFormData, waitingInputs, dirtyTracker]);
  // 编辑目标或草稿换了：开一个新会话，进行中的保存迟到的结果不再关闭对话框、发事件或显示错误；
  // 换库时旧目标上的输入随之作废（宿主数据结构相同也一样）。effect 重跑（StrictMode 回放、<Activity> 重显）不算换
  const sessionTargetRef = useRef({ editTarget, draftEntity });
  useLayoutEffect(() => {
    const previous = sessionTargetRef.current;
    if (previous.editTarget === editTarget && previous.draftEntity === draftEntity) return;
    sessionTargetRef.current = { editTarget, draftEntity };
    if (previous.editTarget.rx !== undefined && previous.editTarget.rx !== editTarget.rx) detail.cancel();
    else detail.open();
  }, [detail, editTarget, draftEntity]);
  /** 组件在界面上：卸载或被 <Activity> 隐藏时为假，迟到的保存成功不再关闭对话框、发事件；重显后照常 */
  const shownRef = useRef(false);
  useLayoutEffect(() => {
    shownRef.current = true;
    return () => {
      shownRef.current = false;
    };
  }, []);

  /** 界面上的表单数据：详情控制器里的草稿（含用户输入）。 */
  const formDataValue = detailSnapshot.form.data;
  /** 存储约束的拒绝归到的字段，交给表单显示在控件旁；表单自己校验出的错误由它自己显示。 */
  const saveFieldErrors = useMemo(() => saveIssueFieldErrors(detailSnapshot.issues), [detailSnapshot.issues]);

  // 提交失败、渲染完成之后：目标由详情控制器决定；用户已把焦点移到别处就不抢，由摘要的状态区播报
  const summaryRef = useRef<EntityIssueSummaryHandle>(null);
  const afterRender = useAfterRender();
  const submitFocusMoved = useRef((): boolean => false);
  useEffect(
    () =>
      detail.subscribe((snapshot, event) => {
        dirtyTracker.setSource(
          'unparsed',
          snapshot.form.fieldStates.some(state => 'rawInput' in state)
        );
        if (event.type !== 'submitRejected' && event.type !== 'saveFailed') return;
        const moved = event.type === 'saveFailed' ? submitFocusMoved.current : () => false;
        afterRender(() => {
          const target = moved() ? null : detail.focusIssues();
          if (target === 'summary') summaryRef.current?.focus();
          else if (target === null) summaryRef.current?.announce();
        });
      }),
    [detail, afterRender, dirtyTracker]
  );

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

  // 页签交给详情控制器：内容变了（换实体、创建链路或语言）就回到第一个页签（Angular 侧 linkedSignal 同语义）
  useLayoutEffect(() => detail.setTabs(tabs), [detail, tabs]);
  const activeTabKey = detailSnapshot.activeTab;

  /** 父实体（草稿或已保存实例），用于关系 tab 的 entity-list。 */
  const parentEntityForRelation = draftEntity ?? entityInstance ?? null;

  /** 将表单草稿同步到草稿实体（固定外键已在宿主数据里）。 */
  const syncDraftEntity = useCallback((): void => {
    if (!draftEntity) return;
    Object.assign(draftEntity, detail.snapshot.form.data);
  }, [draftEntity, detail]);

  /** 切 tab：create 模式切到关系 tab 前先校验界面上的数据并同步草稿（Angular / Vue 侧同语义）。 */
  const selectTab = useCallback(
    (key: string): boolean => {
      const targetTab = tabs.find(t => t.key === key);
      if (isCreateMode && targetTab?.type === 'table') {
        const result = detail.validate();
        if (!result.valid) {
          onValidationErrors?.(result);
          const errorField = firstErrorField(detail.snapshot.form);
          if (errorField !== undefined) detail.focusField(errorField);
          return false;
        }
        syncDraftEntity();
      }
      detail.selectTab(key);
      return true;
    },
    [tabs, isCreateMode, detail, onValidationErrors, syncDraftEntity]
  );

  /** 清理草稿实体缓存：从建它的那个库移除（Angular 侧 #cleanupDraftEntity、Vue 侧 cleanupDraftEntity 同语义）。 */
  const cleanupDraftEntity = useCallback((): void => {
    if (!draftSession) return;
    releaseDraft(draftSession);
    setDraftSession(null);
  }, [draftSession]);

  /** 表单提交：create 模式 delegate 语义只 emit；edit 模式经详情控制器保存并关闭（'saved'）。输入交给宿主或保存成功即不再算未保存。 */
  const handleFormSubmitted = useCallback(
    (data: EntityFormData): void => {
      // 表单内部动作已隐藏，回车仍会提交：目标未就绪时既不能写旧实例，也不能当成透传成功
      if (isEditPending) return;
      if (isCreateMode || !editSession) {
        dirtyTracker.reset();
        onFormSubmitted?.(data);
        return;
      }
      if (detail.snapshot.saving) return;
      // 写入当即开始；保存期间切了目标或取消，迟到的结果不再关闭对话框、发事件或显示错误，改了草稿或隐藏期间也不关闭
      submitFocusMoved.current = trackSubmitFocus();
      const writing = editSession.save(data, formFieldsValue);
      void saveEntityDetail(detail, async () => settleWrite(await writing), { metadata: metadataValue })
        .then(outcome => {
          if (outcome !== 'saved') return;
          editSession.refresh();
          setHostRevision(revision => revision + 1);
          if (!shownRef.current) return;
          dirtyTracker.reset();
          // 先通知再关闭，与 Angular / Vue 同序：那两端关闭即卸载组件，之后的输出会被丢弃；三端的宿主看到同一个先后。
          onFormSubmitted?.(data);
          dialog?.close('saved');
        })
        .catch(error => console.error(error));
    },
    [
      isEditPending,
      isCreateMode,
      editSession,
      formFieldsValue,
      metadataValue,
      detail,
      dialog,
      dirtyTracker,
      onFormSubmitted
    ]
  );

  /** 表单取消：作废进行中的保存，还原没有落库的写入，清理草稿缓存并 emit formCancelled；输入随之作废。 */
  const handleFormCancelled = useCallback((): void => {
    detail.cancel();
    editSession?.cancel();
    setHostRevision(revision => revision + 1);
    cleanupDraftEntity();
    dirtyTracker.reset();
    onFormCancelled?.();
    dialog?.close();
  }, [detail, editSession, cleanupDraftEntity, dirtyTracker, onFormCancelled, dialog]);

  const handleFieldChanged = useCallback(
    (event: FormFieldChangeEvent): void => {
      dirtyTracker.recordField(event);
      onFieldChanged?.(event);
    },
    [dirtyTracker, onFieldChanged]
  );

  /** 外部保存按钮（create 模式）：校验 → 经详情控制器把草稿落库（或 delegate emit）→ 关闭。 */
  const handleSave = useCallback((): void => {
    // 等库期间按钮已禁用，这里再拦一道：草稿还没建出来，不能当成透传成功（Vue 侧同语义）
    if (isCreatePending || detail.snapshot.saving) return;
    const result = detail.form.submit();
    if (!result.valid) {
      onValidationErrors?.(result.result);
      return;
    }
    const draft = draftEntity;
    const guard = draftGuard;
    if (!draft || !guard) {
      dirtyTracker.reset();
      onFormSubmitted?.(result.data);
      dialog?.close();
      return;
    }
    // 与编辑保存同一套判据：保存期间取消、换库、草稿被换，迟到的结果属于旧会话，不再关闭对话框、显示错误，
    // 也不清掉新草稿；改了草稿、卸载或隐藏期间也不关闭
    submitFocusMoved.current = trackSubmitFocus();
    Object.assign(draft, result.data);
    const writing = guard.save();
    void saveEntityDetail(detail, async () => settleWrite(await writing), { metadata: metadataValue })
      .then(outcome => {
        if (outcome !== 'saved' || !shownRef.current) return;
        setDraftSession(null);
        dirtyTracker.reset();
        onFormCreated?.(String(draft.id));
        dialog?.close('saved');
      })
      .catch(error => console.error(error));
  }, [
    isCreatePending,
    detail,
    draftEntity,
    draftGuard,
    metadataValue,
    dialog,
    dirtyTracker,
    onFormSubmitted,
    onFormCreated,
    onValidationErrors
  ]);

  /** 取消按钮（create 模式页脚）。 */
  const handleCancel = useCallback((): void => {
    handleFormCancelled();
  }, [handleFormCancelled]);

  /** 关系 tab 按它过滤：create 模式取内存草稿实体的主键，其余取表单数据里的 `id`。 */
  const relationOwnerId: unknown = draftEntity?.id ?? (formDataValue as Record<string, unknown>)['id'];

  /** 关系 tab 的固定查询（规则见 `buildRelationFixedQuery`，headless 消费方用同一函数）。 */
  const buildFixedQuery = useCallback(
    (tab: DetailTableTab): { combinator: 'and'; rules: unknown[] } | undefined =>
      buildRelationFixedQuery(tab, relationOwnerId),
    [relationOwnerId]
  );

  /** 关系 tab 里新建关联记录的固定表单数据（规则见 `buildRelationFixedFormData`）。 */
  const buildFixedFormData = useCallback(
    (tab: DetailTableTab): EntityFormData | undefined => buildRelationFixedFormData(tab, relationOwnerId),
    [relationOwnerId]
  );

  return (
    <div className='rx-entity-detail'>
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
          <EntityIssueSummary
            ref={summaryRef}
            issues={detailSnapshot.issues}
            loadError={loadError}
            summaryVisible={detailSnapshot.summaryVisible}
            onFocusIssue={field => detail.focusField(field)}
          />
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
                  controller={detail.form}
                  data={formDataValue}
                  fieldErrors={saveFieldErrors}
                  fields={formFieldsValue}
                  mode={formModeValue}
                  relatedEntityProvider={relatedEntityProvider}
                  relationFieldAction={relationFieldAction}
                  showActions={!isCreateMode && !isEditPending}
                  submitDisabled={conflictPending}
                  onFieldChanged={handleFieldChanged}
                  onFormCancelled={handleFormCancelled}
                  onFormSubmitted={handleFormSubmitted}
                  onValidationErrors={onValidationErrors}
                />
              : rx && (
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
