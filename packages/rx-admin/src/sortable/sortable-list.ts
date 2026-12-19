const REORDERING = 'data-reordering';
const PLACEHOLDER = 'data-reorder-placeholder';
const OFFSET = '--admin-reorder-offset';

/** 排列方向：`x` 横向（页签栏）、`y` 纵向（偏好里的部件列表）。 */
export type SortableAxis = 'x' | 'y';

/** 一次放下的结果：下标都基于拖动开始时的快照。 */
export interface SortableMove {
  /** 被拖项的键。 */
  readonly key: string;
  /** 起始下标。 */
  readonly from: number;
  /** 目标下标。 */
  readonly to: number;
}

/** {@link bindSortableList} 的「拖过去」目标：另一个列表，被拖项拖到它上面放下时不是排序而是转移（如部件拖进「已隐藏」列表）。 */
export interface SortableListSink {
  /**
   * 目标列表元素，每次拖动时读取（目标列表可能随渲染重建）。
   * @returns 目标列表；不存在时不接收转移。
   */
  readonly list: () => HTMLElement | null;
  /**
   * 目标列表里参与排位的行选择器，单个复合选择器，匹配列表的直接子元素；缺省与 {@link SortableListOptions.itemSelector} 相同。
   * 空态占位行这类不参与排位的行要排除。
   */
  readonly itemSelector?: string;
  /** 被拖项是否允许移进目标列表，开始拖动时对键判断一次；拒绝时目标列表不高亮、放下仍按排序处理。 */
  readonly accept?: (key: string) => boolean;
  /** 转移的提交：`key` 为被拖项，`index` 为落入目标列表后的下标（在目标行的相对位置）。 */
  readonly onTransfer: (key: string, index: number) => void;
}

/** {@link bindSortableList} 的选项。 */
export interface SortableListOptions {
  /** 可拖项的选择器，单个复合选择器，匹配列表的直接子元素。 */
  readonly itemSelector: string;
  /** 排列方向。 */
  readonly axis: SortableAxis;
  /**
   * 接收放下的区域，必须包含列表；缺省就是列表自己。纵向列表把指针拖到最上或最下时常常越出列表，
   * 区域放宽后在边缘外放手也照常提交；落点仍按指针相对列表的位置计算（越过第一行之上落到最前，越过最后一行之下落到最后）。
   *
   * 列表在可滚动的容器里时，区域必须盖住浏览器拖动自动滚动能带到指针下的一切：指针停在容器边缘附近，
   * 容器自动滚动，内容（列表连同它的外层）从静止的指针下移走，指针随之落到区域之外，放下不再派发给区域，拖动被浏览器取消。
   * 只有滚动容器自己不随之移动，所以这种列表的区域取滚动容器（偏好抽屉的部件列表取 `.admin-drawer-body`）。
   */
  readonly zone?: HTMLElement;
  /**
   * 另一个列表作为「拖过去」的目标：被拖项拖到它上面放下时不再排序，而是经 {@link SortableListSink.onTransfer} 转移过去
   * （如偏好里把部件拖进「已隐藏」列表隐藏）。转移进行时目标列表带 `data-reorder-sink`（高亮样式在 `admin.css`）。
   */
  readonly sink?: SortableListSink;
  /** 当前是否允许拖动排序，每次开始拖动时读取。 */
  readonly enabled: () => boolean;
  /** 此刻每一项的键，顺序与 DOM 一致；开始拖动时取快照，数量必须与可拖项一致，否则不开始拖动。 */
  readonly keys: () => readonly string[];
  /** 每一项所在的分组，顺序与 DOM 一致：只能在同组内移动，如固定页签与普通页签。缺省全部同组。 */
  readonly groups?: () => readonly unknown[];
  /** 放下后提交；起止下标相同不调用。 */
  readonly onReorder: (move: SortableMove) => void;
  /**
   * 订阅「拖动应当终止」的外部信号（数据变了、偏好关闭了排序）：调用传入的 `cancel` 撤销预览并忽略后续放下。
   * @returns 取消订阅的函数。
   */
  readonly watch?: (cancel: () => void) => () => void;
}

interface AxisReader {
  readonly start: (box: DOMRect) => number;
  readonly size: (box: DOMRect) => number;
  readonly pointer: (event: DragEvent) => number;
  readonly scroll: (list: HTMLElement) => number;
  readonly gap: (style: CSSStyleDeclaration) => string;
  readonly direction: (style: CSSStyleDeclaration) => 1 | -1;
}

const AXES: Record<SortableAxis, AxisReader> = {
  x: {
    start: box => box.left,
    size: box => box.width,
    pointer: event => event.clientX,
    scroll: list => list.scrollLeft,
    gap: style => style.columnGap,
    direction: style => (style.direction === 'rtl' ? -1 : 1)
  },
  y: {
    start: box => box.top,
    size: box => box.height,
    pointer: event => event.clientY,
    scroll: list => list.scrollTop,
    gap: style => style.rowGap,
    direction: () => 1
  }
};

interface Slot {
  readonly element: HTMLElement;
  readonly size: number;
  readonly center: number;
  readonly group: unknown;
}

interface DragSession {
  readonly keys: readonly string[];
  readonly slots: readonly Slot[];
  readonly from: number;
  readonly direction: number;
  readonly gap: number;
  /** 被拖项是否允许进入转移目标，开始拖动时判定一次。 */
  readonly sinkAccepted: boolean;
  /** 转移目标里计算落点的方向，开始拖动时从目标列表的样式取一次。 */
  readonly sinkDirection: number;
  to: number | null;
  /** 当前悬停在转移目标里的落点下标；不在目标上时为 `null`。 */
  transfer: number | null;
}

function destination(drag: DragSession, pointer: number): number {
  const { slots, from, direction } = drag;
  const { group } = slots[from];
  let to = from;
  for (const [index, slot] of slots.entries()) {
    if (slot.group !== group) continue;
    const distance = (pointer - slot.center) * direction;
    if (index < from && distance <= 0) return index;
    if (index > from && distance >= 0) to = index;
  }
  return to;
}

function offset(drag: DragSession, index: number, to: number): number {
  const { from, slots, direction, gap } = drag;
  if (from === to || index < Math.min(from, to) || index > Math.max(from, to)) return 0;
  const step = Math.sign(to - from) * direction;
  const source = slots[from];
  if (index !== from) return -step * (source.size + gap);
  const target = slots[to];
  return target.center - source.center + (step * (target.size - source.size)) / 2;
}

/**
 * 给列表绑定拖放排序：页签栏与偏好里的部件列表共用，两处的拖动效果因此一致。
 *
 * @remarks
 * 预览只移动 DOM：被拖项在原位留下虚线占位（列表带 `data-reordering`、被拖项带 `data-reorder-placeholder`，样式在 `admin.css`），
 * 夹在起止之间的相邻项按 `--admin-reorder-offset` 滑动让位；放下时才经 {@link SortableListOptions.onReorder} 提交到存储。
 * 列表元素的 `gap` 必须是真实的 CSS 间距（不能用外边距），相邻项让位的距离才算得准。
 * @param list - 直接包含可拖项的列表元素，顺序与数据一致。
 * @param options - 方向、数据快照与提交。
 * @returns 解绑侦听器并清理预览的函数。
 */
export function bindSortableList(list: HTMLElement, options: SortableListOptions): () => void {
  const axis = AXES[options.axis];
  const zone = options.zone ?? list;
  let drag: DragSession | null = null;
  const origin = (): number => axis.start(list.getBoundingClientRect()) - axis.scroll(list);

  const cancel = (): void => {
    if (drag === null) return;
    list.removeAttribute(REORDERING);
    drag.slots[drag.from].element.removeAttribute(PLACEHOLDER);
    for (const { element } of drag.slots) element.style.removeProperty(OFFSET);
    options.sink?.list()?.removeAttribute('data-reorder-sink');
    drag = null;
  };

  const sinkSlots = (sink: SortableListSink): readonly Slot[] => {
    const target = sink.list();
    return target === null ?
        []
      : Array.from(target.querySelectorAll<HTMLElement>(`:scope > ${sink.itemSelector ?? options.itemSelector}`)).map(
          element => {
            const box = element.getBoundingClientRect();
            return { element, size: axis.size(box), center: axis.start(box) + axis.size(box) / 2, group: null };
          }
        );
  };

  /** 指针当前在目标列表内的落点下标：越过多少个目标行的中心就落在第几位。 */
  const transferIndex = (sink: SortableListSink, dragState: DragSession, pointer: number): number => {
    const direction = dragState.sinkDirection;
    let index = 0;
    for (const slot of sinkSlots(sink)) {
      if ((pointer - slot.center) * direction <= 0) break;
      index += 1;
    }
    return index;
  };

  const overSink = (sink: SortableListSink, event: DragEvent): boolean => {
    const target = sink.list();
    if (target === null) return false;
    const rect = target.getBoundingClientRect();
    return (
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom
    );
  };

  const start = (event: DragEvent): void => {
    const { target, dataTransfer } = event;
    if (!options.enabled() || dataTransfer === null || event.defaultPrevented) return;
    const source = target instanceof Element ? target.closest<HTMLElement>(options.itemSelector) : null;
    if (source?.parentElement !== list) return;
    cancel();
    const elements = Array.from(list.querySelectorAll<HTMLElement>(`:scope > ${options.itemSelector}`));
    const keys = options.keys();
    // 渲染还没跟上数据时下标会错位，宁可不拖
    if (elements.length !== keys.length) return;
    const from = elements.indexOf(source);
    const groups = options.groups?.() ?? [];
    const boxes = elements.map(element => element.getBoundingClientRect());
    const startOrigin = origin();
    const style = getComputedStyle(list);
    const sinkList = options.sink?.list() ?? null;
    drag = {
      keys,
      slots: boxes.map((box, index) => ({
        element: elements[index],
        size: axis.size(box),
        center: axis.start(box) + axis.size(box) / 2 - startOrigin,
        group: groups[index]
      })),
      from,
      direction: axis.direction(style),
      gap: Number.parseFloat(axis.gap(style)) || 0,
      sinkAccepted: options.sink ? !options.sink.accept || options.sink.accept(keys[from]) : false,
      sinkDirection: sinkList ? axis.direction(getComputedStyle(sinkList)) : 1,
      to: null,
      transfer: null
    };
    dataTransfer.effectAllowed = 'move';
    dataTransfer.setData('text/plain', keys[from]);
    dataTransfer.setDragImage(source, event.clientX - boxes[from].left, event.clientY - boxes[from].top);
  };

  const over = (event: DragEvent): void => {
    if (drag === null) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const sink = options.sink;
    if (sink && drag.sinkAccepted && overSink(sink, event)) {
      const transfer = transferIndex(sink, drag, axis.pointer(event));
      if (drag.transfer !== transfer) {
        // 转入目标列表：收起排序预览（被拖行的占位保留），目标列表整体高亮
        list.removeAttribute(REORDERING);
        for (const { element } of drag.slots) element.style.removeProperty(OFFSET);
        drag.slots[drag.from].element.setAttribute(PLACEHOLDER, '');
        sink.list()?.setAttribute('data-reorder-sink', '');
        drag.transfer = transfer;
      }
      return;
    }
    if (drag.transfer !== null) {
      // 刚离开转移目标：落点重置，回到列表上时重新铺排序预览
      drag.transfer = null;
      drag.to = null;
      sink?.list()?.removeAttribute('data-reorder-sink');
    }
    const to = destination(drag, axis.pointer(event) - origin());
    if (drag.to === to) return;
    // 等浏览器取完被拖项的图像，再显示占位。
    list.setAttribute(REORDERING, options.axis);
    drag.slots[drag.from].element.setAttribute(PLACEHOLDER, '');
    drag.to = to;
    for (const [index, { element }] of drag.slots.entries()) {
      element.style.setProperty(OFFSET, `${offset(drag, index, to)}px`);
    }
  };

  const drop = (event: DragEvent): void => {
    if (drag === null) return;
    event.preventDefault();
    const { keys, from, transfer } = drag;
    if (transfer !== null && options.sink) {
      cancel();
      options.sink.onTransfer(keys[from], transfer);
      return;
    }
    const to = destination(drag, axis.pointer(event) - origin());
    cancel();
    if (to !== from) options.onReorder({ key: keys[from], from, to });
  };

  list.addEventListener('dragstart', start);
  list.addEventListener('dragend', cancel);
  zone.addEventListener('dragenter', over);
  zone.addEventListener('dragover', over);
  zone.addEventListener('drop', drop);
  const unwatch = options.watch?.(cancel);

  return () => {
    unwatch?.();
    list.removeEventListener('dragstart', start);
    list.removeEventListener('dragend', cancel);
    zone.removeEventListener('dragenter', over);
    zone.removeEventListener('dragover', over);
    zone.removeEventListener('drop', drop);
    cancel();
  };
}
