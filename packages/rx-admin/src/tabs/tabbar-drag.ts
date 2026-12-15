import type { PreferencesStore } from '../preferences/store.js';
import { bindSortableList } from '../sortable/sortable-list.js';
import type { TabsStore } from './tabs-store.js';

/**
 * 给页签列表绑定拖放排序。预览只移动 DOM 中的占位和相邻页签，放下时提交到存储；固定页签与普通页签互不越界。
 * @param list - 直接包含 `.admin-tab` 的列表，顺序与存储一致。
 * @param tabs - 页签存储。
 * @param preferences - 外壳偏好，控制是否允许排序。
 * @returns 解绑侦听器并清理预览的函数。
 */
export function bindTabbarDrag(list: HTMLUListElement, tabs: TabsStore, preferences: PreferencesStore): () => void {
  return bindSortableList(list, {
    itemSelector: '.admin-tab',
    axis: 'x',
    enabled: () => preferences.value.tabbar.draggable,
    keys: () => tabs.value.tabs.map(tab => tab.key),
    groups: () => tabs.value.tabs.map(tab => tab.pinned),
    onReorder: ({ key, to }) => tabs.reorder(key, to),
    watch: cancel => {
      let current = tabs.value.tabs;
      const unsubscribeTabs = tabs.subscribe(state => {
        if (state.tabs === current) return;
        current = state.tabs;
        cancel();
      });
      const unsubscribePreferences = preferences.subscribe(state => {
        if (!state.tabbar.draggable) cancel();
      });
      return () => {
        unsubscribeTabs();
        unsubscribePreferences();
      };
    }
  });
}
