<script setup lang="ts">
import { Button } from '@ui-sdk/vue/button';

/**
 * 顶栏的图标按钮：名称同时作为 `aria-label` 与 `title`。`aria-pressed`、`aria-expanded`、点击等其余属性与事件落在 `<Button>` 上。
 */
defineProps<{
  /** 可访问名称。 */
  label: string;
  /** `data-testid`。 */
  testId: string;
}>();

defineSlots<{
  /** 图标。 */
  default?(): unknown;
}>();
</script>

<template>
  <Button
    type="button"
    class="btn btn-ghost btn-sm btn-square"
    :aria-label="label"
    :title="label"
    :data-testid="testId"
  >
    <slot />
  </Button>
</template>
