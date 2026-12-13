<script lang="ts" setup>
import { Dialog, DialogBackdrop, DialogContent } from '@ui-sdk/vue/dialog';
import { provide, useId, type CSSProperties } from 'vue';
import { ENTITY_DIALOG_CONTEXT, type EntityDialogContext } from './dialog-context';

const props = withDefaults(
  defineProps<{
    /** 面板宽度（任意 CSS 长度，如 `'720px'`） */
    width?: string;
    /** 面板最小宽度 */
    minWidth?: string;
    /** 面板高度（任意 CSS 长度，如 `'80vh'`） */
    height?: string;
    /** 面板最小高度 */
    minHeight?: string;
    /** 面板最大高度 */
    maxHeight?: string;
    /** 面板附加 class（对齐 CDK Dialog 的 `panelClass`） */
    panelClass?: string;
  }>(),
  { width: '', minWidth: '', height: '', minHeight: '', maxHeight: '', panelClass: '' }
);

const emit = defineEmits<{
  /** 对话框关闭；携带关闭结果（如 `'saved'`） */
  closed: [result?: unknown];
}>();

const close = (result?: unknown): void => {
  emit('closed', result);
};
const titleId = useId();
provide(ENTITY_DIALOG_CONTEXT, { close, titleId } satisfies EntityDialogContext);

const paneStyle: CSSProperties = {
  width: props.width,
  minWidth: props.minWidth,
  height: props.height,
  minHeight: props.minHeight,
  maxHeight: props.maxHeight
};

const onOpenChange = (open: boolean): void => {
  if (!open) close();
};
</script>

<template>
  <Dialog
    :open="true"
    @open-change="onOpenChange"
  >
    <DialogBackdrop class="rxdb-dialog-overlay" />
    <DialogContent
      :aria-labelledby="titleId"
      initial-focus="content"
      class="rxdb-dialog-pane"
      :class="panelClass"
      :style="paneStyle"
    >
      <slot />
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.rxdb-dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgb(0 0 0 / 32%);
}

.rxdb-dialog-pane {
  position: fixed;
  top: var(--rxdb-dialog-top, 50%);
  left: var(--rxdb-dialog-left, 50%);
  translate: var(--rxdb-dialog-translate, -50% -50%);
  display: flex;
  flex-direction: column;
}
</style>
