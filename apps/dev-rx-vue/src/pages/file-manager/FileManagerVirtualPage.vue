<script lang="ts" setup>
import { useI18n } from '@aiao/rx-i18n-vue';
import { SortableFileNode } from '@aiao/rx-test/entities';
import { useFindAll, useAiaoRx } from '@aiao/rx-vue';
import { useVirtualizer } from '@tanstack/vue-virtual';
import { useObservable } from '@vueuse/rxjs';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  GripVertical,
  History,
  Pen,
  Plus,
  Redo2,
  Search,
  Trash2,
  TriangleAlert,
  Undo2,
  X
} from '@lucide/vue';
import { computed, ref, toRefs } from 'vue';
import HistorySidebar from '../../app/components/HistorySidebar.vue';
import TreeWriteError from '../../app/components/TreeWriteError.vue';
import { useDragDrop } from '../../app/composables/useDragDrop';
import { useFileManagerStore } from '../../app/composables/useFileManagerStore';
import { getFileIcon } from '../../app/utils/file-icons';
import { pairVirtualRows } from '../../app/utils/virtual-rows';
import { useShowHistory } from '../../app/composables/useShowHistory';

const rx = useAiaoRx();
const { t } = useI18n();
const { showHistory } = useShowHistory();
const newName = ref('');
const newExtension = ref('txt');
const loadingActions = ref<Set<string>>(new Set());
const isDeleting = ref(false);
const parentRef = ref<HTMLDivElement | null>(null);

// 获取所有文件数据 - 使用 useFindAll 实现响应式订阅
const { value: files } = toRefs(
  useFindAll(SortableFileNode, {
    where: { combinator: 'and', rules: [] }
  })
);

const history = computed(() => rx.versionManager.history(SortableFileNode));
const histories = useObservable(history.value.histories$, { initialValue: [] });
const undoCount = useObservable(history.value.undoCount$, { initialValue: 0 });
const redoCount = useObservable(history.value.redoCount$, { initialValue: 0 });

const store = useFileManagerStore(files, rx);

// Drag and drop
const dragDrop = useDragDrop<SortableFileNode>(files, {
  repository: rx.entityManager.getRepository(SortableFileNode),
  guardWrite: store.guardWrite,
  isFolder: node => node.type === 'folder',
  sortMode: store.sortMode
});

// Virtual scroll setup
const virtualizerOptions = computed(() => ({
  count: store.treeNodes.value.length,
  getScrollElement: () => parentRef.value,
  estimateSize: () => 36, // 每行高度
  overscan: 10
}));

const virtualizer = useVirtualizer(virtualizerOptions);
const virtualRows = computed(() => pairVirtualRows(store.treeNodes.value, virtualizer.value.getVirtualItems()));

// 扩展名选项
const extensionOptions = computed(() => [
  { value: 'txt', label: t('page.file.ext.txt') },
  { value: 'md', label: '.md (Markdown)' },
  { value: 'json', label: '.json (JSON)' },
  { value: 'js', label: '.js (JavaScript)' },
  { value: 'ts', label: '.ts (TypeScript)' },
  { value: 'html', label: '.html (HTML)' },
  { value: 'css', label: '.css (CSS)' },
  { value: 'jpg', label: t('page.file.ext.jpg') },
  { value: 'png', label: t('page.file.ext.png') },
  { value: 'pdf', label: '.pdf (PDF)' },
  { value: 'zip', label: t('page.file.ext.zip') }
]);

const batchAddOptions = [{ count: 100 }, { count: 1000 }, { count: 5000 }, { count: 10000 }];

// 删除所有文件
const handleDeleteAll = async () => {
  isDeleting.value = true;
  try {
    await store.deleteAllFiles();
  } finally {
    isDeleting.value = false;
  }
};

// 批量添加文件
const handleAddMany = async (count: number, actionKey: string) => {
  loadingActions.value.add(actionKey);
  try {
    await store.addManyFiles(count);
  } finally {
    loadingActions.value.delete(actionKey);
  }
};

// 添加文件/文件夹
const handleAdd = async () => {
  if (!newName.value.trim()) return;
  const type = store.isAddingFile.value ? 'file' : 'folder';
  const extension = store.isAddingFile.value ? newExtension.value : undefined;
  const parentId = store.selectedFolderId.value;
  const parent = parentId ? files.value.find(f => f.id === parentId) : undefined;
  if (parentId && !parent) return;
  const added =
    parent ?
      await store.addChild(parent, newName.value, type, extension)
    : await store.addRoot(newName.value, type, extension);
  // 只在新建成功后清空：冲突或写入失败时保留用户输入
  if (added) newName.value = '';
};

// Pointer 拖拽（触屏可用；判定逻辑与原生 DnD 完全共用）
const findRowAtPoint = (clientX: number, clientY: number) => {
  const row = document.elementFromPoint(clientX, clientY)?.closest('[data-file-id]') as HTMLElement | null;
  const id = row?.getAttribute('data-file-id');
  return { row, target: id ? files.value.find(m => m.id === id) : undefined };
};

const handlePointerDragStart = (e: PointerEvent, id: string) => {
  e.preventDefault();
  e.stopPropagation();
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  dragDrop.onDragStart(id);
};

const handleRowPointerDown = (e: PointerEvent, id: string) => {
  if (e.pointerType !== 'mouse') return;
  if ((e.target as HTMLElement).closest('button, a, input, select')) return;
  const row = e.currentTarget as HTMLElement;
  row.dataset.pendingDrag = JSON.stringify({ x: e.clientX, y: e.clientY, id });
};

const handlePointerMove = (e: PointerEvent) => {
  const rowEl = e.currentTarget as HTMLElement;
  const pending = rowEl.dataset.pendingDrag;
  if (pending) {
    const { x, y, id } = JSON.parse(pending) as { x: number; y: number; id: string };
    if (Math.hypot(e.clientX - x, e.clientY - y) > 4) {
      delete rowEl.dataset.pendingDrag;
      dragDrop.onDragStart(id);
      rowEl.setPointerCapture(e.pointerId);
    } else {
      return;
    }
  }
  if (dragDrop.dragDropState.value.draggedItemId === null) return;
  const { row, target } = findRowAtPoint(e.clientX, e.clientY);
  if (!row || !target) {
    dragDrop.onDragLeave();
    return;
  }
  dragDrop.onDragOver(target, e.clientY, row.getBoundingClientRect());
};

const handlePointerUp = async (e: PointerEvent) => {
  const rowEl = e.currentTarget as HTMLElement;
  if (rowEl.dataset.pendingDrag) {
    delete rowEl.dataset.pendingDrag;
    return;
  }
  if (dragDrop.dragDropState.value.draggedItemId === null) return;
  const { target } = findRowAtPoint(e.clientX, e.clientY);
  if (!target) {
    dragDrop.onDragEnd();
    return;
  }
  await dragDrop.onDrop(target, folderId => {
    if (!store.expandedIds.value.has(folderId)) {
      store.toggleExpand(folderId);
    }
  });
};

const handlePointerCancel = (e: PointerEvent) => {
  delete (e.currentTarget as HTMLElement).dataset.pendingDrag;
  if (dragDrop.dragDropState.value.draggedItemId !== null) dragDrop.onDragEnd();
};

// 获取图标组件
const getIconComponent = (iconName: string) => {
  switch (iconName) {
    case 'file-text':
      return FileText;
    case 'file-code':
      return FileCode;
    case 'file-image':
      return FileImage;
    case 'file-video':
      return FileVideo;
    case 'file-audio':
      return FileAudio;
    case 'file-archive':
      return FileArchive;
    default:
      return File;
  }
};
</script>

<template>
  <div class="flex h-full w-full overflow-hidden">
    <!-- 历史侧边栏 -->
    <HistorySidebar
      :histories="histories"
      :scope-type="history.type"
      :show="showHistory"
      @close="showHistory = false"
      border-side="right"
    />

    <main class="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      <!-- Header -->
      <div class="border-base-300 bg-base-100 flex-none border-b p-4">
        <div class="mx-auto flex max-w-4xl flex-col gap-3">
          <!-- Title Bar -->
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <h1 class="text-2xl font-bold">{{ t('page.file.virtual') }}</h1>
              <div
                class="badge badge-warning badge-sm"
                v-if="store.searchKeyword.value"
              >
                {{ t('page.file.searchCount', { count: store.matchedFileIds.value.size }) }}
              </div>
              <div
                class="badge badge-primary"
                v-else
                data-testid="file-count"
              >
                {{ t('page.tree.itemCount', { count: files.length }) }}
              </div>

              <!-- 批量添加 -->
              <details class="dropdown dropdown-end">
                <summary
                  class="btn btn-sm btn-circle"
                  :aria-label="t('common.batchAdd')"
                  data-testid="file-batch-add"
                  type="button"
                >
                  <Plus :size="16" />
                </summary>
                <ul
                  class="dropdown-content menu bg-base-100 rounded-box z-[1] w-52 p-2 shadow"
                  tabindex="0"
                >
                  <li
                    v-for="option in batchAddOptions"
                    :key="option.count"
                  >
                    <button
                      :data-testid="`file-batch-option-${option.count}`"
                      :disabled="loadingActions.has('add_many')"
                      @click="
                        handleAddMany(option.count, 'add_many');
                        ($event.target as HTMLElement).closest('details')?.removeAttribute('open');
                      "
                    >
                      <span
                        class="loading loading-spinner loading-xs"
                        v-if="loadingActions.has('add_many')"
                      />
                      {{ t('page.file.batchAddCount', { count: option.count }) }}
                    </button>
                  </li>
                </ul>
              </details>
            </div>

            <div class="flex items-center gap-2">
              <!-- Undo/Redo -->
              <div class="join">
                <button
                  class="btn btn-sm join-item"
                  :disabled="undoCount === 0"
                  @click="history.undo()"
                  :aria-label="t('common.undo')"
                  data-testid="file-undo"
                >
                  <Undo2 :size="16" />
                  <span
                    class="badge badge-xs"
                    v-if="undoCount > 0"
                    data-testid="file-undo-count"
                  >
                    {{ undoCount }}
                  </span>
                </button>
                <button
                  class="btn btn-sm join-item"
                  :disabled="redoCount === 0"
                  @click="history.redo()"
                  :aria-label="t('common.redo')"
                  data-testid="file-redo"
                >
                  <Redo2 :size="16" />
                  <span
                    class="badge badge-xs"
                    v-if="redoCount > 0"
                    data-testid="file-redo-count"
                  >
                    {{ redoCount }}
                  </span>
                </button>
              </div>

              <!-- History Toggle -->
              <button
                class="btn btn-sm"
                :class="{ 'btn-primary': showHistory }"
                @click="showHistory = !showHistory"
                :aria-label="t('history.open')"
                data-testid="file-history"
              >
                <History :size="16" />
              </button>
            </div>
          </div>

          <!-- 统计信息 & 操作栏 -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <div class="bg-base-100 border-base-200 flex items-center gap-2 rounded-lg border px-3 py-1 shadow-sm">
                <span class="text-xs opacity-70">{{ t('page.tree.expanded') }}</span>
                <span class="font-mono text-lg font-bold">{{ store.expandedCount.value }}</span>
              </div>
              <button
                class="btn btn-sm btn-ghost btn-square"
                :title="store.isAllExpanded.value ? t('common.collapseAll') : t('common.expandAll')"
                @click="store.isAllExpanded.value ? store.collapseAll() : store.expandAll()"
              >
                <ChevronsUp
                  v-if="store.isAllExpanded.value"
                  :size="20"
                />
                <ChevronsDown
                  v-else
                  :size="20"
                />
              </button>
            </div>

            <div class="flex items-center gap-2">
              <button
                class="btn btn-sm btn-error btn-outline"
                :disabled="isDeleting"
                @click="handleDeleteAll"
              >
                <span
                  class="loading loading-spinner loading-xs"
                  v-if="isDeleting"
                />
                <Trash2
                  v-else
                  :size="16"
                />
                {{ t('common.deleteAll') }}
              </button>
            </div>
          </div>

          <!-- 搜索框和排序 -->
          <div class="flex flex-wrap gap-2">
            <div class="relative flex-1">
              <Search
                class="text-base-content/50 absolute top-1/2 left-3 -translate-y-1/2"
                :size="16"
              />
              <input
                class="input input-bordered input-sm w-full pl-10"
                v-model="store.searchKeyword.value"
                data-testid="file-search-input"
                :placeholder="t('page.file.searchPlaceholder')"
                type="text"
              />
              <button
                class="btn btn-ghost btn-xs absolute top-1/2 right-2 -translate-y-1/2"
                v-if="store.searchKeyword.value"
                @click="store.clearSearch"
                :aria-label="t('common.clearSearch')"
              >
                <X :size="14" />
              </button>
            </div>

            <!-- 排序选择器 -->
            <select
              class="select select-bordered select-sm w-32"
              v-model="store.sortMode.value"
              data-testid="file-sort-select"
            >
              <option value="manual">{{ t('page.tree.sortManual') }}</option>
              <option value="name-asc">{{ t('page.tree.nameAsc') }}</option>
              <option value="name-desc">{{ t('page.tree.nameDesc') }}</option>
              <option value="type-asc">{{ t('page.tree.typeAsc') }}</option>
              <option value="type-desc">{{ t('page.tree.typeDesc') }}</option>
              <option value="ext-asc">{{ t('page.tree.extensionAsc') }}</option>
              <option value="ext-desc">{{ t('page.tree.extensionDesc') }}</option>
              <option value="size-asc">{{ t('page.tree.sizeAsc') }}</option>
              <option value="size-desc">{{ t('page.tree.sizeDesc') }}</option>
            </select>
          </div>

          <!-- 添加文件/文件夹表单 -->
          <div class="flex flex-col gap-2">
            <!-- 父文件夹选择提示 -->
            <div
              class="bg-info/10 flex items-center gap-2 rounded px-3 py-1 text-sm"
              v-if="store.selectedFolderId.value"
            >
              <Folder
                class="text-info"
                :size="14"
              />
              <span class="flex-1">
                {{ t('page.file.addTo') }}
                <span class="font-semibold">{{ store.getSelectedFolderName() }}</span>
              </span>
              <button
                class="btn btn-ghost btn-xs"
                @click="store.cancelSelectFolder"
                :aria-label="t('page.file.cancelSelect')"
              >
                <X :size="14" />
              </button>
            </div>

            <form
              class="flex flex-wrap gap-2"
              @submit.prevent="handleAdd"
            >
              <!-- 文件/文件夹模式切换 -->
              <button
                class="btn btn-sm"
                :class="store.isAddingFile.value ? 'btn-info' : 'btn-warning'"
                @click="store.toggleAddingMode"
                :aria-label="t('common.switchMode')"
                data-testid="file-mode-toggle"
                type="button"
              >
                <File
                  v-if="store.isAddingFile.value"
                  :size="16"
                />
                <Folder
                  v-else
                  :size="16"
                />
                {{ store.isAddingFile.value ? t('page.file.file') : t('page.file.folder') }}
              </button>

              <!-- 扩展名选择器 (仅文件模式) -->
              <select
                class="select select-bordered select-sm w-24"
                v-if="store.isAddingFile.value"
                v-model="newExtension"
              >
                <option
                  v-for="opt in extensionOptions"
                  :key="opt.value"
                  :value="opt.value"
                >
                  {{ opt.label }}
                </option>
              </select>

              <input
                class="input input-bordered input-sm flex-1"
                v-model="newName"
                :placeholder="
                  t(store.isAddingFile.value ? 'page.file.rootNamePlaceholder' : 'page.file.folderNamePlaceholder', {
                    suffix: store.selectedFolderId.value ? '' : t('page.file.rootSuffix')
                  })
                "
                data-testid="file-name-input"
                type="text"
              />

              <button
                class="btn btn-neutral btn-sm"
                :disabled="!newName.trim() || (store.isAddingFile.value && !newExtension)"
                data-testid="file-submit"
                type="submit"
              >
                <Plus :size="16" />
                {{ t('common.add') }}
              </button>
            </form>
          </div>
        </div>
      </div>

      <TreeWriteError
        class="mx-auto mt-4 w-full max-w-4xl"
        :message="store.writeError.value"
        @close="store.clearWriteError"
      />

      <!-- Path Conflict Warning -->
      <div
        class="alert alert-warning mx-auto max-w-4xl"
        v-if="store.pathConflict.value"
      >
        <TriangleAlert :size="20" />
        <div class="flex-1">
          <div class="font-semibold">{{ t('page.tree.pathConflict') }}</div>
          <div class="text-sm">
            {{ t('page.file.pathConflictBody') }}
            <strong>{{ store.pathConflict.value.conflictPath }}</strong>
          </div>
        </div>
        <button
          class="btn btn-ghost btn-sm btn-circle"
          @click="store.clearPathConflict"
        >
          <X :size="16" />
        </button>
      </div>

      <!-- Tree List (Virtual) -->
      <div
        class="flex-1 overflow-auto p-4"
        ref="parentRef"
      >
        <div class="mx-auto max-w-4xl">
          <div
            class="hero min-h-40"
            v-if="store.treeNodes.value.length === 0"
          >
            <div class="hero-content text-center">
              <h1 class="text-sm font-bold">{{ t('page.tree.emptyFile') }}</h1>
            </div>
          </div>
          <div
            class="relative w-full"
            v-else
            :style="{ height: `${virtualizer.getTotalSize()}px` }"
          >
            <div
              class="absolute top-0 left-0 w-full"
              v-for="{ item: node, virtualItem: virtualRow } in virtualRows"
              :key="node.file.id"
              :style="{
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`
              }"
            >
              <div
                class="group flex h-full items-center gap-2 rounded px-2 py-1 transition-colors"
                :class="[
                  dragDrop.dragDropState.value.draggedItemId !== node.file.id && 'hover:bg-base-200',
                  dragDrop.dragDropState.value.draggedItemId === node.file.id && 'cursor-move opacity-50',
                  dragDrop.dragDropState.value.targetItemId === node.file.id &&
                    !dragDrop.dragDropState.value.isValidTarget &&
                    'ring-error ring-2',
                  dragDrop.dragDropState.value.targetItemId === node.file.id &&
                    dragDrop.dragDropState.value.isValidTarget &&
                    dragDrop.dragDropState.value.dropMode === 'before' &&
                    'border-t-primary border-t-2',
                  dragDrop.dragDropState.value.targetItemId === node.file.id &&
                    dragDrop.dragDropState.value.isValidTarget &&
                    dragDrop.dragDropState.value.dropMode === 'after' &&
                    'border-b-primary border-b-2',
                  dragDrop.dragDropState.value.targetItemId === node.file.id &&
                    dragDrop.dragDropState.value.isValidTarget &&
                    dragDrop.dragDropState.value.dropMode === 'into' &&
                    'bg-primary/10 ring-primary ring-2',
                  dragDrop.highlightedMenuIds.value.has(node.file.id) && 'bg-warning/20',
                  store.selectedFolderId.value === node.file.id && 'outline-primary outline outline-2'
                ]"
                :data-file-id="node.file.id"
                :data-drop-mode="
                  dragDrop.dragDropState.value.targetItemId === node.file.id ?
                    dragDrop.dragDropState.value.dropMode
                  : ''
                "
                :data-drop-target="dragDrop.dragDropState.value.targetItemId === node.file.id ? 'true' : 'false'"
                :data-drop-valid="
                  dragDrop.dragDropState.value.targetItemId === node.file.id ?
                    String(dragDrop.dragDropState.value.isValidTarget)
                  : ''
                "
                :data-level="node.level"
                :data-parent-id="node.file.parentId ?? ''"
                :style="{ paddingLeft: `${node.level * 20 + 8}px` }"
                @pointerdown="handleRowPointerDown($event, node.file.id)"
                @pointermove="handlePointerMove"
                @pointerup="handlePointerUp"
                @pointercancel="handlePointerCancel"
                data-testid="file-row"
              >
                <!-- Drag Handle -->
                <button
                  class="btn btn-ghost btn-xs cursor-grab touch-none p-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100"
                  @mousedown.stop
                  @click.stop
                  data-testid="file-drag-handle"
                  :title="t('common.dragSort')"
                  @pointerdown="handlePointerDragStart($event, node.file.id)"
                  @pointermove="handlePointerMove"
                  @pointerup="handlePointerUp"
                  @pointercancel="handlePointerCancel"
                >
                  <GripVertical :size="14" />
                </button>

                <!-- Expand/Collapse -->
                <button
                  class="btn btn-ghost btn-xs p-0"
                  :disabled="node.file.type !== 'folder' || !node.hasChildren"
                  @click="store.toggleExpand(node.file.id)"
                  data-testid="file-node-toggle"
                >
                  <template v-if="node.file.type === 'folder' && node.hasChildren">
                    <ChevronDown
                      v-if="node.isExpanded"
                      :size="16"
                    />
                    <ChevronRight
                      v-else
                      :size="16"
                    />
                  </template>
                  <span
                    class="w-4"
                    v-else
                  />
                </button>

                <!-- Icon -->
                <span class="text-base-content/70">
                  <template v-if="node.file.type === 'folder'">
                    <FolderOpen
                      class="text-warning"
                      v-if="node.isExpanded"
                      :size="18"
                    />
                    <Folder
                      class="text-warning"
                      v-else
                      :size="18"
                    />
                  </template>
                  <template v-else>
                    <component
                      :class="{
                        'text-info': getFileIcon('file', node.file.extension) === 'file-text',
                        'text-success': getFileIcon('file', node.file.extension) === 'file-code',
                        'text-secondary': getFileIcon('file', node.file.extension) === 'file-image',
                        'text-error': getFileIcon('file', node.file.extension) === 'file-video',
                        'text-accent': getFileIcon('file', node.file.extension) === 'file-audio',
                        'text-warning': getFileIcon('file', node.file.extension) === 'file-archive',
                        'text-base-content/50': getFileIcon('file', node.file.extension) === 'file'
                      }"
                      :is="getIconComponent(getFileIcon('file', node.file.extension))"
                      :size="18"
                    />
                  </template>
                </span>

                <!-- Name (editable) -->
                <input
                  class="input input-bordered input-sm flex-1"
                  v-if="store.editingId.value === node.file.id"
                  v-model="node.file.name"
                  @blur="store.commitEdit(node.file)"
                  @keydown.enter="store.commitEdit(node.file)"
                  @keydown.escape="store.cancelEdit()"
                  autoFocus
                  data-testid="file-edit-input"
                />
                <span
                  class="flex-1 truncate"
                  v-else
                  :class="[
                    node.isMatched && 'rounded bg-yellow-200 px-1',
                    node.file.type === 'folder' && 'cursor-pointer',
                    store.selectedFolderId.value === node.file.id && 'text-primary font-semibold'
                  ]"
                  @click="node.file.type === 'folder' ? store.selectFolder(node.file.id) : undefined"
                >
                  {{ node.file.name }}
                  <template v-if="node.file.type === 'file' && node.file.extension">
                    .{{ node.file.extension }}
                  </template>
                  <span
                    class="text-base-content/50 ml-2 text-xs"
                    v-if="node.file.type === 'file' && node.file.size"
                  >
                    ({{ ((node.file.size ?? 0) / 1024).toFixed(1) }} KB)
                  </span>
                </span>

                <!-- Actions -->
                <div
                  class="actions flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100"
                >
                  <button
                    class="btn btn-ghost btn-xs"
                    v-if="node.file.type === 'folder'"
                    @click="store.selectFolder(node.file.id)"
                    :aria-label="t('common.addChild')"
                    data-testid="file-select-parent"
                    :title="t('page.file.selectParentFolder')"
                  >
                    <Plus :size="14" />
                  </button>
                  <button
                    class="btn btn-ghost btn-xs text-primary"
                    @click="store.startEdit(node.file.id)"
                    :aria-label="t('common.edit')"
                    data-testid="file-edit"
                  >
                    <Pen :size="14" />
                  </button>
                  <button
                    class="btn btn-ghost btn-xs text-error"
                    @click="store.showDeleteDialog(node.file)"
                    :aria-label="t('common.delete')"
                    data-testid="file-delete"
                  >
                    <Trash2 :size="14" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>

    <!-- 删除确认对话框 -->
    <dialog
      class="modal modal-open"
      v-if="store.fileToDelete.value"
    >
      <div class="modal-box">
        <h3 class="text-lg font-bold">{{ t('page.tree.confirmDelete') }}</h3>

        <div class="py-4">
          <p class="mb-3">
            {{
              t('page.file.deleteOne', {
                name:
                  '"' +
                  store.fileToDelete.value.name +
                  (store.fileToDelete.value.extension ? '.' + store.fileToDelete.value.extension : '') +
                  '"'
              })
            }}
          </p>

          <div
            class="alert alert-warning"
            v-if="store.deleteImpact.value.childrenCount > 0"
          >
            <TriangleAlert :size="20" />
            <div class="flex flex-col gap-1 text-sm">
              <p class="font-medium">{{ t('page.tree.cascadeDelete') }}</p>
              <ul class="ml-4 list-disc">
                <li>{{ t('page.file.directChildrenCount', { count: store.deleteImpact.value.childrenCount }) }}</li>
                <li v-if="store.deleteImpact.value.descendantsCount > store.deleteImpact.value.childrenCount">
                  {{ t('page.file.descendantsCount', { count: store.deleteImpact.value.descendantsCount }) }}
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div class="modal-action">
          <button
            class="btn btn-ghost"
            @click="store.cancelDelete"
            type="button"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            class="btn btn-error"
            @click="store.executeCascadeDelete"
            type="button"
          >
            <Trash2 :size="16" />
            {{
              store.deleteImpact.value.childrenCount > 0 ? t('page.tree.deleteCascade') : t('page.tree.confirmDelete')
            }}
          </button>
        </div>
      </div>
      <form
        class="modal-backdrop"
        @click="store.cancelDelete"
        method="dialog"
      >
        <button
          :aria-label="t('common.close')"
          type="button"
        >
          {{ t('common.close') }}
        </button>
      </form>
    </dialog>
  </div>
</template>
