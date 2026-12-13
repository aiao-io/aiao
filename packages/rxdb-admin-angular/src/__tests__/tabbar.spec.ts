import { LucideHouse } from '@lucide/angular';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fire, mount, pageMenu, screen, stubTabbarLayout, within, type Mounted } from './test-utils';

afterEach(() => vi.restoreAllMocks());

const open = async (shell: Mounted['shell'], ...urls: string[]): Promise<void> => {
  await act(() => {
    for (const url of urls) shell.syncRoute(url);
  });
};

const tabs = () => screen.getAllByTestId('admin-tab');
const titles = () => tabs().map(tab => tab.textContent);
const scroller = () => screen.getByTestId('admin-tabbar').querySelector('.admin-tabbar-scroll') as HTMLUListElement;

describe('Tabbar', () => {
  it('进入页面即出现页签；当前页签 aria-current', async () => {
    await mount();
    expect(titles()).toEqual(['资产']);
    expect(within(tabs()[0]).getByRole('link', { name: '资产' }).getAttribute('aria-current')).toBe('page');
  });

  it('偏好关闭页签栏时不渲染', async () => {
    await mount({ defaults: { tabbar: { enable: false } } });
    expect(screen.queryByTestId('admin-tabbar')).toBeNull();
  });

  it('点击页签跳转；关闭按钮移除页签并跳到最近访问的页签', async () => {
    const { shell, navigated } = await mount();
    await open(shell, '/search');
    expect(titles()).toEqual(['资产', '搜索']);
    await fire.click(within(tabs()[0]).getByRole('link'));
    expect(navigated).toEqual(['/entities/assets/Asset']);
    await fire.click(within(tabs()[1]).getByTestId('admin-tab-close'));
    expect(titles()).toEqual(['资产']);
  });

  it('关闭按钮的可访问名称带页签标题', async () => {
    await mount();
    expect(screen.getByTestId('admin-tab-close').getAttribute('aria-label')).toBe('移除页签：资产');
  });

  it('中键关闭（偏好开启时）；固定页签不可关闭', async () => {
    const { shell } = await mount();
    await open(shell, '/search');
    await fire.mouseDown(tabs()[1], { button: 1 });
    expect(
      await fire.event(tabs()[1], new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }))
    ).toBe(false);
    expect(titles()).toEqual(['资产']);
    await act(() => shell.tabs.togglePin('/entities/assets/Asset'));
    await fire.event(tabs()[0], new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
    expect(titles()).toEqual(['资产']);
    expect(screen.queryByTestId('admin-tab-close')).toBeNull();
  });

  it('关闭中键关闭偏好后中键无效', async () => {
    const { shell } = await mount({ defaults: { tabbar: { middleClickToClose: false } } });
    await open(shell, '/search');
    await fire.event(tabs()[1], new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
    expect(titles()).toEqual(['资产', '搜索']);
  });

  describe('右键菜单', () => {
    const openMenu = (index: number) => fire.contextMenu(tabs()[index], { clientX: 40, clientY: 40 });

    it('展示 9 项，固定后「关闭」禁用', async () => {
      const { shell } = await mount();
      await open(shell, '/search');
      await openMenu(1);
      const menu = screen.getByTestId('admin-tab-menu');
      expect(within(menu).getAllByRole('menuitem')).toHaveLength(9);
      await fire.click(screen.getByTestId('admin-tab-menu-pin'));
      expect(shell.tabs.value.tabs[0].pinned).toBe(true);
      expect(screen.queryByTestId('admin-tab-menu')).toBeNull();
      await openMenu(0);
      expect(screen.getByTestId('admin-tab-menu-close').getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByTestId('admin-tab-menu-pin').textContent).toBe('取消固定');
    });

    it('关闭其他 / 左侧 / 右侧 / 全部', async () => {
      const { shell } = await mount();
      await open(shell, '/entities/assets/AssetCategory', '/search');
      await openMenu(1);
      await fire.click(screen.getByTestId('admin-tab-menu-closeLeft'));
      expect(titles()).toEqual(['资产分类', '搜索']);
      await openMenu(0);
      await fire.click(screen.getByTestId('admin-tab-menu-closeRight'));
      expect(titles()).toEqual(['资产分类']);
      await open(shell, '/search');
      await openMenu(0);
      await fire.click(screen.getByTestId('admin-tab-menu-closeOthers'));
      expect(titles()).toEqual(['资产分类']);
      await openMenu(0);
      await fire.click(screen.getByTestId('admin-tab-menu-closeAll'));
      expect(screen.queryByTestId('admin-tabbar')).toBeNull();
    });

    it('没有可关闭的目标时对应项禁用', async () => {
      await mount();
      await openMenu(0);
      for (const id of ['closeLeft', 'closeRight', 'closeOthers']) {
        expect(screen.getByTestId(`admin-tab-menu-${id}`).getAttribute('aria-disabled')).toBe('true');
      }
    });

    it('新窗口打开、内容最大化与还原', async () => {
      const { shell, fakeWindow } = await mount();
      await openMenu(0);
      await fire.click(screen.getByTestId('admin-tab-menu-openNew'));
      expect(fakeWindow.opened).toEqual(['/entities/assets/Asset']);
      await openMenu(0);
      await fire.click(screen.getByTestId('admin-tab-menu-maximize'));
      expect(shell.ui.value.maximized).toBe(true);
      expect(screen.getByTestId('admin-tabbar')).toBeTruthy();
      await openMenu(0);
      expect(screen.getByTestId('admin-tab-menu-maximize').textContent).toBe('还原');
    });

    it('偏好关闭最大化项后菜单只有 8 项', async () => {
      await mount({ defaults: { tabbar: { showMaximize: false } } });
      await openMenu(0);
      expect(within(screen.getByTestId('admin-tab-menu')).getAllByRole('menuitem')).toHaveLength(8);
    });

    it('刷新此页递增刷新计数', async () => {
      const { shell } = await mount();
      await openMenu(0);
      await fire.click(screen.getByTestId('admin-tab-menu-reload'));
      expect(shell.ui.value.refreshKey).toBe(1);
    });

    it('Esc 关闭、点击菜单外关闭、方向键在菜单项间移动高亮', async () => {
      await mount();
      await openMenu(0);
      const menu = screen.getByTestId('admin-tab-menu');
      const highlighted = () => menu.querySelector('[data-slot=menu-item][data-highlighted]');
      await fire.keyDown(menu, { key: 'ArrowDown' });
      const first = highlighted();
      expect(first).not.toBeNull();
      await fire.keyDown(menu, { key: 'ArrowDown' });
      expect(highlighted()).not.toBe(first);
      await fire.keyDown(menu, { key: 'ArrowUp' });
      expect(highlighted()).toBe(first);
      await fire.keyDown(menu, { key: 'Escape' });
      expect(screen.queryByTestId('admin-tab-menu')).toBeNull();
      await openMenu(0);
      await fire.pointerDown(document.body);
      expect(screen.queryByTestId('admin-tab-menu')).toBeNull();
    });

    it('滚动与窗口失焦也会关闭菜单', async () => {
      await mount();
      await openMenu(0);
      await fire.event(window, new Event('scroll'));
      expect(screen.queryByTestId('admin-tab-menu')).toBeNull();
      await openMenu(0);
      await fire.event(window, new Event('blur'));
      expect(screen.queryByTestId('admin-tab-menu')).toBeNull();
    });

    it('键盘：ContextMenu 键与 Shift+F10 打开菜单', async () => {
      await mount();
      await fire.keyDown(within(tabs()[0]).getByRole('link'), { key: 'ContextMenu' });
      expect(screen.getByTestId('admin-tab-menu')).toBeTruthy();
      await fire.keyDown(screen.getByTestId('admin-tab-menu'), { key: 'Escape' });
      await fire.keyDown(within(tabs()[0]).getByRole('link'), { key: 'F10', shiftKey: true });
      expect(screen.getByTestId('admin-tab-menu')).toBeTruthy();
    });
  });

  describe('排序', () => {
    it('Shift+方向键移动页签；偏好关闭拖拽后无效', async () => {
      const { shell } = await mount();
      await open(shell, '/search');
      await fire.keyDown(within(tabs()[1]).getByRole('link'), { key: 'ArrowLeft', shiftKey: true });
      expect(titles()).toEqual(['搜索', '资产']);
      await fire.keyDown(within(tabs()[0]).getByRole('link'), { key: 'ArrowRight', shiftKey: true });
      expect(titles()).toEqual(['资产', '搜索']);
      await act(() => shell.preferences.setPath('tabbar.draggable', false));
      await fire.keyDown(within(tabs()[1]).getByRole('link'), { key: 'ArrowLeft', shiftKey: true });
      expect(titles()).toEqual(['资产', '搜索']);
    });

    // 真实浏览器里实测：@for 的 keyed 重排把被聚焦页签的 DOM 节点移走（摘下再插入），焦点掉回 body，连按 Shift+方向键就断了
    it('Shift+方向键重排后焦点仍在被移动的页签上，可以连续按', async () => {
      const { shell } = await mount();
      await open(shell, '/search', '/entities/assets/AssetCategory');
      // 浏览器里节点被摘下再插回就会失焦，happy-dom 不模拟这一点：补一个同样语义的 shim
      const blurWhenDetached = (node: Node): void => {
        if (node.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      };
      const originalInsertBefore = Node.prototype.insertBefore;
      const insertBefore = vi.spyOn(Node.prototype, 'insertBefore').mockImplementation(function <T extends Node>(
        this: Node,
        node: T,
        child: Node | null
      ): T {
        blurWhenDetached(node);
        return originalInsertBefore.call(this, node, child) as T;
      });
      const link = (title: string): HTMLElement =>
        within(tabs().find(tab => tab.textContent === title) as HTMLElement).getByRole('link');
      try {
        link('搜索').focus();
        await fire.keyDown(link('搜索'), { key: 'ArrowRight', shiftKey: true });
        expect(titles()).toEqual(['资产', '资产分类', '搜索']);
        expect(document.activeElement).toBe(link('搜索'));
        await fire.keyDown(document.activeElement as HTMLElement, { key: 'ArrowLeft', shiftKey: true });
        await fire.keyDown(document.activeElement as HTMLElement, { key: 'ArrowLeft', shiftKey: true });
        expect(titles()).toEqual(['搜索', '资产', '资产分类']);
        expect(document.activeElement).toBe(link('搜索'));
      } finally {
        insertBefore.mockRestore();
      }
    });

    it('从链接拖起完整页签，预览落点并在放下时提交排序', async () => {
      const { shell } = await mount();
      await open(shell, '/search', '/entities/assets/AssetCategory');
      const [assets, , category] = tabs();
      tabs().forEach((tab, index) => {
        vi.spyOn(tab, 'getBoundingClientRect').mockReturnValue(new DOMRect(index * 100, 10, 100, 32));
      });
      const dataTransfer = new DataTransfer();
      const dragImage = vi.spyOn(dataTransfer, 'setDragImage').mockImplementation(() => undefined);
      const drag = (target: HTMLElement, type: string, clientX: number) =>
        fire.event(
          target,
          Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 22 }), {
            dataTransfer
          })
        );
      const link = within(category).getByRole('link');
      await drag(link, 'dragstart', 220);
      expect(dragImage).toHaveBeenCalledWith(category, 20, 12);
      expect(category.hasAttribute('data-reorder-placeholder')).toBe(false);
      await drag(assets, 'dragover', 20);
      expect(category.hasAttribute('data-reorder-placeholder')).toBe(true);
      expect(category.style.getPropertyValue('--admin-reorder-offset')).toBe('-200px');
      expect(assets.style.getPropertyValue('--admin-reorder-offset')).toBe('100px');
      expect(titles()).toEqual(['资产', '搜索', '资产分类']);
      await drag(category, 'dragend', 20);
      expect(category.hasAttribute('data-reorder-placeholder')).toBe(false);
      expect(assets.style.getPropertyValue('--admin-reorder-offset')).toBe('');
      expect(titles()).toEqual(['资产', '搜索', '资产分类']);

      await drag(link, 'dragstart', 220);
      await drag(assets, 'dragover', 20);
      await drag(assets, 'drop', 20);
      expect(titles()).toEqual(['资产分类', '资产', '搜索']);
      expect(category.hasAttribute('data-reorder-placeholder')).toBe(false);
      expect(assets.style.getPropertyValue('--admin-reorder-offset')).toBe('');
    });
  });

  it('滚轮横向滚动页签（偏好开启时）', async () => {
    const scrollBy = vi.fn();
    const { shell } = await mount();
    await open(shell, '/search');
    const list = scroller();
    list.scrollBy = scrollBy;
    await fire.wheel(list, { deltaY: 40 });
    expect(scrollBy).toHaveBeenCalledWith({ left: 40 });
    await act(() => shell.preferences.setPath('tabbar.wheelable', false));
    await fire.wheel(list, { deltaY: 40 });
    expect(scrollBy).toHaveBeenCalledOnce();
  });

  describe('更多页签', () => {
    const sleep = () => new Promise<void>(resolve => setTimeout(resolve));
    /** 等页签栏的观察器（MutationObserver 的微任务）把变化落到状态里。 */
    const settle = () => act(sleep);
    const openAsync = (shell: Mounted['shell'], ...urls: string[]): Promise<void> =>
      act(async () => {
        for (const url of urls) shell.syncRoute(url);
        await sleep();
      });
    const trigger = () => screen.getByTestId('admin-tab-overflow');
    /** 菜单是 ui-sdk Menu：打开时才有条目。打开、读出条目名、再用 Esc 关上，每次读都是新的一轮。 */
    const listed = async (): Promise<(string | null)[]> => {
      await fire.click(trigger());
      const names = screen.getAllByRole('menuitem').map(item => item.textContent);
      await fire.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      expect(screen.queryByRole('menuitem')).toBeNull();
      return names;
    };
    const pickEntry = async (name: string): Promise<void> => {
      await fire.click(trigger());
      await fire.click(screen.getByRole('menuitem', { name }));
    };
    /** 5 个页签，视口只放得下 2 个半：当前页签（页5）被自动滚进视口，页1～页3 在视口外。 */
    const mountOverflowed = async () => {
      stubTabbarLayout();
      const mounted = await mount({}, { menu: pageMenu(5), url: '/p1' });
      await openAsync(mounted.shell, '/p2', '/p3', '/p4', '/p5');
      return mounted;
    };

    it('页签都放得下时没有这个按钮', async () => {
      stubTabbarLayout();
      const { shell } = await mount({}, { menu: pageMenu(5), url: '/p1' });
      await openAsync(shell, '/p2');
      expect(screen.queryByTestId('admin-tab-overflow')).toBeNull();
    });

    it('只列出没有显示出来的页签，按页签顺序；按钮在页签栏最后', async () => {
      await mountOverflowed();
      expect(screen.getByTestId('admin-tabbar').lastElementChild).toBe(trigger());
      expect(trigger().getAttribute('aria-label')).toBe('更多页签');
      expect(await listed()).toEqual(['页1', '页2', '页3']);
    });

    it('切换页面时页签栏自动滚到那个页签，列表随之更新', async () => {
      const { shell } = await mountOverflowed();
      // 页5 占 [440, 540]，视口宽 250：右边缘对齐
      expect(scroller().scrollLeft).toBe(290);
      await openAsync(shell, '/p1');
      expect(scroller().scrollLeft).toBe(0);
      expect(await listed()).toEqual(['页3', '页4', '页5']);
      await openAsync(shell, '/p5');
      expect(scroller().scrollLeft).toBe(290);
      expect(await listed()).toEqual(['页1', '页2', '页3']);
    });

    it('点条目跳转并把那个页签滚出来；被点的就是当前页签（被手动滚走了）时也照样滚回来', async () => {
      const { navigated } = await mountOverflowed();
      await pickEntry('页2');
      await settle();
      expect(navigated.at(-1)).toBe('/p2');
      expect(scroller().scrollLeft).toBe(110);
      expect(await listed()).toEqual(['页1', '页4', '页5']);
      // 当前页签仍是页5（测试里没有路由器回写），它此刻在视口外
      await pickEntry('页5');
      await settle();
      expect(navigated.at(-1)).toBe('/p5');
      expect(scroller().scrollLeft).toBe(290);
      expect(await listed()).toEqual(['页1', '页2', '页3']);
    });

    it('与「记录访问历史」偏好无关', async () => {
      const { shell } = await mountOverflowed();
      await act(async () => {
        shell.preferences.setPath('tabbar.visitHistory', false);
        await sleep();
      });
      expect(await listed()).toEqual(['页1', '页2', '页3']);
    });
  });

  it('页签图标取自菜单节点，可由偏好关闭', async () => {
    // Angular 的图标是 @lucide/angular 的图标数据，没有 data-testid 可挂；以图标的 lucide-house 类名定位
    const { shell } = await mount(
      {},
      { menu: [{ id: 'a', label: '资产', route: '/entities/assets/Asset', icon: LucideHouse }] }
    );
    const tabIcon = () => screen.getByTestId('admin-tabbar').querySelector('svg.lucide-house');
    expect(tabIcon()).toBeTruthy();
    await act(() => shell.preferences.setPath('tabbar.showIcon', false));
    expect(tabIcon()).toBeNull();
  });
});
