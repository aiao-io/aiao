<script lang="ts" setup>
const { t, runtime: modelI18n } = useModelI18n();

import { useModelI18n } from '../i18n';

/**
 * 元数据驱动表单组件：按字段类型渲染对应输入控件，支持 create / edit / view 三模式；
 * 解析、格式化与校验全部委托 `@aiao/rx-model`。
 *
 * 对齐 Angular 侧 `EntityFormComponent`：字段控件、只读展示、操作按钮与
 * 四条输出链路（fieldChanged / formSubmitted / formCancelled / validationErrors）
 * 逐项等价，模板文案逐字一致。
 */
import type {
  EntityFormController,
  EntityFormData,
  FormFieldChangeEvent,
  FormFieldConfig,
  FormFieldValidationError,
  FormMode,
  FormValidationResult,
  RelatedEntityProvider,
  RelationFieldActionContext
} from '@aiao/rx-model';
import {
  dateFieldDisplay,
  displayedFieldErrors,
  firstErrorField,
  focusFormField,
  FormInputEcho,
  trackFieldBlur
} from '@aiao/rx-model';
import { computed, nextTick, onBeforeUnmount, onMounted, toRaw, useId, useTemplateRef } from 'vue';
import { Check } from '@lucide/vue';
import { Button } from '@ui-sdk/vue/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/vue/checkbox';
import { Input } from '@ui-sdk/vue/input';
import { Switch, SwitchThumb } from '@ui-sdk/vue/switch';
import { Textarea } from '@ui-sdk/vue/textarea';
import ColorField from '../controls/ColorField.vue';
import NumberField from '../controls/NumberField.vue';
import FormDateField from './FormDateField.vue';
import FormSelect from './FormSelect.vue';
import { useEntityForm, useHostedEntityForm } from './headless';

const props = withDefaults(
  defineProps<{
    /** 字段配置 */
    fields: FormFieldConfig[];
    /** 表单数据 */
    data: EntityFormData;
    /**
     * 宿主要在对应控件旁显示的字段错误（如存储约束的拒绝）。
     * 表单自己校验出的错误不用传，离开字段或提交不通过时自动显示；两者合并，文案相同的只留一条。
     */
    fieldErrors?: readonly FormFieldValidationError[];
    /** 表单模式 */
    mode?: FormMode;
    /** 关系实体候选提供者 */
    relatedEntityProvider?: RelatedEntityProvider;
    /** 是否渲染保存/取消操作按钮 */
    showActions?: boolean;
    /** 保存按钮不可用（如写入冲突还有字段待选，US-547）；为真时回车也不提交 */
    submitDisabled?: boolean;
    /**
     * 宿主的表单控制器（如详情控制器的 `form`）：传入时表单的数据与草稿都在它里面，表单不再自建控制器。
     * `data` 不再同步，由控制器的持有方经 `setData` / `setEntity` 维护；字段、模式与关系候选照常同步进它。
     * 只在创建时读取。React / Angular 端同名输入。
     */
    controller?: EntityFormController;
  }>(),
  {
    mode: 'view',
    showActions: true,
    submitDisabled: false,
    relatedEntityProvider: undefined,
    fieldErrors: undefined,
    controller: undefined
  }
);

const formId = useId();
const fieldErrorsByName = computed(
  () =>
    new Map(
      [...displayedFieldErrors(snapshot.value.visibleErrors, props.fieldErrors)].map(([field, messages]) => [
        field,
        { id: `${formId}-error-${field}`, messages }
      ])
    )
);
const inputAttributes = (field: FormFieldConfig, label = field.displayName) => {
  const error = fieldErrorsByName.value.get(field.field);
  return { 'aria-label': label, 'aria-invalid': error ? true : undefined, 'aria-describedby': error?.id } as const;
};

const emit = defineEmits<{
  /** 字段值变更 */
  fieldChanged: [event: FormFieldChangeEvent];
  /** 表单提交 */
  formSubmitted: [data: EntityFormData];
  /** 表单取消 */
  formCancelled: [];
  /** 校验失败（解析失败或提交校验失败）；离开字段时揭示错误不触发 */
  validationErrors: [result: FormValidationResult];
}>();

const formInputs = {
  get fields() {
    return props.fields;
  },
  get mode() {
    return props.mode;
  },
  get relatedEntityProvider() {
    return props.relatedEntityProvider;
  }
};
// 宿主传入控制器时只接它（数据由宿主维护），否则自建并跟随 `data` 重置
const { controller, snapshot } =
  props.controller ?
    useHostedEntityForm(toRaw(props.controller), formInputs)
  : useEntityForm({
      get fields() {
        return props.fields;
      },
      get data() {
        return props.data;
      },
      get mode() {
        return props.mode;
      },
      get relatedEntityProvider() {
        return props.relatedEntityProvider;
      },
      i18n: modelI18n
    });

// 揭示离开的字段、定位字段、回显原文：判断都在共享助手里，这里只接上
const formElement = useTemplateRef<HTMLFormElement>('formElement');
const echo = new FormInputEcho();
const focusField = async (field: string): Promise<void> => {
  await nextTick();
  if (formElement.value) focusFormField(formElement.value, field);
};
onBeforeUnmount(
  controller.subscribe((_snapshot, event) => {
    echo.observe(event);
    if (event.type === 'focusRequested') void focusField(event.field);
  })
);
let stopTracking = (): void => undefined;
onMounted(() => {
  stopTracking = trackFieldBlur(formElement.value!, field => controller.touchField(field));
});
onBeforeUnmount(() => stopTracking());

/** 控制器快照中的当前值；默认模板继续使用原有 `formData.value` 形态。 */
const formData = computed(() => snapshot.value.data);
/** 控制器快照中的取消基线。 */
const initialData = computed(() => snapshot.value.initialData);

/** 可编辑字段（隐藏字段不渲染） */
const editableFields = computed(() => props.fields.filter(f => !f.hidden));

/** view 模式整体只读 */
const isReadonly = computed(() => props.mode === 'view');

defineSlots<{
  relationFieldAction?(context: RelationFieldActionContext): unknown;
}>();

/** 关系字段候选（field → 关联实体条目列表），读控制器快照：provider 读取的 ref 变化时由 useEntityForm 重读。 */
const relatedItemsMap = computed(
  () =>
    new Map(
      snapshot.value.fieldStates.flatMap(({ config, relatedItems }) =>
        relatedItems ? [[config.field, relatedItems] as const] : []
      )
    )
);

/** 只读字段的展示值（field → 格式化字符串） */
const displayValueMap = computed(() => {
  return new Map(
    snapshot.value.fieldStates
      .filter(field => isReadonly.value || field.readonly)
      .map(field => [field.config.field, field.displayValue])
  );
});

/** 字段变更：没通过解析的输入留在控件里并挡住提交，不更新表单数据，emit validationErrors（三端同语义）。 */
const onFieldChange = (field: FormFieldConfig, rawValue: unknown): void => {
  const result = controller.setField(field.field, rawValue);
  if (!result.ok) {
    emit('validationErrors', result.result);
    return;
  }
  echo.record(field.field, rawValue, result.event.value);
  emit('fieldChanged', result.event);
};

/** 表单提交：校验通过才 emit formSubmitted */
const onSubmit = (): void => {
  if (props.submitDisabled) return;
  const result = controller.submit();
  if (result.valid) {
    emit('formSubmitted', result.data);
    return;
  }
  emit('validationErrors', result.result);
  // 用宿主的控制器时，焦点去哪由宿主决定（详情可能要聚焦摘要）
  const errorField = firstErrorField(controller.snapshot);
  if (!props.controller && errorField !== undefined) controller.requestFocus(errorField);
};

/** 取消：重置为初始数据并 emit formCancelled */
const onCancel = (): void => {
  controller.cancel();
  emit('formCancelled');
};

/** 字段是否只读展示 */
const isFieldReadonly = (field: FormFieldConfig): boolean => isReadonly.value || field.readonly === true;

/** 占据两列栅格的字段：json / keyValue / binary / 多行文本类 format / 显式 span */
const isWideField = (field: FormFieldConfig): boolean =>
  field.span === 2 ||
  field.type === 'json' ||
  field.type === 'keyValue' ||
  field.type === 'binary' ||
  isTextareaFormat(field);

/** 多行文本类 format：渲染 textarea */
const isTextareaFormat = (field: FormFieldConfig): boolean => {
  const kind = field.format?.kind;
  return kind === 'multilineText' || kind === 'richText' || kind === 'code';
};

/** 数字类 format 的值域约束（min / max / step） */
const numericBounds = (field: FormFieldConfig): { min?: number; max?: number; step?: number } => {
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
};

/** 数字类 format 的单位标注（currency 代码 / 百分号 / 时长单位） */
const numericUnitLabel = (field: FormFieldConfig): string => {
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
};

/** enum / 多选值的展示 label（无 options 时退回原值） */
const enumOptionLabel = (field: FormFieldConfig, value: string): string => field.options?.[value]?.label ?? value;

/** options 中声明 disabled 的值不可选 */
const enumOptionDisabled = (field: FormFieldConfig, value: string): boolean =>
  field.options?.[value]?.disabled === true;

/** 字符串 format 映射到原生输入类型 */
const textInputType = (field: FormFieldConfig): string => {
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
};

/** 取色器回显值：非法或空值退回黑色 */
const colorValue = (field: FormFieldConfig): string => {
  const value = formData.value[field.field];
  return (
    typeof value === 'string' && /^#?[0-9a-fA-F]{6}$/.test(value) ?
      value.startsWith('#') ?
        value
      : `#${value}`
    : '#000000'
  );
};

/** 字节序列回显为 hex 字符串 */
const binaryToHex = (value: unknown): string =>
  value instanceof Uint8Array ? Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('') : '';

/** 复选组的当前选中状态（支持数组与逗号字符串两种存储形态） */
const multiSelected = (field: FormFieldConfig, value: string): boolean => {
  const current = formData.value[field.field];
  if (Array.isArray(current)) return current.includes(value);
  if (typeof current === 'string')
    return current
      .split(',')
      .map(s => s.trim())
      .includes(value);
  return false;
};

/** 复选组切换：合并出新数组后走统一解析链路 */
const onMultiSelectChange = (field: FormFieldConfig, value: string, checked: boolean): void => {
  const current = formData.value[field.field];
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

/** 数组类字段的输入回显（数组 → 逗号分隔字符串） */
const arrayJoin = (value: unknown): string => (Array.isArray(value) ? value : []).join(', ');

/** JSON 类字段的输入回显（无值 → 空串） */
const jsonOrEmpty = (value: unknown): string => (value === null || value === undefined ? '' : JSON.stringify(value));

/** 纯文本字段的输入回显（无值 → 空串） */
const plainText = (value: unknown): string => String(value ?? '');

/** 文本控件回显的文字：用户打的原文优先，没有时按值格式化 */
const inputText = (field: FormFieldConfig, format: (value: unknown) => string): string => {
  const state = snapshot.value.fieldStates.find(({ config }) => config.field === field.field);
  return state ? echo.text(state, format) : '';
};

/** 数字控件的回显值：没通过解析的数字优先，非数字为 null */
const numberValue = (field: FormFieldConfig): number | null => {
  const state = snapshot.value.fieldStates.find(({ config }) => config.field === field.field);
  return state ? echo.number(state) : null;
};

/** 输入控件的回显值（string / number 原样；null / undefined 回退空串；其余 String 化） */
const displayInputValue = (field: FormFieldConfig): string | number => {
  const v = formData.value[field.field];
  if (v === null || v === undefined) return '';
  return typeof v === 'string' || typeof v === 'number' ? v : String(v);
};

defineExpose({
  initialData,
  formData,
  editableFields,
  isReadonly,
  relatedItemsMap,
  displayValueMap,
  onFieldChange,
  onSubmit,
  onCancel,
  isFieldReadonly,
  isWideField,
  isTextareaFormat,
  numericBounds,
  numericUnitLabel,
  enumOptionLabel,
  enumOptionDisabled,
  textInputType,
  colorValue,
  binaryToHex,
  multiSelected,
  onMultiSelectChange,
  displayInputValue
});
</script>

<template>
  <form
    ref="formElement"
    class="grid grid-cols-1 gap-4 md:grid-cols-2"
    @submit.prevent="onSubmit"
  >
    <fieldset
      v-for="field in editableFields"
      :key="field.field"
      class="fieldset"
      :class="{ 'md:col-span-2': isWideField(field) }"
      :data-field="field.field"
    >
      <legend class="fieldset-legend">
        {{ field.displayName
        }}<span
          v-if="field.required"
          class="text-error"
        >
          *</span
        >
      </legend>
      <div
        v-if="isFieldReadonly(field)"
        class="input input-ghost flex min-h-10 items-center"
      >
        {{ displayValueMap.get(field.field) ?? '' }}
      </div>
      <template v-else>
        <template v-if="field.type === 'boolean'">
          <Switch
            v-bind="inputAttributes(field)"
            class="toggle"
            :checked="!!formData[field.field]"
            @checked-change="checked => onFieldChange(field, checked)"
          >
            <SwitchThumb />
          </Switch>
        </template>
        <FormSelect
          v-else-if="field.type === 'enum'"
          :error-id="fieldErrorsByName.get(field.field)?.id"
          :label="field.displayName"
          :value="String(displayInputValue(field))"
          :allow-empty="!!field.nullable"
          :placeholder="t('text.98057319c7')"
          :options="
            (field.enumValues ?? []).map(value => ({
              value,
              label: enumOptionLabel(field, value),
              disabled: enumOptionDisabled(field, value)
            }))
          "
          @value-change="value => onFieldChange(field, value)"
        />
        <FormDateField
          v-else-if="field.type === 'date'"
          :display="dateFieldDisplay(field)"
          :error-id="inputAttributes(field)['aria-describedby']"
          :label="field.displayName"
          :value="formData[field.field]"
          @value-change="(value: string | null) => onFieldChange(field, value)"
        />
        <div
          v-else-if="field.type === 'number'"
          class="flex items-center gap-2"
        >
          <NumberField
            class="flex-1"
            :error-id="inputAttributes(field)['aria-describedby']"
            :label="field.displayName"
            :max="numericBounds(field).max"
            :min="numericBounds(field).min"
            :placeholder="field.placeholder ?? ''"
            :step="numericBounds(field).step"
            :value="numberValue(field)"
            @value-change="(value: number | null) => onFieldChange(field, value)"
          />
          <span
            v-if="numericUnitLabel(field)"
            class="label w-10 shrink-0"
            >{{ numericUnitLabel(field) }}</span
          >
        </div>
        <div
          v-else-if="field.type === 'integer'"
          class="flex items-center gap-2"
        >
          <NumberField
            class="flex-1"
            :error-id="inputAttributes(field)['aria-describedby']"
            :label="field.displayName"
            :max="numericBounds(field).max"
            :min="numericBounds(field).min"
            :placeholder="field.placeholder ?? ''"
            :step="numericBounds(field).step ?? 1"
            :value="numberValue(field)"
            @value-change="(value: number | null) => onFieldChange(field, value)"
          />
          <span
            v-if="numericUnitLabel(field)"
            class="label w-10 shrink-0"
            >{{ numericUnitLabel(field) }}</span
          >
        </div>
        <Input
          v-else-if="field.type === 'bigint'"
          v-bind="inputAttributes(field)"
          class="input"
          :placeholder="field.placeholder ?? ''"
          :value="inputText(field, plainText)"
          inputmode="numeric"
          type="text"
          @value-change="value => onFieldChange(field, value)"
        />
        <Textarea
          v-else-if="field.type === 'binary'"
          v-bind="inputAttributes(field)"
          class="textarea min-h-16 font-mono"
          :placeholder="field.placeholder ?? t('text.0f4507b76e')"
          :value="inputText(field, binaryToHex)"
          @value-change="value => onFieldChange(field, value)"
        />
        <div
          v-else-if="field.type === 'stringArray' && field.enumValues && field.enumValues.length > 0"
          class="flex flex-col gap-1"
        >
          <label
            v-for="val in field.enumValues"
            :key="val"
            class="flex items-center gap-2"
          >
            <Checkbox
              v-bind="inputAttributes(field, enumOptionLabel(field, val))"
              class="checkbox before:content-none"
              :checked="multiSelected(field, val)"
              :disabled="enumOptionDisabled(field, val)"
              @checked-change="checked => onMultiSelectChange(field, val, checked === true)"
            >
              <CheckboxIndicator class="flex h-full w-full items-center justify-center">
                <Check
                  class="size-3"
                  aria-hidden="true"
                />
              </CheckboxIndicator>
            </Checkbox>
            <span
              v-if="field.options?.[val]?.color"
              class="inline-block h-2 w-2 rounded-full"
              :style="{ background: field.options?.[val]?.color }"
            />
            <span>{{ enumOptionLabel(field, val) }}</span>
          </label>
        </div>
        <Input
          v-else-if="field.type === 'stringArray'"
          v-bind="inputAttributes(field)"
          class="input"
          :placeholder="field.placeholder ?? t('text.07a7f1dd37')"
          :value="inputText(field, arrayJoin)"
          type="text"
          @value-change="value => onFieldChange(field, value)"
        />
        <Input
          v-else-if="field.type === 'numberArray'"
          v-bind="inputAttributes(field)"
          class="input"
          :placeholder="field.placeholder ?? t('text.65c1f50349')"
          :value="inputText(field, arrayJoin)"
          type="text"
          @value-change="value => onFieldChange(field, value)"
        />
        <Textarea
          v-else-if="field.type === 'json'"
          v-bind="inputAttributes(field)"
          class="textarea min-h-24"
          :placeholder="field.placeholder ?? 'JSON'"
          :value="inputText(field, jsonOrEmpty)"
          @value-change="value => onFieldChange(field, value)"
        />
        <Textarea
          v-else-if="field.type === 'keyValue'"
          v-bind="inputAttributes(field)"
          class="textarea min-h-24"
          :placeholder="field.placeholder ?? 'JSON'"
          :value="inputText(field, jsonOrEmpty)"
          @value-change="value => onFieldChange(field, value)"
        />
        <template v-else-if="field.type === 'oneToOne' || field.type === 'manyToOne'">
          <div class="flex items-center gap-2">
            <FormSelect
              :error-id="fieldErrorsByName.get(field.field)?.id"
              :label="field.displayName"
              :value="String(displayInputValue(field))"
              :options="
                (relatedItemsMap.get(field.field) ?? []).map(({ id, displayName }) => ({
                  value: id,
                  label: displayName
                }))
              "
              :placeholder="t('text.98057319c7')"
              allow-empty
              @value-change="value => onFieldChange(field, value)"
            />
            <slot
              name="relationFieldAction"
              :field="field"
              :select="(id: string) => onFieldChange(field, id)"
            />
          </div>
          <span
            v-if="(relatedItemsMap.get(field.field) ?? []).length === 0"
            class="text-warning text-xs"
            data-testid="relation-empty-hint"
          >
            {{ t('text.5366e25b36', { p0: field.displayName }) }}
          </span>
        </template>
        <ColorField
          v-else-if="field.format?.kind === 'color'"
          :error-id="inputAttributes(field)['aria-describedby']"
          :label="field.displayName"
          :value="colorValue(field)"
          @value-change="(value: string) => onFieldChange(field, value)"
        />
        <Textarea
          v-else-if="isTextareaFormat(field)"
          v-bind="inputAttributes(field)"
          class="textarea min-h-16"
          :placeholder="field.placeholder ?? ''"
          :value="inputText(field, plainText)"
          @value-change="value => onFieldChange(field, value)"
        />
        <Input
          v-else
          v-bind="inputAttributes(field)"
          class="input"
          :placeholder="field.placeholder ?? ''"
          :type="textInputType(field)"
          :value="inputText(field, plainText)"
          @value-change="value => onFieldChange(field, value)"
        />
      </template>
      <p
        v-if="fieldErrorsByName.has(field.field)"
        :id="fieldErrorsByName.get(field.field)?.id"
        class="text-error flex flex-col text-sm"
        role="alert"
      >
        <span
          v-for="message in fieldErrorsByName.get(field.field)?.messages"
          :key="message"
          >{{ message }}</span
        >
      </p>
      <p
        v-if="field.helpText"
        class="label"
      >
        {{ field.helpText }}
      </p>
    </fieldset>
    <div
      v-if="!isReadonly && showActions"
      class="flex justify-end gap-2 pt-2 md:col-span-2"
    >
      <Button
        class="btn"
        type="button"
        @click="onCancel"
      >
        {{ t('common.cancel') }}
      </Button>
      <Button
        class="btn btn-primary"
        :disabled="submitDisabled"
        type="submit"
      >
        {{ t('common.save') }}
      </Button>
    </div>
  </form>
</template>
