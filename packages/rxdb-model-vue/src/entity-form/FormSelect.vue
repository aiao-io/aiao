<script setup lang="ts">
import { Select, SelectContent, SelectItem, SelectList, SelectTrigger } from '@ui-sdk/vue/select';
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    label: string;
    placeholder: string;
    value: string;
    options: readonly { value: string; label: string; disabled?: boolean }[];
    allowEmpty?: boolean;
    disabled?: boolean;
    triggerClass?: string;
    errorId?: string;
  }>(),
  {
    allowEmpty: false,
    disabled: false,
    triggerClass: 'select w-full min-w-0 flex-1 text-start',
    errorId: undefined
  }
);
const emit = defineEmits<{ valueChange: [value: string] }>();
const display = computed(() => props.options.find(option => option.value === props.value)?.label ?? props.placeholder);
</script>

<template>
  <Select
    :value="value"
    @value-change="value => emit('valueChange', value ?? '')"
  >
    <SelectTrigger
      :data-rxdb-value="value"
      :class="triggerClass"
      :disabled="disabled"
      :aria-describedby="errorId"
      :aria-invalid="errorId ? true : undefined"
      :aria-label="label"
    >
      <span class="truncate">{{ display }}</span>
    </SelectTrigger>
    <SelectContent
      :align-item-with-trigger="false"
      class="bg-base-100 rounded-box border-base-300 border shadow-xl"
    >
      <SelectList class="max-h-60 overflow-y-auto p-1">
        <SelectItem
          v-if="allowEmpty"
          value=""
          class="data-[highlighted]:bg-base-200 cursor-pointer rounded px-3 py-1 text-sm"
          >{{ placeholder }}</SelectItem
        >
        <SelectItem
          v-for="option in options"
          :key="option.value"
          :value="option.value"
          :label="option.label"
          :disabled="option.disabled"
          class="data-[highlighted]:bg-base-200 cursor-pointer rounded px-3 py-1 text-sm data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[selected]:font-semibold"
        >
          {{ option.label }}
        </SelectItem>
      </SelectList>
    </SelectContent>
  </Select>
</template>
