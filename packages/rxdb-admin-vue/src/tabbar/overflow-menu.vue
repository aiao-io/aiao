<script setup lang="ts">
import type { TabItem } from '@aiao/rxdb-admin';
import { ChevronDown as ChevronDownIcon } from '@lucide/vue';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/vue/menu';
import { useAdminText } from '../context.js';
import { interceptNavigation } from '../layout/intercept-navigation.js';
import { MENU_CONTENT_CLASS, MENU_ITEM_CLASS } from '../menu-styles.js';

/**
 * 「更多页签」下拉（ui-sdk 菜单）：列出页签栏里没有完整显示出来的页签，按页签顺序；没有可列出的页签时不渲染。
 */
defineProps<{
  /** 没有完整显示的页签。 */
  tabs: readonly TabItem[];
}>();

const emit = defineEmits<{
  /** 选中了一个页签。 */
  select: [key: string];
}>();

const t = useAdminText();
</script>

<template>
  <Menu v-if="tabs.length > 0">
    <MenuTrigger
      class="btn btn-ghost btn-xs btn-square shrink-0"
      :aria-label="t('tabbar.overflow')"
      data-testid="admin-tab-overflow"
    >
      <ChevronDownIcon :size="14" />
    </MenuTrigger>
    <MenuContent
      align="end"
      :class="`${MENU_CONTENT_CLASS} max-h-72 w-56 overflow-y-auto`"
    >
      <MenuItem
        v-for="tab in tabs"
        :key="tab.key"
        :value="tab.key"
        :class="MENU_ITEM_CLASS"
      >
        <template #render="{ props }">
          <a
            v-bind="props"
            :href="tab.url"
            @click="interceptNavigation($event, () => emit('select', tab.key))"
            >{{ tab.title }}</a
          >
        </template>
      </MenuItem>
    </MenuContent>
  </Menu>
</template>
