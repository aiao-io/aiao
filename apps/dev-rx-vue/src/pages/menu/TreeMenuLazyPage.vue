<script lang="ts" setup>
import { useI18n } from '@aiao/rx-i18n-vue';
import { SortableMenuLarge } from '@aiao/rx-test/entities';
import { useAiaoRx } from '@aiao/rx-vue';
import { useVirtualizer } from '@tanstack/vue-virtual';
import { useObservable } from '@vueuse/rxjs';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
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
import { computed, ref } from 'vue';
import HistorySidebar from '../../app/components/HistorySidebar.vue';
import TreeWriteError from '../../app/components/TreeWriteError.vue';
import { useDragDrop } from '../../app/composables/useDragDrop';
import { useTreeMenuLazyStore } from '../../app/composables/useTreeMenuLazyStore';
import { pairVirtualRows } from '../../app/utils/virtual-rows';
import { useShowHistory } from '../../app/composables/useShowHistory';

const rx = useAiaoRx();
const { t } = useI18n();
const { showHistory } = useShowHistory();
const newTitle = ref('');
const loadingActions = ref<Set<string>>(new Set());
const parentRef = ref<HTMLElement | null>(null);

const history = computed(() => rx.versionManager.history(SortableMenuLarge));
const histories = useObservable(history.value.histories$, { initialValue: [] });
const undoCount = useObservable(history.value.undoCount$, { initialValue: 0 });
const redoCount = useObservable(history.value.redoCount$, { initialValue: 0 });

const store = useTreeMenuLazyStore(rx);
const selectedParent = computed(() => {
  const selectedParentId = store.selectedParentId.value;
  return store.loadedNodes.value.find(menu => menu.id === selectedParentId);
});

const focusMenuTitleInput = () => {
  window.document.getElementById('menu-title-input')?.focus();
};

// 拖放判环用 store 的拖放快照：常规模式是已加载节点（包含 visible 节点与其祖先链），搜索时是搜索全集，
// 不再开第二份全表订阅，避免 lazy 模式名存实亡；前后放置的邻居取同一来源里目标所在父节点的整组子节点，不取可见行。
const dragDrop = useDragDrop<SortableMenuLarge>(store.dragNodes, {
  repository: rx.entityManager.getRepository(SortableMenuLarge),
  guardWrite: store.guardWrite,
  groupIds: store.siblingIds
});

// 虚拟滚动配置
const rowVirtualizer = useVirtualizer(
  computed(() => ({
    count: store.treeNodes.value.length,
    getScrollElement: () => parentRef.value,
    estimateSize: () => 36, // 每行高度
    overscan: 5
  }))
);

const virtualRows = computed(() => pairVirtualRows(store.treeNodes.value, rowVirtualizer.value.getVirtualItems()));
const totalSize = computed(() => rowVirtualizer.value.getTotalSize());

// 批量添加菜单（带随机层级）
const handleAddMany = async (count: number, actionKey: string) => {
  loadingActions.value.add(actionKey);
  try {
    await store.addManyMenus(count);
  } finally {
    loadingActions.value.delete(actionKey);
  }
};

// 删除所有菜单
const handleDeleteAll = async () => {
  const actionKey = 'delete-all';
  loadingActions.value.add(actionKey);
  try {
    await store.deleteAllMenus();
  } finally {
    loadingActions.value.delete(actionKey);
  }
};

// 添加菜单
const handleAddMenu = async () => {
  if (!newTitle.value.trim()) return;

  const parent = selectedParent.value;
  if (store.selectedParentId.value && !parent) return;

  const added = parent ? await store.addChild(parent, newTitle.value) : await store.addRoot(newTitle.value);
  // 只在新建成功后清空：写入失败时保留用户输入
  if (added) newTitle.value = '';
};

// Pointer 拖拽（触屏可用；判定逻辑与原生 DnD 完全共用）
const findRowAtPoint = (clientX: number, clientY: number) => {
  const row = document.elementFromPoint(clientX, clientY)?.closest('[data-menu-id]') as HTMLElement | null;
  const id = row?.getAttribute('data-menu-id');
  return { row, target: id ? store.dragNodes.value.find(m => m.id === id) : undefined };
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
  await dragDrop.onDrop(target, menuId => {
    if (!store.hasLoadedChildren(menuId)) {
      store.toggleExpand(menuId);
    }
  });
};

const handlePointerCancel = (e: PointerEvent) => {
  delete (e.currentTarget as HTMLElement).dataset.pendingDrag;
  if (dragDrop.dragDropState.value.draggedItemId !== null) dragDrop.onDragEnd();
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

    <main
      class="flex h-full min-w-0 flex-1 flex-col overflow-auto"
      ref="parentRef"
    >
      <!-- Header -->
      <div class="border-base-300 bg-base-100 flex-none border-b p-4">
        <div class="mx-auto flex max-w-4xl flex-col gap-3">
          <!-- Title Bar -->
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <h1 class="text-2xl font-bold"> {{ t('page.tree.lazy') }} </h1>
              <div
                class="badge badge-primary"
                data-testid="menu-count"
              >
                {{ t('page.tree.itemCount', { count: store.treeNodes.value.length }) }}
              </div>
              <!-- 批量添加 -->
              <details class="dropdown dropdown-end">
                <summary
                  class="btn btn-circle btn-sm"
                  :aria-label="t('common.batchAdd')"
                  data-testid="menu-batch-add"
                >
                  <Plus :size="16" />
                </summary>
                <ul class="dropdown-content menu rounded-box bg-base-100 z-10 w-52 p-2 shadow">
                  <li
                    v-for="{ count } in [{ count: 100 }, { count: 1000 }, { count: 5000 }, { count: 10000 }]"
                    :key="count"
                  >
                    <button
                      :data-testid="`menu-batch-option-${count}`"
                      :disabled="loadingActions.has(`add-${count}`)"
                      @click="
                        handleAddMany(count, `add-${count}`);
                        ($event.target as HTMLElement).closest('details')?.removeAttribute('open');
                      "
                    >
                      <span
                        class="loading loading-spinner loading-xs"
                        v-if="loadingActions.has(`add-${count}`)"
                      />
                      {{ t('page.tree.batchAddCount', { count }) }}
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
                  data-testid="menu-undo"
                >
                  <Undo2 :size="16" />
                  <span
                    class="badge badge-xs"
                    v-if="undoCount > 0"
                    data-testid="menu-undo-count"
                  >
                    {{ undoCount }}
                  </span>
                </button>
                <button
                  class="btn btn-sm join-item"
                  :disabled="redoCount === 0"
                  @click="history.redo()"
                  :aria-label="t('common.redo')"
                >
                  <Redo2 :size="16" />
                  <span
                    class="badge badge-xs"
                    v-if="redoCount > 0"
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

            <button
              class="btn btn-sm btn-error btn-outline"
              :disabled="loadingActions.has('delete-all')"
              @click="handleDeleteAll"
            >
              <span
                class="loading loading-spinner loading-xs"
                v-if="loadingActions.has('delete-all')"
              />
              <Trash2
                v-else
                :size="16"
              />
              {{ t('common.deleteAll') }}
            </button>
          </div>

          <!-- 添加菜单 (根/子) -->
          <form
            class="flex flex-wrap gap-2"
            @submit.prevent="handleAddMenu"
          >
            <div class="join flex-1">
              <div
                class="join-item bg-base-200 border-base-300 flex items-center border border-r-0 px-3 text-sm"
                v-if="store.selectedParentId.value"
              >
                <span class="mr-1 opacity-70">{{ t('page.tree.parent') }}</span>
                <span class="max-w-[8rem] truncate font-medium">
                  {{ selectedParent?.title }}
                </span>
                <button
                  class="btn btn-ghost btn-xs btn-circle ml-1 h-5 min-h-0 w-5"
                  @click="
                    store.setSelectedParentId(null);
                    newTitle = '';
                  "
                  :title="t('page.tree.cancelSelectParent')"
                  type="button"
                >
                  <X :size="14" />
                </button>
              </div>
              <input
                class="input input-bordered input-sm join-item min-w-0 flex-1"
                id="menu-title-input"
                v-model="newTitle"
                :placeholder="
                  store.selectedParentId.value ?
                    t('page.tree.childTitlePlaceholder')
                  : t('page.tree.rootTitlePlaceholder')
                "
                data-testid="menu-title-input"
                type="text"
              />
            </div>
            <button
              class="btn btn-primary btn-sm"
              :data-testid="store.selectedParentId.value ? 'menu-submit-child' : 'menu-add-root'"
              :disabled="!newTitle.trim()"
              type="submit"
            >
              <Plus :size="16" />
              {{ store.selectedParentId.value ? t('page.tree.addChild') : t('page.tree.addRoot') }}
            </button>
          </form>

          <!-- Search Bar -->
          <div class="flex flex-wrap gap-2">
            <div class="relative flex-1">
              <Search
                class="text-base-content/40 absolute top-1/2 left-3 -translate-y-1/2"
                :size="16"
              />
              <input
                class="input input-bordered input-sm w-full pl-10"
                v-model="store.searchKeyword.value"
                data-testid="menu-search-input"
                :placeholder="t('page.tree.searchLazyPlaceholder')"
                type="text"
              />
            </div>
            <button
              class="btn btn-ghost btn-sm"
              v-if="store.searchKeyword.value"
              @click="store.setSearchKeyword('')"
              type="button"
            >
              <X :size="16" />
              {{ t('common.clear') }}
            </button>
          </div>
        </div>
      </div>

      <TreeWriteError
        class="mx-auto mt-4 w-full max-w-4xl"
        :message="store.writeError.value"
        @close="store.clearWriteError"
      />

      <!-- Tree List (Virtual) -->
      <div class="flex-1 p-4">
        <div
          class="relative mx-auto max-w-4xl"
          :style="{ height: `${totalSize}px` }"
        >
          <div
            class="hero absolute min-h-40 w-full"
            v-if="store.treeNodes.value.length === 0"
          >
            <div class="hero-content text-center">
              <h1 class="text-sm font-bold"> {{ t('page.tree.emptyMenu') }} </h1>
            </div>
          </div>
          <template v-else>
            <div
              class="group absolute top-0 left-0 flex w-full items-center gap-2 rounded px-2 py-1 transition-colors"
              v-for="{ item: node, virtualItem: virtualRow } in virtualRows"
              :class="[
                dragDrop.dragDropState.value.draggedItemId !== node.menu.id && 'hover:bg-base-200',
                dragDrop.dragDropState.value.draggedItemId === node.menu.id && 'cursor-move opacity-50',
                dragDrop.dragDropState.value.targetItemId === node.menu.id &&
                  !dragDrop.dragDropState.value.isValidTarget &&
                  'ring-error ring-2',
                dragDrop.dragDropState.value.targetItemId === node.menu.id &&
                  dragDrop.dragDropState.value.isValidTarget &&
                  dragDrop.dragDropState.value.dropMode === 'before' &&
                  'border-t-primary border-t-2',
                dragDrop.dragDropState.value.targetItemId === node.menu.id &&
                  dragDrop.dragDropState.value.isValidTarget &&
                  dragDrop.dragDropState.value.dropMode === 'after' &&
                  'border-b-primary border-b-2',
                dragDrop.dragDropState.value.targetItemId === node.menu.id &&
                  dragDrop.dragDropState.value.isValidTarget &&
                  dragDrop.dragDropState.value.dropMode === 'into' &&
                  'bg-primary/10 ring-primary ring-2',
                dragDrop.highlightedMenuIds.value.has(node.menu.id) && 'bg-warning/20'
              ]"
              :data-dragging="dragDrop.dragDropState.value.draggedItemId === node.menu.id ? 'true' : 'false'"
              :data-drop-mode="
                dragDrop.dragDropState.value.targetItemId === node.menu.id ? dragDrop.dragDropState.value.dropMode : ''
              "
              :data-drop-target="dragDrop.dragDropState.value.targetItemId === node.menu.id ? 'true' : 'false'"
              :data-drop-valid="
                dragDrop.dragDropState.value.targetItemId === node.menu.id ?
                  String(dragDrop.dragDropState.value.isValidTarget)
                : ''
              "
              :data-level="node.level"
              :data-menu-id="node.menu.id"
              :data-parent-id="node.menu.parentId ?? ''"
              :key="node.menu.id"
              :style="{
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
                paddingLeft: `${node.level * 20 + 8}px`
              }"
              @pointerdown="handleRowPointerDown($event, node.menu.id)"
              @pointermove="handlePointerMove"
              @pointerup="handlePointerUp"
              @pointercancel="handlePointerCancel"
              data-testid="menu-row"
            >
              <!-- Drag Handle -->
              <button
                class="btn btn-ghost btn-xs cursor-grab touch-none p-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100"
                @mousedown.stop
                @click.stop
                data-testid="menu-drag-handle"
                :title="t('common.dragSort')"
                @pointerdown="handlePointerDragStart($event, node.menu.id)"
                @pointermove="handlePointerMove"
                @pointerup="handlePointerUp"
                @pointercancel="handlePointerCancel"
              >
                <GripVertical :size="14" />
              </button>

              <!-- Expand/Collapse -->
              <button
                class="btn btn-ghost btn-xs p-0"
                :disabled="!node.hasChildren || node.isLoading"
                @click="store.toggleExpand(node.menu.id)"
                data-testid="menu-node-toggle"
              >
                <span
                  class="loading loading-spinner loading-xs"
                  v-if="node.isLoading"
                />
                <template v-else-if="node.hasChildren">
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

              <!-- Title (editable) -->
              <input
                class="input input-sm flex-1"
                v-if="store.editingId.value === node.menu.id"
                v-model="node.menu.title"
                @blur="store.commitEdit(node.menu)"
                @keydown.enter="store.commitEdit(node.menu)"
                @keydown.escape="
                  node.menu.reset();
                  store.cancelEdit();
                "
                autoFocus
                data-testid="menu-edit-input"
              />
              <span
                class="flex-1 cursor-pointer truncate text-sm"
                v-else
                :class="{
                  'bg-yellow-200 font-semibold':
                    store.searchKeyword.value &&
                    node.menu.title.toLowerCase().includes(store.searchKeyword.value.toLowerCase())
                }"
                @dblclick="store.startEdit(node.menu.id)"
              >
                {{ node.menu.title }}
              </span>

              <!-- Actions -->
              <div
                class="actions flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100"
              >
                <button
                  class="btn btn-ghost btn-xs"
                  @click="
                    store.setSelectedParentId(node.menu.id);
                    $nextTick(focusMenuTitleInput);
                  "
                  :aria-label="t('common.addChild')"
                  data-testid="menu-add-child"
                >
                  <Plus :size="14" />
                </button>
                <button
                  class="btn btn-ghost btn-xs text-primary"
                  @click="store.startEdit(node.menu.id)"
                  :aria-label="t('common.edit')"
                  data-testid="menu-edit"
                >
                  <Pen :size="14" />
                </button>
                <button
                  class="btn btn-ghost btn-xs text-error"
                  @click="store.deleteMenu(node.menu)"
                  :aria-label="t('common.delete')"
                  data-testid="menu-delete"
                >
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </main>

    <!-- 删除确认对话框 -->
    <dialog
      class="modal modal-open"
      v-if="store.menuToDelete.value"
    >
      <div class="modal-box">
        <h3 class="text-lg font-bold"> {{ t('page.tree.confirmDelete') }} </h3>

        <div class="py-4">
          <p class="mb-3">
            {{ t('page.tree.deleteConfirmPrefix') }}
            <span class="text-primary font-semibold">"{{ store.menuToDelete.value.title }}"</span>
            {{ t('page.tree.deleteConfirmSuffix') }}
          </p>

          <div
            class="alert alert-warning"
            v-if="store.deleteImpact.value && store.deleteImpact.value.childrenCount > 0"
          >
            <TriangleAlert :size="20" />
            <div class="flex flex-col gap-1 text-sm">
              <p class="font-medium"> {{ t('page.tree.cascadeDelete') }} </p>
              <ul class="ml-4 list-disc">
                <li>{{ t('page.tree.directChildrenCount', { count: store.deleteImpact.value.childrenCount }) }}</li>
                <li v-if="store.deleteImpact.value.descendantsCount > store.deleteImpact.value.childrenCount">
                  {{ t('page.tree.descendantsCount', { count: store.deleteImpact.value.descendantsCount }) }}
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div class="modal-action flex-col gap-2 sm:flex-row">
          <button
            class="btn btn-ghost"
            @click="store.cancelDelete"
            type="button"
          >
            {{ t('common.cancel') }}
          </button>

          <template v-if="store.deleteImpact.value && store.deleteImpact.value.childrenCount > 0">
            <button
              class="btn btn-warning"
              @click="store.executePromoteChildrenDelete"
              type="button"
            >
              <Trash2 :size="16" />
              {{ t('page.tree.promoteDelete') }}
            </button>
            <button
              class="btn btn-error"
              @click="store.executeCascadeDelete"
              type="button"
            >
              <Trash2 :size="16" />
              {{ t('page.tree.cascadeDeleteAll') }}
            </button>
          </template>
          <button
            class="btn btn-error"
            v-else
            @click="store.executeCascadeDelete"
            type="button"
          >
            <Trash2 :size="16" />
            {{ t('page.tree.confirmDelete') }}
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
