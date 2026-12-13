<script setup lang="ts">
import { buildFieldTreeView, findNodeByValue, getDisplayNamePath, type FieldTreeNode } from '@aiao/rxdb-model';
import { createTreeController } from '@ui-sdk/core/tree';
import { Input } from '@ui-sdk/vue/input';
import { createPopoverController, Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/vue/popover';
import { Tree } from '@ui-sdk/vue/tree';
import { computed, ref } from 'vue';
import { useModelI18n } from '../../i18n';
import TreeRows from './TreeRows.vue';
import { typeIconMap, typeColorMap, defaultTypeIcon, defaultTypeColor } from './tree-field-icons';

const { t } = useModelI18n();
const props = withDefaults(
  defineProps<{
    /** 树节点 */
    nodes: FieldTreeNode[];
    /** 当前选中值 */
    selected?: string;
    /** 未选中时的占位文案 */
    placeholder?: string;
    /** 最小宽度 */
    minWidth?: string;
  }>(),
  { selected: '', placeholder: undefined, minWidth: '14rem' }
);

const emit = defineEmits<{
  /** 选中叶子节点 */
  selectChange: [value: string];
}>();

const popup = createPopoverController();
const tree = createTreeController();
const query = ref('');
const expanded = ref<string[]>([]);
const view = computed(() => buildFieldTreeView(props.nodes, query.value));
const selectedNode = computed(() => findNodeByValue(props.nodes, props.selected));
const selectedKey = computed(
  () =>
    [...view.value.byId.values()].find(item => item.node.value === props.selected && !item.node.children?.length)
      ?.value ?? null
);
const displayValue = computed(() =>
  props.selected ?
    getDisplayNamePath(props.nodes, props.selected) || props.selected
  : (props.placeholder ?? t('text.da590a8fe3'))
);
const choose = (value: string): void => {
  const node = view.value.byId.get(value)?.node;
  if (!node || node.children?.length) return;
  emit('selectChange', node.value);
  void popup.close();
};
</script>

<template>
  <Popover
    :controller="popup"
    @open-change="
      open => {
        if (open) query = '';
      }
    "
  >
    <PopoverTrigger
      data-rxdb-query-picker
      class="select select-sm w-auto max-w-full text-left"
      :style="{ minWidth }"
    >
      <component
        :is="typeIconMap[selectedNode?.type ?? ''] ?? defaultTypeIcon"
        aria-hidden="true"
        class="size-3.5 shrink-0"
        :class="typeColorMap[selectedNode?.type ?? ''] ?? defaultTypeColor"
      />
      <span class="min-w-0 grow truncate">{{ displayValue }}</span>
    </PopoverTrigger>
    <PopoverContent
      initial-focus="input"
      class="bg-base-100 text-base-content rounded-box border-base-300 border shadow-xl"
      :style="{ minWidth }"
    >
      <div class="mb-1 p-1">
        <Input
          v-model="query"
          type="search"
          class="input input-sm w-full"
          :aria-label="t('text.174856a357')"
          :placeholder="t('text.174856a357')"
          @keydown.down.prevent="tree.focus()"
        />
      </div>
      <Tree
        v-if="view.items.length"
        :controller="tree"
        :items="view.items"
        :aria-label="placeholder ?? t('text.da590a8fe3')"
        mode="single"
        :value="selectedKey"
        :expanded="query.trim() ? view.expanded : expanded"
        class="max-h-60 overflow-y-auto px-2 pb-2"
        @expanded-change="
          next => {
            if (!query.trim()) expanded = next;
          }
        "
        @action="choose"
      >
        <TreeRows :items="view.items" />
      </Tree>
      <p
        v-else
        role="status"
        class="px-3 py-1.5 text-sm opacity-50"
        >{{ t('text.1a399b1a95') }}</p
      >
    </PopoverContent>
  </Popover>
</template>
