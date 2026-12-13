import {
  cloneStructured,
  dateFieldDisplay,
  structuralEqual,
  type EntityFormData,
  type FormFieldChangeEvent,
  type FormFieldConfig,
  type FormFieldValidationError,
  type FormMode,
  type FormValidationResult,
  type RelatedEntityItem,
  type RelatedEntityProvider,
  type RelationFieldActionContext
} from '@aiao/rxdb-model';
import { JsonPipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, input, output, type TemplateRef } from '@angular/core';
import { LucideCheck } from '@lucide/angular';
import { Button } from '@ui-sdk/angular/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/angular/checkbox';
import { Input } from '@ui-sdk/angular/input';
import { Switch, SwitchThumb } from '@ui-sdk/angular/switch';
import { Textarea } from '@ui-sdk/angular/textarea';
import { ColorFieldComponent } from '../controls/color-field.component';
import { NumberFieldComponent } from '../controls/number-field.component';
import { injectEntityForm } from '../headless/bindings';
import { useModelI18n } from '../i18n';
import { FormDateFieldComponent } from './form-date-field.component';
import { FormSelectComponent } from './form-select.component';

let nextFormId = 0;

/**
 * 元数据驱动表单组件：按字段类型渲染对应输入控件，支持 create / edit / view 三模式；
 * 解析、格式化与校验全部委托 @aiao/rxdb-model。
 */
@Component({
  selector: 'rxdb-entity-form',
  imports: [
    Button,
    Checkbox,
    CheckboxIndicator,
    ColorFieldComponent,
    FormDateFieldComponent,
    FormSelectComponent,
    Input,
    JsonPipe,
    LucideCheck,
    NumberFieldComponent,
    NgTemplateOutlet,
    Switch,
    SwitchThumb,
    Textarea
  ],
  template: `<form class="grid grid-cols-1 gap-4 md:grid-cols-2" (submit)="$event.preventDefault(); onSubmit()">
    @for (field of editableFields(); track field.field) {
      @let error = errorMessages().get(field.field);
      @let errorId = error ? formId + '-error-' + field.field : null;
      <fieldset class="fieldset" [attr.data-field]="field.field" [class.md:col-span-2]="isWideField(field)">
        <legend class="fieldset-legend">
          {{ field.displayName }}
          @if (field.required) {
            <span class="text-error"> *</span>
          }
        </legend>
        @if (isFieldReadonly(field)) {
          <div class="input input-ghost flex min-h-10 items-center">{{ displayValueMap().get(field.field) ?? '' }}</div>
        } @else {
          @switch (field.type) {
            @case ('boolean') {
              <button
                class="toggle"
                [attr.aria-describedby]="errorId"
                [attr.aria-invalid]="errorId ? true : null"
                [attr.aria-label]="field.displayName"
                [checked]="!!formData()[field.field]"
                (checkedChange)="onFieldChange(field, $event)"
                uiSwitch
              >
                <span uiSwitchThumb></span>
              </button>
            }
            @case ('enum') {
              <rxdb-form-select
                [allowEmpty]="!!field.nullable"
                [errorId]="errorId"
                [label]="field.displayName"
                [options]="enumSelectOptions(field)"
                [placeholder]="t('text.98057319c7')"
                [value]="selectedRelatedId(field)"
                (valueChange)="onFieldChange(field, $event)"
              />
            }
            @case ('date') {
              <rxdb-form-date-field
                [display]="dateFieldDisplay(field)"
                [errorId]="errorId"
                [label]="field.displayName"
                [value]="formData()[field.field]"
                (valueChange)="onFieldChange(field, $event)"
              />
            }
            @case ('number') {
              <div class="flex items-center gap-2">
                <rxdb-number-field
                  class="flex-1"
                  [errorId]="errorId"
                  [label]="field.displayName"
                  [max]="numericBounds(field).max ?? null"
                  [min]="numericBounds(field).min ?? null"
                  [placeholder]="field.placeholder ?? ''"
                  [step]="numericBounds(field).step ?? null"
                  [value]="numberValue(field)"
                  (valueChange)="onFieldChange(field, $event)"
                />
                @if (numericUnitLabel(field); as unit) {
                  <span class="label w-10 shrink-0">{{ unit }}</span>
                }
              </div>
            }
            @case ('integer') {
              <div class="flex items-center gap-2">
                <rxdb-number-field
                  class="flex-1"
                  [errorId]="errorId"
                  [label]="field.displayName"
                  [max]="numericBounds(field).max ?? null"
                  [min]="numericBounds(field).min ?? null"
                  [placeholder]="field.placeholder ?? ''"
                  [step]="numericBounds(field).step ?? 1"
                  [value]="numberValue(field)"
                  (valueChange)="onFieldChange(field, $event)"
                />
                @if (numericUnitLabel(field); as unit) {
                  <span class="label w-10 shrink-0">{{ unit }}</span>
                }
              </div>
            }
            @case ('bigint') {
              <input
                class="input"
                [attr.aria-describedby]="errorId"
                [attr.aria-invalid]="errorId ? true : null"
                [attr.aria-label]="field.displayName"
                [placeholder]="field.placeholder ?? ''"
                [value]="textValue(field)"
                (change)="onFieldChange(field, $any($event.target).value)"
                inputmode="numeric"
                type="text"
                uiInput
              />
            }
            @case ('binary') {
              <textarea
                class="textarea min-h-16 font-mono"
                [attr.aria-describedby]="errorId"
                [attr.aria-invalid]="errorId ? true : null"
                [attr.aria-label]="field.displayName"
                [placeholder]="field.placeholder ?? t('text.0f4507b76e')"
                [value]="binaryToHex(formData()[field.field])"
                (change)="onFieldChange(field, $any($event.target).value)"
                uiTextarea
              ></textarea>
            }
            @case ('stringArray') {
              @if (field.enumValues && field.enumValues.length > 0) {
                <div class="flex flex-col gap-1">
                  @for (val of field.enumValues; track val) {
                    <label class="flex items-center gap-2">
                      <button
                        class="checkbox before:content-none"
                        [attr.aria-describedby]="errorId"
                        [attr.aria-invalid]="errorId ? true : null"
                        [checked]="multiSelected(field, val)"
                        [disabled]="enumOptionDisabled(field, val)"
                        (checkedChange)="onMultiSelectChange(field, val, $event === true)"
                        uiCheckbox
                      >
                        <span class="flex h-full w-full items-center justify-center" uiCheckboxIndicator>
                          <svg class="size-3" aria-hidden="true" lucideCheck></svg>
                        </span>
                      </button>
                      @if (field.options?.[val]?.color; as color) {
                        <span class="inline-block h-2 w-2 rounded-full" [style.background]="color"></span>
                      }
                      <span>{{ enumOptionLabel(field, val) }}</span>
                    </label>
                  }
                </div>
              } @else {
                <input
                  class="input"
                  [attr.aria-describedby]="errorId"
                  [attr.aria-invalid]="errorId ? true : null"
                  [attr.aria-label]="field.displayName"
                  [placeholder]="field.placeholder ?? t('text.07a7f1dd37')"
                  [value]="$any(formData()[field.field] ?? []).join(', ')"
                  (change)="onFieldChange(field, $any($event.target).value)"
                  type="text"
                  uiInput
                />
              }
            }
            @case ('numberArray') {
              <input
                class="input"
                [attr.aria-describedby]="errorId"
                [attr.aria-invalid]="errorId ? true : null"
                [attr.aria-label]="field.displayName"
                [placeholder]="field.placeholder ?? t('text.65c1f50349')"
                [value]="$any(formData()[field.field] ?? []).join(', ')"
                (change)="onFieldChange(field, $any($event.target).value)"
                type="text"
                uiInput
              />
            }
            @case ('json') {
              <textarea
                class="textarea min-h-24"
                [attr.aria-describedby]="errorId"
                [attr.aria-invalid]="errorId ? true : null"
                [attr.aria-label]="field.displayName"
                [placeholder]="field.placeholder ?? 'JSON'"
                [value]="formData()[field.field] !== null ? (formData()[field.field] | json) : ''"
                (change)="onFieldChange(field, $any($event.target).value)"
                uiTextarea
              ></textarea>
            }
            @case ('keyValue') {
              <textarea
                class="textarea min-h-24"
                [attr.aria-describedby]="errorId"
                [attr.aria-invalid]="errorId ? true : null"
                [attr.aria-label]="field.displayName"
                [placeholder]="field.placeholder ?? 'JSON'"
                [value]="formData()[field.field] !== null ? (formData()[field.field] | json) : ''"
                (change)="onFieldChange(field, $any($event.target).value)"
                uiTextarea
              ></textarea>
            }
            @case ('oneToOne')
            @case ('manyToOne') {
              <div class="flex items-center gap-2">
                <rxdb-form-select
                  [allowEmpty]="true"
                  [errorId]="errorId"
                  [label]="field.displayName"
                  [options]="relatedSelectOptions(field)"
                  [placeholder]="t('text.98057319c7')"
                  [value]="selectedRelatedId(field)"
                  (valueChange)="onFieldChange(field, $event)"
                />
                <ng-container
                  [ngTemplateOutlet]="relationFieldAction() ?? null"
                  [ngTemplateOutletContext]="relationActionContext(field)"
                />
              </div>
              @if ((relatedItemsMap().get(field.field) ?? []).length === 0) {
                <span class="text-warning text-xs" data-testid="relation-empty-hint">
                  {{ t('text.5366e25b36', { p0: field.displayName }) }}
                </span>
              }
            }
            @default {
              @if (field.format?.kind === 'color') {
                <rxdb-color-field
                  [errorId]="errorId"
                  [label]="field.displayName"
                  [value]="colorValue(field)"
                  (valueChange)="onFieldChange(field, $event)"
                />
              } @else if (isTextareaFormat(field)) {
                <textarea
                  class="textarea min-h-16"
                  [attr.aria-describedby]="errorId"
                  [attr.aria-invalid]="errorId ? true : null"
                  [attr.aria-label]="field.displayName"
                  [placeholder]="field.placeholder ?? ''"
                  [value]="textValue(field)"
                  (input)="onFieldChange(field, $any($event.target).value)"
                  uiTextarea
                ></textarea>
              } @else {
                <input
                  class="input"
                  [attr.aria-describedby]="errorId"
                  [attr.aria-invalid]="errorId ? true : null"
                  [attr.aria-label]="field.displayName"
                  [placeholder]="field.placeholder ?? ''"
                  [type]="textInputType(field)"
                  [value]="textValue(field)"
                  (input)="onFieldChange(field, $any($event.target).value)"
                  uiInput
                />
              }
            }
          }
        }
        @if (errorId) {
          <p class="text-error text-sm" [id]="errorId" role="alert">{{ error }}</p>
        }
        @if (field.helpText) {
          <p class="label">{{ field.helpText }}</p>
        }
      </fieldset>
    }
    @if (!isReadonly() && showActions()) {
      <div class="flex justify-end gap-2 pt-2 md:col-span-2">
        <button class="btn" (action)="onCancel()" type="button" uiButton>{{ t('common.cancel') }}</button>
        <button class="btn btn-primary" [disabled]="submitDisabled()" type="submit" uiButton>
          {{ t('common.save') }}
        </button>
      </div>
    }
  </form>`,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class EntityFormComponent {
  readonly #modelBinding = useModelI18n();
  #lastInputData: EntityFormData | undefined;
  protected readonly formId = `rxdb-entity-form-${nextFormId++}`;
  /** 日期字段的显示方式（纯日期 / 纯时间 / 日期时间） */
  protected readonly dateFieldDisplay = dateFieldDisplay;
  protected readonly errorMessages = computed(
    () => new Map(this.fieldErrors()?.map(({ field, message }) => [field, message]))
  );

  readonly fields = input.required<FormFieldConfig[]>();
  readonly data = input.required<EntityFormData>();
  /** 要在对应控件旁显示的字段错误。 */
  readonly fieldErrors = input<readonly FormFieldValidationError[]>();
  readonly mode = input<FormMode>('view');
  readonly relatedEntityProvider = input<RelatedEntityProvider>();
  /** 渲染可编辑关联字段的扩展操作。 */
  readonly relationFieldAction = input<TemplateRef<RelationFieldActionContext>>();
  readonly showActions = input(true);
  /** 保存按钮不可用（如写入冲突还有字段待选，US-547）；为真时回车也不提交 */
  readonly submitDisabled = input(false);

  readonly fieldChanged = output<FormFieldChangeEvent>();
  readonly formSubmitted = output<EntityFormData>();
  readonly formCancelled = output<void>();
  readonly validationErrors = output<FormValidationResult>();

  /** 输入 signal 在组件实例化后才可读取，因此先建立空控制器，再由 effect 同步真实输入。 */
  readonly formBinding = injectEntityForm({ fields: [], data: {}, mode: 'view', i18n: this.#modelBinding.runtime });
  readonly formInputSync = effect(() => {
    const controller = this.formBinding.controller;
    controller.setFields(this.fields());
    controller.setMode(this.mode());
    controller.setRelatedEntityProvider(this.relatedEntityProvider());
    const data = this.data();
    if (!structuralEqual(data, this.#lastInputData)) {
      controller.setData(data);
      this.#lastInputData = cloneStructured(data);
    }
  });
  readonly initialData = computed(() => this.formBinding.snapshot().initialData);
  readonly formData = computed(() => this.formBinding.snapshot().data);

  readonly editableFields = computed(() => {
    return this.fields().filter(f => !f.hidden);
  });

  readonly isReadonly = computed(() => this.mode() === 'view');

  readonly relatedItemsMap = computed(() => {
    const provider = this.relatedEntityProvider();
    const fields = this.editableFields();
    const map = new Map<string, RelatedEntityItem[]>();
    if (!provider) return map;
    for (const field of fields) {
      if (field.relatedEntityName) {
        map.set(field.field, provider(field.relatedEntityName, field.relatedNamespace));
      }
    }
    return map;
  });

  readonly displayValueMap = computed(
    () =>
      new Map(
        this.formBinding
          .snapshot()
          .fieldStates.filter(field => this.isReadonly() || field.readonly)
          .map(field => [field.config.field, field.displayValue])
      )
  );

  get t() {
    return this.#modelBinding.t;
  }
  /** 解析失败的输入随即作废：错误只经 validationErrors 报告，提交仍按最近合法值校验（已发布语义）。 */
  onFieldChange(field: FormFieldConfig, rawValue: unknown): void {
    const controller = this.formBinding.controller;
    const result = controller.setField(field.field, rawValue);
    if (result.ok) {
      this.fieldChanged.emit(result.event);
      return;
    }
    controller.discardInput(field.field);
    this.validationErrors.emit(result.result);
  }

  onSubmit(): void {
    if (this.submitDisabled()) return;
    const result = this.formBinding.controller.submit();
    if (!result.valid) this.validationErrors.emit(result.result);
    else this.formSubmitted.emit(result.data);
  }

  onCancel(): void {
    this.formBinding.controller.cancel();
    this.formCancelled.emit();
  }

  isFieldReadonly(field: FormFieldConfig): boolean {
    return this.isReadonly() || field.readonly === true;
  }

  /** 占据两列栅格的字段：json / keyValue / binary / 多行文本类 format / 显式 span */
  isWideField(field: FormFieldConfig): boolean {
    return (
      field.span === 2 ||
      field.type === 'json' ||
      field.type === 'keyValue' ||
      field.type === 'binary' ||
      this.isTextareaFormat(field)
    );
  }

  /** 多行文本类 format：渲染 textarea */
  isTextareaFormat(field: FormFieldConfig): boolean {
    const kind = field.format?.kind;
    return kind === 'multilineText' || kind === 'richText' || kind === 'code';
  }

  /** 数字类 format 的值域约束（min / max / step） */
  numericBounds(field: FormFieldConfig): { min?: number; max?: number; step?: number } {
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

  /** 数字类 format 的单位标注（currency 代码 / 百分号 / 时长单位） */
  numericUnitLabel(field: FormFieldConfig): string {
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

  /** enum / 多选值的展示 label（无 options 时退回原值） */
  enumOptionLabel(field: FormFieldConfig, value: string): string {
    return field.options?.[value]?.label ?? value;
  }

  /** options 中声明 disabled 的值不可选 */
  enumOptionDisabled(field: FormFieldConfig, value: string): boolean {
    return field.options?.[value]?.disabled === true;
  }

  /** 字符串 format 映射到原生输入类型 */
  textInputType(field: FormFieldConfig): string {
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

  /** 数字控件的回显值（非数字为 null） */
  numberValue(field: FormFieldConfig): number | null {
    const value = this.formData()[field.field];
    return typeof value === 'number' ? value : null;
  }

  /** 取色器回显值：非法或空值退回黑色 */
  colorValue(field: FormFieldConfig): string {
    const value = this.formData()[field.field];
    return (
      typeof value === 'string' && /^#?[0-9a-fA-F]{6}$/.test(value) ?
        value.startsWith('#') ?
          value
        : `#${value}`
      : '#000000'
    );
  }

  /** 字节序列回显为 hex 字符串 */
  binaryToHex(value: unknown): string {
    return value instanceof Uint8Array ? Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('') : '';
  }

  /** 复选组的当前选中状态（支持数组与逗号字符串两种存储形态） */
  multiSelected(field: FormFieldConfig, value: string): boolean {
    const current = this.formData()[field.field];
    if (Array.isArray(current)) return current.includes(value);
    if (typeof current === 'string')
      return current
        .split(',')
        .map(s => s.trim())
        .includes(value);
    return false;
  }

  /** 复选组切换：合并出新数组后走统一解析链路 */
  onMultiSelectChange(field: FormFieldConfig, value: string, checked: boolean): void {
    const current = this.formData()[field.field];
    const list =
      Array.isArray(current) ? [...(current as string[])]
      : typeof current === 'string' ?
        current
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
      : [];
    const next = checked ? [...list, value] : list.filter(v => v !== value);
    this.onFieldChange(field, next);
  }

  protected enumSelectOptions(field: FormFieldConfig) {
    return (field.enumValues ?? []).map(value => ({
      value,
      label: this.enumOptionLabel(field, value),
      disabled: this.enumOptionDisabled(field, value)
    }));
  }

  protected relatedSelectOptions(field: FormFieldConfig) {
    return (this.relatedItemsMap().get(field.field) ?? []).map(({ id, displayName }) => ({
      value: id,
      label: displayName
    }));
  }

  /** 文本类输入的回显值：uiInput / uiTextarea 的 value 只收字符串，空值回显空串，数字与 bigint 按字符串回显 */
  protected textValue(field: FormFieldConfig): string {
    return String(this.formData()[field.field] ?? '');
  }

  protected selectedRelatedId(field: FormFieldConfig): string {
    return String(this.formData()[field.field] ?? '');
  }

  protected relationActionContext(field: FormFieldConfig): RelationFieldActionContext {
    return { field, select: id => this.onFieldChange(field, id) };
  }
}
