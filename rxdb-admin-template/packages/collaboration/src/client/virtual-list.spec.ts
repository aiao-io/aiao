import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountVirtualList, type VirtualListOptions } from './virtual-list.js';

let window: Window;
beforeEach(() => {
  window = new Window({ url: 'https://app.test/' });
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('window', window);
});
afterEach(() => vi.unstubAllGlobals());

/** 滚动容器：视口 320px，列表上方有 40px 的表头；happy-dom 没有排版，几何量全部手写。 */
function scene(options: Partial<VirtualListOptions> & { count?: number; viewport?: number; header?: number } = {}) {
  const { viewport = 320, header = 40, count = 1000 } = options;
  const scroller = document.createElement('div') as unknown as HTMLElement;
  scroller.style.overflowY = 'auto';
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: viewport });
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: header + count * 32 });
  scroller.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
  const render = vi.fn((index: number) => {
    const node = document.createElement('div') as unknown as HTMLElement;
    node.dataset['index'] = String(index);
    return node;
  });
  const list = mountVirtualList({ count, rowHeight: 32, overscan: 2, render, scroller: () => scroller, ...options });
  list.element.getBoundingClientRect = () => ({ top: 100 + header - scroller.scrollTop }) as DOMRect;
  const head = document.createElement('div') as unknown as HTMLElement;
  scroller.append(head, list.element);
  document.body.append(scroller);
  const scrollTo = (top: number) => {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new window.Event('scroll') as unknown as Event);
  };
  const indexes = () => [...list.element.children].map(node => Number((node as HTMLElement).dataset['index']));
  return { scroller, list, render, scrollTo, indexes };
}

describe('虚拟列表', () => {
  it('只渲染视口与上下各 overscan 行：列表撑出全部行的总高度，行绝对定位在各自的位置上', () => {
    const { list, indexes } = scene();
    list.connect();
    expect(list.element.style.height).toBe('32000px');
    // 视口顶边在列表顶边之上 40px（表头）：第 0 行起，到 ceil((−40 + 320) / 32) + 2 = 11
    expect(list.range()).toEqual({ first: 0, last: 11 });
    expect(indexes()).toEqual(Array.from({ length: 12 }, (_, index) => index));
    const third = list.rendered().get(3)!;
    expect(third.style.position).toBe('absolute');
    expect(third.style.top).toBe('96px');
    expect(third.style.height).toBe('32px');
  });

  it('滚动后窗口跟着走：离开窗口的行移出文档，进入的行才创建；窗口内已有的行是同一个节点（焦点不丢）', () => {
    const { list, render, scrollTo, indexes } = scene();
    list.connect();
    scrollTo(3200);
    // 视口顶边在列表内 3160px：floor(3160 / 32) − 2 = 96，到 ceil(3480 / 32) + 2 = 111
    expect(list.range()).toEqual({ first: 96, last: 111 });
    expect(indexes()).toEqual(Array.from({ length: 16 }, (_, index) => 96 + index));
    expect(render).toHaveBeenCalledTimes(12 + 16);
    const kept = list.rendered().get(100)!;
    scrollTo(3300);
    expect(list.rendered().get(100)).toBe(kept);
    expect(list.element.contains(kept)).toBe(true);
    // 窗口里已有的行不重新创建
    expect(render.mock.calls.filter(([index]) => index === 100)).toHaveLength(1);
  });

  it('新创建的行插在文档里正确的位置：向上滚时先出现的行排在已有行之前', () => {
    const { list, scrollTo, indexes } = scene();
    list.connect();
    scrollTo(3200);
    scrollTo(3000);
    expect(indexes()).toEqual([...indexes()].sort((a, b) => a - b));
    expect(list.range().first).toBeLessThan(96);
  });

  it('pinned 的行滚出窗口也留在文档里：有焦点或选中的行不会因为滚动消失', () => {
    const { list, scrollTo } = scene({ pinned: () => [5] });
    list.connect();
    const pinned = list.rendered().get(5)!;
    scrollTo(6400);
    expect(list.rendered().get(5)).toBe(pinned);
    expect(list.range().first).toBeGreaterThan(5);
    expect(list.element.contains(pinned)).toBe(true);
  });

  it('reveal：行在视口之下时滚到它刚好完整可见，在视口之上时滚回到它在最上；已经完整可见时不动', () => {
    const { list, scroller } = scene();
    list.connect();
    list.reveal(5);
    expect(scroller.scrollTop).toBe(0);
    list.reveal(500);
    // 行底边 16032，视口底边 = 滚动位置 − 40 + 320：滚到行底边与视口底边相齐
    expect(scroller.scrollTop).toBe(15752);
    expect(list.rendered().has(500)).toBe(true);
    list.reveal(0);
    expect(scroller.scrollTop).toBe(40);
    expect(list.rendered().has(0)).toBe(true);
    list.reveal(-1);
    list.reveal(1000);
    expect(scroller.scrollTop).toBe(40);
  });

  it('取不到视口高度（没有排版）时按 fallbackViewport 算', () => {
    const { list, indexes } = scene({ viewport: 0, fallbackViewport: 320 });
    list.connect();
    expect(indexes()).toHaveLength(12);
  });

  it('没有行：高度为 0、窗口为空', () => {
    const { list, indexes } = scene({ count: 0 });
    list.connect();
    expect(list.element.style.height).toBe('0px');
    expect(list.range()).toEqual({ first: 0, last: -1 });
    expect(indexes()).toEqual([]);
  });

  it('行数少于窗口时全部渲染，pinned 与窗口重叠的行不重复', () => {
    const { list, render, indexes } = scene({ count: 5, pinned: () => [1, 4, 9, -2] });
    list.connect();
    expect(indexes()).toEqual([0, 1, 2, 3, 4]);
    expect(render).toHaveBeenCalledTimes(5);
  });

  it('不指定 scroller 时取最近的、真的在滚动的祖先：没有高度上限的 overflow 容器不算', () => {
    const { scroller } = scene();
    const outer = document.createElement('div') as unknown as HTMLElement;
    outer.style.overflowY = 'auto';
    Object.defineProperty(outer, 'clientHeight', { configurable: true, value: 500 });
    Object.defineProperty(outer, 'scrollHeight', { configurable: true, value: 500 });
    const list = mountVirtualList({
      count: 100,
      rowHeight: 32,
      render: index => {
        const node = document.createElement('div') as unknown as HTMLElement;
        node.dataset['index'] = String(index);
        return node;
      }
    });
    const real = document.createElement('div') as unknown as HTMLElement;
    real.style.overflowY = 'scroll';
    Object.defineProperty(real, 'clientHeight', { configurable: true, value: 320 });
    Object.defineProperty(real, 'scrollHeight', { configurable: true, value: 5000 });
    real.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
    list.element.getBoundingClientRect = () => ({ top: -real.scrollTop }) as DOMRect;
    real.append(list.element);
    outer.append(real);
    scroller.append(outer);
    list.connect();
    real.scrollTop = 1600;
    real.dispatchEvent(new window.Event('scroll') as unknown as Event);
    // 滚动发生在 real 上：视口顶边在列表内 1600px
    expect(list.range().first).toBe(1600 / 32 - 6);
    list.dispose();
  });

  it('dispose 之后不再响应滚动，行也移出文档', () => {
    const { list, scrollTo, scroller } = scene();
    list.connect();
    list.dispose();
    expect(list.element.childElementCount).toBe(0);
    scrollTo(3200);
    expect(list.element.childElementCount).toBe(0);
    expect(scroller.scrollTop).toBe(3200);
  });
});
