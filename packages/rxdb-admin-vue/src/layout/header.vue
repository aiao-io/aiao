<script setup lang="ts">
import { observeHeaderDensity } from '@aiao/rxdb-admin';
import { Menu as MenuIcon } from '@lucide/vue';
import { Button } from '@ui-sdk/vue/button';
import { computed, useTemplateRef, watch } from 'vue';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import type { HeaderProps, RenderHeaderWidget } from '../types.js';
import HeaderWidgets from '../widgets/header-widgets.vue';
import Brand from './brand.vue';
import Breadcrumb from './breadcrumb.vue';
import HeaderMenu from './header-menu.vue';

/**
 * 顶栏：菜单开关、品牌（顶栏布局时）、水平菜单、面包屑与部件；内容最大化时不渲染。
 */
defineProps<HeaderProps>();

defineSlots<{
  /** 品牌图标（没有 Logo 图片时显示）。 */
  'brand-icon'?(): unknown;
  /** 部件区之前的扩展内容。 */
  start?(): unknown;
  /** 部件区之后的扩展内容。 */
  end?(): unknown;
  /** 应用登记的自定义部件（`AdminShellOptions.widgets`）的内容，按偏好里的顺序夹在内置部件之间；参数是部件键。 */
  'header-widget'?: RenderHeaderWidget;
}>();

const shell = useAdminShell();
const t = useAdminText();
const layout = useAdminStore(shell.layout);
const ui = useAdminStore(shell.ui);
const prefs = useAdminStore(shell.preferences);
const isDark = useAdminStore(shell.theme.isDark);
const mobile = useAdminStore(shell.isMobile);

const semiDark = computed(() => (layout.value.semiDarkHeader && !isDark.value ? shell.theme.darkName : undefined));
const expanded = computed(() => (mobile.value ? ui.value.drawerOpen : !layout.value.sidebarCollapsed));

const header = useTemplateRef<HTMLElement>('header');
// 顶栏的宽度会被侧栏与停靠的偏好面板挤窄：按它自己的宽度（而不是视口）回报疏密档
watch(
  header,
  (element, _previous, onCleanup) => {
    if (element) onCleanup(observeHeaderDensity(element, density => shell.ui.setHeaderDensity(density)));
  },
  { flush: 'post' }
);
</script>

<template>
  <header
    v-if="layout.showHeader"
    ref="header"
    class="admin-header"
    :data-density="ui.headerDensity"
    :data-menu-align="prefs.header.menuAlign"
    :data-theme="semiDark"
    data-testid="admin-header"
  >
    <Button
      v-if="layout.showMenuToggle || ((menuToggle ?? alwaysToggleSidebar) && layout.showSidebar)"
      type="button"
      class="btn btn-ghost btn-sm btn-square"
      :aria-label="t('layout.toggleMenu')"
      :aria-expanded="expanded"
      aria-controls="admin-sidebar"
      data-testid="admin-menu-toggle"
      @click="shell.toggleSidebar()"
    >
      <MenuIcon :size="18" />
    </Button>
    <Brand v-if="layout.brandInHeader">
      <template
        v-if="$slots['brand-icon']"
        #icon
      >
        <slot name="brand-icon" />
      </template>
    </Brand>
    <HeaderMenu
      v-if="layout.headerMenu"
      :nodes="menu"
    />
    <Breadcrumb v-if="layout.showBreadcrumb" />
    <div class="admin-header-spacer" />
    <slot name="start" />
    <HeaderWidgets :hidden="hiddenWidgets">
      <template
        v-if="$slots['header-widget']"
        #header-widget="slotProps"
      >
        <slot
          name="header-widget"
          v-bind="slotProps"
        />
      </template>
    </HeaderWidgets>
    <slot name="end" />
  </header>
</template>
