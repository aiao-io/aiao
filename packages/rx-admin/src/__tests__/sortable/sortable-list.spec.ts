// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindSortableList, type SortableListOptions, type SortableMove } from '../../sortable/sortable-list.js';

const PLACEHOLDER = 'data-reorder-placeholder';
const OFFSET = '--admin-reorder-offset';
const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

const transfer = (): DataTransfer => {
  const dataTransfer = new DataTransfer();
  vi.spyOn(dataTransfer, 'setDragImage').mockImplementation(() => undefined);
  return dataTransfer;
};

/** 四行纵向列表：每行高 30、间距 10，顶边依次为 0 / 40 / 80 / 120，行中心依次为 15 / 55 / 95 / 135。 */
function setup(options: Partial<SortableListOptions> = {}) {
  const list = document.createElement('ul');
  list.style.rowGap = '10px';
  document.body.append(list);
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 150));
  const items = [0, 1, 2, 3].map(index => {
    const item = document.createElement('li');
    item.className = 'row';
    list.append(item);
    vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 40, 200, 30));
    return item;
  });
  const state: { enabled: boolean; keys: string[]; groups: unknown[] } = {
    enabled: true,
    keys: ['a', 'b', 'c', 'd'],
    groups: []
  };
  const moves: SortableMove[] = [];
  const dispose = bindSortableList(list, {
    itemSelector: '.row',
    axis: 'y',
    enabled: () => state.enabled,
    keys: () => state.keys,
    groups: () => state.groups,
    onReorder: move => moves.push(move),
    ...options
  });
  cleanup.push(() => {
    dispose();
    list.remove();
  });
  const dataTransfer = transfer();
  const dispatch = (target: HTMLElement, type: string, clientY: number, carried: DataTransfer | null = dataTransfer) =>
    target.dispatchEvent(
      Object.assign(new MouseEvent(type, { clientY, bubbles: true, cancelable: true }), { dataTransfer: carried })
    );
  const offsets = () => items.map(item => item.style.getPropertyValue(OFFSET));
  return { list, items, moves, dataTransfer, dispose, dispatch, offsets, state };
}

describe('bindSortableList（纵向）', () => {
  it('占位留在原位，夹在起止之间的相邻行按「行高 + 间距」让位，放下时才提交', () => {
    const {
      list,
      items: [a, b, c, d],
      moves,
      dispatch,
      dataTransfer,
      offsets
    } = setup();
    dispatch(d, 'dragstart', 135);
    expect(dataTransfer.effectAllowed).toBe('move');
    expect(dataTransfer.getData('text/plain')).toBe('d');
    expect(dataTransfer.setDragImage).toHaveBeenCalledWith(d, expect.any(Number), expect.any(Number));
    // 拖起时还不显示占位：浏览器要先取走被拖行的图像
    expect(list.hasAttribute('data-reordering')).toBe(false);
    expect(dispatch(a, 'dragover', 5)).toBe(false);
    expect(dataTransfer.dropEffect).toBe('move');
    expect(list.getAttribute('data-reordering')).toBe('y');
    expect(d.hasAttribute(PLACEHOLDER)).toBe(true);
    expect([a, b, c].some(row => row.hasAttribute(PLACEHOLDER))).toBe(false);
    expect(offsets()).toEqual(['40px', '40px', '40px', '-120px']);
    expect(moves).toEqual([]);
    expect(dispatch(list, 'drop', 5)).toBe(false);
    expect(moves).toEqual([{ key: 'd', from: 3, to: 0 }]);
    expect(list.hasAttribute('data-reordering')).toBe(false);
    expect(d.hasAttribute(PLACEHOLDER)).toBe(false);
    expect(offsets()).toEqual(['', '', '', '']);
  });

  it('向后拖：中间的行向前让位，被拖行落到目标行的位置', () => {
    const {
      items: [a, , , d],
      list,
      moves,
      dispatch,
      offsets
    } = setup();
    dispatch(a, 'dragstart', 15);
    dispatch(d, 'dragover', 140);
    expect(offsets()).toEqual(['120px', '-40px', '-40px', '-40px']);
    dispatch(list, 'drop', 140);
    expect(moves).toEqual([{ key: 'a', from: 0, to: 3 }]);
  });

  it('拖回原位时让位全部归零，放下不提交', () => {
    const {
      items: [, b, c],
      list,
      moves,
      dispatch,
      offsets
    } = setup();
    dispatch(b, 'dragstart', 55);
    dispatch(c, 'dragover', 95);
    expect(offsets()).toEqual(['0px', '40px', '-40px', '0px']);
    dispatch(b, 'dragover', 55);
    expect(offsets()).toEqual(['0px', '0px', '0px', '0px']);
    dispatch(list, 'drop', 55);
    expect(moves).toEqual([]);
  });

  it('分组之间不能越界：分组外的行不参与让位', () => {
    const {
      items: [a, , , d],
      list,
      moves,
      dispatch,
      offsets,
      state
    } = setup();
    state.groups = ['pinned', 'free', 'free', 'free'];
    dispatch(d, 'dragstart', 135);
    dispatch(a, 'dragover', 5);
    expect(offsets()).toEqual(['0px', '40px', '40px', '-80px']);
    dispatch(list, 'drop', 5);
    expect(moves).toEqual([{ key: 'd', from: 3, to: 1 }]);
  });

  it('拖动期间列表滚动后，按当前坐标计算落点', () => {
    const {
      items: [a, , c],
      list,
      moves,
      dispatch
    } = setup();
    dispatch(a, 'dragstart', 15);
    list.scrollTop = 50;
    dispatch(c, 'dragover', 45);
    dispatch(list, 'drop', 45);
    expect(moves).toEqual([{ key: 'a', from: 0, to: 2 }]);
  });

  it('外部信号撤销时清掉预览，后续放下被忽略', () => {
    let cancel: () => void = () => undefined;
    const {
      items: [a, , , d],
      list,
      moves,
      dispatch,
      offsets
    } = setup({
      watch: next => {
        cancel = next;
        return () => undefined;
      }
    });
    dispatch(d, 'dragstart', 135);
    dispatch(a, 'dragover', 5);
    expect(d.hasAttribute(PLACEHOLDER)).toBe(true);
    cancel();
    expect(d.hasAttribute(PLACEHOLDER)).toBe(false);
    expect(list.hasAttribute('data-reordering')).toBe(false);
    expect(offsets()).toEqual(['', '', '', '']);
    expect(dispatch(a, 'drop', 5)).toBe(true);
    expect(moves).toEqual([]);
  });

  it('解绑时清掉预览并取消订阅外部信号', () => {
    const unwatch = vi.fn();
    const {
      items: [a, , , d],
      list,
      moves,
      dispatch,
      dispose,
      offsets
    } = setup({ watch: () => unwatch });
    dispatch(d, 'dragstart', 135);
    dispatch(a, 'dragover', 5);
    dispose();
    expect(unwatch).toHaveBeenCalledOnce();
    expect(list.hasAttribute('data-reordering')).toBe(false);
    expect(offsets()).toEqual(['', '', '', '']);
    expect(dispatch(a, 'drop', 5)).toBe(true);
    expect(moves).toEqual([]);
  });

  it('拖动被浏览器中止（dragend）时撤销预览，不提交', () => {
    const {
      items: [a, , , d],
      list,
      moves,
      dispatch,
      offsets
    } = setup();
    dispatch(d, 'dragstart', 135);
    dispatch(a, 'dragover', 5);
    dispatch(d, 'dragend', 5);
    expect(list.hasAttribute('data-reordering')).toBe(false);
    expect(offsets()).toEqual(['', '', '', '']);
    dispatch(list, 'drop', 5);
    expect(moves).toEqual([]);
  });

  it('不允许排序、没有拖拽数据、不在可拖项上、数据与行数对不上、已被处理的拖动都保留浏览器默认行为', () => {
    const {
      list,
      items: [a, b],
      dispatch,
      dataTransfer,
      moves,
      state
    } = setup();
    state.enabled = false;
    dispatch(a, 'dragstart', 15);
    state.enabled = true;
    dispatch(list, 'dragstart', 15);
    dispatch(a, 'dragstart', 15, null);
    state.keys = ['a', 'b'];
    dispatch(a, 'dragstart', 15);
    state.keys = ['a', 'b', 'c', 'd'];
    const handled = new MouseEvent('dragstart', { bubbles: true, cancelable: true });
    handled.preventDefault();
    Object.assign(handled, { dataTransfer });
    a.dispatchEvent(handled);
    expect(dataTransfer.setDragImage).not.toHaveBeenCalled();
    expect(dispatch(b, 'dragover', 55)).toBe(true);
    expect(dispatch(b, 'drop', 55)).toBe(true);
    expect(moves).toEqual([]);
  });

  it('只认列表的直接子元素：嵌套在行里的同类元素不能起拖', () => {
    const {
      items: [a],
      dispatch,
      dataTransfer
    } = setup();
    const nested = document.createElement('div');
    nested.className = 'row';
    a.append(nested);
    dispatch(nested, 'dragstart', 15);
    expect(dataTransfer.setDragImage).not.toHaveBeenCalled();
  });
});

describe('bindSortableList（拖放转移）', () => {
  /** 两行主列表 + 下方一个转移目标列表，都包在外层容器（zone）里。 */
  function setupSink(extra: { accept?: (key: string) => boolean; sinkSelector?: string } = {}) {
    const zone = document.createElement('div');
    document.body.append(zone);
    const list = document.createElement('ul');
    list.style.rowGap = '10px';
    zone.append(list);
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 70));
    const items = [0, 1].map(index => {
      const item = document.createElement('li');
      item.className = 'row';
      list.append(item);
      vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 40, 200, 30));
      return item;
    });
    const sink = document.createElement('ul');
    zone.append(sink);
    vi.spyOn(sink, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 120, 200, 70));
    const sinkItems = [120, 160].map(top => {
      const item = document.createElement('li');
      item.className = top === 120 ? 'row' : 'row sink-second';
      sink.append(item);
      vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 200, 30));
      return item;
    });
    const transfers: { key: string; index: number }[] = [];
    const moves: SortableMove[] = [];
    const dispose = bindSortableList(list, {
      itemSelector: '.row',
      axis: 'y',
      zone,
      enabled: () => true,
      keys: () => ['a', 'b'],
      onReorder: move => moves.push(move),
      sink: {
        list: () => sink,
        itemSelector: extra.sinkSelector,
        accept: extra.accept,
        onTransfer: (key, index) => transfers.push({ key, index })
      }
    });
    cleanup.push(() => {
      dispose();
      zone.remove();
    });
    const dataTransfer = transfer();
    const dispatch = (target: HTMLElement, type: string, clientY: number) =>
      target.dispatchEvent(
        Object.assign(new MouseEvent(type, { clientY, clientX: 0, bubbles: true, cancelable: true }), { dataTransfer })
      );
    return { zone, list, items, sink, sinkItems, transfers, moves, dispatch, dispose };
  }

  it('拖到目标列表上：排序预览收起、目标整体高亮，放下提交转移下标', () => {
    const { zone, list, items, sink, transfers, moves, dispatch } = setupSink();
    dispatch(items[0], 'dragstart', 15);
    // 目标两行中心 135 / 175：指针 176 已越过两行中心
    expect(dispatch(zone, 'dragover', 176)).toBe(false);
    expect(sink.hasAttribute('data-reorder-sink')).toBe(true);
    expect(list.hasAttribute('data-reordering')).toBe(false);
    expect(items[0].hasAttribute('data-reorder-placeholder')).toBe(true);
    expect(items.map(item => item.style.getPropertyValue('--admin-reorder-offset'))).toEqual(['', '']);
    dispatch(zone, 'drop', 176);
    expect(transfers).toEqual([{ key: 'a', index: 2 }]);
    expect(moves).toEqual([]);
    expect(sink.hasAttribute('data-reorder-sink')).toBe(false);
    expect(items[0].hasAttribute('data-reorder-placeholder')).toBe(false);
  });

  it('目标行中心决定落点下标：指针只越过第一行中心时落在第 1 位', () => {
    const { zone, items, transfers, dispatch } = setupSink();
    dispatch(items[0], 'dragstart', 15);
    dispatch(zone, 'dragover', 136);
    dispatch(zone, 'drop', 136);
    expect(transfers).toEqual([{ key: 'a', index: 1 }]);
  });

  it('目标行选择器排除空态占位行', () => {
    const { zone, items, sink, transfers, dispatch } = setupSink({ sinkSelector: '.row:not(.sink-second)' });
    dispatch(items[0], 'dragstart', 15);
    expect(dispatch(zone, 'dragover', 176)).toBe(false);
    expect(sink.hasAttribute('data-reorder-sink')).toBe(true);
    dispatch(zone, 'drop', 176);
    expect(transfers).toEqual([{ key: 'a', index: 1 }]);
  });

  it('accept 拒绝时不进转移模式：目标不高亮，放下仍按排序落到主列表末尾', () => {
    const { zone, list, items, sink, transfers, moves, dispatch } = setupSink({ accept: key => key !== 'a' });
    dispatch(items[0], 'dragstart', 15);
    expect(dispatch(zone, 'dragover', 136)).toBe(false);
    expect(sink.hasAttribute('data-reorder-sink')).toBe(false);
    expect(list.getAttribute('data-reordering')).toBe('y');
    dispatch(zone, 'drop', 136);
    expect(transfers).toEqual([]);
    expect(moves).toEqual([{ key: 'a', from: 0, to: 1 }]);
  });

  it('拖出目标列表恢复排序预览，拖回再进；撤销时清掉目标高亮', () => {
    const { zone, list, items, sink, moves, transfers, dispatch } = setupSink();
    dispatch(items[0], 'dragstart', 15);
    dispatch(zone, 'dragover', 136);
    expect(sink.hasAttribute('data-reorder-sink')).toBe(true);
    dispatch(zone, 'dragover', 100);
    expect(sink.hasAttribute('data-reorder-sink')).toBe(false);
    expect(list.getAttribute('data-reordering')).toBe('y');
    dispatch(zone, 'dragover', 176);
    expect(sink.hasAttribute('data-reorder-sink')).toBe(true);
    dispatch(items[0], 'dragend', 176);
    expect(sink.hasAttribute('data-reorder-sink')).toBe(false);
    expect(list.hasAttribute('data-reordering')).toBe(false);
    expect(transfers).toEqual([]);
    expect(moves).toEqual([]);
  });

  it('目标列表不存在时等同没有转移目标，放下仍按排序处理', () => {
    const zone = document.createElement('div');
    document.body.append(zone);
    const list = document.createElement('ul');
    list.style.rowGap = '10px';
    zone.append(list);
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 70));
    const items = [0, 1].map(index => {
      const item = document.createElement('li');
      item.className = 'row';
      list.append(item);
      vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 40, 200, 30));
      return item;
    });
    const moves: SortableMove[] = [];
    const dispose = bindSortableList(list, {
      itemSelector: '.row',
      axis: 'y',
      zone,
      enabled: () => true,
      keys: () => ['a', 'b'],
      onReorder: move => moves.push(move),
      sink: { list: () => null, onTransfer: () => undefined }
    });
    cleanup.push(() => {
      dispose();
      zone.remove();
    });
    const dataTransfer = transfer();
    const dispatch = (target: HTMLElement, type: string, clientY: number) =>
      target.dispatchEvent(
        Object.assign(new MouseEvent(type, { clientY, clientX: 0, bubbles: true, cancelable: true }), { dataTransfer })
      );
    dispatch(items[0], 'dragstart', 15);
    dispatch(zone, 'dragover', 100);
    dispatch(zone, 'drop', 100);
    expect(moves).toEqual([{ key: 'a', from: 0, to: 1 }]);
  });
});

describe('bindSortableList（放下区域）', () => {
  /** 列表外再包一层容器（说明文字、别的列表都在里面）：放下区域放宽到容器。 */
  function setupZone() {
    const zone = document.createElement('div');
    document.body.append(zone);
    const list = document.createElement('ul');
    list.style.rowGap = '10px';
    zone.append(list);
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 200, 110));
    const items = [0, 1, 2].map(index => {
      const item = document.createElement('li');
      item.className = 'row';
      list.append(item);
      vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100 + index * 40, 200, 30));
      return item;
    });
    const moves: SortableMove[] = [];
    const dispose = bindSortableList(list, {
      itemSelector: '.row',
      axis: 'y',
      zone,
      enabled: () => true,
      keys: () => ['a', 'b', 'c'],
      onReorder: move => moves.push(move)
    });
    cleanup.push(() => {
      dispose();
      zone.remove();
    });
    const dataTransfer = transfer();
    const dispatch = (target: HTMLElement, type: string, clientY: number) =>
      target.dispatchEvent(
        Object.assign(new MouseEvent(type, { clientY, bubbles: true, cancelable: true }), { dataTransfer })
      );
    return { zone, list, items, moves, dispatch, dispose };
  }

  it('指针越出列表（拖到最下、最上）时在外层容器里放手也提交，落点按指针相对列表的位置夹取', () => {
    const {
      zone,
      items: [a, , c],
      moves,
      dispatch
    } = setupZone();
    dispatch(a, 'dragstart', 115);
    // 列表下方 80px 处（容器里的别的内容上）
    expect(dispatch(zone, 'dragover', 290)).toBe(false);
    dispatch(zone, 'drop', 290);
    expect(moves).toEqual([{ key: 'a', from: 0, to: 2 }]);
    dispatch(c, 'dragstart', 195);
    // 列表上方 60px 处
    dispatch(zone, 'dragover', 40);
    dispatch(zone, 'drop', 40);
    expect(moves.at(-1)).toEqual({ key: 'c', from: 2, to: 0 });
  });

  it('解绑后容器里的拖放事件不再被接管', () => {
    const {
      zone,
      items: [a],
      moves,
      dispatch,
      dispose
    } = setupZone();
    dispatch(a, 'dragstart', 115);
    dispose();
    expect(dispatch(zone, 'dragover', 290)).toBe(true);
    expect(dispatch(zone, 'drop', 290)).toBe(true);
    expect(moves).toEqual([]);
  });
});

describe('bindSortableList（横向）', () => {
  it('排列方向写在 data-reordering 上，让位沿横轴', () => {
    const list = document.createElement('ul');
    list.style.columnGap = '10px';
    document.body.append(list);
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 30));
    const items = [0, 1, 2].map(index => {
      const item = document.createElement('li');
      item.className = 'tab';
      list.append(item);
      vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(index * 110, 0, 100, 30));
      return item;
    });
    const moves: SortableMove[] = [];
    const dispose = bindSortableList(list, {
      itemSelector: '.tab',
      axis: 'x',
      enabled: () => true,
      keys: () => ['a', 'b', 'c'],
      onReorder: move => moves.push(move)
    });
    cleanup.push(() => {
      dispose();
      list.remove();
    });
    const dataTransfer = transfer();
    const dispatch = (target: HTMLElement, type: string, clientX: number) =>
      target.dispatchEvent(
        Object.assign(new MouseEvent(type, { clientX, bubbles: true, cancelable: true }), { dataTransfer })
      );
    dispatch(items[0], 'dragstart', 50);
    dispatch(items[2], 'dragover', 280);
    expect(list.getAttribute('data-reordering')).toBe('x');
    expect(items.map(item => item.style.getPropertyValue(OFFSET))).toEqual(['220px', '-110px', '-110px']);
    dispatch(list, 'drop', 280);
    expect(moves).toEqual([{ key: 'a', from: 0, to: 2 }]);
  });
});
