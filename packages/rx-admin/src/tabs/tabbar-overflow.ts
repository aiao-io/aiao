import type { TabsStore } from './tabs-store.js';

const ITEMS = ':scope > .admin-tab';
const ACTIVE_ITEM = ':scope > .admin-tab[data-active="true"]';

/** 亚像素取整带来的误差（px）：在它之内仍算完整可见，也不值得为它滚动。 */
const TOLERANCE = 1;

/** {@link bindTabbarOverflow} 的句柄。 */
export interface TabbarOverflow {
  /**
   * 把页签滚到完整可见处。页签不存在、渲染还没跟上存储时什么也不做。
   * 点「更多页签」里的条目时调用：被点的页签可能正是当前页签（用户手动把它滚出了视口），此时切换页面不会有任何变化，只能靠它滚回来。
   * @param key - 页签键。
   */
  readonly reveal: (key: string) => void;
  /** 解绑侦听器与观察器，可重复调用。 */
  readonly dispose: () => void;
}

const isClipped = (box: DOMRect, view: DOMRect): boolean =>
  box.left < view.left - TOLERANCE || box.right > view.right + TOLERANCE;

/**
 * 把页签移进视口所需的横向滚动量：被起始侧裁掉就对齐起始边，被末尾侧裁掉就对齐末尾边。
 * 页签比视口还宽时保住起始边，再次触发时才不会在两边之间来回摆。
 */
const scrollDelta = (box: DOMRect, view: DOMRect): number => {
  if (box.left < view.left - TOLERANCE) return box.left - view.left;
  if (box.right > view.right + TOLERANCE) return Math.min(box.right - view.right, box.left - view.left);
  return 0;
};

const sameKeys = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((key, index) => key === b[index]);

/**
 * 处理页签栏的横向溢出：报告没有完整显示的页签，并让当前页签始终滚进视口。
 *
 * @remarks
 * - 当前页签变了（切换页面、打开新页签）、列表自身尺寸变了（窗口、侧栏、偏好面板、「更多页签」按钮出现），
 *   就把当前页签滚到完整可见处；当前页签没变时不动，用户用滚轮滚出的位置不会被拉回。
 * - 滚动、尺寸变化、页签增删与改名后重新计算被视口裁掉的页签（部分露出也算），按页签顺序给出键；
 *   结果变了才调用 `onHiddenChange`，绑定时必调用一次，使用方的旧状态因此总会被清掉。
 * - 页签与存储按下标对应，`.admin-tab` 的数量与存储不一致（渲染还没跟上）时不计算，等下一次变化。
 * - 当前页签用 `data-active="true"` 标记，列表必须是真实的横向滚动容器。
 * @param list - 直接包含 `.admin-tab` 的横向滚动列表，顺序与存储一致。
 * @param tabs - 页签存储。
 * @param onHiddenChange - 没有完整显示的页签键变化时的回调。
 * @returns 句柄，见 {@link TabbarOverflow}。
 */
export function bindTabbarOverflow(
  list: HTMLUListElement,
  tabs: TabsStore,
  onHiddenChange: (keys: readonly string[]) => void
): TabbarOverflow {
  let reported: readonly string[] | null = null;
  let followed: Element | null = null;
  const observed = new Set<Element>();

  const elements = (): HTMLElement[] => Array.from(list.querySelectorAll<HTMLElement>(ITEMS));

  const synced = (): HTMLElement[] | null => {
    const items = elements();
    return items.length === tabs.value.tabs.length ? items : null;
  };

  const report = (): void => {
    const items = synced();
    if (items === null) return;
    const view = list.getBoundingClientRect();
    const hidden = tabs.value.tabs.flatMap((tab, index) =>
      isClipped(items[index].getBoundingClientRect(), view) ? [tab.key] : []
    );
    if (reported !== null && sameKeys(reported, hidden)) return;
    reported = hidden;
    onHiddenChange(hidden);
  };

  const scrollInto = (element: HTMLElement): void => {
    const delta = scrollDelta(element.getBoundingClientRect(), list.getBoundingClientRect());
    if (delta !== 0) list.scrollLeft += delta;
  };

  const follow = (force: boolean): void => {
    const active = list.querySelector<HTMLElement>(ACTIVE_ITEM);
    if (active === followed && !force) return;
    followed = active;
    if (active !== null) scrollInto(active);
  };

  const refresh = (force: boolean): void => {
    follow(force);
    report();
  };

  const resize = new ResizeObserver(entries => refresh(entries.some(entry => entry.target === list)));

  const track = (): void => {
    const items = new Set<Element>(elements());
    for (const element of observed) {
      if (items.has(element)) continue;
      resize.unobserve(element);
      observed.delete(element);
    }
    for (const element of items) {
      if (observed.has(element)) continue;
      resize.observe(element);
      observed.add(element);
    }
  };

  const mutations = new MutationObserver(() => {
    track();
    refresh(false);
  });

  mutations.observe(list, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['data-active']
  });
  resize.observe(list);
  list.addEventListener('scroll', report, { passive: true });
  track();
  refresh(false);

  return {
    reveal: key => {
      const items = synced();
      const index = tabs.value.tabs.findIndex(tab => tab.key === key);
      if (items === null || index === -1) return;
      scrollInto(items[index]);
      report();
    },
    dispose: () => {
      mutations.disconnect();
      resize.disconnect();
      observed.clear();
      list.removeEventListener('scroll', report);
    }
  };
}
