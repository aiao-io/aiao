/**
 * @fileoverview 带日历弹层的日期输入（内部控件，表单与查询构造器共用；React `DatePickerField`、
 * Vue `DatePickerField.vue` 同构）。
 *
 * 单选值是 ISO 日历日 `YYYY-MM-DD`，区间值是 `[start, end]`，与 ui-sdk DatePicker 同形；两端都选定后才变化。
 * 样式是 daisyUI：输入框是 `input`，弹层是 `bg-base-100` 卡片，选中日用主色。
 */
import { Component, input, output } from '@angular/core';
import { LucideCalendarDays, LucideChevronLeft, LucideChevronRight } from '@lucide/angular';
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
} from '@ui-sdk/angular/date-picker';
import { useModelI18n } from '../i18n';

const DAY_CLASS = [
  'rounded-field size-8 cursor-pointer text-center text-sm',
  'hover:bg-base-200 data-[today]:font-bold data-[outside]:text-base-content/60',
  'data-[selected]:bg-primary data-[selected]:text-primary-content',
  'data-[range-middle]:bg-primary/20 data-[range-middle]:text-base-content data-[preview]:bg-primary/10',
  'data-[disabled]:cursor-default data-[disabled]:opacity-30 data-[unavailable]:line-through'
].join(' ');

/** 带日历弹层的日期输入。 */
@Component({
  selector: 'rxdb-date-picker-field',
  host: { class: 'flex min-w-0 flex-1' },
  imports: [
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
    LucideCalendarDays,
    LucideChevronLeft,
    LucideChevronRight
  ],
  template: `
    <div
      class="flex min-w-0 flex-1"
      [disabled]="disabled()"
      [locale]="locale()"
      [mode]="mode()"
      [value]="value()"
      (valueChange)="valueChange.emit($event)"
      uiDatePicker
    >
      <div
        class="input flex min-w-0 flex-1 items-center gap-1 pe-1"
        [class.input-error]="invalid()"
        [class.input-sm]="size() === 'sm'"
      >
        <input
          class="min-w-0 grow"
          [attr.aria-describedby]="errorId()"
          [attr.aria-invalid]="invalid() || errorId() ? true : null"
          [attr.aria-label]="label()"
          uiDatePickerInput
        />
        @if (mode() === 'range') {
          <span class="text-base-content/50" aria-hidden="true">–</span>
          <input
            class="min-w-0 grow"
            [attr.aria-describedby]="errorId()"
            [attr.aria-invalid]="invalid() || errorId() ? true : null"
            [attr.aria-label]="endLabel() ?? label()"
            end
            uiDatePickerInput
          />
        }
        <button class="btn btn-ghost btn-xs btn-square" [attr.aria-label]="t('form.date.open')" uiDatePickerTrigger>
          <svg class="size-4" aria-hidden="true" lucideCalendarDays></svg>
        </button>
      </div>
      <div class="bg-base-100 rounded-box border-base-300 z-50 border p-3 shadow-xl" *uiDatePickerContent>
        <div class="mb-2 flex items-center justify-between gap-2">
          <button
            class="btn btn-ghost btn-xs btn-square"
            [attr.aria-label]="t('form.date.previousMonth')"
            uiCalendarPrevious
          >
            <svg class="size-4" aria-hidden="true" lucideChevronLeft></svg>
          </button>
          <h2 class="text-sm font-semibold" uiCalendarHeading></h2>
          <button class="btn btn-ghost btn-xs btn-square" [attr.aria-label]="t('form.date.nextMonth')" uiCalendarNext>
            <svg class="size-4" aria-hidden="true" lucideChevronRight></svg>
          </button>
        </div>
        <table class="border-separate border-spacing-0.5" uiCalendarGrid>
          <thead uiCalendarWeekdays>
            <ng-template let-index>
              <th class="text-base-content/60 size-8 text-xs font-normal" [index]="index" uiCalendarWeekday></th>
            </ng-template>
          </thead>
          <tbody uiCalendarWeeks>
            <ng-template let-cell>
              <td [class]="dayClass" [value]="cell.date" uiCalendarDay></td>
            </ng-template>
          </tbody>
        </table>
      </div>
    </div>
  `
})
export class DatePickerFieldComponent {
  readonly #modelBinding = useModelI18n();
  protected readonly locale = this.#modelBinding.locale;
  protected readonly dayClass = DAY_CLASS;

  protected get t() {
    return this.#modelBinding.t;
  }

  /** 单选或区间，缺省单选。 */
  readonly mode = input<'single' | 'range'>('single');
  /** 单选为 `YYYY-MM-DD`，区间为 `[start, end]`，空为 `null`。 */
  readonly value = input<DatePickerValue>(null);
  /** 输入框（区间时为开始日期）的读屏名称。 */
  readonly label = input.required<string>();
  /** 区间结束日期输入框的读屏名称。 */
  readonly endLabel = input<string | null>(null);
  /** 尺寸：`sm` 用于查询构造器，缺省 `md`。 */
  readonly size = input<'sm' | 'md'>('md');
  /** 是否标为错误样式。 */
  readonly invalid = input(false);
  /** 错误提示的 id；有值时输入框标为无效并指向它。 */
  readonly errorId = input<string | null>(null);
  /** 是否禁用。 */
  readonly disabled = input(false);
  /** 值变化。 */
  readonly valueChange = output<DatePickerValue>();
}
