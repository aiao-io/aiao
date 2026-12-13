<script setup lang="ts">
import type { DrawerRow } from '@aiao/rxdb-admin';
import { Button } from '@ui-sdk/vue/button';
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
import { computed } from 'vue';
import { useAdminText } from '../context.js';

/**
 * 颜色选择：预设色点 + 取色面板（ui-sdk 取色器：饱和度 / 亮度面板、色相滑条与可直接输入的文本框）+ 清除（回到主题自带色）。
 */
const props = defineProps<{
  /** 设置行。 */
  row: DrawerRow;
  /** 预设色（小写 `#rrggbb`）。 */
  presets: readonly string[];
}>();

const t = useAdminText();
const value = computed(() => String(props.row.value ?? ''));

/** 主色没设置时取色面板起步的颜色（外壳默认主色）。 */
const DEFAULT_COLOR = '#167bff';

/** 取色面板里滑块与色块的拖动圆点。 */
const THUMB_CLASS =
  'absolute size-4 rounded-full border-2 border-white shadow [background:var(--color-picker-color)] [translate:-50%_-50%]';
</script>

<template>
  <span
    class="flex flex-wrap items-center gap-2"
    role="group"
    :aria-label="row.label"
  >
    <Button
      v-for="color in presets"
      :key="color"
      type="button"
      class="admin-color-dot"
      :style="{ backgroundColor: color }"
      :aria-label="color"
      :aria-pressed="value.toLowerCase() === color"
      data-testid="pref-color-preset"
      @click="row.set(color)"
    />
    <ColorPicker
      class="flex items-center gap-1"
      format="hex"
      :aria-label="row.label"
      :value="value || DEFAULT_COLOR"
      @value-commit="(next: string) => row.set(next)"
    >
      <Popover>
        <PopoverTrigger
          class="btn btn-square btn-xs border-base-300 p-0.5"
          :aria-label="t('prefs.color.open')"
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
        class="input input-xs w-24 font-mono"
        :aria-label="row.label"
        data-testid="pref-color-input"
      />
    </ColorPicker>
    <Button
      v-if="value !== ''"
      type="button"
      class="btn btn-ghost btn-xs"
      data-testid="pref-color-reset"
      @click="row.set('')"
    >
      {{ t('prefs.reset') }}
    </Button>
  </span>
</template>
