<script lang="ts" setup>
import { useI18n } from '@aiao/rx-i18n-vue';
import { EntityStaticType, reorderTargetForMove, type HistoryItem, type UUID } from '@aiao/rx';
import { Task } from '@aiao/rx-test/entities';
import { injectAiaoRx, useFindAll } from '@aiao/rx-vue';
import { FixedRowDrag, type FixedRowDragState, type FixedRowDrop } from '@aiao/utils';
import { useVirtualizer } from '@tanstack/vue-virtual';
import { ArrowDown, ArrowUp, GripVertical, History, Pen, Plus, Redo2, Undo2, X } from '@lucide/vue';
import { Subscription } from 'rxjs';
import { computed, nextTick, onMounted, onUnmounted, ref, type ComponentPublicInstance } from 'vue';
import HistorySidebar from '../app/components/HistorySidebar.vue';
import SyncRejectionsPanel from '../app/components/SyncRejectionsPanel.vue';
import { pairVirtualRows } from '../app/utils/virtual-rows';
import { useShowHistory } from '../app/composables/useShowHistory';

const ITEM_SIZE = 48;

const rx = injectAiaoRx()!;
const { t } = useI18n();
const mainContainerRef = ref<HTMLDivElement | null>(null);
const fullHeaderRef = ref<HTMLDivElement | null>(null);
const todoListRef = ref<HTMLDivElement | null>(null);
const editInputRefs = new Map<string, HTMLInputElement>();

const inputValue = ref('');
const currentTab = ref<'all' | 'active' | 'completed'>('all');
const completedSort = ref<'asc' | 'desc'>('asc');
const editingTodoIds = ref<Set<string>>(new Set());
const editValues = ref<Map<string, string>>(new Map());
const { showHistory } = useShowHistory();
const showStickyHeader = ref(false);
const addingCount = ref<number | null>(null);
// 拖拽中的起点与落点；null 表示没在拖
const drag = ref<FixedRowDragState | null>(null);
// 一次重排正在落库；期间不允许开始新的拖拽
const reorderPending = ref(false);
// 最近一次重排失败的原因；下一次重排开始时清掉
const reorderError = ref<string | null>(null);

// History - 手动订阅 Observable
const history = rx.versionManager.history(Task);
const undoCount = ref(0);
const redoCount = ref(0);
const histories = ref<HistoryItem[]>([]);

let subscriptions: Subscription[] = [];

// 查询条件
const todoQueryOptions = computed<EntityStaticType<typeof Task, 'findAllOptions'>>(() => {
  const options: EntityStaticType<typeof Task, 'findAllOptions'> = {
    where: {
      combinator: 'and',
      rules: []
    },
    orderBy: [
      {
        field: 'completed',
        sort: completedSort.value
      },
      // 组内手动顺序；id 只在 sortOrder 相同时定序，保证结果稳定
      {
        field: 'sortOrder',
        sort: 'asc'
      },
      {
        field: 'id',
        sort: 'asc'
      }
    ]
  };

  if (currentTab.value === 'active') {
    options.where.rules.push({
      field: 'completed',
      operator: '=',
      value: false
    });
  } else if (currentTab.value === 'completed') {
    options.where.rules.push({
      field: 'completed',
      operator: '=',
      value: true
    });
  }

  return options;
});

const todoResource = useFindAll(Task, todoQueryOptions);
const todos = computed(() => todoResource.value ?? []);

// 虚拟滚动
const rowVirtualizerOptions = computed(() => ({
  count: todos.value.length,
  getScrollElement: () => mainContainerRef.value,
  estimateSize: () => ITEM_SIZE,
  overscan: 10
}));

const virtualizer = useVirtualizer(rowVirtualizerOptions);
const virtualRows = computed(() => pairVirtualRows(todos.value, virtualizer.value.getVirtualItems()));

// 计算派生状态
const activeTodoCount = computed(() => todos.value.filter(todo => !todo.completed).length);
const completedTodos = computed(() => todos.value.filter(todo => todo.completed));
const isAllCompleted = computed(() => todos.value.length > 0 && todos.value.every(todo => todo.completed));
const disabledToggleAllBtn = computed(() => todos.value.length === 0);
const disabledClearCompletedBtn = computed(() => completedTodos.value.length === 0);
// 「全部」页混着两个分组且受排序方向影响，不提供手柄；加载中或待决重排时下标可能过期
const canDrag = computed(
  () => currentTab.value !== 'all' && !todoResource.isLoading && !reorderPending.value && todos.value.length >= 2
);

const requiredElement = (element: HTMLElement | null, name: string): HTMLElement => {
  if (!element) throw new Error(`拖拽需要的元素 ${name} 尚未渲染`);
  return element;
};

// 把被拖行放到落点：对着起拖时的 id 序列换算成邻居目标后交给 Repository.reorder()；换算失败也显示在页面上
const dropTodo = async ({ id, ids, fromIndex, toIndex }: FixedRowDrop<UUID>) => {
  reorderPending.value = true;
  reorderError.value = null;
  try {
    const target = reorderTargetForMove(ids, fromIndex, toIndex);
    if (target) await rx.entityManager.getRepository(Task).reorder(id, target);
  } catch (error) {
    reorderError.value = error instanceof Error ? error.message : String(error);
  } finally {
    reorderPending.value = false;
  }
};

// 会话绑定起拖时的 id 序列，列表在拖拽中变了（活查询插入 / 删除、切 tab）就取消
const rowDrag = new FixedRowDrag<UUID>({
  rowHeight: ITEM_SIZE,
  scrollElement: () => requiredElement(mainContainerRef.value, 'todo-page'),
  listElement: () => requiredElement(todoListRef.value, 'todo-list'),
  ids: () => todos.value.map(todo => todo.id),
  onChange: state => (drag.value = state),
  onDrop: drop => void dropTodo(drop)
});

const startDrag = (event: PointerEvent, index: number) => {
  if (!canDrag.value) return;
  rowDrag.start(event, index);
};

// 落点指示：上移画在目标行上沿，下移画在下沿，与 reorderTargetForMove 的插入位置一致
const dropShadow = (index: number): string | undefined => {
  const state = drag.value;
  if (!state || state.overIndex !== index || state.overIndex === state.fromIndex) return undefined;
  return `inset 0 ${state.overIndex < state.fromIndex ? 2 : -2}px 0 var(--color-primary)`;
};

// Sticky header 检测
const checkVisibility = () => {
  const mainElement = mainContainerRef.value;
  const headerElement = fullHeaderRef.value;

  if (!mainElement || !headerElement) return;

  const scrollTop = mainElement.scrollTop;
  const headerOffsetTop = headerElement.offsetTop;
  const headerHeight = headerElement.offsetHeight;
  const shouldShow = scrollTop > headerOffsetTop + headerHeight;
  showStickyHeader.value = shouldShow;
};

onMounted(() => {
  subscriptions = [
    history.undoCount$.subscribe(value => (undoCount.value = value)),
    history.redoCount$.subscribe(value => (redoCount.value = value)),
    history.histories$.subscribe(value => (histories.value = value))
  ];

  const mainElement = mainContainerRef.value;
  if (mainElement) {
    mainElement.addEventListener('scroll', checkVisibility);
    checkVisibility();
  }
});

onUnmounted(() => {
  subscriptions.forEach(sub => sub.unsubscribe());
  rowDrag.dispose();

  const mainElement = mainContainerRef.value;
  if (mainElement) {
    mainElement.removeEventListener('scroll', checkVisibility);
  }
});

const addTodo = async (event?: Event) => {
  event?.preventDefault();
  const value = inputValue.value.trim();
  if (!value) return;

  const todo = new Task({ title: value });
  await todo.save();
  inputValue.value = '';
};

const toggleTodoCompletion = async (event: Event, todo: Task) => {
  const isEditing = editingTodoIds.value.has(todo.id);
  if (isEditing) return;

  event.preventDefault();
  const target = event.target as HTMLInputElement;
  todo.completed = target.checked;
  await todo.save();
};

const startEditing = (event: Event, todo: Task) => {
  event.preventDefault();
  event.stopPropagation();
  editingTodoIds.value = new Set(editingTodoIds.value).add(todo.id);
  editValues.value = new Map(editValues.value).set(todo.id, todo.title);

  nextTick(() => {
    const input = editInputRefs.get(todo.id);
    input?.focus();
    input?.select();
  });
};

const saveTodo = async (event: Event, input: HTMLInputElement, todo: Task) => {
  event.preventDefault();
  event.stopPropagation();

  if (!editingTodoIds.value.has(todo.id)) return;

  const editValue = editValues.value.get(todo.id);
  if (editValue !== undefined) {
    todo.title = editValue;
  }

  const newSet = new Set(editingTodoIds.value);
  newSet.delete(todo.id);
  editingTodoIds.value = newSet;

  const newMap = new Map(editValues.value);
  newMap.delete(todo.id);
  editValues.value = newMap;

  await todo.save();
  input.blur();
};

const cancelEditing = (todo: Task) => {
  if (!editingTodoIds.value.has(todo.id)) return;

  const newSet = new Set(editingTodoIds.value);
  newSet.delete(todo.id);
  editingTodoIds.value = newSet;

  const newMap = new Map(editValues.value);
  newMap.delete(todo.id);
  editValues.value = newMap;
};

const removeTodo = async (event: Event, todo: Task) => {
  event.preventDefault();
  event.stopPropagation();
  await todo.remove();
};

const toggleAllTodos = async () => {
  const newCompletedState = !isAllCompleted.value;
  const todosToUpdate = todos.value.filter(d => d.completed === isAllCompleted.value);

  todosToUpdate.forEach(todo => {
    todo.completed = newCompletedState;
  });

  await rx.entityManager.saveMany(todosToUpdate);
};
const clearCompleted = async () => {
  await rx.entityManager.removeMany(completedTodos.value);
};

const toggleCompletedSort = () => {
  completedSort.value = completedSort.value === 'asc' ? 'desc' : 'asc';
};

const toggleHistory = () => {
  showHistory.value = !showHistory.value;
};

const stickyTabClick = (tab: 'all' | 'active' | 'completed') => {
  const element = mainContainerRef.value;
  if (!element) return;

  let scrollTimeout: number;
  const onScrollEnd = () => {
    clearTimeout(scrollTimeout);
    scrollTimeout = window.setTimeout(() => {
      currentTab.value = tab;
      element.removeEventListener('scroll', onScrollEnd);
    }, 50);
  };

  element.addEventListener('scroll', onScrollEnd);
  element.scrollTo({ top: 0, behavior: 'smooth' });

  setTimeout(() => {
    element.removeEventListener('scroll', onScrollEnd);
    clearTimeout(scrollTimeout);
  }, 5000);
};

const addManyTodo = async (total: number) => {
  addingCount.value = total;
  const newTodos: Task[] = [];
  for (let i = 0; i < total; i++) {
    const todo = new Task();
    todo.title = `test-${i}`;
    newTodos.push(todo);
  }
  // 失败也要复位，否则这一档按钮一直禁用、转圈（与 React 的 try / finally、Angular useAction 同口径，错误照常冒泡）
  try {
    await rx.entityManager.saveMany(newTodos);
  } finally {
    addingCount.value = null;
  }
};

const undo = () => {
  void history.undo();
};

const redo = () => {
  void history.redo();
};

const setEditInputRef = (id: string, el: Element | ComponentPublicInstance | null) => {
  if (el instanceof HTMLInputElement) editInputRefs.set(id, el);
};
</script>

<template>
  <div class="flex h-full">
    <!-- History Sidebar -->
    <HistorySidebar
      :histories="histories"
      :scope-type="history.type"
      :show="showHistory"
      @close="toggleHistory"
      border-side="left"
    />

    <main
      class="h-full min-w-0 flex-1 overflow-auto"
      data-testid="todo-page"
      ref="mainContainerRef"
    >
      <!-- Sticky Header (简化版) -->
      <div
        class="border-base-300 bg-base-100 sticky top-0 z-10 border-b px-4 py-2 shadow-sm"
        v-if="showStickyHeader"
      >
        <div class="mx-auto flex max-w-4xl items-center justify-between">
          <div class="flex items-center gap-3">
            <h2 class="text-lg font-semibold">Todos</h2>
            <div class="badge badge-primary badge-sm">{{ t('page.todo.activeCount', { count: activeTodoCount }) }}</div>
          </div>
          <div
            class="tabs tabs-boxed tabs-xs"
            role="tablist"
          >
            <button
              :class="['tab', { 'tab-active': currentTab === 'all' }]"
              @click="stickyTabClick('all')"
              type="button"
            >
              {{ t('page.todo.tab.all') }}
            </button>
            <button
              :class="['tab', { 'tab-active': currentTab === 'active' }]"
              @click="stickyTabClick('active')"
              type="button"
            >
              {{ t('page.todo.tab.active') }}
            </button>
            <button
              :class="['tab', { 'tab-active': currentTab === 'completed' }]"
              @click="stickyTabClick('completed')"
              type="button"
            >
              {{ t('page.todo.tab.completed') }}
            </button>
          </div>
        </div>
      </div>

      <!-- Full Header -->
      <div
        class="border-base-300 flex-none border-b p-4"
        ref="fullHeaderRef"
      >
        <div class="mx-auto flex max-w-4xl flex-col gap-3">
          <!-- Title Bar -->
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <h1 class="text-2xl font-bold">Todos</h1>
              <div
                class="badge badge-primary"
                data-testid="todo-count"
                >{{ t('page.todo.activeCount', { count: activeTodoCount }) }}</div
              >

              <!-- Batch Add Dropdown -->
              <details class="dropdown dropdown-end">
                <summary
                  class="btn btn-circle btn-sm"
                  :aria-label="t('page.todo.batchAdd')"
                  data-testid="todo-batch-add"
                >
                  <Plus :size="16" />
                </summary>
                <ul class="menu dropdown-content rounded-box bg-base-200 z-[1] w-40 p-2 shadow">
                  <li>
                    <button
                      :disabled="addingCount === 1"
                      @click="
                        addManyTodo(1);
                        ($event.target as HTMLElement).closest('details')?.removeAttribute('open');
                      "
                      data-testid="todo-batch-option-1"
                    >
                      <span
                        class="loading loading-spinner loading-xs"
                        v-if="addingCount === 1"
                      />
                      {{ t('page.todo.addCount', { count: 1 }) }}
                    </button>
                  </li>
                  <li>
                    <button
                      :disabled="addingCount === 10"
                      @click="
                        addManyTodo(10);
                        ($event.target as HTMLElement).closest('details')?.removeAttribute('open');
                      "
                      data-testid="todo-batch-option-10"
                    >
                      <span
                        class="loading loading-spinner loading-xs"
                        v-if="addingCount === 10"
                      />
                      {{ t('page.todo.addCount', { count: 10 }) }}
                    </button>
                  </li>
                  <li>
                    <button
                      :disabled="addingCount === 100"
                      @click="
                        addManyTodo(100);
                        ($event.target as HTMLElement).closest('details')?.removeAttribute('open');
                      "
                      data-testid="todo-batch-option-100"
                    >
                      <span
                        class="loading loading-spinner loading-xs"
                        v-if="addingCount === 100"
                      />
                      {{ t('page.todo.addCount', { count: 100 }) }}
                    </button>
                  </li>
                  <li>
                    <button
                      :disabled="addingCount === 1000"
                      @click="
                        addManyTodo(1000);
                        ($event.target as HTMLElement).closest('details')?.removeAttribute('open');
                      "
                      data-testid="todo-batch-option-1000"
                    >
                      <span
                        class="loading loading-spinner loading-xs"
                        v-if="addingCount === 1000"
                      />
                      {{ t('page.todo.addCount', { count: 1000 }) }}
                    </button>
                  </li>
                  <li>
                    <button
                      :disabled="addingCount === 10000"
                      @click="
                        addManyTodo(10000);
                        ($event.target as HTMLElement).closest('details')?.removeAttribute('open');
                      "
                      data-testid="todo-batch-option-10000"
                    >
                      <span
                        class="loading loading-spinner loading-xs"
                        v-if="addingCount === 10000"
                      />
                      {{ t('page.todo.addCount', { count: 10000 }) }}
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
                  @click="undo"
                  aria-label="Undo"
                  data-testid="todo-undo"
                >
                  <Undo2 :size="16" />
                  <span
                    class="badge badge-xs"
                    v-if="undoCount > 0"
                  >
                    {{ undoCount }}
                  </span>
                </button>
                <button
                  class="btn btn-sm join-item"
                  :disabled="redoCount === 0"
                  @click="redo"
                  aria-label="Redo"
                  data-testid="todo-redo"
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
                :class="['btn btn-sm', { 'btn-primary': showHistory }]"
                @click="toggleHistory"
                :aria-label="t('history.open')"
                data-testid="todo-history"
              >
                <History :size="16" />
              </button>
            </div>
          </div>

          <!-- Tabs and Action Buttons -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div
              class="tabs tabs-boxed tabs-sm"
              role="tablist"
            >
              <button
                :class="['tab', { 'tab-active': currentTab === 'all' }]"
                @click="currentTab = 'all'"
                data-testid="todo-tab-all"
                role="tab"
              >
                {{ t('page.todo.tab.all') }}
              </button>
              <button
                :class="['tab', { 'tab-active': currentTab === 'active' }]"
                @click="currentTab = 'active'"
                data-testid="todo-tab-active"
                role="tab"
              >
                {{ t('page.todo.tab.active') }}
              </button>
              <button
                :class="['tab', { 'tab-active': currentTab === 'completed' }]"
                @click="currentTab = 'completed'"
                data-testid="todo-tab-completed"
                role="tab"
              >
                {{ t('page.todo.tab.completed') }}
              </button>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                class="btn btn-sm"
                :disabled="disabledToggleAllBtn"
                @click="toggleAllTodos"
                :aria-label="t('page.todo.toggleAll')"
                data-testid="todo-toggle-all"
              >
                {{ t('page.todo.toggleAll') }}
              </button>
              <button
                class="btn btn-sm"
                :disabled="disabledClearCompletedBtn"
                @click="clearCompleted"
                :aria-label="t('page.todo.clearCompleted')"
                data-testid="todo-clear-completed"
              >
                {{ t('page.todo.clearCompleted') }}
              </button>
              <button
                class="btn btn-sm"
                @click="toggleCompletedSort"
                :aria-label="t('page.todo.sort')"
                data-testid="todo-sort"
              >
                <ArrowUp
                  v-if="completedSort === 'asc'"
                  :size="16"
                />
                <ArrowDown
                  v-else
                  :size="16"
                />
                {{ t('page.todo.sort') }}
              </button>
            </div>
          </div>

          <!-- Add Todo Input -->
          <div class="flex w-full gap-2">
            <input
              class="input input-bordered input-sm flex-1"
              v-model="inputValue"
              @keyup.enter="addTodo"
              :aria-label="t('page.todo.addPlaceholder')"
              data-testid="todo-title-input"
              :placeholder="t('page.todo.addPlaceholder')"
              type="text"
            />
            <button
              class="btn btn-primary btn-sm"
              :disabled="!inputValue"
              @click="addTodo"
              :aria-label="t('page.todo.add')"
              data-testid="todo-add"
            >
              <Plus :size="16" />
              {{ t('page.todo.add') }}
            </button>
          </div>
        </div>
      </div>

      <div
        class="alert alert-error mx-auto my-2 max-w-4xl"
        v-if="reorderError"
        data-testid="todo-reorder-error"
        role="alert"
      >
        <span>{{ t('page.todo.reorderFailed', { reason: reorderError }) }}</span>
      </div>

      <!-- US-218 AC#16：最近一轮被远端拒绝的推送 -->
      <SyncRejectionsPanel />

      <!-- Todo List -->
      <div class="mx-auto min-h-60 max-w-4xl">
        <div
          class="hero min-h-60"
          v-if="todoResource.isLoading"
        >
          <div class="hero-content text-center">
            <span class="loading loading-spinner loading-md" />
          </div>
        </div>
        <div
          class="hero min-h-60"
          v-else-if="todoResource.isEmpty"
        >
          <div class="hero-content text-center">
            <div>
              <p class="text-base-content/60">{{ t('page.todo.empty') }}</p>
              <p class="text-base-content/40 text-sm">{{ t('page.todo.emptyHint') }}</p>
            </div>
          </div>
        </div>
        <div
          v-else
          :class="{ 'cursor-progress': reorderPending }"
          :style="{ height: `${virtualizer.getTotalSize()}px`, position: 'relative' }"
          ref="todoListRef"
        >
          <ul class="divide-base-200 divide-y">
            <!-- P1-1（React 同源缺陷的 Vue 端）：key 必须是**身份**。
                 原先是 `getEntityStatus(todo).fingerprint`（= `id@updatedAt`），
                 每次写入都换 key，Vue 会销毁重建整行，行内编辑的 input 连焦点一起没。
                 同一应用的 TodoCursorPage 用的就是 `.id`。 -->
            <li
              class="group border-base-200 hover:bg-base-200/50 flex items-center border-b px-4 py-2 transition-colors"
              v-for="{ item: todo, virtualItem } in virtualRows"
              :class="{ 'opacity-50': drag?.fromIndex === virtualItem.index }"
              :data-drop-target="drag?.overIndex === virtualItem.index ? '' : undefined"
              :key="todo.id"
              :style="{
                boxShadow: dropShadow(virtualItem.index),
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${ITEM_SIZE}px`,
                transform: `translateY(${virtualItem.start}px)`
              }"
              data-testid="todo-row"
            >
              <div class="flex w-full flex-1 items-center gap-3">
                <template v-if="editingTodoIds.has(todo.id)">
                  <input
                    class="todo-input input input-bordered input-sm flex-1"
                    :ref="el => setEditInputRef(todo.id, el)"
                    :value="editValues.get(todo.id) ?? todo.title"
                    @blur="cancelEditing(todo)"
                    @input="e => editValues.set(todo.id, (e.target as HTMLInputElement).value)"
                    @keyup.enter="
                      e => {
                        const input = editInputRefs.get(todo.id);
                        if (input) saveTodo(e, input, todo);
                      }
                    "
                    @keyup.escape="cancelEditing(todo)"
                    data-testid="todo-edit-input"
                    :placeholder="t('page.todo.editPlaceholder')"
                    type="text"
                  />
                  <button
                    class="btn btn-sm"
                    @click="
                      e => {
                        const input = editInputRefs.get(todo.id);
                        if (input) saveTodo(e, input, todo);
                      }
                    "
                    @mousedown.prevent
                    :aria-label="t('page.todo.save')"
                    data-testid="todo-save"
                  >
                    {{ t('page.todo.save') }}
                  </button>
                </template>
                <template v-else>
                  <button
                    class="btn btn-ghost btn-xs cursor-grab touch-none"
                    v-if="currentTab !== 'all'"
                    :disabled="!canDrag"
                    @pointerdown="e => startDrag(e, virtualItem.index)"
                    :aria-label="t('page.todo.dragSort')"
                    data-testid="todo-drag-handle"
                    type="button"
                  >
                    <GripVertical :size="14" />
                  </button>
                  <input
                    class="checkbox"
                    :checked="todo.completed"
                    @change="e => toggleTodoCompletion(e, todo)"
                    data-testid="todo-completed"
                    type="checkbox"
                  />
                  <div
                    :class="[
                      'flex-1 cursor-pointer truncate select-none',
                      {
                        'line-through': todo.completed,
                        'opacity-50': todo.completed
                      }
                    ]"
                    @dblclick="e => startEditing(e, todo)"
                    data-testid="todo-title"
                  >
                    {{ todo.title }}
                  </div>
                  <div
                    class="flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100"
                  >
                    <button
                      class="btn btn-ghost btn-xs"
                      @click="e => startEditing(e, todo)"
                      :aria-label="t('page.todo.edit')"
                      data-testid="todo-edit"
                    >
                      <Pen :size="14" />
                    </button>
                    <button
                      class="btn btn-ghost btn-xs text-error"
                      @click="e => removeTodo(e, todo)"
                      :aria-label="t('common.delete')"
                      data-testid="todo-delete"
                    >
                      <X :size="14" />
                    </button>
                  </div>
                </template>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </main>
  </div>
</template>
