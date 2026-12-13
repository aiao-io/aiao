<script setup lang="ts">
import { buildTimezoneEntries, TIMEZONE_REGIONS, timeInZone } from '@aiao/rxdb-admin';
import { Check as CheckIcon, Clock as ClockIcon } from '@lucide/vue';
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger
} from '@ui-sdk/vue/menu';
import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import { MENU_CONTENT_CLASS, MENU_GROUP_LABEL_CLASS, MENU_ITEM_CLASS } from '../menu-styles.js';

const TICK_MS = 30_000;

/**
 * 时区切换：按地理分组列出常用时区、各自当前时间与 UTC 偏移，每 30 秒刷新一次时间。
 * 按钮的可访问名称带上可见的偏移文字（WCAG 2.5.3 label-in-name）。
 */
const shell = useAdminShell();
const t = useAdminText();
const current = useAdminStore(shell.timezone);
const prefs = useAdminStore(shell.preferences);
const now = shallowRef(new Date());
let timer: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  timer = setInterval(() => {
    now.value = new Date();
  }, TICK_MS);
});

onBeforeUnmount(() => clearInterval(timer));

const entries = computed(() => buildTimezoneEntries(now.value));
const offset = computed(() => entries.value.find(entry => entry.zone === current.value)?.offset ?? current.value);
const regions = computed(() =>
  TIMEZONE_REGIONS.map(region => ({ region, items: entries.value.filter(entry => entry.region === region) }))
);

const select = (zone: string): void => shell.preferences.setPath('app.timezone', zone);
</script>

<template>
  <Menu>
    <MenuTrigger
      class="btn btn-ghost btn-sm gap-1"
      :aria-label="`${t('widget.timezone')}：${offset}`"
      data-testid="admin-widget-timezone"
    >
      <ClockIcon :size="16" />
      <span class="admin-widget-text text-xs">{{ offset }}</span>
    </MenuTrigger>
    <MenuContent
      align="end"
      :class="`${MENU_CONTENT_CLASS} admin-popover-list`"
    >
      <MenuRadioGroup
        :aria-label="t('widget.timezone')"
        :value="prefs.app.timezone"
        @value-change="select"
      >
        <MenuRadioItem
          value=""
          close-on-select
          :class="MENU_ITEM_CLASS"
        >
          <span>{{ t('prefs.option.app.timezone.system') }}</span>
          <MenuItemIndicator>
            <CheckIcon :size="14" />
          </MenuItemIndicator>
        </MenuRadioItem>
        <MenuGroup
          v-for="group in regions"
          :key="group.region"
          :aria-label="t(`timezone.region.${group.region}`)"
        >
          <div
            :class="MENU_GROUP_LABEL_CLASS"
            aria-hidden="true"
          >
            {{ t(`timezone.region.${group.region}`) }}
          </div>
          <MenuRadioItem
            v-for="entry in group.items"
            :key="entry.zone"
            :value="entry.zone"
            close-on-select
            :class="MENU_ITEM_CLASS"
          >
            <span>
              {{ entry.city }}
              <MenuItemIndicator class="ms-1 inline">
                <CheckIcon
                  :size="14"
                  class="inline"
                />
              </MenuItemIndicator>
            </span>
            <span class="text-xs opacity-70">{{ timeInZone(entry.zone, now) }} · {{ entry.offset }}</span>
          </MenuRadioItem>
        </MenuGroup>
      </MenuRadioGroup>
    </MenuContent>
  </Menu>
</template>
