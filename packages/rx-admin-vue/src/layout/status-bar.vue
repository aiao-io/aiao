<script setup lang="ts">
import { onBeforeUnmount, onBeforeUpdate, useSlots } from 'vue';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';

/**
 * 底部状态栏：位于页脚之下、贴住窗口底边，左右各一个扩展位，装必须常驻可见的位置与状态信息。
 *
 * 两侧都没有提供插槽时不渲染，不占高度；有内容时在所有布局模式、内容最大化与窄屏下都显示，不随页脚隐藏。
 * 它是带本地化名称的 `region` 地标。窄屏放不下时单行收起：右侧先收缩，不换行、不出现横向滚动条。
 */
defineSlots<{
  /** 状态栏左侧的扩展内容，如当前分支、未推送项数。 */
  start?(): unknown;
  /** 状态栏右侧的扩展内容，如在线状态、上次检查时间；放不下时先于左侧收起。 */
  end?(): unknown;
}>();

const shell = useAdminShell();
const t = useAdminText();
const slots = useSlots();

// 插槽对象不是响应式的：挂载前同步一次，之后在每次更新渲染前同步，首帧与插槽后到都不会漏掉
const syncPresence = (): void => shell.ui.setHasStatusBar(Boolean(slots.start || slots.end));
syncPresence();
onBeforeUpdate(syncPresence);
onBeforeUnmount(() => shell.ui.setHasStatusBar(false));

const layout = useAdminStore(shell.layout);
</script>

<template>
  <section
    v-if="layout.showStatusBar"
    role="region"
    class="admin-status-bar"
    :aria-label="t('layout.statusBar')"
    data-testid="admin-status-bar"
  >
    <div
      class="admin-status-bar-start"
      data-testid="admin-status-bar-start"
    >
      <slot name="start" />
    </div>
    <div
      class="admin-status-bar-end"
      data-testid="admin-status-bar-end"
    >
      <slot name="end" />
    </div>
  </section>
</template>
