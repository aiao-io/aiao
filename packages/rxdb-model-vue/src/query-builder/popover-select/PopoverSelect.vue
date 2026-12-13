<script lang="ts" setup>
import { findOptionLabel } from '@aiao/rxdb-model';
import { Check } from '@lucide/vue';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger
} from '@ui-sdk/vue/combobox';
import { computed, ref, useTemplateRef, type ComponentPublicInstance } from 'vue';
import { useModelI18n } from '../../i18n';

const { t } = useModelI18n();

const props = withDefaults(
  defineProps<{
    /** 选项列表 */
    options: ReadonlyArray<{ value: string; label: string }>;
    /** 当前选中值 */
    selected?: string;
    /** 未选中时的占位文案 */
    placeholder?: string;
    /** 最小宽度 */
    minWidth?: string;
  }>(),
  { selected: '', placeholder: undefined, minWidth: '8rem' }
);

const emit = defineEmits<{
  /** 选中某个选项 */
  selectChange: [value: string];
}>();

const query = ref('');
const trigger = useTemplateRef<ComponentPublicInstance>('trigger');
const button = computed(() => trigger.value?.$el as HTMLButtonElement | undefined);
const label = computed(() => findOptionLabel(props.options, props.selected, props.placeholder ?? t('text.da590a8fe3')));
const searchLabel = computed(() => t('text.c304ad3873'));

const preventEmptyChoice = (event: KeyboardEvent): void => {
  if (props.options.some(option => option.label.toLowerCase().includes(query.value.trim().toLowerCase()))) return;
  event.preventDefault();
  event.stopPropagation();
};

const onOpenChange = (open: boolean, { reason }: { reason: string }): void => {
  if (open) query.value = '';
  else if (reason === 'escape-key' || reason === 'item-press') button.value?.focus();
};

const onValueChange = (value: string | null, { reason }: { reason: string }): void => {
  if (reason === 'item-press' && value !== null) emit('selectChange', value);
};
</script>

<template>
  <Combobox
    v-model:query="query"
    :value="selected || null"
    :items="[...options]"
    auto-highlight="always"
    loop
    @open-change="onOpenChange"
    @value-change="onValueChange"
  >
    <ComboboxTrigger
      ref="trigger"
      data-rxdb-query-picker
      class="select select-sm w-auto max-w-full text-left"
      :style="{ minWidth }"
      >{{ label }}</ComboboxTrigger
    >
    <ComboboxContent
      :anchor="button"
      class="bg-base-100 rounded-box border-base-300 border shadow-xl"
      :style="{ minWidth }"
    >
      <div
        class="mb-1 p-2"
        @keydown.enter.capture="preventEmptyChoice"
      >
        <ComboboxInput
          autofocus
          :aria-label="searchLabel"
          :placeholder="searchLabel"
          class="input input-sm w-full"
        />
      </div>
      <ComboboxEmpty class="px-3 py-1.5 text-sm opacity-50">{{ t('text.336cba9a92') }}</ComboboxEmpty>
      <ComboboxList class="max-h-60 overflow-y-auto px-2 pb-2">
        <ComboboxItem
          v-for="option in options"
          :key="option.value"
          :data-rxdb-option="option.value"
          :value="option.value"
          :label="option.label"
          class="data-[highlighted]:bg-base-200 data-[selected]:bg-primary/15 flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-sm data-[selected]:font-semibold"
        >
          <span class="grow">{{ option.label }}</span>
          <ComboboxItemIndicator
            ><Check
              aria-hidden="true"
              class="text-primary size-3 shrink-0"
          /></ComboboxItemIndicator>
        </ComboboxItem>
      </ComboboxList>
    </ComboboxContent>
  </Combobox>
</template>
