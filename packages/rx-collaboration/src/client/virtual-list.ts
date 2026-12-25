/**
 * 固定行高的虚拟列表（原生 DOM）：只渲染滚动视口里与上下各 {@link VirtualListOptions.overscan} 行，其余行不在文档里，条数很多时也不卡。
 * 「我的修改」页的修改清单（`my-changes-list.ts`）用它，将来别的长清单也能用。
 *
 * @remarks
 * 列表元素（{@link VirtualList.element}）自己撑出全部行的总高度，行用绝对定位摆在各自的位置上，所以滚动条、`scrollHeight` 与键盘滚动都是真实的。
 * 滚动视口取列表最近的、真的在滚动的祖先（宽屏时是左栏的列表区，窄屏时是外层页面），也可以用 `scroller` 指定。窗口只在行的下标范围变了时才改 DOM，
 * 已在文档里的行原地不动，不会因为滚动丢掉焦点；有焦点或选中的行经 `pinned` 一直留在文档里，即使滚出窗口，Tab 序列也不会断。
 * 没有排版的环境（单测）取不到视口高度，按 {@link VirtualListOptions.fallbackViewport} 算。
 */

/** {@link mountVirtualList} 的选项。 */
export interface VirtualListOptions {
  /** 总行数 */
  readonly count: number;
  /** 每行的固定高度（px） */
  readonly rowHeight: number;
  /** 取第 `index` 行的元素；每行只在进入窗口时创建一次。位置与高度由列表写，调用方只管内容与无障碍属性 */
  readonly render: (index: number) => HTMLElement;
  /** 视口外上下各多渲染几行，默认 {@link defaultOverscan} */
  readonly overscan?: number;
  /** 始终留在文档里的行（有焦点或选中的行）；每次窗口变化时读取 */
  readonly pinned?: () => readonly number[];
  /**
   * 滚动视口的候选：它真的在滚动（内容比它高）时就用它；否则（没有高度上限、或根本没有滚动）取离列表最近的、真的在滚动的祖先，都没有就是整个页面。
   * 不给时直接找祖先。
   */
  readonly scroller?: () => HTMLElement | null;
  /** 取不到视口高度（没有排版）时按多少像素算，默认 960 */
  readonly fallbackViewport?: number;
}

/** 一个虚拟列表。 */
export interface VirtualList {
  /** 列表元素：高度是全部行的总高度，行是它的绝对定位子元素；调用方把它放进页面并写角色等属性 */
  readonly element: HTMLElement;
  /** 已经放进文档之后调用：量列表在滚动内容里的位置、监听滚动与尺寸变化，并渲染当前的窗口 */
  connect(): void;
  /** 按当前的滚动位置重算窗口；行数、位置没变时不改 DOM */
  update(): void;
  /** 把第 `index` 行滚进视口（已经完整可见时不动），并渲染对应的窗口 */
  reveal(index: number): void;
  /** 当前窗口的下标范围（含）；没有行时 `first` 为 0、`last` 为 -1 */
  range(): { readonly first: number; readonly last: number };
  /** 已经渲染出来的行 */
  rendered(): ReadonlyMap<number, HTMLElement>;
  /** 取消监听并清空窗口 */
  dispose(): void;
}

/** 视口外上下各多渲染的行数的默认值。 */
export const defaultOverscan = 6;

const defaults = { overscan: defaultOverscan, fallbackViewport: 960 } as const;

/** 内容比自己高：真的在竖向滚动（没有高度上限的 `overflow-y-auto` 容器永远不会）。 */
const scrolls = (node: HTMLElement): boolean => node.scrollHeight > node.clientHeight + 1;

/** 最近的、真的在滚动的祖先：竖向可滚动且内容比自己高；没有时为 null（整个页面在滚）。 */
function scrollParent(from: HTMLElement): HTMLElement | null {
  const view = from.ownerDocument.defaultView;
  for (let node = from.parentElement; node; node = node.parentElement) {
    const overflow = view?.getComputedStyle(node).overflowY ?? '';
    if (/(auto|scroll|overlay)/.test(overflow) && scrolls(node)) return node;
  }
  return null;
}

/**
 * 创建一个虚拟列表。
 *
 * @param options - 行数、行高与行的渲染
 * @returns 列表；放进文档之后调用 {@link VirtualList.connect}
 */
export function mountVirtualList(options: VirtualListOptions): VirtualList {
  const { count, rowHeight, render } = options;
  const overscan = options.overscan ?? defaults.overscan;
  const fallback = options.fallbackViewport ?? defaults.fallbackViewport;
  const list = document.createElement('div');
  list.style.position = 'relative';
  list.style.height = `${count * rowHeight}px`;
  const rows = new Map<number, HTMLElement>();
  let connected = false;
  let scroller: HTMLElement | null = null;
  let observer: ResizeObserver | undefined;
  let first = 0;
  let last = -1;

  /** 视口在滚动内容里的范围（px，相对列表顶边）：`top` 是视口顶边到列表顶边的距离，可以为负。 */
  const viewport = (): { top: number; height: number } => {
    const view = list.ownerDocument.defaultView;
    if (!scroller) {
      const top = list.getBoundingClientRect().top;
      return { top: -top, height: view?.innerHeight || fallback };
    }
    const offset = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    return { top: -offset, height: scroller.clientHeight || fallback };
  };

  const wanted = (): number[] => {
    if (!count) return [];
    const { top, height } = viewport();
    first = Math.min(count - 1, Math.max(0, Math.floor(top / rowHeight) - overscan));
    last = Math.max(first, Math.min(count - 1, Math.ceil((top + height) / rowHeight) + overscan));
    const indexes = new Set<number>();
    for (let index = first; index <= last; index++) indexes.add(index);
    for (const index of options.pinned?.() ?? []) if (index >= 0 && index < count) indexes.add(index);
    return [...indexes].sort((a, b) => a - b);
  };

  const place = (node: HTMLElement, index: number) => {
    node.style.position = 'absolute';
    node.style.insetInline = '0';
    node.style.top = `${index * rowHeight}px`;
    node.style.height = `${rowHeight}px`;
  };

  const update = () => {
    const indexes = wanted();
    const keep = new Set(indexes);
    for (const [index, node] of rows) {
      if (keep.has(index)) continue;
      node.remove();
      rows.delete(index);
    }
    for (const index of indexes) {
      if (rows.has(index)) continue;
      const node = render(index);
      place(node, index);
      // 插在下标比它大的第一个已渲染行之前：已在文档里的行不重排，焦点不会因为滚动而丢
      const next = indexes.find(other => other > index && rows.has(other));
      list.insertBefore(node, next === undefined ? null : rows.get(next)!);
      rows.set(index, node);
    }
  };

  const scrollTo = (top: number) => {
    if (scroller) scroller.scrollTop = top;
    else list.ownerDocument.defaultView?.scrollTo({ top });
  };

  return {
    element: list,
    connect() {
      connected = true;
      const candidate = options.scroller?.() ?? null;
      scroller = candidate && scrolls(candidate) ? candidate : scrollParent(list);
      const target: EventTarget | null = scroller ?? list.ownerDocument.defaultView;
      target?.addEventListener('scroll', update, { passive: true });
      const view = list.ownerDocument.defaultView;
      if (!scroller) view?.addEventListener('resize', update);
      if (scroller && view?.ResizeObserver) {
        observer = new view.ResizeObserver(update);
        observer.observe(scroller);
      }
      update();
    },
    update,
    reveal(index) {
      if (!connected || index < 0 || index >= count) return;
      const { top, height } = viewport();
      const rowTop = index * rowHeight;
      const rowBottom = rowTop + rowHeight;
      if (rowTop < top) {
        const current = scroller ? scroller.scrollTop : (list.ownerDocument.defaultView?.scrollY ?? 0);
        scrollTo(Math.max(0, current - (top - rowTop)));
      } else if (rowBottom > top + height) {
        const current = scroller ? scroller.scrollTop : (list.ownerDocument.defaultView?.scrollY ?? 0);
        scrollTo(current + (rowBottom - (top + height)));
      }
      update();
    },
    range: () => ({ first, last }),
    rendered: () => rows,
    dispose() {
      connected = false;
      const target: EventTarget | null = scroller ?? list.ownerDocument.defaultView;
      target?.removeEventListener('scroll', update);
      list.ownerDocument.defaultView?.removeEventListener('resize', update);
      observer?.disconnect();
      observer = undefined;
      for (const node of rows.values()) node.remove();
      rows.clear();
    }
  };
}
