<script setup lang="ts">
/**
 * 取色控件（内部控件；React `ColorField`、Angular `rxdb-color-field` 同构）。
 *
 * 基于 ui-sdk ColorPicker：色块按钮打开弹层（饱和度 / 亮度面板与色相滑条；色相滑条用固定的彩虹渐变，
 * 不随当前亮度变暗——ui-sdk 的 `--color-slider-background` 在黑色时整条都是黑的），旁边的文本框可直接输入任意 CSS 颜色，
 * 值统一写成 `#rrggbb`。拖动时只更新本地显示，一次交互结束（松开、按键、Enter）才提交，避免拖动中连续写表单。
 */
import {
  ColorPicker,
  ColorPickerArea,
  ColorPickerAreaThumb,
  ColorPickerInput,
  ColorPickerSlider,
  ColorPickerSliderThumb,
  ColorPickerSwatch
} from '@ui-sdk/vue/color-picker';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/vue/popover';
import { ref, watch } from 'vue';
import { useModelI18n } from '../i18n';

const props = withDefaults(
  defineProps<{
    /** 当前颜色 `#rrggbb`。 */
    value: string;
    /** 读屏名称。 */
    label: string;
    /** 错误提示的 id；有值时文本框标为无效并指向它。 */
    errorId?: string;
    /** 是否禁用。 */
    disabled?: boolean;
  }>(),
  { errorId: undefined, disabled: false }
);
const emit = defineEmits<{ valueChange: [value: string] }>();
const { t } = useModelI18n();

const THUMB_CLASS =
  'absolute size-4 rounded-full border-2 border-white shadow [background:var(--color-picker-color)] [translate:-50%_-50%]';

const color = ref(props.value);
// 外部值变化时按新值回显
watch(
  () => props.value,
  value => {
    color.value = value;
  }
);
</script>

<template>
  <ColorPicker
    class="flex w-full min-w-0 items-center gap-2"
    format="hex"
    :aria-label="label"
    :disabled="disabled"
    :value="color"
    @value-change="(next: string) => (color = next)"
    @value-commit="(next: string) => emit('valueChange', next)"
  >
    <Popover>
      <PopoverTrigger
        class="btn btn-square btn-sm border-base-300 p-1"
        :aria-label="t('form.color.open')"
      >
        <ColorPickerSwatch class="rounded-field size-full [background:var(--color-picker-color)]" />
      </PopoverTrigger>
      <PopoverContent
        class="bg-base-100 rounded-box border-base-300 z-50 flex w-56 flex-col gap-3 border p-3 shadow-xl"
      >
        <ColorPickerArea class="rounded-field relative h-36 w-full [background:var(--color-area-background)]">
          <ColorPickerAreaThumb :class="THUMB_CLASS" />
        </ColorPickerArea>
        <ColorPickerSlider
          channel="hue"
          class="relative h-3 w-full rounded-full [background:linear-gradient(to_right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)]"
        >
          <ColorPickerSliderThumb :class="[THUMB_CLASS, 'top-1/2']" />
        </ColorPickerSlider>
      </PopoverContent>
    </Popover>
    <ColorPickerInput
      class="input min-w-0 flex-1 font-mono"
      :aria-label="label"
      :aria-invalid="errorId ? true : undefined"
      :aria-describedby="errorId"
    />
  </ColorPicker>
</template>
