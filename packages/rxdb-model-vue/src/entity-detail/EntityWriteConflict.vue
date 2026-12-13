<script setup lang="ts">
/**
 * 实体表单的写入冲突区（US-547）：按字段并排给出原值、当前值与我的修改，逐项选定。
 *
 * 判定与文案在 `@aiao/rxdb-model` 的 `EntityWriteGuard.view()`，这里只渲染；结构、文案与 testid 与 React / Angular 一致。
 * 出现时焦点移到第一个待选字段；每个字段是一组带显示名的单选。
 */
import type { EntityWriteConflictChoice, EntityWriteConflictView } from '@aiao/rxdb-model';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/vue/radio';
import { nextTick, ref, useId, watch } from 'vue';

const props = defineProps<{
  /** 冲突区的呈现 */
  view: EntityWriteConflictView;
}>();

const emit = defineEmits<{
  /** 选定一个字段 */
  choose: [field: string, choice: EntityWriteConflictChoice];
}>();

const id = useId();
const section = ref<HTMLElement | null>(null);
/** 已经移过焦点的那一轮冲突：选定一项之后不该把焦点拽走 */
let focusedRound: string | null = null;

watch(
  () => props.view,
  async view => {
    const round = view.fields.map(field => `${field.field}:${field.current}`).join('|');
    if (focusedRound === round || !view.firstPendingField) return;
    focusedRound = round;
    const field = view.firstPendingField;
    await nextTick();
    section.value?.querySelector<HTMLElement>(`[data-field="${field}"] [role="radio"]`)?.focus();
  },
  { immediate: true }
);
</script>

<template>
  <section
    ref="section"
    :aria-labelledby="`${id}-title`"
    class="border-base-300 flex shrink-0 flex-col gap-3 border-t px-4 py-3 text-sm"
    data-testid="entity-detail-conflict"
  >
    <p
      :id="`${id}-title`"
      class="bg-warning text-warning-content rounded-field px-2 py-1 font-medium"
    >
      {{ view.title }}
    </p>
    <fieldset
      v-for="field in view.fields"
      :key="field.field"
      class="fieldset border-base-300 rounded-box border p-3"
      :data-field="field.field"
      data-testid="entity-detail-conflict-field"
    >
      <legend
        :id="`${id}-legend-${field.field}`"
        class="fieldset-legend"
      >
        {{ field.displayName }}
      </legend>
      <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>{{ view.labels.original }}</dt>
        <dd data-testid="entity-detail-conflict-original">
          {{ field.original }}
        </dd>
        <dt>{{ view.labels.current }}</dt>
        <dd data-testid="entity-detail-conflict-current">
          {{ field.current }}
        </dd>
        <dt>{{ view.labels.mine }}</dt>
        <dd data-testid="entity-detail-conflict-mine">
          {{ field.mine }}
        </dd>
      </dl>
      <RadioGroup
        :aria-labelledby="`${id}-legend-${field.field}`"
        :name="`${id}-${field.field}`"
        :value="field.choice ?? undefined"
        @value-change="value => value && emit('choose', field.field, value as EntityWriteConflictChoice)"
      >
        <div class="flex flex-wrap gap-4">
          <label class="label cursor-pointer gap-2">
            <Radio
              class="radio radio-sm"
              :style="{ '--size': '1.25rem' }"
              data-testid="entity-detail-conflict-keep-current"
              value="current"
            >
              <RadioIndicator />
            </Radio>
            {{ view.labels.keepCurrent }}
          </label>
          <label class="label cursor-pointer gap-2">
            <Radio
              class="radio radio-sm"
              :style="{ '--size': '1.25rem' }"
              data-testid="entity-detail-conflict-use-mine"
              value="mine"
            >
              <RadioIndicator />
            </Radio>
            {{ view.labels.useMine }}
          </label>
        </div>
      </RadioGroup>
    </fieldset>
    <p
      v-if="view.pendingMessage"
      data-testid="entity-detail-conflict-pending"
      role="status"
    >
      {{ view.pendingMessage }}
    </p>
  </section>
</template>
