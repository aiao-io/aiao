<script setup lang="ts">
/**
 * 带日历弹层的日期输入（内部控件，表单与查询构造器共用；React `DatePickerField`、Angular `rxdb-date-picker-field` 同构）。
 *
 * 单选值是 ISO 日历日 `YYYY-MM-DD`，区间值是 `[start, end]`，与 ui-sdk DatePicker 同形；两端都选定后才变化。
 * 样式是 daisyUI：输入框是 `input`，弹层是 `bg-base-100` 卡片，选中日用主色。
 */
import { CalendarDays, ChevronLeft, ChevronRight } from '@lucide/vue';
import {
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
  DatePicker,
  DatePickerContent,
  DatePickerInput,
  DatePickerTrigger,
  type DatePickerValue
} from '@ui-sdk/vue/date-picker';
import { useModelI18n } from '../i18n';

const props = withDefaults(
  defineProps<{
    /** 单选或区间，缺省单选。 */
    mode?: 'single' | 'range';
    /** 单选为 `YYYY-MM-DD`，区间为 `[start, end]`，空为 `null`。 */
    value: DatePickerValue;
    /** 输入框（区间时为开始日期）的读屏名称。 */
    label: string;
    /** 区间结束日期输入框的读屏名称。 */
    endLabel?: string;
    /** 尺寸：`sm` 用于查询构造器，缺省 `md`。 */
    size?: 'sm' | 'md';
    /** 是否标为错误样式。 */
    invalid?: boolean;
    /** 错误提示的 id；有值时输入框标为无效并指向它。 */
    errorId?: string;
    /** 是否禁用。 */
    disabled?: boolean;
  }>(),
  { mode: 'single', endLabel: undefined, size: 'md', invalid: false, errorId: undefined, disabled: false }
);
const emit = defineEmits<{ valueChange: [value: DatePickerValue] }>();
const { t, locale } = useModelI18n();

const DAY_CLASS = [
  'rounded-field size-8 cursor-pointer text-center text-sm',
  'hover:bg-base-200 data-[today]:font-bold data-[outside]:text-base-content/60',
  'data-[selected]:bg-primary data-[selected]:text-primary-content',
  'data-[range-middle]:bg-primary/20 data-[range-middle]:text-base-content data-[preview]:bg-primary/10',
  'data-[disabled]:cursor-default data-[disabled]:opacity-30 data-[unavailable]:line-through'
].join(' ');

const ariaInvalid = (): true | undefined => (props.invalid || props.errorId ? true : undefined);
</script>

<template>
  <DatePicker
    class="flex min-w-0 flex-1"
    :mode="mode"
    :value="value"
    :locale="locale"
    :disabled="disabled"
    @value-change="(next: DatePickerValue) => emit('valueChange', next)"
  >
    <div
      class="input flex min-w-0 flex-1 items-center gap-1 pe-1"
      :class="{ 'input-sm': size === 'sm', 'input-error': invalid }"
    >
      <DatePickerInput
        class="min-w-0 grow"
        :aria-label="label"
        :aria-invalid="ariaInvalid()"
        :aria-describedby="errorId"
      />
      <template v-if="mode === 'range'">
        <span
          aria-hidden="true"
          class="text-base-content/50"
          >–</span
        >
        <DatePickerInput
          class="min-w-0 grow"
          end
          :aria-label="endLabel ?? label"
          :aria-invalid="ariaInvalid()"
          :aria-describedby="errorId"
        />
      </template>
      <DatePickerTrigger
        class="btn btn-ghost btn-xs btn-square"
        :aria-label="t('form.date.open')"
      >
        <CalendarDays
          aria-hidden="true"
          :size="16"
        />
      </DatePickerTrigger>
    </div>
    <DatePickerContent class="bg-base-100 rounded-box border-base-300 z-50 border p-3 shadow-xl">
      <div class="mb-2 flex items-center justify-between gap-2">
        <CalendarPrevious
          class="btn btn-ghost btn-xs btn-square"
          :aria-label="t('form.date.previousMonth')"
        >
          <ChevronLeft
            aria-hidden="true"
            :size="16"
          />
        </CalendarPrevious>
        <CalendarHeading class="text-sm font-semibold" />
        <CalendarNext
          class="btn btn-ghost btn-xs btn-square"
          :aria-label="t('form.date.nextMonth')"
        >
          <ChevronRight
            aria-hidden="true"
            :size="16"
          />
        </CalendarNext>
      </div>
      <CalendarGrid class="border-separate border-spacing-0.5">
        <CalendarWeekdays v-slot="{ index }">
          <CalendarWeekday
            class="text-base-content/60 size-8 text-xs font-normal"
            :index="index"
          />
        </CalendarWeekdays>
        <CalendarWeeks v-slot="{ cell }">
          <CalendarDay
            :class="DAY_CLASS"
            :value="cell.date"
          />
        </CalendarWeeks>
      </CalendarGrid>
    </DatePickerContent>
  </DatePicker>
</template>
