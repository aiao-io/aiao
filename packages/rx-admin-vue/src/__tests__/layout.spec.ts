import { createAdminI18n } from '@aiao/rx-admin';
import { createTestShell } from '@aiao/rx-admin/testing';
import { Package } from '@lucide/vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, type Component } from 'vue';
import StatusBar from '../layout/status-bar.vue';
import { act, fireEvent, screen, within } from './queries.js';
import { cleanup, menu, mount, renderWithShell } from './test-utils.js';

afterEach(cleanup);

const slotOf = (): HTMLElement => screen.getByTestId('admin-sidebar').closest('.admin-sidebar-slot') as HTMLElement;
const widthVariable = (slot: HTMLElement): string => slot.style.getPropertyValue('--admin-sidebar-width');

describe('AdminLayout', () => {
  describe('侧栏导航（默认布局）', () => {
    it('渲染品牌、分组菜单与页面内容，当前页高亮', () => {
      mount();
      expect(screen.getByTestId('admin-sidebar')).toBeTruthy();
      expect(screen.getByText('工作台')).toBeTruthy();
      expect(screen.getByTestId('page').textContent).toBe('页面内容');
      const current = within(screen.getByTestId('admin-menu')).getByRole('link', { name: '资产' });
      expect(current.getAttribute('aria-current')).toBe('page');
      expect(
        within(screen.getByTestId('admin-menu')).getByRole('link', { name: '搜索' }).getAttribute('aria-current')
      ).toBeNull();
    });

    it('侧栏自定义导航隐藏搜索页入口，顶栏保留搜索且页签仍有搜索页标题', async () => {
      const { shell, rerender } = mount(
        {},
        {
          navigationMenu: menu.slice(0, 1),
          hiddenHeaderWidgets: ['preferences'],
          slots: { 'sidebar-end': () => h('button', { type: 'button' }, '设置') }
        }
      );
      expect(screen.queryByTestId('nav-search')).toBeNull();
      expect(screen.getByTestId('admin-widget-search')).toBeTruthy();
      expect(screen.queryByTestId('admin-widget-preferences')).toBeNull();
      // 侧栏底部交给调用方后，折叠开关移到顶栏
      expect(screen.queryByTestId('admin-sidebar-toggle')).toBeNull();
      expect(screen.getByTestId('admin-menu-toggle')).toBeTruthy();
      expect(within(screen.getByTestId('admin-sidebar')).getByRole('button', { name: '设置' })).toBeTruthy();
      await rerender({ url: '/search' });
      expect(shell.tabs.value.tabs.at(-1)?.title).toBe('搜索');
    });

    it('sidebar-start 替代品牌区；撤走插槽后品牌恢复', async () => {
      const { rerender } = mount(
        {},
        { slots: { 'sidebar-start': () => h('span', { 'data-testid': 'sidebar-start-content' }, '自定义头') } }
      );
      const sidebar = screen.getByTestId('admin-sidebar');
      expect(screen.getByTestId('sidebar-start-content').textContent).toBe('自定义头');
      expect(within(sidebar).queryByText('工作台')).toBeNull();
      await rerender({ slots: {} });
      expect(within(sidebar).getByText('工作台')).toBeTruthy();
      expect(screen.queryByTestId('sidebar-start-content')).toBeNull();
    });

    it('sidebar-end 替代折叠开关：开关移到顶栏仍能折叠侧栏', async () => {
      const { shell } = mount(
        {},
        { slots: { 'sidebar-end': () => h('span', { 'data-testid': 'sidebar-end-content' }, '账号') } }
      );
      expect(screen.getByTestId('sidebar-end-content')).toBeTruthy();
      expect(screen.queryByTestId('admin-sidebar-toggle')).toBeNull();
      await fireEvent.click(screen.getByTestId('admin-menu-toggle'));
      expect(shell.preferences.value.sidebar.collapsed).toBe(true);
      expect(screen.getByTestId('admin-sidebar').getAttribute('data-collapsed')).toBe('true');
    });

    it('menuToggle 显式控制菜单开关：关闭时桌面端不显示，缺省按侧栏扩展内容推导', async () => {
      const { rerender } = mount(
        {},
        {
          slots: { 'sidebar-end': () => h('button', { type: 'button' }, '设置') },
          menuToggle: false
        }
      );
      expect(screen.queryByTestId('admin-menu-toggle')).toBeNull();
      await rerender({ menuToggle: true });
      expect(screen.getByTestId('admin-menu-toggle')).toBeTruthy();
      await rerender({ menuToggle: undefined });
      expect(screen.getByTestId('admin-menu-toggle')).toBeTruthy();
      await rerender({ slots: {} });
      expect(screen.queryByTestId('admin-menu-toggle')).toBeNull();
    });

    it('menuToggle 关闭时移动端菜单开关仍在：侧栏是抽屉，没有开关就无法打开', () => {
      mount(
        {},
        { slots: { 'sidebar-end': () => h('button', { type: 'button' }, '设置') }, menuToggle: false },
        { mobile: true }
      );
      expect(screen.getByTestId('admin-menu-toggle')).toBeTruthy();
    });

    it('菜单项的 testId 与分组按菜单声明展开', () => {
      mount();
      expect(screen.getByTestId('nav-category')).toBeTruthy();
      expect(screen.getByTestId('nav-search')).toBeTruthy();
    });

    it('左键点击由外壳接管为 SPA 导航；带修饰键放行给浏览器', async () => {
      const { navigated } = mount();
      const link = screen.getByTestId('nav-search');
      expect(await fireEvent.click(link)).toBe(false);
      expect(navigated).toEqual(['/search']);
      expect(await fireEvent.click(link, { ctrlKey: true })).toBe(true);
      expect(await fireEvent.click(link, { metaKey: true })).toBe(true);
      expect(await fireEvent.click(link, { button: 1 })).toBe(true);
      expect(navigated).toEqual(['/search']);
    });

    it('路由变化后面包屑、页签同步', async () => {
      const { shell, rerender } = mount();
      expect(screen.getByTestId('admin-breadcrumb').textContent).toContain('实体');
      expect(screen.getByTestId('admin-breadcrumb').textContent).toContain('资产');
      await rerender({ url: '/search' });
      expect(shell.tabs.value.tabs.map(tab => tab.title)).toEqual(['资产', '搜索']);
      expect(screen.getByTestId('admin-breadcrumb').textContent).toContain('搜索');
    });

    it('分组可折叠，各分组互不影响', async () => {
      mount();
      const menuRoot = within(screen.getByTestId('admin-menu'));
      const group = menuRoot.getByText('实体').closest('summary') as HTMLElement;
      const other = menuRoot.getByText('数据').closest('summary') as HTMLElement;
      await fireEvent.click(group);
      expect((group.closest('details') as HTMLDetailsElement).open).toBe(false);
      await fireEvent.click(group);
      expect((group.closest('details') as HTMLDetailsElement).open).toBe(true);
      // 收起同级的另一个分组，不会连带收起这一个
      await fireEvent.click(other);
      expect((other.closest('details') as HTMLDetailsElement).open).toBe(false);
      expect((group.closest('details') as HTMLDetailsElement).open).toBe(true);
    });

    it('菜单更新后新出现的 expanded 分组自动展开；用户收起过的分组保持收起', async () => {
      const { rerender } = mount();
      const menuRoot = within(screen.getByTestId('admin-menu'));
      const detailsOf = (label: string): HTMLDetailsElement =>
        menuRoot.getByText(label).closest('details') as HTMLDetailsElement;
      await fireEvent.click(menuRoot.getByText('实体').closest('summary') as HTMLElement);
      expect(detailsOf('实体').open).toBe(false);

      await rerender({
        menu: [
          ...menu,
          { id: 'late', label: '后到', expanded: true, children: [{ id: 'late-1', label: '后到子项', route: '/late' }] }
        ]
      });
      expect(detailsOf('后到').open).toBe(true);
      expect(detailsOf('实体').open).toBe(false);
    });

    it('折叠按钮切换侧栏图标轨；悬停临时展开', async () => {
      const { shell, fakeDocument } = mount();
      const sidebar = screen.getByTestId('admin-sidebar');
      expect(sidebar.getAttribute('data-collapsed')).toBe('false');
      await fireEvent.click(screen.getByTestId('admin-sidebar-toggle'));
      expect(shell.preferences.value.sidebar.collapsed).toBe(true);
      expect(sidebar.getAttribute('data-collapsed')).toBe('true');
      expect(screen.getByTestId('admin-sidebar-toggle').getAttribute('aria-label')).toBe('展开导航');
      await fireEvent.mouseEnter(sidebar);
      expect(sidebar.getAttribute('data-hover-expanded')).toBe('true');
      // 悬停展开是浮层：占位宽度（根节点变量与插槽）仍是图标轨
      expect(shell.layout.value.sidebarWidth).toBe(48);
      expect(fakeDocument.styles.get('--admin-sidebar-width')).toBe('48px');
      expect(widthVariable(slotOf())).toBe('');
      await fireEvent.mouseLeave(sidebar);
      expect(sidebar.getAttribute('data-hover-expanded')).toBe('false');
    });

    it('关闭「折叠时悬停展开」后悬停无效；图标轨压平分组、保留标题属性', async () => {
      const { shell } = mount({ defaults: { sidebar: { collapsed: true, expandOnHover: false } } });
      const sidebar = screen.getByTestId('admin-sidebar');
      await fireEvent.mouseEnter(sidebar);
      expect(sidebar.getAttribute('data-hover-expanded')).toBe('false');
      expect(within(sidebar).queryByText('实体')).toBeNull();
      expect(screen.getByTestId('nav-asset').getAttribute('title')).toBe('资产');
      expect(shell.layout.value.sidebarWidth).toBe(48);
    });

    it('品牌链接有可访问名称（图标轨下文字被样式隐藏时仍可读）', () => {
      mount();
      const brand = within(screen.getByTestId('admin-sidebar')).getByRole('link', { name: '工作台' });
      expect(brand.getAttribute('aria-label')).toBe('工作台');
    });

    it('图标轨的分隔线是装饰：aria-hidden 的 li，不带 role=separator（ul 的直接子项只能是 li）', () => {
      mount({ defaults: { sidebar: { collapsed: true } } });
      const menu = screen.getByTestId('admin-menu');
      const separators = menu.querySelectorAll('.admin-menu-rail-separator');
      expect(separators.length).toBe(1);
      expect(separators[0].tagName).toBe('LI');
      expect(separators[0].getAttribute('aria-hidden')).toBe('true');
      expect(separators[0].hasAttribute('role')).toBe(false);
    });

    it('图标轨的菜单带 menu-md，展开后恢复（类名拼接回归）', async () => {
      mount();
      const classes = (): string[] => [...screen.getByTestId('admin-menu').classList];
      expect(classes()).toEqual(['menu', 'admin-menu']);
      await fireEvent.click(screen.getByTestId('admin-sidebar-toggle'));
      expect(classes()).toEqual(['menu', 'admin-menu', 'menu-md']);
      await fireEvent.click(screen.getByTestId('admin-sidebar-toggle'));
      expect(classes()).toEqual(['menu', 'admin-menu']);
    });

    it('没有图标的菜单项，图标位是空元素（样式据此不占位）；有图标的则不是', () => {
      mount(
        {},
        {
          url: '/with',
          menu: [
            {
              id: 'group',
              label: '分组',
              expanded: true,
              children: [
                { id: 'with', label: '有图标', route: '/with', icon: Package, testId: 'nav-with' },
                { id: 'without', label: '无图标', route: '/without', testId: 'nav-without' }
              ]
            }
          ]
        }
      );
      const iconSlot = (element: Element | null): Element | null => element?.querySelector('.admin-menu-icon') ?? null;
      expect(iconSlot(screen.getByTestId('nav-without'))?.matches(':empty')).toBe(true);
      expect(iconSlot(screen.getByTestId('nav-with'))?.matches(':empty')).toBe(false);
      const groupTitle = within(screen.getByTestId('admin-menu')).getByText('分组');
      expect(iconSlot(groupTitle.closest('summary'))?.matches(':empty')).toBe(true);
    });

    it('拖拽只预览：占位元素的宽度变量与 aria-valuenow 跟手，偏好原地不动；松手一次性提交，宽度限制在 160–320', async () => {
      const { shell } = mount();
      const committed: number[] = [];
      shell.preferences.subscribe(prefs => committed.push(prefs.sidebar.width));
      const slot = slotOf();
      const resizer = screen.getByTestId('admin-sidebar-resizer');
      await fireEvent.pointerDown(resizer, { clientX: 240, pointerId: 1 });
      expect(resizer.getAttribute('data-dragging')).toBe('true');
      expect(slot.getAttribute('data-resizing')).toBe('true');
      await fireEvent.pointerMove(resizer, { clientX: 300, pointerId: 1 });
      expect(widthVariable(slot)).toBe('300px');
      expect(resizer.getAttribute('aria-valuenow')).toBe('300');
      await fireEvent.pointerMove(resizer, { clientX: 900, pointerId: 1 });
      expect(widthVariable(slot)).toBe('320px');
      expect(shell.preferences.value.sidebar.width).toBe(240);
      expect(committed).toEqual([]);

      await fireEvent.pointerUp(resizer, { pointerId: 1 });
      expect(shell.preferences.value.sidebar.width).toBe(320);
      expect(committed).toEqual([320]);
      expect(widthVariable(slot)).toBe('');
      expect(slot.hasAttribute('data-resizing')).toBe(false);
      expect(resizer.getAttribute('data-dragging')).toBe('false');
      expect(resizer.getAttribute('aria-valuenow')).toBe('320');
      await fireEvent.pointerMove(resizer, { clientX: 100, pointerId: 1 });
      expect(shell.preferences.value.sidebar.width).toBe(320);
      expect(widthVariable(slot)).toBe('');
    });

    it('指针被系统取消与松手一样结束拖动，保留最后一次预览的宽度', async () => {
      const { shell } = mount();
      const slot = slotOf();
      const resizer = screen.getByTestId('admin-sidebar-resizer');
      await fireEvent.pointerDown(resizer, { clientX: 240, pointerId: 1 });
      await fireEvent.pointerMove(resizer, { clientX: 200, pointerId: 1 });
      await fireEvent.pointerCancel(resizer, { pointerId: 1 });
      expect(shell.preferences.value.sidebar.width).toBe(200);
      expect(widthVariable(slot)).toBe('');
      expect(slot.hasAttribute('data-resizing')).toBe(false);
      expect(resizer.getAttribute('data-dragging')).toBe('false');
    });

    it('拖动中手柄被卸载（如关掉拖拽偏好）：撤掉预览，偏好保持拖动前的宽度', async () => {
      const { shell } = mount();
      const slot = slotOf();
      const resizer = screen.getByTestId('admin-sidebar-resizer');
      await fireEvent.pointerDown(resizer, { clientX: 240, pointerId: 1 });
      await fireEvent.pointerMove(resizer, { clientX: 300, pointerId: 1 });
      expect(widthVariable(slot)).toBe('300px');
      await act(() => shell.preferences.setPath('sidebar.draggable', false));
      expect(screen.queryByTestId('admin-sidebar-resizer')).toBeNull();
      expect(widthVariable(slot)).toBe('');
      expect(slot.hasAttribute('data-resizing')).toBe(false);
      expect(shell.preferences.value.sidebar.width).toBe(240);
    });

    it('键盘：左右方向键每次调整 16px 并立即提交，其他按键忽略', async () => {
      const { shell } = mount();
      const resizer = screen.getByTestId('admin-sidebar-resizer');
      await fireEvent.keyDown(resizer, { key: 'ArrowRight' });
      await fireEvent.keyDown(resizer, { key: 'ArrowRight' });
      await fireEvent.keyDown(resizer, { key: 'ArrowRight' });
      expect(shell.preferences.value.sidebar.width).toBe(288);
      await fireEvent.keyDown(resizer, { key: 'ArrowLeft' });
      expect(shell.preferences.value.sidebar.width).toBe(272);
      await fireEvent.keyDown(resizer, { key: 'Home' });
      expect(shell.preferences.value.sidebar.width).toBe(272);
      expect(resizer.getAttribute('aria-valuenow')).toBe('272');
    });

    it('draggable 关闭或折叠时没有拖拽手柄', () => {
      mount({ defaults: { sidebar: { draggable: false } } });
      expect(screen.queryByTestId('admin-sidebar-resizer')).toBeNull();
    });

    it('内容区有且只有一个视觉隐藏的一级标题：当前页的菜单标题，没有匹配时用品牌名', async () => {
      const { rerender } = mount();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByTestId('admin-page-title').textContent).toBe('资产');
      await rerender({ url: '/not-in-menu' });
      expect(screen.getByTestId('admin-page-title').textContent).toBe('工作台');
    });

    it('品牌按宿主目录翻译时，没有菜单匹配的页面一级标题随语言切换', async () => {
      const i18n = createAdminI18n('zh-Hans');
      i18n.registerCatalog({ locale: 'zh-Hans', namespace: 'app', messages: { brand: '数据工作台' } });
      i18n.registerCatalog({ locale: 'en', namespace: 'app', messages: { brand: 'Data workbench' } });
      mount({ i18n, brand: { title: '工作台', titleKey: 'brand' } }, { url: '/not-in-menu' });
      expect(screen.getByTestId('admin-page-title').textContent).toBe('数据工作台');
      await act(async () => i18n.setLocale('en'));
      expect(screen.getByTestId('admin-page-title').textContent).toBe('Data workbench');
    });

    it('菜单项右侧可附加徽标', () => {
      mount({}, { slots: { 'menu-extra': ({ node }) => h('b', { 'data-testid': `badge-${node.id}` }, '3') } });
      expect(screen.getByTestId('badge-asset').textContent).toBe('3');
    });
  });

  describe('其他布局模式', () => {
    it('顶栏只高亮最精确的路由，查询参数不影响匹配', async () => {
      const nodes = [
        { id: 'specific', label: '用户设置', route: '/users/settings', testId: 'nav-specific' },
        { id: 'general', label: '用户列表', route: '/users', testId: 'nav-general' }
      ];
      const { rerender } = mount(
        { defaults: { app: { layout: 'header-nav' } } },
        { menu: nodes, url: '/users/settings' }
      );
      expect(screen.getByTestId('nav-specific').getAttribute('aria-current')).toBe('page');
      expect(screen.getByTestId('nav-general').getAttribute('aria-current')).toBeNull();
      await rerender({ url: '/users/settings/profile?tab=account#form' });
      expect(screen.getByTestId('nav-specific').getAttribute('aria-current')).toBe('page');
      expect(screen.getByTestId('nav-general').getAttribute('aria-current')).toBeNull();
    });

    it('切换到顶栏导航后仍能访问多层分组内的页面', async () => {
      const leaf = { id: 'leaf', label: '深层页面', route: '/deep', testId: 'nav-deep' };
      const nested = { id: 'nested', label: '孙分组', children: [leaf] };
      const group = { id: 'group', label: '子分组', children: [nested] };
      const nodes = [{ id: 'root', label: '根分组', children: [group] }];
      const { shell, navigated } = mount({}, { menu: nodes, url: '/deep' });
      expect(screen.getByTestId('nav-deep').getAttribute('href')).toBe('/deep');
      await act(() => shell.preferences.setPath('app.layout', 'header-nav'));
      const nav = within(screen.getByTestId('admin-header-menu'));
      const link = nav.getByRole('link', { name: '深层页面' });
      expect(link.getAttribute('href')).toBe('/deep');
      expect(link.getAttribute('aria-current')).toBe('page');
      expect(nav.queryByRole('link', { name: '子分组' })).toBeNull();
      await fireEvent.click(link);
      expect(navigated).toEqual(['/deep']);
    });

    it('header-nav：无侧栏，顶栏水平菜单（分组是下拉）', () => {
      mount({ defaults: { app: { layout: 'header-nav' } } });
      expect(screen.queryByTestId('admin-sidebar')).toBeNull();
      const nav = screen.getByTestId('admin-header-menu');
      expect(within(nav).getByRole('button', { name: /实体/ })).toBeTruthy();
      expect(screen.queryByTestId('admin-breadcrumb')).toBeNull();
      expect(screen.getByTestId('admin-header').textContent).toContain('工作台');
    });

    it('header-nav：点击水平菜单项导航，当前页高亮', async () => {
      const { navigated } = mount({ defaults: { app: { layout: 'header-nav' } } });
      const link = screen.getByTestId('nav-asset');
      expect(link.getAttribute('aria-current')).toBe('page');
      await fireEvent.click(screen.getByTestId('nav-search'));
      expect(navigated).toEqual(['/search']);
    });

    it('header-nav：当前页的水平菜单项带 btn-active，基础类不丢（类名拼接回归）', () => {
      mount({ defaults: { app: { layout: 'header-nav' } } });
      expect([...screen.getByTestId('nav-asset').classList]).toEqual(['btn', 'btn-ghost', 'btn-sm', 'btn-active']);
      expect([...screen.getByTestId('nav-search').classList]).toEqual(['btn', 'btn-ghost', 'btn-sm']);
    });

    it('header-sidebar-nav：Logo 与菜单开关在顶栏，开关折叠侧栏', async () => {
      const { shell } = mount({ defaults: { app: { layout: 'header-sidebar-nav' } } });
      expect(screen.getByTestId('admin-header').textContent).toContain('工作台');
      expect(within(screen.getByTestId('admin-sidebar')).queryByText('工作台')).toBeNull();
      await fireEvent.click(screen.getByTestId('admin-menu-toggle'));
      expect(shell.preferences.value.sidebar.collapsed).toBe(true);
    });

    it('侧栏被关闭时导航回退到顶栏水平菜单', () => {
      mount({ defaults: { sidebar: { enable: false } } });
      expect(screen.queryByTestId('admin-sidebar')).toBeNull();
      expect(screen.getByTestId('admin-header-menu')).toBeTruthy();
    });

    it('半深色：浅色主题下侧栏与顶栏带深色主题的 data-theme，切到深色主题或关掉开关后去掉', async () => {
      const { shell } = mount({ defaults: { theme: { name: 'light', semiDarkSidebar: true, semiDarkHeader: true } } });
      const themes = () =>
        ['admin-sidebar', 'admin-header'].map(id => screen.getByTestId(id).getAttribute('data-theme'));
      expect(themes()).toEqual(['dark', 'dark']);
      await act(() => shell.preferences.update({ theme: { name: 'dark' } }));
      expect(themes()).toEqual([null, null]);
      await act(() => shell.preferences.update({ theme: { name: 'light', semiDarkHeader: false } }));
      expect(themes()).toEqual(['dark', null]);
    });

    it('没有 Logo 时品牌区不渲染；有图片时显示图片', async () => {
      const { shell } = mount({ defaults: { logo: { enable: false } } });
      expect(screen.queryByText('工作台')).toBeNull();
      await act(() => shell.preferences.update({ logo: { enable: true, source: '/logo.svg', showText: false } }));
      expect(document.querySelector('img.admin-brand-logo')?.getAttribute('src')).toBe('/logo.svg');
      expect(screen.queryByText('工作台')).toBeNull();
    });

    it('点击品牌回到首页', async () => {
      const { navigated } = mount({ homeUrl: '/start' });
      await fireEvent.click(screen.getByText('工作台'));
      expect(navigated).toEqual(['/start']);
    });
  });

  describe('移动端', () => {
    it('侧栏是抽屉：默认关闭，菜单开关打开，遮罩与路由变化关闭', async () => {
      const { shell, rerender } = mount({}, {}, { mobile: true });
      const sidebar = screen.getByTestId('admin-sidebar');
      expect(screen.getByTestId('admin-shell').getAttribute('data-mobile')).toBe('true');
      expect(sidebar.getAttribute('data-open')).toBe('false');
      expect(screen.queryByTestId('admin-sidebar-toggle')).toBeNull();
      await fireEvent.click(screen.getByTestId('admin-menu-toggle'));
      expect(sidebar.getAttribute('data-open')).toBe('true');
      expect(screen.getByTestId('admin-menu-toggle').getAttribute('aria-expanded')).toBe('true');
      await fireEvent.click(document.querySelector('.admin-backdrop') as HTMLElement);
      expect(sidebar.getAttribute('data-open')).toBe('false');
      await act(() => shell.ui.setDrawer(true));
      await rerender({ url: '/search' });
      expect(sidebar.getAttribute('data-open')).toBe('false');
    });

    it('视口变化时即时切换', async () => {
      const { fakeWindow } = mount();
      expect(screen.getByTestId('admin-shell').getAttribute('data-mobile')).toBe('false');
      await act(() => fakeWindow.setMobile(true));
      expect(screen.getByTestId('admin-shell').getAttribute('data-mobile')).toBe('true');
    });
  });

  describe('顶栏疏密', () => {
    /** 可编程的 ResizeObserver：测试里手动触发回调，并记录观察 / 断开。 */
    class FakeResizeObserver {
      static instances: FakeResizeObserver[] = [];
      observed: Element[] = [];
      disconnected = false;
      constructor(readonly callback: () => void) {
        FakeResizeObserver.instances.push(this);
      }
      observe(target: Element): void {
        this.observed.push(target);
      }
      unobserve(): void {
        // 不使用
      }
      disconnect(): void {
        this.disconnected = true;
      }
    }
    const install = (): void => {
      FakeResizeObserver.instances = [];
      vi.stubGlobal('ResizeObserver', FakeResizeObserver);
      window.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
      document.documentElement.style.fontSize = '16px';
    };
    afterEach(() => {
      vi.unstubAllGlobals();
      document.documentElement.style.fontSize = '';
    });
    const observerOf = (header: HTMLElement): FakeResizeObserver | undefined =>
      FakeResizeObserver.instances.find(instance => instance.observed.includes(header));

    it('顶栏带 data-density：缺省完整，跟随外壳的疏密档', async () => {
      const { shell } = mount();
      const header = screen.getByTestId('admin-header');
      expect(header.getAttribute('data-density')).toBe('full');
      await act(() => shell.ui.setHeaderDensity('compact'));
      expect(header.getAttribute('data-density')).toBe('compact');
      await act(() => shell.ui.setHeaderDensity('minimal'));
      expect(header.getAttribute('data-density')).toBe('minimal');
    });

    it('观察顶栏自身的宽度：回报的疏密档写进外壳', async () => {
      install();
      const { shell } = mount();
      await nextTick();
      const header = screen.getByTestId('admin-header');
      const observer = observerOf(header);
      expect(observer).toBeDefined();
      for (const [width, density] of [
        [1200, 'full'],
        [900, 'compact'],
        [500, 'minimal']
      ] as const) {
        vi.spyOn(header, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, 56));
        await act(() => observer?.callback());
        expect(shell.ui.value.headerDensity).toBe(density);
        expect(header.getAttribute('data-density')).toBe(density);
      }
    });

    it('顶栏随内容最大化卸载时断开观察，再显示时重新观察', async () => {
      install();
      const { shell } = mount();
      await nextTick();
      const first = observerOf(screen.getByTestId('admin-header'));
      await act(() => shell.ui.toggleMaximize());
      expect(screen.queryByTestId('admin-header')).toBeNull();
      expect(first?.disconnected).toBe(true);
      await act(() => shell.ui.toggleMaximize());
      await nextTick();
      expect(observerOf(screen.getByTestId('admin-header'))?.disconnected).toBe(false);
    });
  });

  describe('内容区', () => {
    it('刷新计数变化重建内容区子树', async () => {
      const { shell } = mount();
      const before = screen.getByTestId('page');
      await act(() => shell.ui.refresh());
      expect(screen.getByTestId('page')).not.toBe(before);
    });

    it('刷新后默认插槽的内容一并重挂载（页签右键「刷新」重新挂载页面内容）', async () => {
      let mounts = 0;
      const Slotted = defineComponent({
        setup: () => {
          mounts += 1;
          const index = mounts;
          return () => h('p', { 'data-testid': 'slotted-content' }, `挂载 #${index}`);
        }
      });
      const { shell } = mount({}, { slots: { default: () => h(Slotted) } });
      expect(screen.getByTestId('slotted-content').textContent).toBe('挂载 #1');
      await act(() => shell.ui.refresh());
      expect(screen.getByTestId('slotted-content').textContent).toBe('挂载 #2');
    });

    it('路径变化重播进入动画，查询串变化不重播，首次渲染不播放', async () => {
      const { rerender } = mount();
      const page = screen.getByTestId('admin-page');
      expect(page.hasAttribute('data-entering')).toBe(false);
      await rerender({ url: '/entities/assets/Asset?page=2' });
      expect(page.hasAttribute('data-entering')).toBe(false);
      await rerender({ url: '/search' });
      expect(page.getAttribute('data-entering')).toBe('true');
    });

    it('导航中显示进度条；开启加载遮罩偏好时显示遮罩', async () => {
      const { shell } = mount({}, { navigating: true });
      expect(document.querySelector('.admin-progress')).toBeTruthy();
      expect(screen.queryByTestId('admin-loading-mask')).toBeNull();
      await act(() => shell.preferences.update({ transition: { loading: true } }));
      expect(screen.getByTestId('admin-loading-mask')).toBeTruthy();
      await act(() => shell.preferences.update({ transition: { progress: false } }));
      expect(document.querySelector('.admin-progress')).toBeNull();
    });

    it('内容最大化隐藏顶栏与侧栏', async () => {
      const { shell } = mount();
      await act(() => shell.ui.toggleMaximize());
      expect(screen.queryByTestId('admin-header')).toBeNull();
      expect(screen.queryByTestId('admin-sidebar')).toBeNull();
      expect(screen.getByTestId('admin-shell').getAttribute('data-maximized')).toBe('true');
    });
  });

  describe('状态栏', () => {
    const start = () => h('span', { 'data-testid': 'status-start' }, '分支：main');
    const end = () => h('span', { 'data-testid': 'status-end' }, '在线');
    const both = { slots: { 'status-bar-start': start, 'status-bar-end': end } };
    const LAYOUTS = ['sidebar-nav', 'header-sidebar-nav', 'header-nav'] as const;
    const follows = (earlier: HTMLElement, later: HTMLElement): boolean =>
      Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

    it('没有传入任何扩展位内容时不渲染状态栏，也不留下空地标', () => {
      const { shell } = mount();
      expect(screen.queryByTestId('admin-status-bar')).toBeNull();
      expect(screen.queryByRole('region', { name: '状态栏' })).toBeNull();
      expect(shell.layout.value.showStatusBar).toBe(false);
    });

    it('左右扩展位各传入内容：左侧内容在左容器、右侧内容在右容器，DOM 顺序左先右后', () => {
      mount({}, both);
      const bar = screen.getByTestId('admin-status-bar');
      const left = within(bar).getByTestId('admin-status-bar-start');
      const right = within(bar).getByTestId('admin-status-bar-end');
      expect(within(left).getByTestId('status-start').textContent).toBe('分支：main');
      expect(within(right).getByTestId('status-end').textContent).toBe('在线');
      expect(follows(left, right)).toBe(true);
      expect(bar.className).toBe('admin-status-bar');
      expect(left.className).toBe('admin-status-bar-start');
      expect(right.className).toBe('admin-status-bar-end');
    });

    it('只传入一侧时状态栏照常渲染，另一侧容器为空', () => {
      mount({}, { slots: { 'status-bar-end': end } });
      expect(screen.getByTestId('admin-status-bar-start').childElementCount).toBe(0);
      expect(within(screen.getByTestId('admin-status-bar-end')).getByTestId('status-end')).toBeTruthy();
      cleanup();
      mount({}, { slots: { 'status-bar-start': start } });
      expect(within(screen.getByTestId('admin-status-bar-start')).getByTestId('status-start')).toBeTruthy();
      expect(screen.getByTestId('admin-status-bar-end').childElementCount).toBe(0);
    });

    it('扩展位内容后到时出现、撤走后消失，状态栏随之渲染与卸载', async () => {
      const { rerender } = mount();
      expect(screen.queryByTestId('admin-status-bar')).toBeNull();
      await rerender({ slots: { 'status-bar-end': end } });
      expect(screen.getByTestId('admin-status-bar')).toBeTruthy();
      await rerender({ slots: {} });
      expect(screen.queryByTestId('admin-status-bar')).toBeNull();
    });

    it('三种布局模式下都渲染状态栏，且位于内容列、在内容区与页脚之后', async () => {
      const { shell } = mount({ defaults: { footer: { enable: true } } }, both);
      for (const mode of LAYOUTS) {
        await act(() => shell.preferences.setPath('app.layout', mode));
        const bar = screen.getByTestId('admin-status-bar');
        expect(bar.closest('#layout-container'), mode).toBeTruthy();
        expect(follows(screen.getByTestId('admin-page'), bar), mode).toBe(true);
        expect(follows(screen.getByTestId('admin-header'), bar), mode).toBe(true);
      }
    });

    it('页脚开启时状态栏在页脚之后；内容最大化隐藏页脚，状态栏仍在', async () => {
      const { shell } = mount({ defaults: { footer: { enable: true } } }, both);
      const bar = (): HTMLElement => screen.getByTestId('admin-status-bar');
      expect(follows(screen.getByTestId('admin-footer'), bar())).toBe(true);
      await act(() => shell.ui.toggleMaximize());
      expect(screen.queryByTestId('admin-footer')).toBeNull();
      expect(bar()).toBeTruthy();
      await act(() => shell.ui.toggleMaximize());
    });

    it('窄屏（移动端）下显示状态栏', async () => {
      const { fakeWindow } = mount({}, both);
      await act(() => fakeWindow.setMobile(true));
      expect(screen.getByTestId('admin-shell').getAttribute('data-mobile')).toBe('true');
      expect(screen.getByTestId('admin-status-bar')).toBeTruthy();
      cleanup();
      mount({}, both, { mobile: true });
      expect(screen.getByTestId('admin-status-bar')).toBeTruthy();
    });

    it('状态栏是带可访问名称的 region 地标，名称是本地化文案并随语言切换', async () => {
      const i18n = createAdminI18n('zh-Hans');
      mount({ i18n }, both);
      const bar = screen.getByRole('region', { name: '状态栏' });
      expect(bar).toBe(screen.getByTestId('admin-status-bar'));
      await act(async () => i18n.setLocale('en'));
      expect(screen.getByRole('region', { name: 'Status bar' })).toBe(bar);
      expect(screen.queryByRole('region', { name: '状态栏' })).toBeNull();
    });

    it('焦点顺序与视觉顺序一致：页脚链接之后依次是状态栏左侧、右侧', () => {
      const focusable = {
        slots: {
          'status-bar-start': () => h('button', { type: 'button' }, '分支：main'),
          'status-bar-end': () => h('button', { type: 'button' }, '在线')
        }
      };
      mount(
        { defaults: { footer: { enable: true }, copyright: { icp: '京ICP备1号', icpLink: 'https://beian.test' } } },
        focusable
      );
      const container = document.getElementById('layout-container') as HTMLElement;
      const tabbable = [...container.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')];
      const footerLink = within(screen.getByTestId('admin-footer')).getByRole('link', { name: '京ICP备1号' });
      const left = within(screen.getByTestId('admin-status-bar-start')).getByRole('button');
      const right = within(screen.getByTestId('admin-status-bar-end')).getByRole('button');
      expect(tabbable.slice(-2)).toEqual([left, right]);
      expect(tabbable.indexOf(footerLink)).toBeLessThan(tabbable.indexOf(left));
      expect(container.querySelector('[tabindex]:not([tabindex="-1"]):not([tabindex="0"])')).toBeNull();
    });

    it('状态栏组件可脱离 AdminLayout 单独使用：左右扩展位决定是否渲染', async () => {
      const { shell } = createTestShell<Component>({ brand: { title: '工作台' } });
      renderWithShell(shell, { render: () => h(StatusBar, null, { end }) });
      expect(within(screen.getByTestId('admin-status-bar-end')).getByTestId('status-end')).toBeTruthy();
      expect(shell.layout.value.showStatusBar).toBe(true);
      cleanup();
      renderWithShell(shell, { render: () => h(StatusBar) });
      await nextTick();
      expect(screen.queryByTestId('admin-status-bar')).toBeNull();
      expect(shell.layout.value.showStatusBar).toBe(false);
    });

    it('布局卸载后状态栏内容标记复位，换一个布局重新挂载不残留', () => {
      const { shell, wrapper } = mount({}, both);
      expect(shell.ui.value.hasStatusBar).toBe(true);
      wrapper.unmount();
      expect(shell.ui.value.hasStatusBar).toBe(false);
    });
  });

  describe('页脚与水印', () => {
    it('页脚显示版权，公司名缺省为应用名，备案号带链接', async () => {
      const { shell } = mount({ defaults: { footer: { enable: true } } });
      expect(screen.getByTestId('admin-footer').textContent).toContain('© ');
      expect(screen.getByTestId('admin-footer').textContent).toContain('工作台');
      await act(() =>
        shell.preferences.update({
          copyright: { companyName: '某某公司', companySiteLink: 'https://x.test', icp: '京ICP备1号' }
        })
      );
      const footer = screen.getByTestId('admin-footer');
      expect(footer.textContent).toContain('某某公司');
      expect(within(footer).getByRole('link', { name: '京ICP备1号' }).getAttribute('href')).toBe('https://x.test');
      await act(() => shell.preferences.update({ copyright: { enable: false } }));
      expect(screen.getByTestId('admin-footer').textContent).toBe('');
    });

    it('页脚固定随偏好切换：data-fixed 跟随 footer.fixed', async () => {
      const { shell } = mount({ defaults: { footer: { enable: true } } });
      expect(screen.getByTestId('admin-footer').getAttribute('data-fixed')).toBe('false');
      await act(() => shell.preferences.update({ footer: { fixed: true } }));
      expect(screen.getByTestId('admin-footer').getAttribute('data-fixed')).toBe('true');
    });

    it('水印随偏好显隐', async () => {
      const { shell } = mount();
      expect(screen.queryByTestId('admin-watermark')).toBeNull();
      await act(() => shell.preferences.update({ app: { watermark: true, watermarkContent: '机密' } }));
      expect(screen.getByTestId('admin-watermark')).toBeTruthy();
      expect(decodeURIComponent(shell.watermark.value)).toContain('机密');
    });
  });
});

describe('AdminLayout：面包屑', () => {
  it('上级项是链接，点击由外壳接管为 SPA 导航；当前项不是链接', async () => {
    const { navigated } = mount({ defaults: { breadcrumb: { showHome: true } } });
    const links = within(screen.getByTestId('admin-breadcrumb')).getAllByRole('link');
    expect(links.map(link => link.getAttribute('href'))).toEqual(['/']);
    expect(await fireEvent.click(links[0])).toBe(false);
    expect(navigated).toEqual(['/']);
    expect(within(screen.getByTestId('admin-breadcrumb')).getByText('资产').getAttribute('aria-current')).toBe('page');
  });

  it('只有一级且偏好要求隐藏时不渲染', async () => {
    const { rerender } = mount({ defaults: { breadcrumb: { hideOnlyOne: true } } });
    expect(screen.getByTestId('admin-breadcrumb')).toBeTruthy();
    await rerender({ menu: [{ id: 'search', label: '搜索', route: '/search' }], url: '/search' });
    expect(screen.queryByTestId('admin-breadcrumb')).toBeNull();
  });
});
