// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindTabbarOverflow } from '../../tabs/tabbar-overflow.js';
import { createTestShell } from '../../testing.js';

/** 视口的左边缘与宽度、页签宽度与间距：视口放得下两个整页签，第三个只露出一部分。 */
const LEFT = 50;
const VIEW = 250;
const TAB = 100;
const GAP = 10;
const KEYS = ['/a', '/b', '/c', '/d', '/e', '/f'];

const cleanups: Array<() => void> = [];

class FakeResizeObserver {
  static readonly instances: FakeResizeObserver[] = [];
  readonly observed = new Set<Element>();
  disconnected = false;
  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
  observe(target: Element): void {
    this.observed.add(target);
  }
  unobserve(target: Element): void {
    this.observed.delete(target);
  }
  disconnect(): void {
    this.observed.clear();
    this.disconnected = true;
  }
  /** 模拟这些元素的尺寸变了。 */
  resize(...targets: Element[]): void {
    this.callback(
      targets.map(target => ({ target }) as ResizeObserverEntry),
      this as unknown as ResizeObserver
    );
  }
}

afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose();
  FakeResizeObserver.instances.length = 0;
  vi.unstubAllGlobals();
});

/** 等 MutationObserver 的微任务与观察器回调跑完。 */
const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve));

/**
 * 搭一个没有布局引擎的页签栏：页签按下标排成一行（宽 {@link TAB}、间距 {@link GAP}），
 * 视口是 [LEFT, LEFT + VIEW)，页签的屏幕位置随列表的 `scrollLeft` 移动。
 */
function setup(count: number, options: { active?: number; scroll?: number } = {}) {
  const { shell } = createTestShell();
  const list = document.createElement('ul');
  document.body.append(list);
  list.scrollLeft = options.scroll ?? 0;
  vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(LEFT, 0, VIEW, 32));
  const items: HTMLLIElement[] = [];
  const widths: number[] = [];
  const place = (item: HTMLLIElement): void => {
    vi.spyOn(item, 'getBoundingClientRect').mockImplementation(() => {
      const index = items.indexOf(item);
      const content = widths.slice(0, index).reduce((sum, width) => sum + width + GAP, 0);
      return new DOMRect(LEFT + content - list.scrollLeft, 0, widths[index], 32);
    });
  };
  /** 让 DOM 跟上存储：补齐缺的页签、写上当前页签标记（框架渲染的对应物）。 */
  const render = (): void => {
    const { tabs, activeKey } = shell.tabs.value;
    for (const [index, tab] of tabs.entries()) {
      if (!items[index]) {
        const item = document.createElement('li');
        item.className = 'admin-tab';
        items.push(item);
        widths.push(TAB);
        list.append(item);
        place(item);
      }
      items[index].setAttribute('data-active', String(tab.key === activeKey));
    }
  };
  /** 新开页签；`activate` 为假时随即把原来的页签重新设为当前，只观察「多了一个页签」本身的影响。 */
  const add = (key: string, activate = true): void => {
    const { activeKey } = shell.tabs.value;
    shell.tabs.open(key, key);
    if (!activate && activeKey !== null) shell.tabs.open(activeKey, activeKey);
    render();
  };
  for (const key of KEYS.slice(0, count)) shell.tabs.open(key, key);
  if (options.active !== undefined) shell.tabs.open(KEYS[options.active], KEYS[options.active]);
  render();

  const changes: string[][] = [];
  const bind = () => {
    const overflow = bindTabbarOverflow(list, shell.tabs, keys => changes.push([...keys]));
    cleanups.push(() => {
      overflow.dispose();
      list.remove();
      shell.destroy();
    });
    return overflow;
  };
  const scroll = (left: number): void => {
    list.scrollLeft = left;
    list.dispatchEvent(new Event('scroll'));
  };
  return { shell, list, items, widths, changes, bind, scroll, render, add };
}

describe('bindTabbarOverflow', () => {
  describe('没有完整显示的页签', () => {
    it('绑定时就报告，按页签顺序', () => {
      const { changes, bind } = setup(5, { active: 0 });
      bind();
      expect(changes).toEqual([['/c', '/d', '/e']]);
    });

    it('全部放得下时也报告一次空列表，让使用方清掉旧状态', () => {
      const { changes, bind } = setup(2);
      bind();
      expect(changes).toEqual([[]]);
    });

    it('滚动后重新计算，被起始侧裁掉的也算；结果没变就不重复通知', () => {
      const { changes, bind, scroll } = setup(5, { active: 0 });
      bind();
      scroll(120);
      expect(changes.at(-1)).toEqual(['/a', '/b', '/d', '/e']);
      const count = changes.length;
      scroll(120);
      expect(changes).toHaveLength(count);
    });

    it('亚像素误差内算完整可见，超过 1px 才算被裁', () => {
      const { list, changes, bind, scroll } = setup(2);
      // 第二个页签右边缘在 260：视口右边缘 259.5 差 0.5px，258.5 差 1.5px
      const view = (width: number) =>
        vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(LEFT, 0, width, 32));
      view(209.5);
      bind();
      expect(changes.at(-1)).toEqual([]);
      view(208.5);
      scroll(0);
      expect(changes.at(-1)).toEqual(['/b']);
    });

    it('渲染还没跟上存储时不报告，跟上后再报告', async () => {
      const { shell, changes, bind, scroll, render } = setup(3, { active: 0 });
      bind();
      const count = changes.length;
      shell.tabs.open('/x', '/x');
      shell.tabs.open('/a', '/a');
      scroll(0);
      expect(changes).toHaveLength(count);
      render();
      await flush();
      expect(changes.at(-1)).toEqual(['/c', '/x']);
    });

    it('页签增删、改标题这类 DOM 变化后重新计算', async () => {
      const { changes, bind, add, items, widths } = setup(2, { active: 0 });
      bind();
      expect(changes.at(-1)).toEqual([]);
      add('/c', false);
      add('/d', false);
      await flush();
      expect(changes.at(-1)).toEqual(['/c', '/d']);
      widths[1] = 200;
      items[1].textContent = '很长很长的标题';
      await flush();
      expect(changes.at(-1)).toEqual(['/b', '/c', '/d']);
    });
  });

  describe('当前页签跟随', () => {
    it('绑定时当前页签被末尾侧裁掉：对齐末尾边滚进来，报告的是滚动之后的结果', () => {
      const { list, changes, bind } = setup(5);
      bind();
      // 最后一个页签占 [490, 590]，视口右边缘 300
      expect(list.scrollLeft).toBe(290);
      expect(changes).toEqual([['/a', '/b', '/c']]);
    });

    it('当前页签被起始侧裁掉：对齐起始边', () => {
      const { list, bind } = setup(5, { active: 0, scroll: 300 });
      bind();
      expect(list.scrollLeft).toBe(0);
    });

    it('当前页签已经完整可见就不动', () => {
      const { list, bind } = setup(5, { active: 1, scroll: 40 });
      bind();
      expect(list.scrollLeft).toBe(40);
    });

    it('页签比视口还宽：保住起始边，不来回摆', () => {
      const { list, widths, bind } = setup(3, { active: 2 });
      widths[2] = 400;
      bind();
      // 第三个页签的起始边在 270，对齐视口起始边 50
      expect(list.scrollLeft).toBe(220);
    });

    it('当前页签变了就滚到新的当前页签', async () => {
      const { shell, list, bind, render } = setup(5, { active: 0 });
      bind();
      expect(list.scrollLeft).toBe(0);
      shell.tabs.open('/e', '/e');
      render();
      await flush();
      expect(list.scrollLeft).toBe(290);
    });

    it('新开的页签成了当前页签：滚到它', async () => {
      const { list, bind, add } = setup(5, { active: 0 });
      bind();
      add('/f');
      await flush();
      // 第六个页签占 [600, 700]
      expect(list.scrollLeft).toBe(400);
    });

    it('当前页签没变时，其它变化不会把用户手动滚走的位置拉回来', async () => {
      const { list, items, bind, scroll } = setup(5);
      bind();
      expect(list.scrollLeft).toBe(290);
      scroll(0);
      items[4].textContent = '改名';
      await flush();
      expect(list.scrollLeft).toBe(0);
    });

    it('当前页签被取消后再回来：重新滚到它', async () => {
      const { shell, list, bind, render, scroll } = setup(5);
      bind();
      shell.tabs.deactivate();
      render();
      await flush();
      scroll(0);
      shell.tabs.open('/e', '/e');
      render();
      await flush();
      expect(list.scrollLeft).toBe(290);
    });
  });

  describe('reveal', () => {
    it('把指定页签滚到完整可见处，即使它已经是当前页签', () => {
      const { list, changes, bind, scroll } = setup(5);
      const overflow = bind();
      scroll(0);
      overflow.reveal('/e');
      expect(list.scrollLeft).toBe(290);
      expect(changes.at(-1)).toEqual(['/a', '/b', '/c']);
    });

    it('没有这个页签、或渲染还没跟上存储时什么也不做', () => {
      const { shell, list, bind, scroll } = setup(5);
      const overflow = bind();
      scroll(0);
      overflow.reveal('/nope');
      expect(list.scrollLeft).toBe(0);
      shell.tabs.open('/x', '/x');
      overflow.reveal('/e');
      expect(list.scrollLeft).toBe(0);
    });
  });

  describe('尺寸变化', () => {
    it('观察列表与每个页签；页签移除后取消观察', async () => {
      vi.stubGlobal('ResizeObserver', FakeResizeObserver);
      const { list, items, bind, add } = setup(2, { active: 0 });
      bind();
      const [observer] = FakeResizeObserver.instances;
      expect(observer.observed.size).toBe(3);
      expect(observer.observed.has(list)).toBe(true);
      expect(items.every(item => observer.observed.has(item))).toBe(true);
      add('/c', false);
      await flush();
      expect(observer.observed.has(items[2])).toBe(true);
      items[2].remove();
      await flush();
      expect(observer.observed.has(items[2])).toBe(false);
      expect(observer.observed.size).toBe(3);
    });

    it('列表变窄：把被裁掉的当前页签重新滚进来', () => {
      vi.stubGlobal('ResizeObserver', FakeResizeObserver);
      const { list, bind } = setup(5);
      bind();
      expect(list.scrollLeft).toBe(290);
      vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(LEFT, 0, 200, 32));
      FakeResizeObserver.instances[0].resize(list);
      expect(list.scrollLeft).toBe(340);
    });

    it('只是页签变宽（字体、语言、风格变了）：重新计算，但不拉回手动滚走的位置', () => {
      vi.stubGlobal('ResizeObserver', FakeResizeObserver);
      const { list, items, widths, changes, bind, scroll } = setup(5);
      bind();
      scroll(0);
      widths[1] = 200;
      FakeResizeObserver.instances[0].resize(items[1]);
      expect(list.scrollLeft).toBe(0);
      expect(changes.at(-1)).toEqual(['/b', '/c', '/d', '/e']);
    });
  });

  it('解绑后不再通知、不再滚动，并停止观察', async () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const { shell, list, changes, bind, render, scroll } = setup(5, { active: 0 });
    const overflow = bind();
    overflow.dispose();
    const count = changes.length;
    scroll(120);
    shell.tabs.open('/e', '/e');
    render();
    await flush();
    expect(changes).toHaveLength(count);
    expect(list.scrollLeft).toBe(120);
    expect(FakeResizeObserver.instances[0].disconnected).toBe(true);
  });
});
