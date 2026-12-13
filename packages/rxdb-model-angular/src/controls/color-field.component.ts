/**
 * @fileoverview 取色控件（内部控件；React `ColorField`、Vue `ColorField.vue` 同构）。
 *
 * 基于 ui-sdk ColorPicker：色块按钮打开弹层（饱和度 / 亮度面板与色相滑条；色相滑条用固定的彩虹渐变，
 * 不随当前亮度变暗——ui-sdk 的 `--color-slider-background` 在黑色时整条都是黑的），旁边的文本框可直接输入任意 CSS 颜色，
 * 值统一写成 `#rrggbb`。拖动时只更新本地显示，一次交互结束（松开、按键、Enter）才提交，避免拖动中连续写表单。
 */
import { Component, input, linkedSignal, output } from '@angular/core';
import {
  ColorPicker,
  ColorPickerArea,
  ColorPickerAreaThumb,
  ColorPickerInput,
  ColorPickerSlider,
  ColorPickerSliderThumb,
  ColorPickerSwatch
} from '@ui-sdk/angular/color-picker';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/angular/popover';
import { useModelI18n } from '../i18n';

const THUMB_CLASS =
  'absolute size-4 rounded-full border-2 border-white shadow [background:var(--color-picker-color)] [translate:-50%_-50%]';

/** 取色控件。 */
@Component({
  selector: 'rxdb-color-field',
  host: { class: 'flex w-full min-w-0' },
  imports: [
    ColorPicker,
    ColorPickerArea,
    ColorPickerAreaThumb,
    ColorPickerInput,
    ColorPickerSlider,
    ColorPickerSliderThumb,
    ColorPickerSwatch,
    Popover,
    PopoverContent,
    PopoverTrigger
  ],
  template: `
    <div
      class="flex w-full min-w-0 items-center gap-2"
      [attr.aria-label]="label()"
      [disabled]="disabled()"
      [value]="color()"
      (valueChange)="color.set($event)"
      (valueCommit)="valueChange.emit($event.value)"
      format="hex"
      uiColorPicker
    >
      <ng-container uiPopover>
        <button
          class="btn btn-square btn-sm border-base-300 p-1"
          [attr.aria-label]="t('form.color.open')"
          uiPopoverTrigger
        >
          <div class="rounded-field size-full [background:var(--color-picker-color)]" uiColorPickerSwatch></div>
        </button>
        <div
          class="bg-base-100 rounded-box border-base-300 z-50 flex w-56 flex-col gap-3 border p-3 shadow-xl"
          *uiPopoverContent
        >
          <div class="rounded-field relative h-36 w-full [background:var(--color-area-background)]" uiColorPickerArea>
            <div [class]="thumbClass" uiColorPickerAreaThumb></div>
          </div>
          <div
            class="relative h-3 w-full rounded-full [background:linear-gradient(to_right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)]"
            channel="hue"
            uiColorPickerSlider
          >
            <div [class]="thumbClass + ' top-1/2'" uiColorPickerSliderThumb></div>
          </div>
        </div>
      </ng-container>
      <input
        class="input min-w-0 flex-1 font-mono"
        [attr.aria-describedby]="errorId()"
        [attr.aria-invalid]="errorId() ? true : null"
        [attr.aria-label]="label()"
        uiColorPickerInput
      />
    </div>
  `
})
export class ColorFieldComponent {
  readonly #modelBinding = useModelI18n();
  protected readonly thumbClass = THUMB_CLASS;
  /** 本地显示的颜色：拖动中跟随，外部值变化时回显。 */
  protected readonly color = linkedSignal(() => this.value());

  protected get t() {
    return this.#modelBinding.t;
  }

  /** 当前颜色 `#rrggbb`。 */
  readonly value = input.required<string>();
  /** 读屏名称。 */
  readonly label = input.required<string>();
  /** 错误提示的 id；有值时文本框标为无效并指向它。 */
  readonly errorId = input<string | null>(null);
  /** 是否禁用。 */
  readonly disabled = input(false);
  /** 提交的颜色 `#rrggbb`。 */
  readonly valueChange = output<string>();
}
