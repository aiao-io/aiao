/**
 * @fileoverview 表单的日期 / 时间 / 日期时间控件（React `FormDateField` / Vue `FormDateField.vue` 的 Angular 对应）。
 *
 * 纯日期是 ui-sdk DatePicker（可输入、可从日历选），纯时间是 TimeInput（24 小时制分段输入），
 * 日期时间两者并排。值按 `@aiao/rxdb-model` 的日期值约定读写，组件只保存两段值的本地状态：
 * 日期时间先输了时刻、还没有日期时，存储值仍是 `null`，时刻不能因回显而丢失。
 */
import { readDateFieldParts, writeDateFieldParts, type DateFieldDisplay, type DateFieldParts } from '@aiao/rxdb-model';
import { Component, input, linkedSignal, output } from '@angular/core';
import { TimeInput } from '@ui-sdk/angular/time-input';
import { DatePickerFieldComponent } from '../controls/date-picker-field.component';
import { useModelI18n } from '../i18n';

const TIME_CLASS =
  'input w-28 gap-0 [&_[data-slot=time-input-segment]]:w-[2ch] [&_[data-slot=time-input-segment]]:flex-none [&_[data-slot=time-input-segment]]:bg-transparent [&_[data-slot=time-input-segment]]:text-center [&_[data-slot=time-input-segment]]:outline-none [&_[data-slot=time-input-segment]:focus]:bg-base-200';

/** 表单的日期 / 时间 / 日期时间控件。 */
@Component({
  selector: 'rxdb-form-date-field',
  host: { class: 'flex w-full min-w-0 items-center gap-2', '[attr.data-rxdb-date-display]': 'display()' },
  imports: [DatePickerFieldComponent, TimeInput],
  template: `
    @if (display() !== 'time') {
      <rxdb-date-picker-field
        [disabled]="disabled()"
        [errorId]="errorId()"
        [label]="label()"
        [value]="parts().date"
        (valueChange)="update({ date: isDate($event) ? $event : null, time: parts().time })"
      />
    }
    @if (display() !== 'date') {
      <div
        [attr.aria-describedby]="errorId()"
        [attr.aria-invalid]="errorId() ? true : null"
        [attr.aria-label]="label()"
        [class]="timeClass"
        [disabled]="disabled()"
        [hourCycle]="24"
        [locale]="locale()"
        [value]="parts().time"
        (valueChange)="update({ date: parts().date, time: $event })"
        uiTimeInput
      ></div>
    }
  `
})
export class FormDateFieldComponent {
  readonly #modelBinding = useModelI18n();
  protected readonly locale = this.#modelBinding.locale;
  protected readonly timeClass = TIME_CLASS;

  /** 两段值的本地状态：外部值变了且不是本组件刚写出的值时，按新值回显。 */
  protected readonly parts = linkedSignal<{ value: unknown; display: DateFieldDisplay }, DateFieldParts>({
    source: () => ({ value: this.value(), display: this.display() }),
    computation: (source, previous) => {
      const unchanged =
        previous !== undefined &&
        writeDateFieldParts(previous.value, source.display, previous.source.value) === source.value;
      return unchanged ? previous.value : readDateFieldParts(source.value, source.display);
    }
  });

  /** 字段显示方式：纯日期、纯时间或日期时间。 */
  readonly display = input.required<DateFieldDisplay>();
  /** 读屏名称（字段显示名）。 */
  readonly label = input.required<string>();
  /** 存储的值：ISO 字符串、`Date`、时间戳或空。 */
  readonly value = input<unknown>(null);
  /** 字段错误提示的 id；有值时控件标为无效并指向它。 */
  readonly errorId = input<string | null>(null);
  /** 是否禁用。 */
  readonly disabled = input(false);
  /** 值变化：符合日期值约定的 ISO 时刻，或 `null`。 */
  readonly valueChange = output<string | null>();

  protected isDate(value: unknown): value is string {
    return typeof value === 'string';
  }

  protected update(next: DateFieldParts): void {
    const previous = this.value();
    this.parts.set(next);
    this.valueChange.emit(writeDateFieldParts(next, this.display(), previous));
  }
}
