<script setup lang="ts">
import { ListViewSettingsController, moveListViewItem, type ListViewField, type ListViewState } from '@aiao/rx-model';
import { Button } from '@ui-sdk/vue/button';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/vue/popover';
import { Switch, SwitchThumb } from '@ui-sdk/vue/switch';
import { computed, useTemplateRef, watch } from 'vue';
import FormSelect from '../entity-form/FormSelect.vue';
import { useModelI18n } from '../i18n';

const { t } = useModelI18n();

const props = defineProps<{ fields: ListViewField[]; value: ListViewState }>();
const emit = defineEmits<{ change: [value: ListViewState] }>();
const panel =
  'border-base-300 bg-base-100 m-0 w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-lg border p-3 shadow-xl';
const fieldsList = useTemplateRef<HTMLDivElement>('fieldsList');
let controller: ListViewSettingsController | undefined;
watch(
  fieldsList,
  (list, _, onCleanup) => {
    if (!list) return;
    const drag = new ListViewSettingsController(list.parentElement!, {
      fields: () => props.fields.map(field => field.field),
      onReorder: fieldOrder => change({ fieldOrder }),
      positionPopover: false
    });
    controller = drag;
    onCleanup(() => {
      drag.dispose();
      controller = undefined;
    });
  },
  { flush: 'post' }
);
const visibleCount = computed(
  () => props.fields.filter(field => !props.value.hiddenFields.includes(field.field)).length
);
const fieldOptions = computed(() =>
  props.fields.filter(field => field.sortable).map(field => ({ value: field.field, label: field.title }))
);
const available = computed(() =>
  fieldOptions.value.filter(option => !props.value.sorts.some(sort => sort.field === option.value))
);
const directions = computed(() => [
  { value: 'asc', label: t('text.ca715c0d8d') },
  { value: 'desc', label: t('text.4b77c35468') }
]);
const change = (patch: Partial<ListViewState>) => emit('change', { ...props.value, ...patch });
const titleOf = (field: string) => props.fields.find(item => item.field === field)?.title ?? field;
const closeFields = (open: boolean) => {
  if (!open) controller?.cancelDrag();
};
const toggleField = (field: string, checked: boolean) =>
  change({
    hiddenFields:
      checked ? props.value.hiddenFields.filter(name => name !== field) : [...props.value.hiddenFields, field]
  });
const sortDirection = (field: string, direction: string) =>
  change({
    sorts: props.value.sorts.map(sort => (sort.field === field ? { ...sort, sort: direction as 'asc' | 'desc' } : sort))
  });
const moveSort = (index: number, direction: -1 | 1) =>
  change({ sorts: moveListViewItem(props.value.sorts, index, direction) });
const removeSort = (field: string) => change({ sorts: props.value.sorts.filter(sort => sort.field !== field) });
const addSort = (field: string) => change({ sorts: [...props.value.sorts, { field, sort: 'asc' }] });
const group = (field: string) => change({ groupBy: field || null });
</script>

<template>
  <div
    class="flex shrink-0 items-center gap-1"
    :aria-label="t('text.6b86260762')"
  >
    <Popover @open-change="closeFields">
      <PopoverTrigger
        type="button"
        class="btn btn-ghost btn-sm"
        >{{ t('text.1d83b16aa6') }}</PopoverTrigger
      >
      <PopoverContent
        :class="panel"
        :side-offset="4"
        data-list-view-popover
        :aria-label="t('text.084463effd')"
      >
        <p class="mb-2 text-xs opacity-60">{{ t('text.d6e9f3d96d') }}</p>
        <div
          ref="fieldsList"
          data-list-view-fields
        >
          <div
            v-for="field in fields"
            :key="field.field"
            class="flex h-10 items-center gap-2 data-[dragging]:invisible motion-safe:transition-[translate] motion-safe:duration-150"
            data-list-view-field
          >
            <Button
              type="button"
              class="btn btn-ghost btn-xs cursor-grab touch-none active:cursor-grabbing"
              :data-list-view-drag="field.field"
              :aria-label="t('text.f514f3563c', { p0: field.title })"
              :title="t('text.ed04121b89')"
              ><span aria-hidden="true">⠿</span></Button
            >
            <label class="flex min-w-0 flex-1 items-center justify-between gap-3 text-sm">
              <span class="truncate">{{ field.title }}</span>
              <Switch
                class="border-base-300 aria-checked:border-primary aria-checked:bg-primary bg-base-300 flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border px-0.5 disabled:cursor-not-allowed disabled:opacity-50"
                :aria-label="t('text.b79914c1ca', { p0: field.title })"
                :checked="!value.hiddenFields.includes(field.field)"
                :disabled="visibleCount === 1 && !value.hiddenFields.includes(field.field)"
                @checked-change="toggleField(field.field, $event)"
                ><SwitchThumb class="bg-base-100 size-2.5 rounded-full data-[checked]:translate-x-3"
              /></Switch>
            </label>
          </div>
        </div>
        <Button
          type="button"
          class="btn btn-ghost btn-sm mt-2"
          @click="change({ fieldOrder: [], hiddenFields: [] })"
          >{{ t('text.7879eb052a') }}</Button
        >
      </PopoverContent>
    </Popover>
    <template v-if="fieldOptions.length > 0">
      <Popover>
        <PopoverTrigger
          type="button"
          class="btn btn-ghost btn-sm"
          :class="{ 'btn-active': value.sorts.length }"
          >{{ t('text.5a02694e20', { p0: value.sorts.length ? ` ${value.sorts.length}` : '' }) }}</PopoverTrigger
        >
        <PopoverContent
          :class="panel"
          :side-offset="4"
          data-list-view-popover
          :aria-label="t('text.71b3e13c24')"
        >
          <p class="mb-2 text-xs opacity-60">{{ t('text.4562165f63') }}</p>
          <div
            v-for="(sort, index) in value.sorts"
            :key="sort.field"
            class="mb-2 flex items-center gap-1"
          >
            <span class="min-w-0 flex-1 truncate text-sm">{{ index + 1 }}. {{ titleOf(sort.field) }}</span>
            <FormSelect
              :label="t('text.826e3ac40e', { p0: titleOf(sort.field) })"
              :options="directions"
              :placeholder="t('text.ca715c0d8d')"
              :value="sort.sort"
              trigger-class="select select-xs w-20 shrink-0 text-start"
              @value-change="sortDirection(sort.field, $event)"
            />
            <Button
              type="button"
              class="btn btn-ghost btn-xs"
              :aria-label="t('text.64105f43ad', { p0: titleOf(sort.field) })"
              :disabled="index === 0"
              @click="moveSort(index, -1)"
              >↑</Button
            >
            <Button
              type="button"
              class="btn btn-ghost btn-xs"
              :aria-label="t('text.30fdff6ce3', { p0: titleOf(sort.field) })"
              :disabled="index === value.sorts.length - 1"
              @click="moveSort(index, 1)"
              >↓</Button
            >
            <Button
              type="button"
              class="btn btn-ghost btn-xs"
              :aria-label="t('text.400dd902e6', { p0: titleOf(sort.field) })"
              @click="removeSort(sort.field)"
              >×</Button
            >
          </div>
          <FormSelect
            :disabled="!available.length"
            :label="t('text.e14e86ebc3')"
            :options="available"
            :placeholder="t('text.e14e86ebc3')"
            trigger-class="select select-sm w-full min-w-0 text-start"
            value=""
            @value-change="addSort"
          />
          <Button
            type="button"
            class="btn btn-ghost btn-sm mt-2"
            :disabled="!value.sorts.length"
            @click="change({ sorts: [] })"
            >{{ t('text.cdf8bcd4bf') }}</Button
          >
        </PopoverContent>
      </Popover>
      <Popover>
        <PopoverTrigger
          type="button"
          class="btn btn-ghost btn-sm"
          :class="{ 'btn-active': value.groupBy }"
          >{{ t('text.51cbff10d1', { p0: value.groupBy ? ' 1' : '' }) }}</PopoverTrigger
        >
        <PopoverContent
          :class="panel"
          :side-offset="4"
          data-list-view-popover
          :aria-label="t('text.0dbd9be387')"
        >
          <div class="mb-2 text-sm">
            {{ t('text.d9c96ad4bd') }}
            <FormSelect
              :label="t('text.d9c96ad4bd')"
              :options="fieldOptions"
              :placeholder="t('text.fcd40ee3f0')"
              :value="value.groupBy ?? ''"
              allow-empty
              trigger-class="select select-sm mt-2 w-full min-w-0 text-start"
              @value-change="group"
            />
          </div>
          <p class="text-xs opacity-60">{{ t('text.02e429a961') }}</p>
        </PopoverContent>
      </Popover>
    </template>
  </div>
</template>
