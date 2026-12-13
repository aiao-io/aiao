<script setup lang="ts">
import { bindDockedPanel, type PreferenceTab } from '@aiao/rxdb-admin';
import { Drawer, DrawerBackdrop, DrawerContent } from '@ui-sdk/vue/drawer';
import { ref, useTemplateRef, watch } from 'vue';
import { useAdminShell, useAdminStore } from '../context.js';
import PreferencesPanel from './preferences-panel.vue';

/**
 * 偏好面板：由 schema 驱动的五个页签，页脚提供重置 / 复制 / 导入配置。
 *
 * 桌面端宽度下停靠在右侧，占据一列、界面随之变窄，这样调整顶栏部件等设置时能实时看到页面上的变化；
 * 移动端宽度下仍是覆盖在页面上的模态抽屉（ui-sdk 抽屉：页面其余部分惰化、焦点陷在抽屉里，Esc、点击背景与关闭按钮都回写关闭状态）。
 * 所在页签、导入状态在关闭再打开、以及跨过断点切换呈现方式时保留。
 */
const shell = useAdminShell();
const ui = useAdminStore(shell.ui);
const mobile = useAdminStore(shell.isMobile);
const active = ref<PreferenceTab>('appearance');
const importing = ref(false);
const copyState = ref<'copy' | 'copied' | 'copyFailed'>('copy');

const close = (): void => shell.ui.setPreferencesOpen(false);

const dock = useTemplateRef<HTMLElement>('dock');
const panel = useTemplateRef<InstanceType<typeof PreferencesPanel>>('panel');
// 浏览器不替非模态面板管理焦点与 Esc：打开时焦点移到标题，关闭后还给打开前聚焦的元素；焦点在面板里（或已丢失）按 Esc 关闭
watch(
  dock,
  (element, _previous, onCleanup) => {
    const heading = panel.value?.title;
    if (element && heading) onCleanup(bindDockedPanel(element, { focusTarget: heading, onEscape: close }));
  },
  { flush: 'post' }
);

const copy = async (): Promise<void> => {
  try {
    await navigator.clipboard.writeText(shell.preferences.exportJson());
    copyState.value = 'copied';
  } catch {
    copyState.value = 'copyFailed';
  }
  setTimeout(() => {
    copyState.value = 'copy';
  }, 1500);
};
</script>

<template>
  <Drawer
    v-if="mobile"
    :open="ui.preferencesOpen"
    side="end"
    @open-change="(open: boolean) => !open && close()"
  >
    <DrawerBackdrop class="admin-overlay-backdrop" />
    <DrawerContent
      class="admin-drawer"
      aria-labelledby="admin-prefs-title"
      data-testid="admin-preferences"
    >
      <PreferencesPanel
        v-model:active="active"
        v-model:importing="importing"
        :copy-state="copyState"
        @close="close"
        @copy="copy"
      />
    </DrawerContent>
  </Drawer>
  <aside
    v-else-if="ui.preferencesOpen"
    ref="dock"
    class="admin-prefs-panel"
    aria-labelledby="admin-prefs-title"
    data-testid="admin-preferences"
  >
    <div class="admin-prefs-inner">
      <PreferencesPanel
        ref="panel"
        v-model:active="active"
        v-model:importing="importing"
        :copy-state="copyState"
        @close="close"
        @copy="copy"
      />
    </div>
  </aside>
</template>
