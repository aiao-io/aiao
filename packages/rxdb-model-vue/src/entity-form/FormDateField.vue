<script setup lang="ts">
/**
 * 表单的日期 / 时间 / 日期时间控件（Angular `rxdb-form-date-field` / React `FormDateField` 的 Vue 对应）。
 *
 * 纯日期是 ui-sdk DatePicker（可输入、可从日历选），纯时间是 TimeInput（24 小时制分段输入），
 * 日期时间两者并排。值按 `@aiao/rxdb-model` 的日期值约定读写，组件只保存两段值的本地状态：
 * 日期时间先输了时刻、还没有日期时，存储值仍是 `null`，时刻不能因回显而丢失。
 */
import { readDateFieldParts, writeDateFieldParts, type DateFieldDisplay, type DateFieldParts } from '@aiao/rxdb-model';
import type { DatePickerValue } from '@ui-sdk/vue/date-picker';
import { TimeInput } from '@ui-sdk/vue/time-input';
import { ref, watch } from 'vue';
import DatePickerField from '../controls/DatePickerField.vue';
import { useModelI18n } from '../i18n';

const props = withDefaults(
  defineProps<{
    /** 字段显示方式：纯日期、纯时间或日期时间。 */
    display: DateFieldDisplay;
    /** 读屏名称（字段显示名）。 */
    label: string;
    /** 存储的值：ISO 字符串、`Date`、时间戳或空。 */
    value: unknown;
    /** 字段错误提示的 id；有值时控件标为无效并指向它。 */
    errorId?: string;
    /** 是否禁用。 */
    disabled?: boolean;
  }>(),
  { errorId: undefined, disabled: false }
);
const emit = defineEmits<{ valueChange: [value: string | null] }>();
const { locale } = useModelI18n();

const TIME_CLASS =
  'input w-28 gap-0 [&_[data-slot=time-input-segment]]:w-[2ch] [&_[data-slot=time-input-segment]]:flex-none [&_[data-slot=time-input-segment]]:bg-transparent [&_[data-slot=time-input-segment]]:text-center [&_[data-slot=time-input-segment]]:outline-none [&_[data-slot=time-input-segment]:focus]:bg-base-200';

const parts = ref<DateFieldParts>(readDateFieldParts(props.value, props.display));
// 外部值变了且不是本组件刚写出的值时，按新值回显
watch(
  () => props.value,
  (value, previous) => {
    if (writeDateFieldParts(parts.value, props.display, previous) !== value) {
      parts.value = readDateFieldParts(value, props.display);
    }
  }
);

const update = (next: DateFieldParts): void => {
  parts.value = next;
  emit('valueChange', writeDateFieldParts(next, props.display, props.value));
};
</script>

<template>
  <div
    class="flex w-full min-w-0 items-center gap-2"
    :data-rxdb-date-display="display"
  >
    <DatePickerField
      v-if="display !== 'time'"
      :disabled="disabled"
      :error-id="errorId"
      :label="label"
      :value="parts.date"
      @value-change="(date: DatePickerValue) => update({ ...parts, date: typeof date === 'string' ? date : null })"
    />
    <TimeInput
      v-if="display !== 'date'"
      :class="TIME_CLASS"
      :aria-label="label"
      :aria-invalid="errorId ? true : undefined"
      :aria-describedby="errorId"
      :disabled="disabled"
      :hour-cycle="24"
      :locale="locale"
      :value="parts.time"
      @value-change="(time: string | null) => update({ ...parts, time })"
    />
  </div>
</template>
