/**
 * @fileoverview 带步进按钮的数字输入（内部控件，表单与查询构造器共用；React `NumberField`、
 * Vue `NumberField.vue` 同构）。
 *
 * 基于 ui-sdk NumberInput：键盘上下键、步进按钮按步长加减，按当前语言格式化显示。NumberInput 提交时总把值
 * 吸附到步长格上（缺省 1），没有显式步长时撤销这一次吸附（`isNumberStepSnap`），小数按输入的精度保留。
 */
import { isNumberStepSnap } from '@aiao/rxdb-model';
import { Component, input, linkedSignal, output } from '@angular/core';
import { LucideMinus, LucidePlus } from '@lucide/angular';
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement
} from '@ui-sdk/angular/number-input';
import { useModelI18n } from '../i18n';

/** 带步进按钮的数字输入。 */
@Component({
  selector: 'rxdb-number-field',
  host: { class: 'block min-w-0' },
  imports: [
    LucideMinus,
    LucidePlus,
    NumberInput,
    NumberInputControl,
    NumberInputDecrement,
    NumberInputGroup,
    NumberInputIncrement
  ],
  template: `
    <div
      [disabled]="disabled()"
      [locale]="locale()"
      [max]="max() ?? undefined"
      [min]="min() ?? undefined"
      [step]="step() ?? undefined"
      [value]="value()"
      (beforeValueChange)="onBeforeValueChange($event)"
      uiNumberInput
    >
      <div
        class="input flex min-w-0 items-center gap-0.5 px-1"
        [class.input-error]="invalid()"
        [class.input-sm]="size() === 'sm'"
        uiNumberInputGroup
      >
        <button
          class="btn btn-ghost btn-xs btn-square"
          [attr.aria-label]="t('form.number.decrease')"
          uiNumberInputDecrement
        >
          <svg class="size-3.5" aria-hidden="true" lucideMinus></svg>
        </button>
        <input
          class="min-w-0 grow text-center"
          [attr.aria-describedby]="errorId()"
          [attr.aria-invalid]="invalid() || errorId() ? true : null"
          [attr.aria-label]="label()"
          [attr.placeholder]="placeholder()"
          uiNumberInputControl
        />
        <button
          class="btn btn-ghost btn-xs btn-square"
          [attr.aria-label]="t('form.number.increase')"
          uiNumberInputIncrement
        >
          <svg class="size-3.5" aria-hidden="true" lucidePlus></svg>
        </button>
      </div>
    </div>
  `
})
export class NumberFieldComponent {
  readonly #modelBinding = useModelI18n();
  /** 最近一次接受的值：输入后立刻提交时父组件回传的 value 可能还没刷新，吸附判定以它为准。 */
  readonly #typed = linkedSignal(() => this.value());
  protected readonly locale = this.#modelBinding.locale;

  protected get t() {
    return this.#modelBinding.t;
  }

  /** 当前值，空为 `null`。 */
  readonly value = input<number | null>(null);
  /** 读屏名称。 */
  readonly label = input.required<string>();
  /** 最小值。 */
  readonly min = input<number | null>(null);
  /** 最大值。 */
  readonly max = input<number | null>(null);
  /** 显式步长；省略时步进 1、输入保留原精度。 */
  readonly step = input<number | null>(null);
  /** 占位文字。 */
  readonly placeholder = input<string | null>(null);
  /** 尺寸：`sm` 用于查询构造器，缺省 `md`。 */
  readonly size = input<'sm' | 'md'>('md');
  /** 是否标为错误样式。 */
  readonly invalid = input(false);
  /** 错误提示的 id；有值时输入框标为无效并指向它。 */
  readonly errorId = input<string | null>(null);
  /** 是否禁用。 */
  readonly disabled = input(false);
  /** 值变化。 */
  readonly valueChange = output<number | null>();

  protected onBeforeValueChange(event: { value: number | null; reason: string; cancel: () => void }): void {
    if (this.step() === null && event.reason === 'input-commit' && isNumberStepSnap(event.value, this.#typed())) {
      event.cancel();
      return;
    }
    this.#typed.set(event.value);
    this.valueChange.emit(event.value);
  }
}
