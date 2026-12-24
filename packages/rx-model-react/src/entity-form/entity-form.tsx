import { Button } from '@ui-sdk/react/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Input } from '@ui-sdk/react/input';
import { Switch } from '@ui-sdk/react/switch';
import { Textarea } from '@ui-sdk/react/textarea';
import { useModelI18n } from '../i18n.js';
/**
 * @fileoverview 元数据驱动表单组件（Angular `EntityFormComponent` 的 React 移植）。
 *
 * 语义与 Angular 侧一致：按字段类型渲染对应输入控件，支持 create / edit / view 三模式；
 * 表单状态、解析、校验、只读展示值与关系候选全部来自 `@aiao/rx-model` 的表单控制器（`useEntityForm`）。
 * `data` 输入变化时重置本地表单（Angular 侧 `linkedSignal` 同语义）。传入 `controller` 时改用宿主的表单控制器
 * （如默认详情把详情控制器的 `form` 交进来），草稿只有那一份。
 *
 * @module entity-form
 */
import {
  cn,
  dateFieldDisplay,
  displayedFieldErrors,
  firstErrorField,
  focusFormField,
  FormInputEcho,
  trackFieldBlur,
  type EntityFormController,
  type EntityFormData,
  type FormFieldChangeEvent,
  type FormFieldConfig,
  type FormFieldValidationError,
  type FormMode,
  type FormValidationResult,
  type RelatedEntityProvider,
  type RelationFieldActionContext
} from '@aiao/rx-model';
import { Check } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { useAfterRender } from '../after-render.js';
import { useExternalControllerSnapshot } from '../controller-store.js';
import { ColorField } from '../controls/color-field.js';
import { NumberField } from '../controls/number-field.js';
import { FormDateField } from './form-date-field.js';
import { FormSelect } from './form-select.js';
import { useEntityForm, type UseEntityFormResult } from './headless.js';

/** {@link EntityForm} 的 props。 */
export interface EntityFormProps {
  /** 表单字段配置。 */
  fields: FormFieldConfig[];
  /** 表单数据（字段名 → 值）。 */
  data: EntityFormData;
  /**
   * 宿主要在对应控件旁显示的字段错误（如存储约束的拒绝）。
   *
   * @remarks 表单自己校验出的错误不用传，离开字段或提交不通过时自动显示；两者合并，文案相同的只留一条。
   */
  fieldErrors?: readonly FormFieldValidationError[];
  /** 表单模式（view / edit / create），缺省 `view`。 */
  mode?: FormMode;
  /**
   * 关联实体候选提供者（关系字段下拉数据源）。
   *
   * @remarks 候选在 provider 换新时重读：候选数据变化时传入一个新的 provider 才会重算下拉与只读展示的关系显示名
   * （`EntityList` 随关联列表资源的每次发射换新）。换 provider 不重置已填写的草稿。
   */
  relatedEntityProvider?: RelatedEntityProvider;
  /** 渲染可编辑关联字段的扩展操作。 */
  relationFieldAction?: (context: RelationFieldActionContext) => ReactNode;
  /** 是否渲染保存 / 取消按钮，缺省 `true`。 */
  showActions?: boolean;
  /** 保存按钮不可用（如写入冲突还有字段待选，US-547）；为真时回车也不提交。缺省 `false`。 */
  submitDisabled?: boolean;
  /** 字段值变更。 */
  onFieldChanged?: (event: FormFieldChangeEvent) => void;
  /** 校验通过后的提交。 */
  onFormSubmitted?: (data: EntityFormData) => void;
  /** 取消（本地数据重置为最近一次输入）。 */
  onFormCancelled?: () => void;
  /** 校验失败（解析失败或提交校验失败）；离开字段时揭示错误不触发。 */
  onValidationErrors?: (result: FormValidationResult) => void;
  /**
   * 宿主的表单控制器（如详情控制器的 `form`）：传入时表单的数据与草稿都在它里面，表单不再自建控制器。
   *
   * @remarks
   * `data` 不再同步，由控制器的持有方经 `setData` / `setEntity` 维护；字段、模式与关系候选照常同步进它。
   * 不传时表单自建控制器，`data` 变化即重置。Angular / Vue 端同名输入。
   */
  controller?: EntityFormController;
}

/** 数字类 format 的值域约束（min / max / step）。 */
function numericBounds(field: FormFieldConfig): { min?: number; max?: number; step?: number } {
  const format = field.format;
  if (
    format &&
    (format.kind === 'number' ||
      format.kind === 'currency' ||
      format.kind === 'percentage' ||
      format.kind === 'duration' ||
      format.kind === 'rating')
  ) {
    return {
      ...(format.min === undefined ? {} : { min: format.min }),
      ...(format.max === undefined ? {} : { max: format.max }),
      ...(format.step === undefined ? {} : { step: format.step })
    };
  }
  return {};
}

/** 数字类 format 的单位标注（currency 代码 / 百分号 / 时长单位）。 */
function numericUnitLabel(field: FormFieldConfig): string {
  switch (field.format?.kind) {
    case 'currency':
      return field.format.currency;
    case 'percentage':
      return '%';
    case 'duration':
      return field.format.unit;
    default:
      return '';
  }
}

/** 字符串 format 映射到原生输入类型。 */
function textInputType(field: FormFieldConfig): string {
  switch (field.format?.kind) {
    case 'url':
      return 'url';
    case 'email':
      return 'email';
    case 'phone':
      return 'tel';
    default:
      return 'text';
  }
}

/** 多行文本类 format：渲染 textarea。 */
function isTextareaFormat(field: FormFieldConfig): boolean {
  const kind = field.format?.kind;
  return kind === 'multilineText' || kind === 'richText' || kind === 'code';
}

/** 取色器回显值：非法或空值退回黑色。 */
function colorValue(value: unknown): string {
  return (
    typeof value === 'string' && /^#?[0-9a-fA-F]{6}$/.test(value) ?
      value.startsWith('#') ?
        value
      : `#${value}`
    : '#000000'
  );
}

/** 字节序列回显为 hex 字符串。 */
function binaryToHex(value: unknown): string {
  return value instanceof Uint8Array ? Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('') : '';
}

const plainText = (value: unknown): string => String(value ?? '');
const listText = (value: unknown): string => ((value as unknown[] | null | undefined) ?? []).join(', ');
const jsonText = (value: unknown): string => (value === null || value === undefined ? '' : JSON.stringify(value));

/**
 * 元数据驱动表单组件：按字段类型渲染对应输入控件，支持 create / edit / view 三模式。
 */
export function EntityForm(props: EntityFormProps): JSX.Element {
  return props.controller ?
      <HostedEntityForm {...props} controller={props.controller} />
    : <OwnedEntityForm {...props} />;
}

/** 自建控制器：`data` 变化即重置本地表单。 */
function OwnedEntityForm(props: EntityFormProps): JSX.Element {
  const { runtime: modelI18n } = useModelI18n();
  const binding = useEntityForm({
    fields: props.fields,
    data: props.data,
    mode: props.mode ?? 'view',
    i18n: modelI18n,
    relatedEntityProvider: props.relatedEntityProvider
  });
  return <EntityFormView {...props} binding={binding} />;
}

/** 宿主的控制器：只同步字段、模式与关系候选，数据由宿主维护。 */
function HostedEntityForm(props: EntityFormProps & { readonly controller: EntityFormController }): JSX.Element {
  const { controller, fields, mode = 'view', relatedEntityProvider } = props;
  const snapshot = useExternalControllerSnapshot(controller);
  useEffect(() => controller.setFields(fields), [controller, fields]);
  useEffect(() => controller.setMode(mode), [controller, mode]);
  useEffect(() => controller.setRelatedEntityProvider(relatedEntityProvider), [controller, relatedEntityProvider]);
  return <EntityFormView {...props} binding={{ controller, snapshot }} />;
}

/** 表单的展示：状态与动作都来自传入的控制器绑定。 */
function EntityFormView({
  fields,
  fieldErrors,
  mode = 'view',
  controller: hostController,
  relationFieldAction,
  showActions = true,
  submitDisabled = false,
  onFieldChanged,
  onFormSubmitted,
  onFormCancelled,
  onValidationErrors,
  binding
}: EntityFormProps & { readonly binding: UseEntityFormResult }): JSX.Element {
  const { t } = useModelI18n();

  const { controller: formController, snapshot: formSnapshot } = binding;
  const formData = formSnapshot.data;
  const formId = useId();
  const errorMessages = useMemo(
    () => displayedFieldErrors(formSnapshot.visibleErrors, fieldErrors),
    [formSnapshot, fieldErrors]
  );
  const formRef = useRef<HTMLFormElement>(null);
  const [echo] = useState(() => new FormInputEcho());
  const afterRender = useAfterRender();
  // 揭示离开的字段、定位字段：判断都在共享助手里，这里只接上
  useEffect(() => trackFieldBlur(formRef.current!, field => formController.touchField(field)), [formController]);
  useEffect(
    () =>
      formController.subscribe((_snapshot, event) => {
        echo.observe(event);
        if (event.type === 'focusRequested') afterRender(() => focusFormField(formRef.current!, event.field));
      }),
    [formController, echo, afterRender]
  );

  const editableFields = useMemo(() => fields.filter(field => !field.hidden), [fields]);
  const isReadonly = mode === 'view';

  /**
   * 字段的展示值与关系候选都读控制器快照（与 Angular / Vue 同一份状态）。
   * React 的 provider 是同步快照：候选变化由宿主换新 provider 驱动重读（Angular / Vue 由信号 / ref 跟随）。
   */
  const fieldStates = useMemo(
    () => new Map(formSnapshot.fieldStates.map(state => [state.config.field, state])),
    [formSnapshot]
  );

  /**
   * 字段变更：没通过解析的输入留在控件里并挡住提交，不更新表单数据，输出 validationErrors（三端同语义）。
   * 变更事件原样转发控制器结果：同一次交互里连续写入时，旧值是上一次写入的值而不是渲染时的值。
   */
  const onFieldChange = (field: FormFieldConfig, rawValue: unknown): void => {
    const result = formController.setField(field.field, rawValue);
    if (!result.ok) {
      onValidationErrors?.(result.result);
      return;
    }
    echo.record(field.field, rawValue, result.event.value);
    onFieldChanged?.(result.event);
  };

  /** 文本控件回显的文字：用户打的原文优先，没有时按值格式化。 */
  const inputText = (field: FormFieldConfig, format: (value: unknown) => string): string => {
    const state = fieldStates.get(field.field);
    return state ? echo.text(state, format) : '';
  };

  /** 数字控件的回显值：没通过解析的数字优先，非数字为 null */
  const inputNumber = (field: FormFieldConfig): number | null => {
    const state = fieldStates.get(field.field);
    return state ? echo.number(state) : null;
  };

  const onSubmit = (): void => {
    if (submitDisabled) return;
    const result = formController.submit();
    if (result.valid) {
      onFormSubmitted?.(result.data);
      return;
    }
    onValidationErrors?.(result.result);
    // 用宿主的控制器时，焦点去哪由宿主决定（详情可能要聚焦摘要）
    const errorField = firstErrorField(formController.snapshot);
    if (!hostController && errorField !== undefined) formController.requestFocus(errorField);
  };

  const onCancel = (): void => {
    formController.cancel();
    onFormCancelled?.();
  };

  /** 复选组的当前选中状态（支持数组与逗号字符串两种存储形态）。 */
  const multiSelected = (field: FormFieldConfig, value: string): boolean => {
    const current = formData[field.field];
    if (Array.isArray(current)) return current.includes(value);
    if (typeof current === 'string')
      return current
        .split(',')
        .map(s => s.trim())
        .includes(value);
    return false;
  };

  /** 复选组切换：合并出新数组后走统一解析链路。 */
  const onMultiSelectChange = (field: FormFieldConfig, value: string, checked: boolean): void => {
    const current = formData[field.field];
    const list =
      Array.isArray(current) ? [...(current as string[])]
      : typeof current === 'string' ?
        current
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
      : [];
    const next = checked ? [...list, value] : list.filter(v => v !== value);
    onFieldChange(field, next);
  };

  /** 渲染单个字段的编辑控件。 */
  const renderFieldInput = (field: FormFieldConfig, errorId: string | undefined): JSX.Element => {
    if (isReadonly || field.readonly === true) {
      return (
        <div className='input input-ghost flex min-h-10 items-center'>
          {fieldStates.get(field.field)?.displayValue ?? ''}
        </div>
      );
    }
    const errorAttributes = { 'aria-invalid': errorId ? true : undefined, 'aria-describedby': errorId };
    const inputAttributes = { ...errorAttributes, 'aria-label': field.displayName };
    switch (field.type) {
      case 'boolean':
        return (
          <Switch
            {...inputAttributes}
            checked={!!formData[field.field]}
            className='toggle'
            onCheckedChange={checked => onFieldChange(field, checked)}
          />
        );
      case 'enum':
        return (
          <FormSelect
            errorId={errorId}
            label={field.displayName}
            placeholder={t('text.98057319c7')}
            value={String(formData[field.field] ?? '')}
            allowEmpty={field.nullable}
            options={(field.enumValues ?? []).map(value => ({
              value,
              label: field.options?.[value]?.label ?? value,
              disabled: field.options?.[value]?.disabled
            }))}
            onChange={value => onFieldChange(field, value)}
          />
        );
      case 'date':
        return (
          <FormDateField
            display={dateFieldDisplay(field)}
            errorId={errorId}
            label={field.displayName}
            value={formData[field.field]}
            onChange={value => onFieldChange(field, value)}
          />
        );
      case 'number':
      case 'integer': {
        const bounds = numericBounds(field);
        return (
          <div className='flex items-center gap-2'>
            <NumberField
              className='flex-1'
              errorId={errorId}
              label={field.displayName}
              max={bounds.max}
              min={bounds.min}
              placeholder={field.placeholder ?? ''}
              step={bounds.step ?? (field.type === 'integer' ? 1 : undefined)}
              value={inputNumber(field)}
              onChange={value => onFieldChange(field, value)}
            />
            {numericUnitLabel(field) && <span className='label w-10 shrink-0'>{numericUnitLabel(field)}</span>}
          </div>
        );
      }
      case 'bigint':
        return (
          <Input
            {...inputAttributes}
            className='input'
            placeholder={field.placeholder ?? ''}
            value={inputText(field, plainText)}
            onChange={event => onFieldChange(field, event.target.value)}
            inputMode='numeric'
            type='text'
          />
        );
      case 'binary':
        return (
          <Textarea
            {...inputAttributes}
            className='textarea min-h-16 font-mono'
            placeholder={field.placeholder ?? t('text.0f4507b76e')}
            value={inputText(field, binaryToHex)}
            onChange={event => onFieldChange(field, event.target.value)}
          />
        );
      case 'stringArray':
        if (field.enumValues && field.enumValues.length > 0) {
          return (
            <div className='flex flex-col gap-1'>
              {field.enumValues.map(value => (
                <label className='flex items-center gap-2' key={value}>
                  <Checkbox
                    {...errorAttributes}
                    checked={multiSelected(field, value)}
                    className='checkbox before:content-none'
                    disabled={field.options?.[value]?.disabled === true}
                    onCheckedChange={checked => onMultiSelectChange(field, value, checked === true)}
                  >
                    <CheckboxIndicator className='flex h-full w-full items-center justify-center'>
                      <Check aria-hidden='true' className='size-3' />
                    </CheckboxIndicator>
                  </Checkbox>
                  {field.options?.[value]?.color && (
                    <span
                      className='inline-block h-2 w-2 rounded-full'
                      style={{ background: field.options[value]!.color }}
                    />
                  )}
                  <span>{field.options?.[value]?.label ?? value}</span>
                </label>
              ))}
            </div>
          );
        }
        return (
          <Input
            {...inputAttributes}
            className='input'
            placeholder={field.placeholder ?? t('text.07a7f1dd37')}
            value={inputText(field, listText)}
            onChange={event => onFieldChange(field, event.target.value)}
            type='text'
          />
        );
      case 'numberArray':
        return (
          <Input
            {...inputAttributes}
            className='input'
            placeholder={field.placeholder ?? t('text.65c1f50349')}
            value={inputText(field, listText)}
            onChange={event => onFieldChange(field, event.target.value)}
            type='text'
          />
        );
      case 'json':
      case 'keyValue':
        return (
          <Textarea
            {...inputAttributes}
            className='textarea min-h-24'
            placeholder={field.placeholder ?? 'JSON'}
            value={inputText(field, jsonText)}
            onChange={event => onFieldChange(field, event.target.value)}
          />
        );
      case 'oneToOne':
      case 'manyToOne': {
        const relatedItems = fieldStates.get(field.field)?.relatedItems ?? [];
        return (
          <>
            <div className='flex items-center gap-2'>
              <FormSelect
                errorId={errorId}
                label={field.displayName}
                placeholder={t('text.98057319c7')}
                value={String(formData[field.field] ?? '')}
                options={relatedItems.map(({ id, displayName }) => ({ value: id, label: displayName }))}
                onChange={value => onFieldChange(field, value)}
                allowEmpty
              />
              {relationFieldAction?.({ field, select: id => onFieldChange(field, id) })}
            </div>
            {relatedItems.length === 0 && (
              <span className='text-warning text-xs' data-testid='relation-empty-hint'>
                {t('text.5366e25b36', { p0: field.displayName })}
              </span>
            )}
          </>
        );
      }
      default:
        if (field.format?.kind === 'color') {
          return (
            <ColorField
              errorId={errorId}
              label={field.displayName}
              value={colorValue(formData[field.field])}
              onChange={value => onFieldChange(field, value)}
            />
          );
        }
        if (isTextareaFormat(field)) {
          return (
            <Textarea
              {...inputAttributes}
              className='textarea min-h-16'
              placeholder={field.placeholder ?? ''}
              value={inputText(field, plainText)}
              onChange={event => onFieldChange(field, event.target.value)}
            />
          );
        }
        return (
          <Input
            {...inputAttributes}
            className='input'
            placeholder={field.placeholder ?? ''}
            type={textInputType(field)}
            value={inputText(field, plainText)}
            onChange={event => onFieldChange(field, event.target.value)}
          />
        );
    }
  };

  /** 占据两列栅格的字段：json / keyValue / binary / 多行文本类 format / 显式 span。 */
  const isWideField = (field: FormFieldConfig): boolean =>
    field.span === 2 ||
    field.type === 'json' ||
    field.type === 'keyValue' ||
    field.type === 'binary' ||
    isTextareaFormat(field);

  return (
    <form
      ref={formRef}
      className='grid grid-cols-1 gap-4 md:grid-cols-2'
      onSubmit={event => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onSubmit();
      }}
    >
      {editableFields.map(field => {
        const errors = errorMessages.get(field.field);
        const errorId = errors ? `${formId}-error-${field.field}` : undefined;
        return (
          <fieldset
            className={cn('fieldset', isWideField(field) && 'md:col-span-2')}
            data-field={field.field}
            key={field.field}
          >
            <legend className='fieldset-legend'>
              {field.displayName}
              {field.required && <span className='text-error'> *</span>}
            </legend>
            {renderFieldInput(field, errorId)}
            {errorId && (
              <p className='text-error flex flex-col text-sm' id={errorId} role='alert'>
                {errors?.map(message => (
                  <span key={message}>{message}</span>
                ))}
              </p>
            )}
            {field.helpText && <p className='label'>{field.helpText}</p>}
          </fieldset>
        );
      })}
      {!isReadonly && showActions && (
        <div className='flex justify-end gap-2 pt-2 md:col-span-2'>
          <Button className='btn' onClick={onCancel} type='button'>
            {t('common.cancel')}
          </Button>
          <Button className='btn btn-primary' disabled={submitDisabled} type='submit'>
            {t('common.save')}
          </Button>
        </div>
      )}
    </form>
  );
}
