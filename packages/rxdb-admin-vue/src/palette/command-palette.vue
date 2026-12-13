<script setup lang="ts">
import { Search as SearchIcon } from '@lucide/vue';
import { Command, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList } from '@ui-sdk/vue/command';
import { Dialog, DialogBackdrop, DialogContent } from '@ui-sdk/vue/dialog';
import { computed, type Component } from 'vue';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';

/**
 * 命令面板：聚合菜单、命令与应用注册的来源（如全文搜索），键盘上下选择、回车执行。
 *
 * ui-sdk 模态对话框承载 Command：输入框是 combobox、结果是 listbox，高亮、`aria-activedescendant`、方向键循环与输入法组合保护由
 * Command 负责。查询、过滤、分组、最近使用与异步来源仍由面板模型（`shell.palette`）负责，所以 Command 关闭自己的过滤
 * （`:filter="false"`），查询文字经 `:query` / `@query-change` 与模型同步，执行时按条目取值找回它在模型里的序号。
 */
const shell = useAdminShell();
const t = useAdminText();
const state = useAdminStore(shell.palette);

const close = (): void => shell.palette.close();

/** 条目在面板里的取值：分组标识加条目标识，同一条目出现在两个分组时也不重复。 */
const entryValue = (groupId: string, itemId: string): string => `${groupId}:${itemId}`;

const indexByValue = computed(
  () =>
    new Map(
      state.value.groups.flatMap(group =>
        group.entries.map(entry => [entryValue(group.id, entry.item.id), entry.index] as const)
      )
    )
);

const iconOf = (icon: unknown): Component | undefined => (icon ? (icon as Component) : undefined);

const onAction = (value: string): void => {
  const index = indexByValue.value.get(value);
  if (index !== undefined) void shell.palette.select(index);
};

// Command 的 Esc 先清空查询、再返回上一页；面板要的是 Esc 直接关闭：在捕获阶段先于 Command 处理
const onKeyDownCapture = (event: KeyboardEvent): void => {
  if (event.key !== 'Escape' || event.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  close();
};
</script>

<template>
  <Dialog
    :open="state.open"
    @open-change="(open: boolean) => !open && close()"
  >
    <DialogBackdrop class="admin-overlay-backdrop" />
    <DialogContent
      class="admin-palette"
      :aria-label="t('widget.search')"
      data-testid="admin-palette"
    >
      <Command
        :filter="false"
        loop
        :query="state.query"
        @query-change="(query: string) => shell.palette.setQuery(query)"
        @action="onAction"
        @keydown.capture="onKeyDownCapture"
      >
        <div class="admin-palette-input">
          <SearchIcon
            :size="18"
            aria-hidden="true"
          />
          <CommandInput
            autocomplete="off"
            :placeholder="t('palette.placeholder')"
            :aria-label="t('palette.placeholder')"
            data-testid="admin-palette-input"
          />
        </div>
        <CommandList
          class="admin-palette-list"
          :aria-label="t('widget.search')"
        >
          <CommandGroup
            v-for="group in state.groups"
            :key="group.id"
            :aria-label="group.labelKey ? t(group.labelKey) : group.label"
          >
            <CommandGroupLabel
              class="admin-palette-group"
              aria-hidden="true"
            >
              {{ group.labelKey ? t(group.labelKey) : group.label }}
            </CommandGroupLabel>
            <CommandItem
              v-for="entry in group.entries"
              :key="entryValue(group.id, entry.item.id)"
              :value="entryValue(group.id, entry.item.id)"
              class="admin-palette-item"
              data-testid="admin-palette-option"
            >
              <component
                :is="iconOf(entry.item.icon)"
                v-if="iconOf(entry.item.icon)"
                :size="16"
              />
              <span>
                <template
                  v-for="(segment, index) in entry.segments"
                  :key="index"
                >
                  <mark v-if="segment.match">{{ segment.text }}</mark>
                  <span v-else>{{ segment.text }}</span>
                </template>
              </span>
              <span
                v-if="entry.item.sublabel"
                class="admin-palette-sub"
                >{{ entry.item.sublabel }}</span
              >
            </CommandItem>
          </CommandGroup>
        </CommandList>
        <p
          v-if="state.total === 0 && !state.loading && state.mode === 'results'"
          class="admin-palette-empty"
          role="status"
        >
          {{ t('palette.empty') }}
        </p>
        <p
          v-if="state.loading"
          class="admin-palette-empty"
          role="status"
        >
          {{ t('palette.loading') }}
        </p>
        <p
          v-if="state.failed.length > 0"
          class="admin-palette-empty text-warning"
          role="status"
        >
          {{ t('palette.failed') }}
        </p>
        <div
          class="admin-palette-footer"
          aria-hidden="true"
        >
          <span><kbd class="kbd kbd-xs">↑</kbd> <kbd class="kbd kbd-xs">↓</kbd> {{ t('palette.hint.navigate') }}</span>
          <span><kbd class="kbd kbd-xs">↵</kbd> {{ t('palette.hint.open') }}</span>
          <span><kbd class="kbd kbd-xs">Esc</kbd> {{ t('palette.hint.close') }}</span>
        </div>
      </Command>
    </DialogContent>
  </Dialog>
</template>
