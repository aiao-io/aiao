<script setup lang="ts">
import {
  bindSortableList,
  moveHiddenWidget,
  moveVisibleWidget,
  moveWidgetToHidden,
  moveWidgetToVisible,
  toggleWidgetHidden,
  visibleWidgets,
  type AdminPreferences,
  type WidgetKey
} from '@aiao/rx-admin';
import { Eye as EyeIcon, EyeOff as EyeOffIcon, GripVertical as GripVerticalIcon } from '@lucide/vue';
import { Button } from '@ui-sdk/vue/button';
import { computed, useTemplateRef, watch } from 'vue';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';

/**
 * 顶栏部件的顺序与显隐：拖动（与页签栏同样的占位与让位动画）或上下方向键调整顺序，眼睛按钮切换显隐；
 * 把一行拖到「已隐藏」列表上放下即隐藏，把隐藏的行拖回可见列表放下即显示（设置入口与登记为不可隐藏的自定义部件不可隐藏）。
 */
const shell = useAdminShell();
const t = useAdminText();
const prefs = useAdminStore(shell.preferences);
const textRevision = useAdminStore(shell.text);
const list = useTemplateRef<HTMLUListElement>('list');
const hiddenList = useTemplateRef<HTMLUListElement>('hiddenList');
const { pinned } = shell.widgetCatalog;

// 名称经 shell.widgetInfo 翻译（不走 t）：读文案修订号，语言切换后重新计算
const rowsOf = (keys: readonly WidgetKey[]): { key: WidgetKey; label: string }[] => {
  void textRevision.value;
  return keys.map(key => ({ key, label: shell.widgetInfo(key).label }));
};
const visible = computed(() => rowsOf(visibleWidgets(prefs.value.widget)));
const hidden = computed(() => rowsOf(prefs.value.widget.order.filter(key => prefs.value.widget.hidden.includes(key))));

const setWidget = (next: AdminPreferences['widget']): void => shell.preferences.setPath('widget', next);
const reorderVisible = (from: number, to: number): void =>
  shell.preferences.setPath('widget.order', moveVisibleWidget(shell.preferences.value.widget, from, to));
const reorderHidden = (from: number, to: number): void =>
  shell.preferences.setPath('widget.order', moveHiddenWidget(shell.preferences.value.widget, from, to));
const toggle = (key: WidgetKey): void =>
  shell.preferences.setPath('widget.hidden', toggleWidgetHidden(prefs.value.widget.hidden, key, pinned));
const pinnedTitle = (key: WidgetKey): string | undefined =>
  pinned.includes(key) ? t(key === 'preferences' ? 'prefs.widgets.pinned' : 'prefs.widgets.pinnedItem') : undefined;

/**
 * 部件列表接收放下的区域：偏好抽屉的滚动容器 `.admin-drawer-body`。
 * 指针停在抽屉顶边或底边附近时浏览器会自动滚动抽屉，列表连同部件区从静止的指针下移走；
 * 滚动容器自己不随之移动，自动滚动能带到指针下的位置都在它里面，在那里放手照常提交（落点按指针相对列表的位置夹到最前或最后）。
 * @param element - 可见或已隐藏的部件列表。
 * @returns 抽屉的滚动容器。
 * @throws 列表不在 `.admin-drawer-body` 里：部件列表只渲染在偏好抽屉的页签面板里，找不到说明渲染位置错了，不退回更窄的区域。
 */
const drawerBody = (element: HTMLElement): HTMLElement => {
  const body = element.closest<HTMLElement>('.admin-drawer-body');
  if (body === null) throw new Error('部件列表必须渲染在偏好抽屉的 .admin-drawer-body 里');
  return body;
};

// 拖放与页签栏共用 bindSortableList：预览只动 DOM，放下才写偏好；拖动中偏好有变（含别处改动）就撤销预览。
// 可见列表拖到「已隐藏」列表上放下即隐藏（不可隐藏的部件不接收），隐藏列表拖回可见列表放下即显示。
const bindVisible = (element: HTMLUListElement): (() => void) =>
  bindSortableList(element, {
    itemSelector: '.admin-widget-row',
    axis: 'y',
    zone: drawerBody(element),
    enabled: () => true,
    keys: () => visibleWidgets(shell.preferences.value.widget),
    onReorder: ({ from, to }) => reorderVisible(from, to),
    sink: {
      list: () => hiddenList.value ?? null,
      itemSelector: '.admin-widget-row:not(.admin-widget-empty)',
      accept: key => !pinned.includes(key),
      onTransfer: (key, index) => setWidget(moveWidgetToHidden(shell.preferences.value.widget, key, index))
    },
    watch: cancel => shell.preferences.subscribe(() => cancel())
  });

const bindHidden = (element: HTMLUListElement): (() => void) =>
  bindSortableList(element, {
    itemSelector: '.admin-widget-row',
    axis: 'y',
    zone: drawerBody(element),
    enabled: () => true,
    keys: () => shell.preferences.value.widget.order.filter(key => shell.preferences.value.widget.hidden.includes(key)),
    onReorder: ({ from, to }) => reorderHidden(from, to),
    sink: {
      list: () => list.value ?? null,
      onTransfer: (key, index) => setWidget(moveWidgetToVisible(shell.preferences.value.widget, key, index))
    },
    watch: cancel => shell.preferences.subscribe(() => cancel())
  });

watch(
  [list, hiddenList],
  ([visibleElement, hiddenElement], _previous, onCleanup) => {
    const disposers: Array<() => void> = [];
    if (visibleElement) disposers.push(bindVisible(visibleElement));
    if (hiddenElement) disposers.push(bindHidden(hiddenElement));
    if (disposers.length > 0) onCleanup(() => disposers.forEach(dispose => dispose()));
  },
  { flush: 'post' }
);

const onKeyDown = (event: KeyboardEvent, key: WidgetKey, inHidden: boolean): void => {
  const delta =
    event.key === 'ArrowUp' ? -1
    : event.key === 'ArrowDown' ? 1
    : 0;
  if (delta === 0 || event.target !== event.currentTarget) return;
  event.preventDefault();
  // 下标按按键那一刻的偏好取，不用渲染时捕获的：连按时上一次重排可能还没渲染完
  const keys =
    inHidden ?
      shell.preferences.value.widget.order.filter(item => shell.preferences.value.widget.hidden.includes(item))
    : visibleWidgets(shell.preferences.value.widget);
  const index = keys.indexOf(key);
  (inHidden ? reorderHidden : reorderVisible)(index, index + delta);
  requestAnimationFrame(() => document.getElementById(`prefs-widget-${key}`)?.focus());
};
</script>

<template>
  <div data-testid="pref-widgets">
    <ul
      ref="list"
      class="admin-widget-list"
      :aria-label="t('prefs.widgets.visible')"
    >
      <li
        v-for="{ key, label } in visible"
        :id="`prefs-widget-${key}`"
        :key="key"
        class="admin-widget-row"
        tabindex="0"
        draggable="true"
        :data-testid="`pref-widget-${key}`"
        @keydown="onKeyDown($event, key, false)"
      >
        <GripVerticalIcon
          :size="16"
          class="admin-widget-handle"
          aria-hidden="true"
        />
        <span class="grow">{{ label }}</span>
        <Button
          type="button"
          class="btn btn-ghost btn-xs btn-square"
          :aria-label="`${t('prefs.widgets.hide')}：${label}`"
          :disabled="pinned.includes(key)"
          :title="pinnedTitle(key)"
          :data-testid="`pref-widget-toggle-${key}`"
          @click="toggle(key)"
        >
          <EyeIcon :size="14" />
        </Button>
      </li>
    </ul>
    <p class="admin-row-hint mt-3 mb-1">{{ t('prefs.widgets.hidden') }}</p>
    <ul
      ref="hiddenList"
      class="admin-widget-list"
      :aria-label="t('prefs.widgets.hidden')"
    >
      <li
        v-if="hidden.length === 0"
        class="admin-widget-row admin-widget-empty"
        aria-hidden="true"
      >
        {{ t('prefs.widgets.hiddenEmpty') }}
      </li>
      <li
        v-for="{ key, label } in hidden"
        :id="`prefs-widget-${key}`"
        :key="key"
        class="admin-widget-row"
        tabindex="0"
        draggable="true"
        :data-testid="`pref-widget-${key}`"
        @keydown="onKeyDown($event, key, true)"
      >
        <GripVerticalIcon
          :size="16"
          class="admin-widget-handle"
          aria-hidden="true"
        />
        <span class="grow line-through opacity-60">{{ label }}</span>
        <Button
          type="button"
          class="btn btn-ghost btn-xs btn-square"
          :aria-label="`${t('prefs.widgets.show')}：${label}`"
          :data-testid="`pref-widget-toggle-${key}`"
          @click="toggle(key)"
        >
          <EyeOffIcon :size="14" />
        </Button>
      </li>
    </ul>
  </div>
</template>
