<script lang="ts" setup>
import { useI18n } from '@aiao/rx-i18n-vue';
import { SortableMenuSimple } from '@aiao/rx-test/entities';
import { useFindAll, useAiaoRx } from '@aiao/rx-vue';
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
import { computed, ref, toRefs } from 'vue';
import HistorySidebar from '../../app/components/HistorySidebar.vue';
import TreeWriteError from '../../app/components/TreeWriteError.vue';
import { useDragDrop } from '../../app/composables/useDragDrop';
import { useTreeMenuStore } from '../../app/composables/useTreeMenuStore';
import { useShowHistory } from '../../app/composables/useShowHistory';

const rx = useAiaoRx();
const { t } = useI18n();
const { showHistory } = useShowHistory();
const newTitle = ref('');
const loadingActions = ref<Set<string>>(new Set());

// 获取所有菜单数据 - 使用 useFindAll 实现响应式订阅
const { value: menus } = toRefs(
  useFindAll(SortableMenuSimple, {
    where: { combinator: 'and', rules: [] }
  })
);

const history = computed(() => rx.versionManager.history(SortableMenuSimple));
const histories = useObservable(history.value.histories$, { initialValue: [] });
const undoCount = useObservable(history.value.undoCount$, { initialValue: 0 });
const redoCount = useObservable(history.value.redoCount$, { initialValue: 0 });

const store = useTreeMenuStore(menus, rx);

const focusMenuTitleInput = () => {
  window.document.getElementById('menu-title-input')?.focus();
};

// Drag and drop
const dragDrop = useDragDrop<SortableMenuSimple>(menus, {
  repository: rx.entityManager.getRepository(SortableMenuSimple),
  guardWrite: store.guardWrite
});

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

// 批量添加菜单（带随机层级）
const handleAddMany = async (count: number, actionKey: string) => {
  loadingActions.value.add(actionKey);
  try {
    await store.addManyMenus(count);
  } finally {
    loadingActions.value.delete(actionKey);
  }
};

// 添加菜单
const handleAddMenu = async () => {
  if (!newTitle.value.trim()) return;

  if (store.selectedParentId.value) {
    const parent = menus.value.find(m => m.id === store.selectedParentId.value);
    if (parent) {
      const added = await store.addChild(parent, newTitle.value);
      if (added) newTitle.value = '';
    }
  } else {
    const added = await store.addRoot(newTitle.value);
    if (added) newTitle.value = '';
  }
};

// Pointer 拖拽（触屏可用；判定逻辑与原生 DnD 完全共用）
const findRowAtPoint = (clientX: number, clientY: number) => {
  const row = document.elementFromPoint(clientX, clientY)?.closest('[data-menu-id]') as HTMLElement | null;
  const id = row?.getAttribute('data-menu-id');
  return { row, target: id ? menus.value.find(m => m.id === id) : undefined };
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
    if (!store.expandedIds.value.has(menuId)) {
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
  <div class="flex h-full w-full">
    <!-- 历史侧边栏 -->
    <HistorySidebar
      :histories="histories"
      :scope-type="history.type"
      :show="showHistory"
      @close="showHistory = false"
      border-side="right"
    />

    <main class="flex h-full min-w-0 flex-1 flex-col overflow-auto">
      <!-- Header -->
      <div class="border-base-300 bg-base-100 flex-none border-b p-4">
        <div class="mx-auto flex max-w-4xl flex-col gap-3">
          <!-- Title Bar -->
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <h1 class="text-2xl font-bold">{{ t('page.tree.simple') }}</h1>
              <div
                class="badge badge-primary"
                data-testid="menu-count"
                >{{ t('page.tree.itemCount', { count: menus.length }) }}</div
              >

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
                  {{ menus.find(m => m.id === store.selectedParentId.value)?.title }}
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
                class="input input-sm join-item min-w-0 flex-1"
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
                :placeholder="t('page.tree.searchPlaceholder')"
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

      <div class="p-6">
        <div class="mx-auto max-w-4xl space-y-6">
          <TreeWriteError
            :message="store.writeError.value"
            @close="store.clearWriteError"
          />

          <!-- Path Conflict Warning -->
          <div
            class="alert alert-warning"
            v-if="store.pathConflict.value"
          >
            <TriangleAlert :size="20" />
            <div class="flex-1">
              <div class="font-semibold">{{ t('page.tree.pathConflict') }}</div>
              <div class="text-sm">
                {{ t('page.tree.duplicateMenuConflict') }}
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

          <!-- Tree List -->
          <div class="card bg-base-100 shadow-sm">
            <div class="card-body p-4">
              <div
                class="hero min-h-40"
                v-if="store.treeNodes.value.length === 0"
              >
                <div class="hero-content text-center">
                  <h1 class="text-sm font-bold">{{ t('page.tree.emptyMenu') }}</h1>
                </div>
              </div>
              <div
                class="space-y-0.5"
                v-else
              >
                <div
                  class="group flex items-center gap-2 rounded px-2 py-1 transition-colors"
                  v-for="{ menu, level, isExpanded, hasChildren } in store.treeNodes.value"
                  :class="[
                    dragDrop.dragDropState.value.draggedItemId !== menu.id && 'hover:bg-base-200',
                    dragDrop.dragDropState.value.draggedItemId === menu.id && 'cursor-move opacity-50',
                    dragDrop.dragDropState.value.targetItemId === menu.id &&
                      !dragDrop.dragDropState.value.isValidTarget &&
                      'ring-error ring-2',
                    dragDrop.dragDropState.value.targetItemId === menu.id &&
                      dragDrop.dragDropState.value.isValidTarget &&
                      dragDrop.dragDropState.value.dropMode === 'before' &&
                      'border-t-primary border-t-2',
                    dragDrop.dragDropState.value.targetItemId === menu.id &&
                      dragDrop.dragDropState.value.isValidTarget &&
                      dragDrop.dragDropState.value.dropMode === 'after' &&
                      'border-b-primary border-b-2',
                    dragDrop.dragDropState.value.targetItemId === menu.id &&
                      dragDrop.dragDropState.value.isValidTarget &&
                      dragDrop.dragDropState.value.dropMode === 'into' &&
                      'bg-primary/10 ring-primary ring-2',
                    dragDrop.highlightedMenuIds.value.has(menu.id) && 'bg-warning/20'
                  ]"
                  :data-dragging="dragDrop.dragDropState.value.draggedItemId === menu.id ? 'true' : 'false'"
                  :data-drop-mode="
                    dragDrop.dragDropState.value.targetItemId === menu.id ? dragDrop.dragDropState.value.dropMode : ''
                  "
                  :data-drop-target="dragDrop.dragDropState.value.targetItemId === menu.id ? 'true' : 'false'"
                  :data-drop-valid="
                    dragDrop.dragDropState.value.targetItemId === menu.id ?
                      String(dragDrop.dragDropState.value.isValidTarget)
                    : ''
                  "
                  :data-level="level"
                  :data-menu-id="menu.id"
                  :data-parent-id="menu.parentId ?? ''"
                  :key="menu.id"
                  :style="{ paddingLeft: `${level * 20 + 8}px` }"
                  @pointerdown="handleRowPointerDown($event, menu.id)"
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
                    @pointerdown="handlePointerDragStart($event, menu.id)"
                    @pointermove="handlePointerMove"
                    @pointerup="handlePointerUp"
                    @pointercancel="handlePointerCancel"
                  >
                    <GripVertical :size="14" />
                  </button>

                  <!-- Expand/Collapse -->
                  <button
                    class="btn btn-ghost btn-xs p-0"
                    :disabled="!hasChildren"
                    @click="store.toggleExpand(menu.id)"
                    data-testid="menu-node-toggle"
                  >
                    <ChevronDown
                      v-if="hasChildren && isExpanded"
                      :size="16"
                    />
                    <ChevronRight
                      v-else-if="hasChildren && !isExpanded"
                      :size="16"
                    />
                    <span
                      class="w-4"
                      v-else
                    />
                  </button>

                  <!-- Title (editable) -->
                  <input
                    class="input input-sm flex-1"
                    v-if="store.editingId.value === menu.id"
                    v-model="menu.title"
                    @blur="store.commitEdit(menu)"
                    @keydown.enter="store.commitEdit(menu)"
                    @keydown.escape="
                      menu.reset();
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
                        menu.title.toLowerCase().includes(store.searchKeyword.value.toLowerCase())
                    }"
                    @dblclick="store.startEdit(menu.id)"
                  >
                    {{ menu.title }}
                  </span>

                  <!-- Actions -->
                  <div
                    class="actions flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100"
                  >
                    <button
                      class="btn btn-ghost btn-xs"
                      @click="
                        store.setSelectedParentId(menu.id);
                        $nextTick(focusMenuTitleInput);
                      "
                      :aria-label="t('common.addChild')"
                      data-testid="menu-add-child"
                    >
                      <Plus :size="14" />
                    </button>
                    <button
                      class="btn btn-ghost btn-xs text-primary"
                      @click="store.startEdit(menu.id)"
                      :aria-label="t('common.edit')"
                      data-testid="menu-edit"
                    >
                      <Pen :size="14" />
                    </button>
                    <button
                      class="btn btn-ghost btn-xs text-error"
                      @click="store.deleteMenu(menu)"
                      :aria-label="t('common.delete')"
                      data-testid="menu-delete"
                    >
                      <Trash2 :size="14" />
                    </button>
                  </div>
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
      v-if="store.menuToDelete.value"
    >
      <div class="modal-box">
        <h3 class="text-lg font-bold">{{ t('page.tree.confirmDelete') }}</h3>

        <div class="py-4">
          <p class="mb-3">
            {{ t('page.tree.deleteConfirmPrefix') }}
            <span class="text-primary font-semibold">"{{ store.menuToDelete.value.title }}"</span>
            {{ t('page.tree.deleteConfirmSuffix') }}
          </p>

          <div
            class="alert alert-warning"
            v-if="store.deleteImpact.value.childrenCount > 0"
          >
            <TriangleAlert :size="20" />
            <div class="flex flex-col gap-1 text-sm">
              <p class="font-medium">{{ t('page.tree.cascadeDelete') }}</p>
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

          <template v-if="store.deleteImpact.value.childrenCount > 0">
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
