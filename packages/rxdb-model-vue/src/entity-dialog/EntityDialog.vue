<script lang="ts" setup>
const { t } = useModelI18n();

import { useModelI18n } from '../i18n';

/**
 * 对话框外壳组件（内置 DialogPortal 内使用）。
 *
 * 对齐 Angular 侧 `EntityDialogComponent`（CDK Dialog 语境）的行为：
 * - 对话框语境（注入了 {@link ENTITY_DIALOG_CONTEXT}）渲染标题栏（标题拖拽 + 全屏切换 + 关闭）
 *   与 8 向缩放把手；裸用（无对话框语境）只投影内容；
 * - 全屏切换写入面板（`.rxdb-dialog-pane`）内联样式，可还原；
 * - 边缘拖拽缩放与标题拖拽走真实 mousedown / mousemove / mouseup 事件链，最小宽高 400 / 300。
 */
import { inject, onBeforeUnmount, onMounted, ref } from 'vue';
import { Button } from '@ui-sdk/vue/button';
import { ENTITY_DIALOG_CONTEXT } from './dialog-context';

const props = defineProps<{
  /** 标题栏文案 */
  title: string;
}>();

const emit = defineEmits<{
  /** 请求关闭（点关闭按钮或程序化 close） */
  closeRequested: [];
}>();

const dialogContext = inject(ENTITY_DIALOG_CONTEXT, undefined);
/** 是否处于对话框语境（等价 Angular 的 `!!inject(DialogRef, { optional: true })`） */
const isInDialog = !!dialogContext;

const rootEl = ref<HTMLElement | null>(null);
const isFullscreen = ref(false);

let pane: HTMLElement | null = null;
let resizing = false;
let savedPaneState: Pick<CSSStyleDeclaration, 'left' | 'top' | 'width' | 'height' | 'maxHeight' | 'translate'> | null =
  null;

/** 拖拽（标题栏把手）活动句柄，卸载时收尾。 */
let dragCleanup: (() => void) | null = null;

const findPane = (): HTMLElement | null => rootEl.value?.closest<HTMLElement>('.rxdb-dialog-pane') ?? null;

/** 关闭：先请求宿主（closeRequested），再关对话框语境。 */
const close = (): void => {
  emit('closeRequested');
  dialogContext?.close();
};

/** 全屏切换：保存面板尺寸状态，写入 100vw / 100vh 内联样式，可逆。 */
const toggleFullscreen = (): void => {
  const wasFullscreen = isFullscreen.value;
  isFullscreen.value = !wasFullscreen;
  const fullscreen = !wasFullscreen;
  const currentPane = pane;
  if (!currentPane) return;

  if (fullscreen) {
    savedPaneState = {
      left: currentPane.style.left,
      top: currentPane.style.top,
      width: currentPane.style.width,
      height: currentPane.style.height,
      maxHeight: currentPane.style.maxHeight,
      translate: currentPane.style.translate
    };
    currentPane.style.left = '0';
    currentPane.style.top = '0';
    currentPane.style.width = '100vw';
    currentPane.style.height = '100vh';
    currentPane.style.maxHeight = 'none';
    currentPane.style.translate = 'none';
  } else {
    if (savedPaneState) {
      Object.assign(currentPane.style, savedPaneState);
      savedPaneState = null;
    }
  }
};

/** 边缘缩放：mousedown 起始，document 级 mousemove / mouseup 收尾。 */
const startResize = (e: MouseEvent, dir: string): void => {
  const currentPane = pane;
  if (!currentPane || resizing || isFullscreen.value) return;
  e.preventDefault();
  e.stopPropagation();
  resizing = true;
  const startX = e.clientX;
  const startY = e.clientY;
  const startW = currentPane.offsetWidth;
  const startH = currentPane.offsetHeight;
  const { left: startL, top: startT } = currentPane.getBoundingClientRect();
  const minW = 400;
  const minH = 300;

  const onMove = (ev: MouseEvent): void => {
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    currentPane.style.translate = 'none';
    currentPane.style.left = `${startL}px`;
    currentPane.style.top = `${startT}px`;
    if (dir.includes('e')) currentPane.style.width = Math.max(minW, startW + dx) + 'px';
    if (dir.includes('w')) {
      const w = Math.max(minW, startW - dx);
      currentPane.style.width = w + 'px';
      currentPane.style.left = startL + startW - w + 'px';
    }
    if (dir.includes('s')) currentPane.style.height = Math.max(minH, startH + dy) + 'px';
    if (dir.includes('n')) {
      const h = Math.max(minH, startH - dy);
      currentPane.style.height = h + 'px';
      currentPane.style.top = startT + startH - h + 'px';
    }
  };
  const onUp = (): void => {
    resizing = false;
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
};

/** 标题栏拖拽：移动整个面板（等价 CDK `CdkDrag` + `cdkDragHandle`）。 */
const startDrag = (e: MouseEvent): void => {
  if (!isInDialog || isFullscreen.value) return;
  const currentPane = pane;
  if (!currentPane) return;
  e.preventDefault();
  const startX = e.clientX;
  const startY = e.clientY;
  const { left: startL, top: startT } = currentPane.getBoundingClientRect();

  const onMove = (ev: MouseEvent): void => {
    const maxLeft = Math.max(0, window.innerWidth - currentPane.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - currentPane.offsetHeight);
    currentPane.style.translate = 'none';
    currentPane.style.left = Math.min(maxLeft, Math.max(0, startL + ev.clientX - startX)) + 'px';
    currentPane.style.top = Math.min(maxTop, Math.max(0, startT + ev.clientY - startY)) + 'px';
  };
  const onUp = (): void => {
    dragCleanup = null;
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
  };
  dragCleanup = onUp;
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
};

onMounted(() => {
  if (!isInDialog) return;
  requestAnimationFrame(() => {
    pane = findPane();
  });
});

onBeforeUnmount(() => {
  dragCleanup?.();
});

defineExpose({
  isInDialog,
  isFullscreen,
  toggleFullscreen,
  startResize,
  startDrag,
  close
});
</script>

<template>
  <div
    ref="rootEl"
    class="rxdb-entity-dialog"
  >
    <!-- Resize handles -->
    <template v-if="isInDialog">
      <div
        class="resize-handle resize-n"
        @mousedown="startResize($event, 'n')"
      />
      <div
        class="resize-handle resize-s"
        @mousedown="startResize($event, 's')"
      />
      <div
        class="resize-handle resize-e"
        @mousedown="startResize($event, 'e')"
      />
      <div
        class="resize-handle resize-w"
        @mousedown="startResize($event, 'w')"
      />
      <div
        class="resize-handle resize-ne"
        @mousedown="startResize($event, 'ne')"
      />
      <div
        class="resize-handle resize-nw"
        @mousedown="startResize($event, 'nw')"
      />
      <div
        class="resize-handle resize-se"
        @mousedown="startResize($event, 'se')"
      />
      <div
        class="resize-handle resize-sw"
        @mousedown="startResize($event, 'sw')"
      />
    </template>

    <!-- Dialog Title Bar (drag handle + fullscreen toggle + close) -->
    <div
      v-if="isInDialog"
      class="border-base-300 flex shrink-0 items-center justify-between border-b px-4 py-2"
    >
      <span
        :id="dialogContext?.titleId"
        class="flex-1 cursor-grab text-base font-semibold select-none active:cursor-grabbing"
        @mousedown="startDrag"
      >
        {{ title }}
      </span>
      <div class="flex items-center gap-1">
        <!-- Fullscreen Toggle -->
        <Button
          class="btn btn-ghost btn-xs btn-square"
          :aria-label="isFullscreen ? t('text.0f1505b6ad') : t('text.22ea3f47fe')"
          type="button"
          @click="toggleFullscreen"
        >
          <svg
            v-if="isFullscreen"
            class="h-4 w-4"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
          >
            <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
          </svg>
          <svg
            v-else
            class="h-4 w-4"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
          >
            <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
          </svg>
        </Button>
        <!-- Close -->
        <Button
          class="btn btn-ghost btn-xs btn-square"
          :aria-label="t('common.close')"
          type="button"
          @click="close"
        >
          <svg
            class="h-4 w-4"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </Button>
      </div>
    </div>

    <!-- Projected content -->
    <slot />
  </div>
</template>

<style scoped>
.rxdb-entity-dialog {
  display: flex;
  flex-direction: column;
  height: 100%;
  max-height: inherit;
  overflow: hidden;
  background-color: var(--color-base-100);
  border-radius: var(--radius-md);
}

.resize-handle {
  position: absolute;
  z-index: 100;
}

.resize-n {
  top: -4px;
  left: 8px;
  right: 8px;
  height: 8px;
  cursor: n-resize;
}

.resize-s {
  bottom: -4px;
  left: 8px;
  right: 8px;
  height: 8px;
  cursor: s-resize;
}

.resize-e {
  top: 8px;
  bottom: 8px;
  right: -4px;
  width: 8px;
  cursor: e-resize;
}

.resize-w {
  top: 8px;
  bottom: 8px;
  left: -4px;
  width: 8px;
  cursor: w-resize;
}

.resize-ne {
  top: -4px;
  right: -4px;
  width: 16px;
  height: 16px;
  cursor: ne-resize;
}

.resize-nw {
  top: -4px;
  left: -4px;
  width: 16px;
  height: 16px;
  cursor: nw-resize;
}

.resize-se {
  bottom: -4px;
  right: -4px;
  width: 16px;
  height: 16px;
  cursor: se-resize;
}

.resize-sw {
  bottom: -4px;
  left: -4px;
  width: 16px;
  height: 16px;
  cursor: sw-resize;
}

/* 触屏没有 hover/mousedown 的缩放语义，8 向手柄在移动端不可用，收起以免遮挡内容 */
@media (pointer: coarse) {
  .resize-handle {
    display: none;
  }
}
</style>
