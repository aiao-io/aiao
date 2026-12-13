/**
 * @fileoverview 带日历弹层的日期输入（内部控件，表单与查询构造器共用；Angular `rxdb-date-picker-field`、
 * Vue `DatePickerField.vue` 同构）。
 *
 * 单选值是 ISO 日历日 `YYYY-MM-DD`，区间值是 `[start, end]`，与 ui-sdk DatePicker 同形；两端都选定后才变化。
 * 样式是 daisyUI：输入框是 `input`，弹层是 `bg-base-100` 卡片，选中日用主色。
 *
 * @module controls/date-picker-field
 */
import { cn } from '@aiao/rxdb-model';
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
} from '@ui-sdk/react/date-picker';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import type { JSX } from 'react';
import { useModelI18n } from '../i18n.js';

/** {@link DatePickerField} 的 props。 */
export interface DatePickerFieldProps {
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
  /** 根节点的额外类名（如宽度）。 */
  className?: string;
  /** 值变化。 */
  onChange: (value: DatePickerValue) => void;
}

const DAY_CLASS = [
  'rounded-field size-8 cursor-pointer text-center text-sm',
  'hover:bg-base-200 data-[today]:font-bold data-[outside]:text-base-content/60',
  'data-[selected]:bg-primary data-[selected]:text-primary-content',
  'data-[range-middle]:bg-primary/20 data-[range-middle]:text-base-content data-[preview]:bg-primary/10',
  'data-[disabled]:cursor-default data-[disabled]:opacity-30 data-[unavailable]:line-through'
].join(' ');

/**
 * 带日历弹层的日期输入。
 *
 * @param props 见 {@link DatePickerFieldProps}
 */
export function DatePickerField({
  mode = 'single',
  value,
  label,
  endLabel,
  size = 'md',
  invalid,
  errorId,
  disabled,
  className,
  onChange
}: DatePickerFieldProps): JSX.Element {
  const { t, locale } = useModelI18n();
  const inputAttributes = { 'aria-invalid': invalid || errorId ? true : undefined, 'aria-describedby': errorId };
  const small = size === 'sm';

  return (
    <DatePicker
      className={cn('flex min-w-0 flex-1', className)}
      mode={mode}
      value={value}
      locale={locale}
      disabled={disabled}
      onValueChange={onChange}
    >
      <div
        className={cn(
          'input flex min-w-0 flex-1 items-center gap-1 pe-1',
          small && 'input-sm',
          invalid && 'input-error'
        )}
      >
        <DatePickerInput {...inputAttributes} aria-label={label} className='min-w-0 grow' />
        {mode === 'range' && (
          <>
            <span aria-hidden='true' className='text-base-content/50'>
              –
            </span>
            <DatePickerInput {...inputAttributes} aria-label={endLabel ?? label} className='min-w-0 grow' end />
          </>
        )}
        <DatePickerTrigger aria-label={t('form.date.open')} className='btn btn-ghost btn-xs btn-square'>
          <CalendarDays aria-hidden='true' size={16} />
        </DatePickerTrigger>
      </div>
      <DatePickerContent className='bg-base-100 rounded-box border-base-300 z-50 border p-3 shadow-xl'>
        <div className='mb-2 flex items-center justify-between gap-2'>
          <CalendarPrevious aria-label={t('form.date.previousMonth')} className='btn btn-ghost btn-xs btn-square'>
            <ChevronLeft aria-hidden='true' size={16} />
          </CalendarPrevious>
          <CalendarHeading className='text-sm font-semibold' />
          <CalendarNext aria-label={t('form.date.nextMonth')} className='btn btn-ghost btn-xs btn-square'>
            <ChevronRight aria-hidden='true' size={16} />
          </CalendarNext>
        </div>
        <CalendarGrid className='border-separate border-spacing-0.5'>
          <CalendarWeekdays>
            {index => <CalendarWeekday index={index} className='text-base-content/60 size-8 text-xs font-normal' />}
          </CalendarWeekdays>
          <CalendarWeeks>{cell => <CalendarDay value={cell.date} className={DAY_CLASS} />}</CalendarWeeks>
        </CalendarGrid>
      </DatePickerContent>
    </DatePicker>
  );
}
