<script setup lang="ts">
import type { ShortcutInfo } from '@aiao/rxdb-admin';
import { Switch, SwitchThumb } from '@ui-sdk/vue/switch';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import { SWITCH_CLASS, SWITCH_THUMB_CLASS } from '../menu-styles.js';

/**
 * 已注册快捷键列表：键帽 + 单独启停（总开关关闭时整体禁用）。
 */
const shell = useAdminShell();
const t = useAdminText();
const infos = useAdminStore(shell.shortcuts.list);
const prefs = useAdminStore(shell.preferences);

const labelOf = (info: ShortcutInfo): string => (info.labelKey ? t(info.labelKey) : (info.label ?? info.id));
</script>

<template>
  <p
    v-if="infos.length === 0"
    class="text-sm opacity-60"
    >{{ t('prefs.shortcuts.empty') }}</p
  >
  <ul
    v-else
    class="flex flex-col gap-1"
  >
    <li
      v-for="info in infos"
      :key="info.id"
      class="admin-row"
      :data-disabled="!prefs.shortcuts.enable"
    >
      <label
        :for="`prefs-shortcut-${info.id}`"
        class="admin-row-label"
        >{{ labelOf(info) }}</label
      >
      <span class="flex items-center gap-3">
        <span
          class="flex gap-0.5"
          aria-hidden="true"
        >
          <kbd
            v-for="key in info.keys"
            :key="key"
            class="kbd kbd-sm"
            >{{ key }}</kbd
          >
        </span>
        <Switch
          :id="`prefs-shortcut-${info.id}`"
          :class="SWITCH_CLASS"
          :checked="!prefs.shortcuts.disabled.includes(info.id)"
          :disabled="!prefs.shortcuts.enable"
          :data-testid="`pref-shortcut-${info.id}`"
          @checked-change="(checked: boolean) => shell.shortcuts.setEnabled(info.id, checked)"
        >
          <SwitchThumb :class="SWITCH_THUMB_CLASS" />
        </Switch>
      </span>
    </li>
  </ul>
</template>
