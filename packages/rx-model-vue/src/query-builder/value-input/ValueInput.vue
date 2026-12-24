<script lang="ts" setup>
const { t } = useModelI18n();

import { useModelI18n } from '../../i18n';

/**
 * 值输入组件（对齐 Angular 侧 `ValueInputComponent`）。
 *
 * 根据字段类型和操作符显示合适的输入控件：
 * - string / uuid / number / boolean / date / enum / enum-array / array / range / none / subquery；
 * - null / notNull 操作符无输入；exists / notExists 操作符内嵌 {@link SubqueryBuilder}；
 * - 每个 handler 都走「更新内部状态 + emit valueChange + 调 valueChangeFn 回调」三件事。
 */
import {
  getDefaultValueForType as coreGetDefaultValue,
  getInputType as coreGetInputType,
  parseCommaSeparatedInput,
  UUID_RE,
  type FieldMetadata,
  type QueryBuilderRuleGroup
} from '@aiao/rx-model';
import { Input } from '@ui-sdk/vue/input';
import { Select, SelectContent, SelectItem, SelectList, SelectTrigger } from '@ui-sdk/vue/select';
import { Switch, SwitchThumb } from '@ui-sdk/vue/switch';
import type { DatePickerValue } from '@ui-sdk/vue/date-picker';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/vue/tooltip';
import { computed, ref, watch } from 'vue';
import DatePickerField from '../../controls/DatePickerField.vue';
import NumberField from '../../controls/NumberField.vue';
import PopoverSelect from '../popover-select/PopoverSelect.vue';
import SubqueryBuilder from '../subquery-builder/SubqueryBuilder.vue';

const props = withDefaults(
  defineProps<{
    /** 字段类型 */
    fieldType?: string;
    /** 操作符 */
    operator?: string;
    /** 当前值 */
    value?: unknown;
    /** 枚举选项 */
    enumOptions?: unknown[];
    /** 枚举值的显示名，键是 `String(值)` */
    enumLabels?: Readonly<Record<string, string>>;
    /** 关系目标实体字段（EXISTS 子查询用） */
    relationFields?: FieldMetadata[];
    /** 规则的 where 子查询 */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    where?: QueryBuilderRuleGroup<Record<string, unknown>>;
    /** 校验错误文案 */
    errorMessage?: string;
    /** 动态组件注入时使用的回调 */
    valueChangeFn?: ((value: unknown) => void) | undefined;
    /** 动态组件注入时使用的 where 回调 */
    whereChangeFn?: ((where: QueryBuilderRuleGroup<Record<string, unknown>> | undefined) => void) | undefined;
  }>(),
  {
    fieldType: 'string',
    operator: '=',
    value: () => '',
    enumOptions: () => [],
    enumLabels: () => ({}),
    relationFields: () => [],
    errorMessage: '',
    valueChangeFn: undefined,
    whereChangeFn: undefined
  }
);

const emit = defineEmits<{
  /** 值变更 */
  valueChange: [value: unknown];
  /** 子查询条件变更 */
  whereChange: [where: QueryBuilderRuleGroup<Record<string, unknown>> | undefined];
}>();

/** 内部状态 —— 替代原先的可变类属性 */
const currentValue = ref<unknown>('');
const rangeMin = ref<unknown>(null);
const rangeMax = ref<unknown>(null);
const arrayInputValue = ref('');
const currentDateStr = ref('');
const dateRangeStart = ref('');
const dateRangeEnd = ref('');

const inputType = computed(() => coreGetInputType(props.fieldType, props.operator, props.enumOptions));
const enumLabel = (value: string): string => props.enumLabels[value] ?? value;
const enumSelectOptions = computed(() =>
  props.enumOptions.map(opt => ({ value: String(opt), label: enumLabel(String(opt)) }))
);
const hasError = computed(() => !!props.errorMessage);

/** UUID 格式校验错误（基于 currentValue 派生，inputType 不是 uuid 时自动为空） */
const uuidError = computed(() => {
  if (inputType.value !== 'uuid') return '';
  const val = String(currentValue.value ?? '').trim();
  return val && !UUID_RE.test(val) ? t('text.5c1d789855') : '';
});

/** 通用值变更（string / boolean…） */
const onValueChange = (value: unknown): void => {
  currentValue.value = value;
  emit('valueChange', value);
  props.valueChangeFn?.(value);
};

/** UUID 值变更（带格式校验） */
const onUuidChange = (value: string): void => {
  currentValue.value = value;
  const trimmed = value.trim();
  emit('valueChange', trimmed.toLowerCase() || '');
  props.valueChangeFn?.(trimmed.toLowerCase() || '');
};

/** 数字输入变更：空为 null */
const onNumberInputChange = (num: number | null): void => {
  currentValue.value = num;
  emit('valueChange', num);
  props.valueChangeFn?.(num);
};

/** 枚举多选变更 */
const onEnumArrayChange = (selected: string[]): void => {
  currentValue.value = selected;
  emit('valueChange', selected);
  props.valueChangeFn?.(selected);
};

/** 已选的枚举值（按字符串比较，与选项值同形） */
const selectedEnumValues = computed(() => (Array.isArray(currentValue.value) ? currentValue.value.map(String) : []));

/** 数字值（非数字归一为 null） */
const asNumber = (raw: unknown): number | null => (typeof raw === 'number' ? raw : null);

/** 枚举值选中（来自 PopoverSelect） */
const onEnumSelect = (value: string): void => {
  currentValue.value = value;
  emit('valueChange', value);
  props.valueChangeFn?.(value);
};

/** 日期输入变更：清空 emit 空串 */
const onDateChange = (date: string | null): void => {
  currentDateStr.value = date ?? '';
  emit('valueChange', date ?? '');
  props.valueChangeFn?.(date ?? '');
};

/** 日期区间变更：两端齐全才是区间，清空 emit 空数组 */
const onDateRangeChange = (range: readonly [string, string] | null): void => {
  dateRangeStart.value = range?.[0] ?? '';
  dateRangeEnd.value = range?.[1] ?? '';
  onDateRangePartChange();
};

const onDateRangePartChange = (): void => {
  const start = dateRangeStart.value;
  const end = dateRangeEnd.value;
  if (start && end) {
    emit('valueChange', [start, end]);
    props.valueChangeFn?.([start, end]);
  } else {
    emit('valueChange', []);
    props.valueChangeFn?.([]);
  }
};

/** 范围最小值变更 */
const onRangeMinChange = (min: number | null): void => {
  rangeMin.value = min;
  onRangeChange();
};

/** 范围最大值变更 */
const onRangeMaxChange = (max: number | null): void => {
  rangeMax.value = max;
  onRangeChange();
};

const onRangeChange = (): void => {
  const min = rangeMin.value;
  const max = rangeMax.value;
  if (min != null && max != null) {
    emit('valueChange', [min, max]);
    props.valueChangeFn?.([min, max]);
  } else {
    emit('valueChange', []);
    props.valueChangeFn?.([]);
  }
};

/** 数组输入值变更（逗号分隔字符串） */
const onArrayInputChange = (value: string): void => {
  arrayInputValue.value = value;
  const result = parseCommaSeparatedInput(value, props.fieldType);
  emit('valueChange', result);
  props.valueChangeFn?.(result);
};

const handleWhereChange = (where: { combinator: 'and' | 'or'; rules: unknown[] } | undefined): void => {
  const typedWhere = where as QueryBuilderRuleGroup<Record<string, unknown>> | undefined;
  emit('whereChange', typedWhere);
  props.whereChangeFn?.(typedWhere);
};

// ── 输入形态初始化与切换 ──────────────────────────────────────────────

/** 按输入形态回填既有值（等价 Angular ngOnInit） */
const initFromValue = (): void => {
  const value = props.value;
  if (inputType.value === 'range' && Array.isArray(value)) {
    if (props.fieldType === 'date') {
      dateRangeStart.value = String(value[0] ?? '');
      dateRangeEnd.value = String(value[1] ?? '');
    } else {
      rangeMin.value = value[0];
      rangeMax.value = value[1];
    }
  } else if (inputType.value === 'array' && Array.isArray(value)) {
    arrayInputValue.value = value.join(', ');
  } else if (inputType.value === 'enum-array') {
    currentValue.value = Array.isArray(value) ? value : [];
  } else if (inputType.value === 'date') {
    currentDateStr.value = typeof value === 'string' ? value : '';
  } else if (inputType.value === 'uuid') {
    currentValue.value = typeof value === 'string' ? value : '';
  } else {
    currentValue.value = props.fieldType === 'number' && value === '' ? null : value;
  }
};

initFromValue();

/** 切换输入形态时重置为该形态的默认值并 emit */
let previousInputType: string | null = null;
watch(
  inputType,
  currentType => {
    if (previousInputType !== null && previousInputType !== currentType) {
      const defaultVal = coreGetDefaultValue(currentType);
      currentValue.value = defaultVal;
      emit('valueChange', defaultVal);
      props.valueChangeFn?.(defaultVal);
    }
    previousInputType = currentType;
  },
  { immediate: true }
);

defineExpose({
  uuidError,
  currentValue,
  rangeMin,
  rangeMax,
  arrayInputValue,
  currentDateStr,
  dateRangeStart,
  dateRangeEnd,
  inputType,
  enumSelectOptions,
  hasError,
  onValueChange,
  onUuidChange,
  onNumberInputChange,
  onEnumArrayChange,
  selectedEnumValues,
  onEnumSelect,
  onDateChange,
  onDateRangeChange,
  onDateRangePartChange,
  onRangeMinChange,
  onRangeMaxChange,
  onRangeChange,
  onArrayInputChange,
  handleWhereChange
});
</script>

<template>
  <template v-if="inputType === 'none'">
    <span class="text-base-content/50 px-2 text-sm italic">{{ t('text.c91721bbca') }}</span>
  </template>
  <template v-else-if="inputType === 'uuid'">
    <Tooltip
      :close-on-press="false"
      :delay="0"
      :disabled="!(uuidError || hasError)"
    >
      <TooltipTrigger>
        <template #render="{ props: triggerProps }">
          <Input
            v-bind="triggerProps"
            class="input input-sm font-mono"
            :class="{ 'input-error': hasError || !!uuidError }"
            :value="String(currentValue)"
            :placeholder="t('text.e2c752399e')"
            style="min-width: 16rem"
            type="text"
            @value-change="value => onUuidChange(value)"
          />
        </template>
      </TooltipTrigger>
      <TooltipContent class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm">{{
        uuidError || errorMessage
      }}</TooltipContent>
    </Tooltip>
  </template>
  <template v-else-if="inputType === 'subquery'">
    <div class="subquery-container w-full">
      <span
        v-if="!relationFields || relationFields.length === 0"
        class="text-base-content/50 px-2 text-sm italic"
        >{{ t('text.b06078aff8') }}</span
      >
      <SubqueryBuilder
        v-else
        :fields="relationFields"
        :initial-query="where"
        @query-change="handleWhereChange"
      />
    </div>
  </template>
  <Switch
    v-else-if="inputType === 'boolean'"
    class="toggle toggle-sm"
    :style="{ '--size': '1.25rem' }"
    :checked="!!currentValue"
    @checked-change="checked => onValueChange(checked)"
  >
    <SwitchThumb />
  </Switch>
  <PopoverSelect
    v-else-if="inputType === 'enum'"
    :options="enumSelectOptions"
    :selected="currentValue == null ? '' : String(currentValue)"
    min-width="12rem"
    :placeholder="t('text.aff46a5acc')"
    @select-change="onEnumSelect"
  />
  <template v-else-if="inputType === 'enum-array'">
    <Tooltip
      :close-on-press="false"
      :delay="0"
      :disabled="!hasError"
    >
      <TooltipTrigger>
        <template #render="{ props: triggerProps }">
          <div v-bind="triggerProps">
            <Select
              multiple
              :value="selectedEnumValues"
              @value-change="(next: string[]) => onEnumArrayChange(next)"
            >
              <SelectTrigger
                class="select select-sm w-auto max-w-full min-w-48 text-start"
                :class="{ 'select-error': hasError }"
                :aria-label="t('text.aff46a5acc')"
              >
                <span class="truncate">{{
                  selectedEnumValues.length ? selectedEnumValues.map(enumLabel).join(', ') : t('text.aff46a5acc')
                }}</span>
              </SelectTrigger>
              <SelectContent
                class="bg-base-100 rounded-box border-base-300 z-50 border shadow-xl"
                :align-item-with-trigger="false"
              >
                <SelectList class="max-h-60 overflow-y-auto p-1">
                  <SelectItem
                    v-for="opt in enumSelectOptions"
                    :key="opt.value"
                    class="data-[highlighted]:bg-base-200 data-[selected]:bg-primary/10 cursor-pointer rounded px-3 py-1 text-sm data-[selected]:font-semibold"
                    :label="opt.label"
                    :value="opt.value"
                  >
                    {{ opt.label }}
                  </SelectItem>
                </SelectList>
              </SelectContent>
            </Select>
          </div>
        </template>
      </TooltipTrigger>
      <TooltipContent class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm">{{
        errorMessage
      }}</TooltipContent>
    </Tooltip>
  </template>
  <template v-else-if="inputType === 'range' && fieldType === 'date'">
    <Tooltip
      :close-on-press="false"
      :delay="0"
      :disabled="!hasError"
    >
      <TooltipTrigger>
        <template #render="{ props: triggerProps }">
          <div
            v-bind="triggerProps"
            class="w-72"
          >
            <DatePickerField
              mode="range"
              size="sm"
              :end-label="t('form.date.end')"
              :invalid="hasError"
              :label="t('form.date.start')"
              :value="dateRangeStart && dateRangeEnd ? [dateRangeStart, dateRangeEnd] : null"
              @value-change="
                (range: DatePickerValue) => onDateRangeChange(Array.isArray(range) ? [range[0], range[1]] : null)
              "
            />
          </div>
        </template>
      </TooltipTrigger>
      <TooltipContent class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm">{{
        errorMessage
      }}</TooltipContent>
    </Tooltip>
  </template>
  <div
    v-else-if="inputType === 'range'"
    class="flex items-center gap-2"
  >
    <Tooltip
      :close-on-press="false"
      :delay="0"
      :disabled="!hasError"
    >
      <TooltipTrigger>
        <template #render="{ props: triggerProps }">
          <div
            v-bind="triggerProps"
            class="w-32"
          >
            <NumberField
              size="sm"
              :invalid="hasError"
              :label="t('text.b2dcdcfabb')"
              :placeholder="t('text.b2dcdcfabb')"
              :value="asNumber(rangeMin)"
              @value-change="(min: number | null) => onRangeMinChange(min)"
            />
          </div>
        </template>
      </TooltipTrigger>
      <TooltipContent class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm">{{
        errorMessage
      }}</TooltipContent>
    </Tooltip>
    <span class="text-base-content/50">{{ t('text.65edbf9f1c') }}</span>
    <Tooltip
      :close-on-press="false"
      :delay="0"
      :disabled="!hasError"
    >
      <TooltipTrigger>
        <template #render="{ props: triggerProps }">
          <div
            v-bind="triggerProps"
            class="w-32"
          >
            <NumberField
              size="sm"
              :invalid="hasError"
              :label="t('text.1e7a228207')"
              :placeholder="t('text.1e7a228207')"
              :value="asNumber(rangeMax)"
              @value-change="(max: number | null) => onRangeMaxChange(max)"
            />
          </div>
        </template>
      </TooltipTrigger>
      <TooltipContent class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm">{{
        errorMessage
      }}</TooltipContent>
    </Tooltip>
  </div>
  <template v-else-if="inputType === 'number'">
    <Tooltip
      :close-on-press="false"
      :delay="0"
      :disabled="!hasError"
    >
      <TooltipTrigger>
        <template #render="{ props: triggerProps }">
          <div
            v-bind="triggerProps"
            class="w-40"
          >
            <NumberField
              size="sm"
              :invalid="hasError"
              :label="t('text.9bc4dfa6ca')"
              :placeholder="t('text.9bc4dfa6ca')"
              :value="asNumber(currentValue)"
              @value-change="(num: number | null) => onNumberInputChange(num)"
            />
          </div>
        </template>
      </TooltipTrigger>
      <TooltipContent class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm">{{
        errorMessage
      }}</TooltipContent>
    </Tooltip>
  </template>
  <template v-else-if="inputType === 'date'">
    <Tooltip
      :close-on-press="false"
      :delay="0"
      :disabled="!hasError"
    >
      <TooltipTrigger>
        <template #render="{ props: triggerProps }">
          <div
            v-bind="triggerProps"
            class="w-44"
          >
            <DatePickerField
              size="sm"
              :invalid="hasError"
              :label="t('form.date.value')"
              :value="currentDateStr || null"
              @value-change="(date: DatePickerValue) => onDateChange(typeof date === 'string' ? date : null)"
            />
          </div>
        </template>
      </TooltipTrigger>
      <TooltipContent class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm">{{
        errorMessage
      }}</TooltipContent>
    </Tooltip>
  </template>
  <template v-else-if="inputType === 'array'">
    <Tooltip
      :close-on-press="false"
      :delay="0"
      :disabled="!hasError"
    >
      <TooltipTrigger>
        <template #render="{ props: triggerProps }">
          <Input
            v-bind="triggerProps"
            class="input input-sm"
            :class="{ 'input-error': hasError }"
            :value="arrayInputValue"
            :placeholder="t('text.ca6668dc4c')"
            style="width: 100%; min-width: 12rem"
            type="text"
            @value-change="value => onArrayInputChange(value)"
          />
        </template>
      </TooltipTrigger>
      <TooltipContent class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm">{{
        errorMessage
      }}</TooltipContent>
    </Tooltip>
  </template>
  <template v-else>
    <Tooltip
      :close-on-press="false"
      :delay="0"
      :disabled="!hasError"
    >
      <TooltipTrigger>
        <template #render="{ props: triggerProps }">
          <Input
            v-bind="triggerProps"
            class="input input-sm"
            :class="{ 'input-error': hasError }"
            :value="String(currentValue ?? '')"
            :placeholder="t('text.26cf65c431')"
            style="width: 100%; min-width: 12rem"
            type="text"
            @value-change="value => onValueChange(value)"
          />
        </template>
      </TooltipTrigger>
      <TooltipContent class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm">{{
        errorMessage
      }}</TooltipContent>
    </Tooltip>
  </template>
</template>
