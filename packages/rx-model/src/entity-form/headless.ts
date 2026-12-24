/**
 * 无展示依赖的实体表单状态机。
 *
 * 组件只负责把 DOM / 控件输入交给本类，再根据快照自行渲染。
 * 这里不触碰 document、window 或任何 CSS 框架。
 * @module entity-form/headless
 */
import type { Unsubscribable } from 'rxjs';
import { formatEntityFieldValue, parseEntityFieldValueStrict } from '../entity-value.utils.js';
import { onModelI18nChange } from '../i18n-watch.js';
import type { ModelI18n } from '../i18n.js';
import { cloneStructured, structuralEqual } from '../structural-equal.js';
import { isEditableField } from './editable-field.js';
import { createDefaultFormData, entityToFormData, formDataToEntityChanges } from './form-data.js';
import { validateForm } from './form-validation.js';
import type {
  EntityFormData,
  FormFieldChangeEvent,
  FormFieldConfig,
  FormFieldValidationError,
  FormMode,
  FormValidationResult,
  RelatedEntityItem,
  RelatedEntityProvider
} from './interfaces.js';

export type { FormFieldConfig } from './interfaces.js';

/** 表单状态快照，消费方可以直接映射到自己的控件。 */
export interface EntityFormSnapshot {
  /** 当前模式。 */
  readonly mode: FormMode;
  /** 完整字段配置。 */
  readonly fields: readonly FormFieldConfig[];
  /** 每个字段当前值、错误、只读状态和默认展示文本。 */
  readonly fieldStates: readonly EntityFormFieldSnapshot[];
  /** 当前表单值。 */
  readonly data: EntityFormData;
  /** 最近一次输入数据，用于取消。 */
  readonly initialData: EntityFormData;
  /** 全部字段错误，打开表单时就有值；要显示给用户的读 `visibleErrors`。 */
  readonly errors: readonly FormFieldValidationError[];
  /**
   * 该显示给用户的字段错误：`errors` 里已揭示的那些，按表单字段顺序。
   * @remarks 字段失焦（`touchField`）时揭示该字段，`submit()` / `validate()` 不通过时揭示全部；字段变合法即移出，再改坏要等下次揭示。
   */
  readonly visibleErrors: readonly FormFieldValidationError[];
  /** 当前数据是否通过校验。 */
  readonly valid: boolean;
  /** 数据是否相对最近一次输入发生变化。 */
  readonly dirty: boolean;
  /** view 模式或字段只读时为 true。 */
  readonly readonly: boolean;
}

/** 单个字段的配置、当前值、错误与展示状态。 */
export interface EntityFormFieldSnapshot {
  readonly config: FormFieldConfig;
  readonly value: unknown;
  /**
   * 还没通过解析的原始输入；没有时没有此属性。
   * @remarks 有值时控件应回显它而不是 `value`：`value` 仍是最近一次合法值，提交会被这次输入挡住。
   */
  readonly rawInput?: unknown;
  /** 该字段的错误，不论是否已揭示；要显示给用户的读 `EntityFormSnapshot.visibleErrors`。 */
  readonly error?: FormFieldValidationError;
  readonly readonly: boolean;
  /** 隐藏字段：默认表单不渲染，也不参与校验；值仍随数据提交。 */
  readonly hidden: boolean;
  /** 只读展示文本：关系字段按候选回显显示名，枚举与多选按 `options` 回显标签，其余按 `format` 格式化。 */
  readonly displayValue: string;
  /**
   * 关系字段（`oneToOne` / `manyToOne`）的可选条目，读自 `relatedEntityProvider`，只含 `id` 与 `displayName`。
   * @remarks 没有 provider 或字段未声明关联实体时为空数组（默认表单此时显示「无可选项」提示）；非关系字段没有此属性。
   */
  readonly relatedItems?: readonly RelatedEntityItem[];
}

/**
 * 表单状态变化原因。
 * @remarks `validationErrors` 只描述本次 `setField` 输入的解析失败，与默认表单的 `validationErrors` 输出一致，
 * 不含其他字段的既有错误；全量错误读快照 `errors`，`validate()` 发布的 `validationChanged` 也是全量结果。
 * `relatedItemsChanged` 只表示关系候选（及随之变化的关系展示值）有变化，数据、输入与解析失败都不变，
 * 自己保存输入文本的控件不要据此清空输入。
 * `reset` 的 `reason` 写明换了什么：`data` 与 `mode` 开始新一轮编辑，`fields` 只换字段配置，草稿保留。
 * `submitRejected` 只在 `submit()` 不通过时发出。`visibilityChanged` 表示该显示的错误变了（见 `visibleErrors`）。
 * `focusRequested` 请求渲染层滚动并聚焦该字段的控件，状态不变。
 */
export type EntityFormEvent =
  | { readonly type: 'fieldChanged'; readonly event: FormFieldChangeEvent }
  | { readonly type: 'validationErrors'; readonly result: FormValidationResult }
  | { readonly type: 'reset'; readonly reason: 'data' | 'fields' | 'mode'; readonly data: EntityFormData }
  | { readonly type: 'relatedItemsChanged' }
  | { readonly type: 'visibilityChanged' }
  | { readonly type: 'focusRequested'; readonly field: string }
  | { readonly type: 'submitted'; readonly data: EntityFormData }
  | { readonly type: 'submitRejected'; readonly result: FormValidationResult }
  | { readonly type: 'cancelled'; readonly data: EntityFormData };

/**
 * 校验完成（包括校验通过）的事件。
 * @remarks 应用语言或目录变化后，已有校验错误会按新语言重建并以本事件发布，数据与输入不变。
 */
export type EntityFormValidationEvent = { readonly type: 'validationChanged'; readonly result: FormValidationResult };

/** 表单提交结果。 */
export type EntityFormSubmitResult =
  | { readonly valid: true; readonly data: EntityFormData; readonly changes: Record<string, unknown> }
  | { readonly valid: false; readonly result: FormValidationResult };

/** 创建 headless 表单所需的输入。 */
export interface EntityFormControllerOptions {
  readonly fields: readonly FormFieldConfig[];
  readonly data?: EntityFormData;
  readonly entity?: Record<string, unknown>;
  readonly mode?: FormMode;
  readonly i18n?: ModelI18n;
  readonly relatedEntityProvider?: RelatedEntityProvider;
}

type Listener = (snapshot: EntityFormSnapshot, event: EntityFormEvent | EntityFormValidationEvent) => void;

const cloneData = (data: EntityFormData): EntityFormData => cloneStructured(data);

/** 解析失败的字段错误：字段显示名 + 解析器给出的原因。 */
const parseFailureError = (field: FormFieldConfig, message: string, raw: unknown): FormFieldValidationError => ({
  field: field.field,
  message: `${field.displayName} ${message}`,
  reason: { kind: 'parse', value: cloneStructured(raw) }
});

const isRelationField = (field: FormFieldConfig): boolean => field.type === 'oneToOne' || field.type === 'manyToOne';

const equalData = (left: EntityFormData, right: EntityFormData): boolean => {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(key => structuralEqual(left[key], right[key]));
};

/**
 * 表单的共享状态和动作。
 * @remarks 实例可在任意框架和 Node 环境中使用；调用 `dispose` 后不会再通知消费方。
 */
export class EntityFormController {
  #fields: FormFieldConfig[];
  readonly #i18n?: ModelI18n;
  #relatedEntityProvider?: RelatedEntityProvider;
  /** 关系字段 → 最近一次读到的候选；只在构造、`setFields`、`setRelatedEntityProvider` 时读取 provider。 */
  #relatedItems: ReadonlyMap<string, readonly RelatedEntityItem[]>;
  readonly #listeners = new Set<Listener>();
  #mode: FormMode;
  #data: EntityFormData;
  #initialData: EntityFormData;
  /** 尚未修正的解析失败：字段名 → 原始输入。文案在建快照时按当前语言生成，所以这里存输入而不是文案。 */
  readonly #parseFailures = new Map<string, unknown>();
  /** 已揭示错误的字段；每次建快照时移出已经合法的 */
  readonly #revealed = new Set<string>();
  readonly #language: Unsubscribable;
  #snapshot: EntityFormSnapshot;
  #disposed = false;

  /** 当前不可变快照；每次读取都会返回新的数据对象。 */
  get snapshot(): EntityFormSnapshot {
    return cloneStructured(this.#snapshot);
  }

  constructor(options: EntityFormControllerOptions) {
    this.#fields = cloneStructured([...options.fields]);
    this.#i18n = options.i18n;
    this.#relatedEntityProvider = options.relatedEntityProvider;
    this.#mode = options.mode ?? 'edit';
    const source =
      options.data ??
      (options.entity ? entityToFormData(options.entity, this.#fields) : createDefaultFormData(this.#fields));
    this.#data = cloneData(source);
    this.#initialData = cloneData(source);
    this.#relatedItems = this.#readRelatedItems();
    this.#snapshot = this.#buildSnapshot();
    // 回调只用参数、不捕获 this（见 onModelI18nChange）；没有错误时无文案可刷新
    this.#language = onModelI18nChange(options.i18n, this, form => {
      if (form.#snapshot.errors.length > 0) form.#publishValidation();
    });
  }

  /** 读取单个字段的渲染状态。 */
  getFieldState(fieldName: string): EntityFormFieldSnapshot | undefined {
    return cloneStructured(this.#snapshot.fieldStates.find(field => field.config.field === fieldName));
  }

  /** 订阅状态和动作事件，返回可安全重复调用的清理函数。 */
  subscribe(listener: Listener): () => void {
    if (this.#disposed) return () => undefined;
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * 替换宿主数据，并清除旧的输入与错误。
   * @returns 是否真的重置了；内容与最近一次宿主数据相同时什么都不做，草稿与错误都保留。
   */
  setData(data: EntityFormData): boolean {
    this.#assertActive();
    if (structuralEqual(this.#initialData, data)) return false;
    this.#data = cloneData(data);
    this.#initialData = cloneData(data);
    this.#parseFailures.clear();
    this.#revealed.clear();
    this.#snapshot = this.#buildSnapshot();
    this.#emit({ type: 'reset', reason: 'data', data: cloneData(data) });
    return true;
  }

  /**
   * 将实体转换为表单数据后替换宿主数据。
   * @returns 是否真的重置了，见 {@link setData}。
   */
  setEntity(entity: Record<string, unknown>): boolean {
    return this.setData(entityToFormData(entity, this.#fields));
  }

  /**
   * 更新字段元数据，草稿保留。
   * @remarks 没通过解析的输入只在字段类型不变、并且仍可编辑时保留：字段变成只读或隐藏后用户改不了它，留着会一直挡住提交。
   */
  setFields(fields: readonly FormFieldConfig[]): void {
    this.#assertActive();
    if (structuralEqual(this.#fields, fields)) return;
    const previousTypes = new Map(this.#fields.map(field => [field.field, field.type]));
    this.#fields = cloneStructured([...fields]);
    for (const fieldName of this.#parseFailures.keys()) {
      const kept = this.#fields.some(
        field => field.field === fieldName && field.type === previousTypes.get(fieldName) && isEditableField(field)
      );
      if (!kept) this.#parseFailures.delete(fieldName);
    }
    this.#relatedItems = this.#readRelatedItems();
    this.#snapshot = this.#buildSnapshot();
    this.#emit({ type: 'reset', reason: 'fields', data: cloneData(this.#data) });
  }

  /**
   * 设置关系候选提供者，并重新读取全部关系字段的候选。
   * @remarks 传入同一个 provider 也会重读：provider 读取的数据源变化后再调用一次即可刷新候选与关系展示值。
   * 候选有变化才重建快照并发布 `relatedItemsChanged`；数据、输入与解析失败都保留。
   */
  setRelatedEntityProvider(provider: RelatedEntityProvider | undefined): void {
    this.#assertActive();
    this.#relatedEntityProvider = provider;
    const relatedItems = this.#readRelatedItems();
    if (structuralEqual([...relatedItems], [...this.#relatedItems])) return;
    this.#relatedItems = relatedItems;
    this.#snapshot = this.#buildSnapshot();
    this.#emit({ type: 'relatedItemsChanged' });
  }

  /** 切换模式；view 模式会阻止所有字段写入和提交。 */
  setMode(mode: FormMode): void {
    this.#assertActive();
    if (this.#mode === mode) return;
    this.#mode = mode;
    if (mode === 'view') this.#parseFailures.clear();
    this.#revealed.clear();
    this.#snapshot = this.#buildSnapshot();
    this.#emit({ type: 'reset', reason: 'mode', data: cloneData(this.#data) });
  }

  /**
   * 解析并写入字段。
   * @returns 成功时返回规范化值，失败时保留最近一次合法值；失败的 `result` 与随之发布的 `validationErrors` 一样只含本次输入的解析错误，
   * 全量错误读 `snapshot.errors`。
   * @remarks 隐藏字段的失败只在返回值与 `validationErrors` 里报告，不进 `snapshot.errors`、不挡提交：用户看不见也改不了它。
   */
  setField(
    fieldName: string,
    rawValue: unknown
  ):
    | { readonly ok: true; readonly event: FormFieldChangeEvent }
    | { readonly ok: false; readonly result: FormValidationResult } {
    this.#assertActive();
    const field = this.#requireField(fieldName);
    if (this.#mode === 'view' || field.readonly)
      return {
        ok: true,
        event: {
          field: field.field,
          type: field.type,
          value: this.#data[field.field],
          previousValue: this.#data[field.field]
        }
      };
    const parsed = parseEntityFieldValueStrict(field.type, rawValue, this.#i18n);
    if (!parsed.ok) {
      const result = { valid: false, errors: [parseFailureError(field, parsed.message, rawValue)] };
      if (isEditableField(field)) this.#parseFailures.set(field.field, cloneStructured(rawValue));
      this.#snapshot = this.#buildSnapshot();
      this.#emit({ type: 'validationErrors', result });
      return { ok: false, result };
    }
    const previousValue = this.#data[field.field];
    const event: FormFieldChangeEvent = { field: field.field, type: field.type, value: parsed.value, previousValue };
    this.#data = { ...this.#data, [field.field]: cloneStructured(parsed.value) };
    this.#parseFailures.delete(field.field);
    this.#snapshot = this.#buildSnapshot();
    this.#emit({ type: 'fieldChanged', event });
    return { ok: true, event };
  }

  /**
   * 字段失焦：字段当前有错时揭示它，发 `visibilityChanged`。
   * @remarks 合法、只读或隐藏的字段与查看模式下不做任何事；不改数据，也不发布校验结果。
   */
  touchField(fieldName: string): void {
    this.#assertActive();
    if (this.#mode === 'view' || this.#revealed.has(fieldName)) return;
    if (!this.#snapshot.errors.some(error => error.field === fieldName)) return;
    this.#revealed.add(fieldName);
    this.#snapshot = this.#buildSnapshot();
    this.#emit({ type: 'visibilityChanged' });
  }

  /**
   * 收起全部已揭示的错误，回到刚打开的样子；有变化时发 `visibilityChanged`。
   * @remarks `setData`、`setMode` 与 `cancel` 自己会清。同一个控制器重新打开、宿主数据内容又相同时 `setData` 不重置，由持有方调用本方法。
   */
  resetVisibility(): void {
    this.#assertActive();
    if (this.#revealed.size === 0) return;
    this.#revealed.clear();
    this.#snapshot = this.#buildSnapshot();
    this.#emit({ type: 'visibilityChanged' });
  }

  /**
   * 请求聚焦字段：发 `focusRequested`，由渲染层滚动并聚焦控件。
   * @throws 字段不存在时抛错；只读、隐藏的字段与查看模式下不发请求。
   */
  requestFocus(fieldName: string): void {
    this.#assertActive();
    const field = this.#requireField(fieldName);
    if (this.#mode === 'view' || !isEditableField(field)) return;
    this.#emit({ type: 'focusRequested', field: field.field });
  }

  /**
   * 校验当前数据，不产生提交副作用；不通过时揭示全部出错字段。
   * @remarks 尚未修正的解析错误一并计入：它们只在同字段输入合法值、`discardInput`、取消或宿主重置时清除，
   * 重新校验最近合法值不能证明输入已修正。
   */
  validate(): FormValidationResult {
    this.#assertActive();
    if (this.#mode !== 'view') for (const { field } of this.#snapshot.errors) this.#revealed.add(field);
    return this.#publishValidation();
  }

  /**
   * 丢弃字段尚未通过解析的输入，保留最近一次合法值。
   * @remarks 控件在解析失败后回显最近合法值时调用（如受控输入绑定 `snapshot.data`）；
   * 回显 `rawInput` 的控件不要调用，解析错误会一直阻止提交，直到输入被修正。
   */
  discardInput(fieldName: string): void {
    this.#assertActive();
    if (!this.#parseFailures.delete(fieldName)) return;
    this.#publishValidation();
  }

  /**
   * 校验并返回数据及相对初始实体的变更集；尚未修正的解析错误同样使提交失败。
   * @remarks 不通过时揭示全部出错字段，并在 `validationChanged` 之后发 `submitRejected`；查看模式直接拒绝，不发事件。
   */
  submit(): EntityFormSubmitResult {
    this.#assertActive();
    if (this.#mode === 'view') {
      const result: FormValidationResult = { valid: false, errors: [] };
      return { valid: false, result };
    }
    const result = this.validate();
    if (!result.valid) {
      this.#emit({ type: 'submitRejected', result: cloneStructured(result) });
      return { valid: false, result };
    }
    const data = cloneData(this.#data);
    const changes = formDataToEntityChanges(this.#initialData, data, this.#fields);
    this.#emit({ type: 'submitted', data });
    return { valid: true, data, changes };
  }

  /** 恢复到最近一次 setData / setEntity 的输入并发出取消事件。 */
  cancel(): EntityFormData {
    this.#assertActive();
    this.#data = cloneData(this.#initialData);
    this.#parseFailures.clear();
    this.#revealed.clear();
    this.#snapshot = this.#buildSnapshot();
    const data = cloneData(this.#data);
    this.#emit({ type: 'cancelled', data });
    return data;
  }

  /** 解除订阅并阻止后续动作通知。 */
  dispose(): void {
    this.#disposed = true;
    this.#language.unsubscribe();
    this.#listeners.clear();
  }

  #buildSnapshot(): EntityFormSnapshot {
    const data = cloneData(this.#data);
    const initialData = cloneData(this.#initialData);
    const errors = new Map(
      [...validateForm(this.#fields, this.#data, this.#i18n).errors, ...this.#parseErrors()].map(error => [
        error.field,
        error
      ])
    );
    for (const field of this.#revealed) if (!errors.has(field)) this.#revealed.delete(field);
    return {
      mode: this.#mode,
      fields: cloneStructured(this.#fields),
      fieldStates: this.#fields.map(config => {
        const relatedItems = this.#relatedItems.get(config.field);
        return {
          config: cloneStructured(config),
          value: cloneStructured(data[config.field]),
          ...(this.#parseFailures.has(config.field) && {
            rawInput: cloneStructured(this.#parseFailures.get(config.field))
          }),
          error: errors.get(config.field),
          readonly: this.#mode === 'view' || config.readonly === true,
          hidden: config.hidden === true,
          displayValue: this.#displayValue(config, data[config.field]),
          ...(relatedItems && { relatedItems: cloneStructured(relatedItems) })
        };
      }),
      data,
      initialData,
      errors: [...errors.values()],
      visibleErrors: this.#fields.flatMap(({ field }) => (this.#revealed.has(field) ? (errors.get(field) ?? []) : [])),
      valid: errors.size === 0,
      dirty: !equalData(data, initialData),
      readonly: this.#mode === 'view'
    };
  }

  /** 把尚未修正的解析失败按当前语言与字段配置还原成错误。 */
  #parseErrors(): FormFieldValidationError[] {
    const errors: FormFieldValidationError[] = [];
    for (const field of this.#fields) {
      if (!this.#parseFailures.has(field.field)) continue;
      const parsed = parseEntityFieldValueStrict(field.type, this.#parseFailures.get(field.field), this.#i18n);
      if (!parsed.ok) errors.push(parseFailureError(field, parsed.message, this.#parseFailures.get(field.field)));
    }
    return errors;
  }

  /** 重算快照（校验文案与关系展示值随之刷新），再发布合并了解析错误的校验结果。 */
  #publishValidation(): FormValidationResult {
    this.#snapshot = this.#buildSnapshot();
    const result = cloneStructured({ valid: this.#snapshot.valid, errors: [...this.#snapshot.errors] });
    this.#emit({ type: 'validationChanged', result });
    return result;
  }

  /** 按当前 provider 读取每个关系字段的候选；没有 provider 或未声明关联实体的关系字段记为空数组。 */
  #readRelatedItems(): ReadonlyMap<string, readonly RelatedEntityItem[]> {
    const provider = this.#relatedEntityProvider;
    const items = new Map<string, readonly RelatedEntityItem[]>();
    for (const field of this.#fields) {
      if (!isRelationField(field)) continue;
      const entries =
        field.relatedEntityName ? (provider?.(field.relatedEntityName, field.relatedNamespace) ?? []) : [];
      items.set(
        field.field,
        entries.map(({ id, displayName }) => ({ id, displayName }))
      );
    }
    return items;
  }

  #displayValue(field: FormFieldConfig, value: unknown): string {
    const item = this.#relatedItems.get(field.field)?.find(entry => entry.id === value);
    if (item) return item.displayName;
    if (field.type === 'enum' && field.options)
      return field.options[String(value)]?.label ?? formatEntityFieldValue(field.type, value, field.format);
    if (field.type === 'stringArray' && field.options) {
      const items =
        Array.isArray(value) ? value
        : typeof value === 'string' ? value.split(',')
        : [];
      return items.map(item => field.options![String(item).trim()]?.label ?? String(item).trim()).join(', ');
    }
    return formatEntityFieldValue(field.type, value, field.format);
  }

  #requireField(fieldName: string): FormFieldConfig {
    const field = this.#fields.find(item => item.field === fieldName);
    if (!field) throw new Error(`Unknown form field: ${fieldName}`);
    return field;
  }

  #assertActive(): void {
    if (this.#disposed) throw new Error('EntityFormController has been disposed');
  }

  #emit(event: EntityFormEvent | EntityFormValidationEvent): void {
    if (this.#disposed) return;
    const snapshot = this.snapshot;
    for (const listener of this.#listeners) listener(snapshot, event);
  }
}

/** 创建表单状态机的工厂入口。 */
export function createEntityFormController(options: EntityFormControllerOptions): EntityFormController {
  return new EntityFormController(options);
}

/** 与其他框架绑定对齐的工厂别名。 */
export const createEntityFormHeadless = createEntityFormController;
