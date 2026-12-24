<script setup lang="ts">
/**
 * 详情的错误摘要（US-105）：列出待修改的问题与加载失败的原因，点一条定位到对应控件。
 *
 * 有哪些问题、摘要要不要出现由 `@aiao/rx-model` 的详情控制器决定，这里只渲染；结构、文案与 testid 与 React / Angular 一致。
 * 能定位的问题是按钮，表单级问题与加载失败是文字。
 */
import type { FormIssue } from '@aiao/rx-model';
import { computed, shallowRef, useId, useTemplateRef } from 'vue';
import { useModelI18n } from '../i18n';

const props = defineProps<{
  /** 详情快照的问题清单 */
  issues: readonly FormIssue[];
  /** 是否显示问题清单 */
  summaryVisible: boolean;
  /** 加载失败的原因，没有时为 `null` */
  loadError: string | null;
}>();

const emit = defineEmits<{
  /** 点了一条能定位的问题 */
  focusIssue: [field: string];
}>();

const { t } = useModelI18n();
const id = useId();
const panel = useTemplateRef<HTMLElement>('panel');
/** 播报过的清单：清单一变就不再是它，同样的失败再来一次才会重新读出 */
const announced = shallowRef<readonly FormIssue[] | null>(null);

const shown = computed(() => (props.summaryVisible ? props.issues : []));
const title = computed(() => {
  const count = shown.value.filter(({ fields }) => fields.length > 0).length;
  return count > 0 ? t('detail.issues.title', { count }) : '';
});
const spoken = computed(() => {
  const summary = announced.value === props.issues ? [title.value, ...shown.value.map(({ message }) => message)] : [];
  return [...summary, props.loadError].filter(Boolean).join(' ');
});

defineExpose({
  /** 聚焦摘要，读屏随焦点读出它 */
  focus: (): void => panel.value?.focus(),
  /** 不动焦点，由常驻的状态区播报摘要内容；摘要没有出现时不播报 */
  announce: (): void => {
    announced.value = props.issues;
  }
});
</script>

<template>
  <div
    v-if="shown.length > 0 || loadError !== null"
    ref="panel"
    :aria-describedby="title ? `${id}-items` : undefined"
    :aria-labelledby="title ? `${id}-title` : `${id}-items`"
    class="border-base-300 text-error flex shrink-0 flex-col gap-1 border-b px-4 py-3 text-sm"
    data-testid="entity-detail-errors"
    role="group"
    tabindex="-1"
  >
    <p
      v-if="title"
      :id="`${id}-title`"
      class="font-medium"
    >
      {{ title }}
    </p>
    <ul
      :id="`${id}-items`"
      class="flex flex-col gap-1"
    >
      <li
        v-for="issue in shown"
        :key="issue.key"
      >
        <button
          v-if="issue.fields.length > 0"
          class="link text-start"
          type="button"
          @click="emit('focusIssue', issue.fields[0]!)"
        >
          {{ issue.message }}
        </button>
        <template v-else>{{ issue.message }}</template>
      </li>
      <li v-if="loadError !== null">{{ loadError }}</li>
    </ul>
  </div>
  <div
    class="sr-only"
    data-testid="entity-detail-status"
    role="status"
  >
    {{ spoken }}
  </div>
</template>
