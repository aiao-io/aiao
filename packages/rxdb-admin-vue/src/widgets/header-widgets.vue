<script setup lang="ts">
import { isBuiltinWidget, type BuiltinWidgetKey } from '@aiao/rxdb-admin';
import { computed, type Component } from 'vue';
import { useAdminShell, useAdminStore } from '../context.js';
import type { HeaderWidgetsProps, RenderHeaderWidget } from '../types.js';
import FullscreenWidget from './fullscreen-widget.vue';
import LanguageWidget from './language-widget.vue';
import LockWidget from './lock-widget.vue';
import PreferencesWidget from './preferences-widget.vue';
import RefreshWidget from './refresh-widget.vue';
import SearchWidget from './search-widget.vue';
import ThemeWidget from './theme-widget.vue';
import TimezoneWidget from './timezone-widget.vue';

/**
 * 顶栏部件区：按偏好的顺序与显隐渲染内置部件与应用登记的自定义部件；
 * 自定义部件的内容来自 `header-widget` 插槽，没有提供插槽时只留空位。
 */
const WIDGETS: Record<BuiltinWidgetKey, Component> = {
  search: SearchWidget,
  theme: ThemeWidget,
  language: LanguageWidget,
  timezone: TimezoneWidget,
  fullscreen: FullscreenWidget,
  refresh: RefreshWidget,
  lock: LockWidget,
  preferences: PreferencesWidget
};

const props = defineProps<HeaderWidgetsProps>();

defineSlots<{
  /** 应用登记的自定义部件（`AdminShellOptions.widgets`）的内容；参数是部件键。 */
  'header-widget'?: RenderHeaderWidget;
}>();

const shell = useAdminShell();
const keys = useAdminStore(shell.widgets);
const visible = computed(() => keys.value.filter(key => !props.hidden?.includes(key)));
</script>

<template>
  <div
    class="admin-widgets"
    data-testid="admin-widgets"
  >
    <span
      v-for="key in visible"
      :key="key"
      class="admin-widget"
      :data-widget="key"
    >
      <component
        :is="WIDGETS[key]"
        v-if="isBuiltinWidget(key)"
      />
      <slot
        v-else
        name="header-widget"
        :widget="key"
      />
    </span>
  </div>
</template>
