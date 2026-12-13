<script setup lang="ts">
import { Settings2 as Settings2Icon } from '@lucide/vue';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import IconButton from './icon-button.vue';

/**
 * 偏好按钮：开关偏好面板（桌面端停靠在右侧，再点一次收起）；有改动时只在内页标记红点，按钮本身不带。
 */
const shell = useAdminShell();
const t = useAdminText();
const ui = useAdminStore(shell.ui);
</script>

<template>
  <IconButton
    :label="t('widget.preferences')"
    test-id="admin-widget-preferences"
    :aria-expanded="ui.preferencesOpen"
    @click="shell.ui.setPreferencesOpen(!ui.preferencesOpen)"
  >
    <Settings2Icon :size="18" />
  </IconButton>
</template>
