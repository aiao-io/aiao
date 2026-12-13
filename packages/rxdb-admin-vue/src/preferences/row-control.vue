<script setup lang="ts">
import type { DrawerRow } from '@aiao/rxdb-admin';
import { Button } from '@ui-sdk/vue/button';
import { Select, SelectContent, SelectItem, SelectList, SelectTrigger } from '@ui-sdk/vue/select';
import { Switch, SwitchThumb } from '@ui-sdk/vue/switch';
import { computed } from 'vue';
import { SWITCH_CLASS, SWITCH_THUMB_CLASS } from '../menu-styles.js';
import CardsControl from './cards-control.vue';
import ColorControl from './color-control.vue';
import NumberControl from './number-control.vue';
import ShortcutList from './shortcut-list.vue';
import TextControl from './text-control.vue';
import ThemeGrid from './theme-grid.vue';
import WidgetList from './widget-list.vue';

/**
 * 按控件种类渲染一行设置的输入部分。
 */
const props = defineProps<{
  /** 设置行。 */
  row: DrawerRow;
}>();

const control = computed(() => props.row.control);
const selectedValue = computed(() => String(props.row.value ?? ''));
const selectedLabel = computed(() => {
  const spec = control.value;
  return spec.kind === 'select' ? spec.options.find(option => option.value === selectedValue.value)?.label : undefined;
});
</script>

<template>
  <Switch
    v-if="control.kind === 'switch'"
    :id="`prefs-${row.id}`"
    :class="SWITCH_CLASS"
    :checked="row.value === true"
    :disabled="!row.enabled"
    :data-testid="`pref-${row.path}`"
    @checked-change="(checked: boolean) => row.set(checked)"
  >
    <SwitchThumb :class="SWITCH_THUMB_CLASS" />
  </Switch>
  <Select
    v-else-if="control.kind === 'select'"
    :value="selectedValue"
    :disabled="!row.enabled"
    @value-change="(next: string | null) => row.set(next ?? '')"
  >
    <SelectTrigger
      :id="`prefs-${row.id}`"
      class="select select-sm w-56 justify-between text-start"
      :data-testid="`pref-${row.path}`"
    >
      <span class="truncate">{{ selectedLabel }}</span>
    </SelectTrigger>
    <SelectContent
      :align-item-with-trigger="false"
      class="bg-base-100 rounded-box border-base-300 z-50 min-w-(--anchor-width) border shadow-xl"
    >
      <SelectList class="max-h-60 overflow-y-auto p-1">
        <SelectItem
          v-for="option in control.options"
          :key="option.value"
          :value="option.value"
          :label="option.label"
          class="data-[highlighted]:bg-base-200 cursor-pointer rounded px-3 py-1 text-sm data-[selected]:font-semibold"
        >
          {{ option.label }}
        </SelectItem>
      </SelectList>
    </SelectContent>
  </Select>
  <span
    v-else-if="control.kind === 'segmented'"
    class="join"
    role="group"
    :aria-label="row.label"
  >
    <Button
      v-for="option in control.options"
      :key="option.value"
      type="button"
      class="btn btn-xs join-item"
      :class="{ 'btn-primary': row.value === option.value }"
      :aria-pressed="row.value === option.value"
      :disabled="!row.enabled"
      :data-testid="`pref-${row.path}-${option.value || 'default'}`"
      @click="row.set(option.value)"
    >
      {{ option.label }}
    </Button>
  </span>
  <CardsControl
    v-else-if="control.kind === 'cards'"
    :row="row"
    :options="control.options"
    :preview="control.preview"
  />
  <NumberControl
    v-else-if="control.kind === 'number'"
    :row="row"
    :control="control"
  />
  <TextControl
    v-else-if="control.kind === 'text'"
    :row="row"
    :placeholder="control.placeholder"
  />
  <ColorControl
    v-else-if="control.kind === 'color'"
    :row="row"
    :presets="control.presets"
  />
  <ThemeGrid
    v-else-if="control.kind === 'themes'"
    :row="row"
  />
  <WidgetList v-else-if="control.kind === 'widgets'" />
  <ShortcutList v-else-if="control.kind === 'shortcuts'" />
</template>
