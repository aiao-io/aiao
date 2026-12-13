<script setup lang="ts">
import type { FieldTreeViewItem } from '@aiao/rxdb-model';
import { Check, ChevronRight } from '@lucide/vue';
import { TreeGroup, TreeItem, TreeItemLabel } from '@ui-sdk/vue/tree';
import { defaultTypeColor, defaultTypeIcon, typeColorMap, typeIconMap } from './tree-field-icons';

defineProps<{ items: FieldTreeViewItem[] }>();
</script>

<template>
  <TreeItem
    v-for="item in items"
    :key="item.value"
    :data-rxdb-field="item.node.value"
    :value="item.value"
    class="group/field-tree outline-none"
  >
    <TreeItemLabel
      class="group-focus-visible/field-tree:bg-base-200 group-data-[selected]/field-tree:bg-primary/15 hover:bg-base-200 flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-sm"
    >
      <component
        :is="typeIconMap[item.node.type] ?? defaultTypeIcon"
        aria-hidden="true"
        class="size-3.5 shrink-0"
        :class="typeColorMap[item.node.type] ?? defaultTypeColor"
      />
      <span class="min-w-0 grow truncate">{{ item.label }}</span>
      <template v-if="item.node.children?.length">
        <span class="text-xs opacity-40">{{ item.node.children.length }}</span>
        <ChevronRight
          aria-hidden="true"
          class="size-3.5 opacity-50 group-data-[expanded]/field-tree:rotate-90"
        />
      </template>
      <Check
        v-else
        aria-hidden="true"
        class="text-primary hidden size-3 group-data-[selected]/field-tree:block"
      />
    </TreeItemLabel>
    <TreeGroup
      v-if="item.children?.length"
      class="pl-3"
      ><TreeRows :items="item.children"
    /></TreeGroup>
  </TreeItem>
</template>
