<script setup lang="ts">
import { Menu, MenuContent, MenuItem } from '@ui-sdk/vue/menu';
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import { MENU_CONTENT_CLASS, MENU_ITEM_CLASS } from '../menu-styles.js';
import type { TabMenuAnchor } from './types.js';

interface Item {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly run: () => void;
}

/**
 * 页签右键菜单：关闭 / 刷新 / 固定 / 新窗口 / 关闭一侧 / 关闭其他 / 关闭全部 / 内容最大化。
 * 键盘移动、Esc、点击菜单外与窗口失焦由 ui-sdk Menu 处理；滚动页签栏会让锚点失效，由这里监听并关闭（`close`）。
 */
const props = defineProps<{
  /** 菜单锚点。 */
  anchor: TabMenuAnchor;
}>();

const emit = defineEmits<{
  /** 菜单应该关闭。 */
  close: [];
}>();

const shell = useAdminShell();
const t = useAdminText();
const tabsState = useAdminStore(shell.tabs);
const ui = useAdminStore(shell.ui);
const prefs = useAdminStore(shell.preferences);

const index = computed(() => tabsState.value.tabs.findIndex(candidate => candidate.key === props.anchor.key));
const tab = computed(() => tabsState.value.tabs[index.value]);
const point = computed(() => ({ x: props.anchor.x, y: props.anchor.y }));

const items = computed<Item[]>(() => {
  const current = tab.value;
  if (!current) return [];
  const { tabs } = tabsState.value;
  const { key } = props.anchor;
  const others = tabs.filter(candidate => candidate.key !== key && !candidate.pinned);
  return [
    { id: 'close', label: t('tabbar.close'), disabled: current.pinned, run: () => shell.closeTab(key) },
    {
      id: 'reload',
      label: t('tabbar.reload'),
      run: () => {
        shell.activateTab(key);
        shell.ui.refresh();
      }
    },
    { id: 'pin', label: current.pinned ? t('tabbar.unpin') : t('tabbar.pin'), run: () => shell.tabs.togglePin(key) },
    { id: 'openNew', label: t('tabbar.openNew'), run: () => shell.openTabInNewWindow(key) },
    {
      id: 'closeLeft',
      label: t('tabbar.closeLeft'),
      disabled: !tabs.slice(0, index.value).some(candidate => !candidate.pinned),
      run: () => shell.closeLeftTabs(key)
    },
    {
      id: 'closeRight',
      label: t('tabbar.closeRight'),
      disabled: !tabs.slice(index.value + 1).some(candidate => !candidate.pinned),
      run: () => shell.closeRightTabs(key)
    },
    {
      id: 'closeOthers',
      label: t('tabbar.closeOthers'),
      disabled: others.length === 0,
      run: () => shell.closeOtherTabs(key)
    },
    {
      id: 'closeAll',
      label: t('tabbar.closeAll'),
      disabled: !tabs.some(candidate => !candidate.pinned),
      run: () => shell.closeAllTabs()
    },
    ...(prefs.value.tabbar.showMaximize ?
      [
        {
          id: 'maximize',
          label: ui.value.maximized ? t('tabbar.restore') : t('tabbar.maximize'),
          run: () => shell.ui.toggleMaximize()
        }
      ]
    : [])
  ];
});

const close = (): void => emit('close');

onMounted(() => window.addEventListener('scroll', close, true));

onBeforeUnmount(() => window.removeEventListener('scroll', close, true));
</script>

<template>
  <Menu
    v-if="tab"
    open
    @open-change="open => !open && close()"
  >
    <MenuContent
      :anchor="point"
      side="bottom"
      align="start"
      :aria-label="tab.title"
      data-testid="admin-tab-menu"
      :class="MENU_CONTENT_CLASS"
    >
      <MenuItem
        v-for="item in items"
        :key="item.id"
        :value="item.id"
        :disabled="item.disabled"
        :data-testid="`admin-tab-menu-${item.id}`"
        :class="MENU_ITEM_CLASS"
        @select="item.run"
      >
        {{ item.label }}
      </MenuItem>
    </MenuContent>
  </Menu>
</template>
