/**
 * @fileoverview 取色控件（内部控件；Angular `rxdb-color-field`、Vue `ColorField.vue` 同构）。
 *
 * 基于 ui-sdk ColorPicker：色块按钮打开弹层（饱和度 / 亮度面板与色相滑条；色相滑条用固定的彩虹渐变，
 * 不随当前亮度变暗——ui-sdk 的 `--color-slider-background` 在黑色时整条都是黑的），旁边的文本框可直接输入任意 CSS 颜色，
 * 值统一写成 `#rrggbb`。拖动时只更新本地显示，一次交互结束（松开、按键、Enter）才提交，避免拖动中连续写表单。
 *
 * @module controls/color-field
 */
import { cn } from '@aiao/rxdb-model';
import {
  ColorPicker,
  ColorPickerArea,
  ColorPickerAreaThumb,
  ColorPickerInput,
  ColorPickerSlider,
  ColorPickerSliderThumb,
  ColorPickerSwatch
} from '@ui-sdk/react/color-picker';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { useState, type JSX } from 'react';
import { useModelI18n } from '../i18n.js';

/** {@link ColorField} 的 props。 */
export interface ColorFieldProps {
  /** 当前颜色 `#rrggbb`。 */
  value: string;
  /** 读屏名称。 */
  label: string;
  /** 错误提示的 id；有值时文本框标为无效并指向它。 */
  errorId?: string;
  /** 是否禁用。 */
  disabled?: boolean;
  /** 提交的颜色 `#rrggbb`。 */
  onChange: (value: string) => void;
}

const THUMB_CLASS =
  'absolute size-4 rounded-full border-2 border-white shadow [background:var(--color-picker-color)] [translate:-50%_-50%]';

/**
 * 取色控件。
 *
 * @param props 见 {@link ColorFieldProps}
 */
export function ColorField({ value, label, errorId, disabled, onChange }: ColorFieldProps): JSX.Element {
  const { t } = useModelI18n();
  const [color, setColor] = useState(value);
  const [seed, setSeed] = useState(value);
  // 外部值变化时按新值回显（渲染期派生）
  if (seed !== value) {
    setSeed(value);
    setColor(value);
  }

  return (
    <ColorPicker
      aria-label={label}
      className='flex w-full min-w-0 items-center gap-2'
      disabled={disabled}
      format='hex'
      value={color}
      onValueChange={setColor}
      onValueCommit={next => onChange(next)}
    >
      <Popover>
        <PopoverTrigger aria-label={t('form.color.open')} className='btn btn-square btn-sm border-base-300 p-1'>
          <ColorPickerSwatch className='rounded-field size-full [background:var(--color-picker-color)]' />
        </PopoverTrigger>
        <PopoverContent className='bg-base-100 rounded-box border-base-300 z-50 flex w-56 flex-col gap-3 border p-3 shadow-xl'>
          <ColorPickerArea className='rounded-field relative h-36 w-full [background:var(--color-area-background)]'>
            <ColorPickerAreaThumb className={THUMB_CLASS} />
          </ColorPickerArea>
          <ColorPickerSlider
            channel='hue'
            className='relative h-3 w-full rounded-full [background:linear-gradient(to_right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)]'
          >
            <ColorPickerSliderThumb className={cn(THUMB_CLASS, 'top-1/2')} />
          </ColorPickerSlider>
        </PopoverContent>
      </Popover>
      <ColorPickerInput
        aria-describedby={errorId}
        aria-invalid={errorId ? true : undefined}
        aria-label={label}
        className='input min-w-0 flex-1 font-mono'
      />
    </ColorPicker>
  );
}
