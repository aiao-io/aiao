<script setup lang="ts">
import type { PreferenceTab } from '@aiao/rxdb-admin';
import { X as XIcon } from '@lucide/vue';
import { Button } from '@ui-sdk/vue/button';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/vue/tabs';
import { useTemplateRef } from 'vue';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import ImportPanel from './import-panel.vue';
import PrefRow from './pref-row.vue';

/**
 * 偏好面板的内容：标题与关闭按钮、五个页签、设置分组，以及页脚的重置 / 复制 / 导入配置。
 * 停靠面板与移动端的模态抽屉共用它；所在页签、导入状态与复制状态由外层持有，跨过断点换呈现方式时不丢。
 * 页签是 ui-sdk 页签：方向键在页签间移动并选中。
 */
const active = defineModel<PreferenceTab>('active', { required: true });
const importing = defineModel<boolean>('importing', { required: true });

defineProps<{
  /** 复制配置按钮的状态。 */
  copyState: 'copy' | 'copied' | 'copyFailed';
}>();

const emit = defineEmits<{
  /** 点了关闭按钮。 */
  close: [];
  /** 点了复制配置。 */
  copy: [];
}>();

const shell = useAdminShell();
const t = useAdminText();
const tabs = useAdminStore(shell.drawer);
const hasDiff = useAdminStore(shell.preferences.hasDiff);
const title = useTemplateRef<HTMLElement>('title');
const onTab = (value: string | null): void => {
  if (value !== null) active.value = value as PreferenceTab;
};

defineExpose({
  /** 标题元素：停靠面板打开时把焦点移到它。 */
  title
});
</script>

<template>
  <header class="flex items-center justify-between px-5 pt-4">
    <h2
      id="admin-prefs-title"
      ref="title"
      class="text-lg font-semibold"
      tabindex="-1"
    >
      {{ t('prefs.title') }}
    </h2>
    <Button
      type="button"
      class="btn btn-ghost btn-sm btn-square"
      :aria-label="t('prefs.close')"
      data-testid="pref-close"
      @click="emit('close')"
    >
      <XIcon :size="16" />
    </Button>
  </header>
  <Tabs
    class="contents"
    :value="active"
    @value-change="onTab"
  >
    <TabsList
      class="tabs tabs-border admin-drawer-tabs px-5"
      :aria-label="t('prefs.title')"
    >
      <TabsTab
        v-for="tab in tabs"
        :key="tab.id"
        :value="tab.id"
        :data-testid="`pref-tab-${tab.id}`"
      >
        <template #render="{ props, state }">
          <button
            v-bind="props"
            :class="state.selected ? 'tab tab-active' : 'tab'"
            >{{ tab.label }}</button
          >
        </template>
      </TabsTab>
    </TabsList>
    <TabsPanel
      v-for="tab in tabs"
      :key="tab.id"
      :value="tab.id"
      class="admin-drawer-body"
    >
      <p
        v-if="tab.sections.length === 0"
        class="text-sm opacity-60"
      >
        {{ t('prefs.empty.extension') }}
      </p>
      <section
        v-for="section in tab.sections"
        :key="section.id"
        class="admin-section"
        :aria-labelledby="`prefs-section-${section.id}`"
      >
        <h3
          :id="`prefs-section-${section.id}`"
          class="admin-section-title"
        >
          {{ section.title }}
        </h3>
        <PrefRow
          v-for="row in section.rows"
          :key="row.id"
          :row="row"
        />
      </section>
    </TabsPanel>
  </Tabs>
  <footer class="admin-drawer-footer">
    <ImportPanel
      v-if="importing"
      @done="importing = false"
    />
    <template v-else>
      <Button
        type="button"
        class="btn btn-ghost btn-sm"
        data-testid="pref-reset"
        @click="shell.preferences.reset()"
        >{{ t('prefs.reset')
        }}<span
          v-if="hasDiff"
          class="admin-reset-dot"
          aria-hidden="true"
          data-testid="pref-reset-dot"
      /></Button>
      <span class="flex gap-1">
        <Button
          type="button"
          class="btn btn-ghost btn-sm"
          data-testid="pref-import"
          @click="importing = true"
        >
          {{ t('prefs.import') }}
        </Button>
        <Button
          type="button"
          class="btn btn-ghost btn-sm"
          data-testid="pref-copy"
          @click="emit('copy')"
        >
          {{ t(`prefs.${copyState}`) }}
        </Button>
      </span>
    </template>
  </footer>
</template>
