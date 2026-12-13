<script setup lang="ts">
import { Check as CheckIcon, Languages as LanguagesIcon } from '@lucide/vue';
import { Menu, MenuContent, MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@ui-sdk/vue/menu';
import { computed } from 'vue';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import { MENU_CONTENT_CLASS, MENU_ITEM_CLASS } from '../menu-styles.js';
import { localeLabel } from './menu-widgets.js';

/**
 * 语言切换：列出运行时的可用语言，选择后写入偏好并关闭菜单。只有一种语言时不渲染。
 */
const shell = useAdminShell();
const t = useAdminText();
const prefs = useAdminStore(shell.preferences);
const revision = useAdminStore(shell.text);

// 语言目录由运行时持有、不是响应式的：随文案修订号重新读取，目录加载完成后下拉能出现
const locales = computed(() => {
  void revision.value;
  return shell.i18n.availableLocales;
});
const current = computed(() => {
  void revision.value;
  return prefs.value.app.locale || shell.i18n.locale;
});

const select = (locale: string): void => shell.preferences.setPath('app.locale', locale);
</script>

<template>
  <Menu v-if="locales.length >= 2">
    <MenuTrigger
      class="btn btn-ghost btn-sm btn-square"
      :aria-label="t('widget.language')"
      data-testid="admin-widget-language"
    >
      <LanguagesIcon :size="18" />
    </MenuTrigger>
    <MenuContent
      align="end"
      :class="`${MENU_CONTENT_CLASS} w-48`"
    >
      <MenuRadioGroup
        :aria-label="t('widget.language')"
        :value="current"
        @value-change="select"
      >
        <MenuRadioItem
          v-for="locale in locales"
          :key="locale"
          :value="locale"
          close-on-select
          :class="MENU_ITEM_CLASS"
        >
          {{ localeLabel(locale) }}
          <MenuItemIndicator>
            <CheckIcon :size="14" />
          </MenuItemIndicator>
        </MenuRadioItem>
      </MenuRadioGroup>
    </MenuContent>
  </Menu>
</template>
