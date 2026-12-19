import { afterEach, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';
import { act, fireEvent, screen, waitFor, within } from './queries.js';
import { cleanup, mount } from './test-utils.js';

afterEach(cleanup);

/** 经 ui-sdk 下拉的触发按钮与选项选值：选项按显示文字定位。 */
async function choose(testId: string, label: string | RegExp): Promise<void> {
  await fireEvent.click(screen.getByTestId(testId));
  await waitFor(() => expect(screen.queryAllByRole('option').length).toBeGreaterThan(0));
  const item = screen.getAllByRole('option').find(option => option.textContent?.trim().match(label));
  await fireEvent.click(item!);
}

const openDrawer = async (shell: ReturnType<typeof mount>['shell']): Promise<HTMLElement> => {
  await act(() => shell.ui.setPreferencesOpen(true));
  return screen.getByTestId('admin-preferences');
};

describe('PreferencesDrawer', () => {
  describe('桌面端：停靠在右侧的非模态面板', () => {
    it('关着时不渲染；打开后是外壳根下的 aside（占据右侧一列，不是浮层），页面保持可操作', async () => {
      const { shell } = mount();
      expect(screen.queryByTestId('admin-preferences')).toBeNull();
      const panel = await openDrawer(shell);
      expect(panel.tagName).toBe('ASIDE');
      expect(panel.classList.contains('admin-prefs-panel')).toBe(true);
      expect(panel.parentElement).toBe(screen.getByTestId('admin-shell'));
      expect(panel.getAttribute('aria-labelledby')).toBe('admin-prefs-title');
      expect(within(panel).getByRole('heading', { name: '偏好设置' })).toBeTruthy();
      expect(document.querySelector('dialog[open]')).toBeNull();
      expect(screen.getByTestId('page').closest('[inert]')).toBeNull();
    });

    it('关闭按钮关闭面板，面板随即从文档里移走', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-close'));
      expect(shell.ui.value.preferencesOpen).toBe(false);
      expect(screen.queryByTestId('admin-preferences')).toBeNull();
    });

    it('焦点在面板里按 Esc 关闭；焦点在面板外的 Esc、已被控件处理（defaultPrevented）的 Esc 都不关闭', async () => {
      const { shell } = mount();
      const panel = await openDrawer(shell);
      await fireEvent.keyDown(screen.getByTestId('page'), { key: 'Escape' });
      expect(shell.ui.value.preferencesOpen).toBe(true);
      const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      handled.preventDefault();
      await act(() => void screen.getByTestId('pref-reset').dispatchEvent(handled));
      expect(shell.ui.value.preferencesOpen).toBe(true);
      await fireEvent.keyDown(screen.getByTestId('pref-reset'), { key: 'Escape' });
      expect(shell.ui.value.preferencesOpen).toBe(false);
      expect(panel.isConnected).toBe(false);
    });

    it('焦点丢失（落回 body，比如刚点过的控件随重排消失）时按 Esc 也关闭，键盘用户不会因此关不掉面板', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(shell.ui.value.preferencesOpen).toBe(false);
    });

    it('打开时焦点移到面板标题；关闭后还给打开前聚焦的元素', async () => {
      const { shell } = mount();
      const opener = screen.getByTestId('admin-widget-preferences');
      opener.focus();
      const panel = await openDrawer(shell);
      expect(document.activeElement).toBe(within(panel).getByRole('heading', { name: '偏好设置' }));
      await fireEvent.click(screen.getByTestId('pref-close'));
      expect(document.activeElement).toBe(opener);
    });

    it('点击面板自身或内容都不会关闭（没有背景可点）', async () => {
      const { shell } = mount();
      const panel = await openDrawer(shell);
      await fireEvent.click(panel);
      await fireEvent.click(screen.getByTestId('pref-reset'));
      expect(shell.ui.value.preferencesOpen).toBe(true);
    });

    it('顶栏的偏好按钮是开关：再点一次关闭，aria-expanded 跟随', async () => {
      const { shell } = mount();
      const button = screen.getByTestId('admin-widget-preferences');
      expect(button.getAttribute('aria-expanded')).toBe('false');
      await fireEvent.click(button);
      expect(shell.ui.value.preferencesOpen).toBe(true);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      await fireEvent.click(button);
      expect(shell.ui.value.preferencesOpen).toBe(false);
      expect(button.getAttribute('aria-expanded')).toBe('false');
    });

    it('页签选择在关闭再打开之后保留', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      await fireEvent.click(screen.getByTestId('pref-close'));
      await openDrawer(shell);
      expect(screen.getByTestId('pref-tab-layout').getAttribute('aria-selected')).toBe('true');
    });
  });

  describe('移动端：覆盖在页面上的 ui-sdk 模态抽屉', () => {
    const mountMobile = () => mount({}, {}, { mobile: true });
    const openMobile = async (shell: ReturnType<typeof mount>['shell']): Promise<HTMLElement> => {
      await act(() => shell.ui.setPreferencesOpen(true));
      // ui-sdk 抽屉先挂出容器（hidden），下一帧才显示、绑定 Esc 与点击背景
      await waitFor(() => expect(screen.queryByTestId('admin-preferences')?.hasAttribute('hidden')).toBe(false));
      return screen.getByTestId('admin-preferences');
    };

    it('打开时是 ui-sdk 抽屉，由标题命名；关闭按钮关闭并撤走内容', async () => {
      const { shell } = mountMobile();
      expect(screen.queryByTestId('admin-preferences')).toBeNull();
      const drawer = await openMobile(shell);
      expect(drawer.getAttribute('data-slot')).toBe('drawer-content');
      expect(drawer.getAttribute('aria-labelledby')).toBe('admin-prefs-title');
      expect(within(drawer).getByRole('heading', { name: '偏好设置' })).toBeTruthy();
      await fireEvent.click(screen.getByTestId('pref-close'));
      expect(shell.ui.value.preferencesOpen).toBe(false);
      await waitFor(() => expect(screen.queryByTestId('admin-preferences')).toBeNull());
    });

    it('Esc 把关闭回写给界面状态；之后可以再次打开', async () => {
      const { shell } = mountMobile();
      const drawer = await openMobile(shell);
      await fireEvent.keyDown(drawer, { key: 'Escape' });
      expect(shell.ui.value.preferencesOpen).toBe(false);
      await waitFor(() => expect(screen.queryByTestId('admin-preferences')).toBeNull());
      await openMobile(shell);
      expect(shell.ui.value.preferencesOpen).toBe(true);
    });

    it('点击背景关闭，点击内容不关闭', async () => {
      const { shell } = mountMobile();
      await openMobile(shell);
      await fireEvent.click(screen.getByTestId('pref-reset'));
      expect(shell.ui.value.preferencesOpen).toBe(true);
      const backdrop = document.querySelector<HTMLElement>('[data-slot="drawer-backdrop"]')!;
      await fireEvent.pointerDown(backdrop);
      await fireEvent.pointerUp(backdrop);
      await fireEvent.click(backdrop);
      expect(shell.ui.value.preferencesOpen).toBe(false);
    });

    it('页签是 ui-sdk 页签：方向键在页签间移动并选中，选中页签的面板显示对应分组', async () => {
      const { shell } = mountMobile();
      await openMobile(shell);
      const first = screen.getByTestId('pref-tab-appearance');
      expect(first.getAttribute('aria-selected')).toBe('true');
      first.focus();
      await fireEvent.keyDown(first, { key: 'ArrowRight' });
      const second = screen.getAllByRole('tab')[1];
      expect(second.getAttribute('aria-selected')).toBe('true');
      expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(second.id);
    });
  });

  describe('跨过移动端断点', () => {
    it('打开着的偏好面板随视口变窄由停靠面板换成模态抽屉，变宽时换回，打开状态与所在页签都不丢', async () => {
      const { shell, fakeWindow } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      await act(() => fakeWindow.setMobile(true));
      await waitFor(() =>
        expect(screen.getByTestId('admin-preferences').getAttribute('data-slot')).toBe('drawer-content')
      );
      expect(shell.ui.value.preferencesOpen).toBe(true);
      expect(screen.getByTestId('pref-tab-layout').getAttribute('aria-selected')).toBe('true');
      await act(() => fakeWindow.setMobile(false));
      expect(screen.getByTestId('admin-preferences').tagName).toBe('ASIDE');
      expect(shell.ui.value.preferencesOpen).toBe(true);
      expect(screen.getByTestId('pref-tab-layout').getAttribute('aria-selected')).toBe('true');
    });
  });

  it('五个页签；切换页签显示对应分组', async () => {
    const { shell } = mount();
    const drawer = await openDrawer(shell);
    expect(
      within(drawer)
        .getAllByRole('tab')
        .map(tab => tab.textContent)
    ).toEqual(['外观', '布局', '快捷键', '通用', '拓展']);
    expect(within(drawer).getByRole('heading', { name: '主题' })).toBeTruthy();
    await fireEvent.click(screen.getByTestId('pref-tab-layout'));
    expect(within(drawer).getByRole('heading', { name: '布局模式' })).toBeTruthy();
    expect(screen.getByTestId('pref-tab-layout').getAttribute('aria-selected')).toBe('true');
    await fireEvent.click(screen.getByTestId('pref-tab-extension'));
    expect(within(drawer).getByText('没有可配置的扩展项')).toBeTruthy();
  });

  describe('控件写入偏好', () => {
    it('开关', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-app.compact'));
      expect(shell.preferences.value.app.compact).toBe(true);
      expect(document.documentElement.getAttribute('data-compact')).toBeNull();
    });

    it('主题网格：点击卡片切换主题', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      expect(screen.getByTestId('pref-theme-system').getAttribute('aria-pressed')).toBe('true');
      await fireEvent.click(screen.getByTestId('pref-theme-dark'));
      expect(shell.preferences.value.theme.name).toBe('dark');
      expect(screen.getByTestId('pref-theme-dark').getAttribute('data-theme')).toBe('dark');
      expect(screen.getByTestId('pref-theme-system').getAttribute('data-theme')).toBeNull();
    });

    it('主色：预设、取色器（ui-sdk 取色面板）与清除', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getAllByTestId('pref-color-preset')[1]);
      expect(shell.preferences.value.theme.colorPrimary).toBe('#7c3aed');
      const field = screen.getByTestId('pref-color-input') as HTMLInputElement;
      expect(field.type).not.toBe('color');
      await fireEvent.change(field, { target: { value: '#ff0000' } });
      await fireEvent.keyDown(field, { key: 'Enter' });
      expect(shell.preferences.value.theme.colorPrimary).toBe('#ff0000');
      await fireEvent.click(screen.getByRole('button', { name: '打开取色面板' }));
      await waitFor(() => expect(document.querySelector('[data-slot="color-picker-area"]')).not.toBeNull());
      await fireEvent.click(screen.getByTestId('pref-color-reset'));
      expect(shell.preferences.value.theme.colorPrimary).toBe('');
      expect(screen.queryByTestId('pref-color-reset')).toBeNull();
    });

    it('可空分段：选圆角，再选「默认」回到 null', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-theme.radius-0.5'));
      expect(shell.preferences.value.theme.radius).toBe('0.5');
      expect(screen.getByTestId('pref-theme.radius-0.5').getAttribute('aria-pressed')).toBe('true');
      await fireEvent.click(screen.getByTestId('pref-theme.radius-default'));
      expect(shell.preferences.value.theme.radius).toBeNull();
    });

    it('数字：失焦 / 回车提交并夹取；清空可空数字写 null；非法输入还原', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      const size = screen.getByTestId('pref-theme.fontSize') as HTMLInputElement;
      await fireEvent.change(size, { target: { value: '18' } });
      expect(shell.preferences.value.theme.fontSize).toBeNull();
      await fireEvent.blur(size);
      expect(shell.preferences.value.theme.fontSize).toBe(18);
      await fireEvent.change(size, { target: { value: '99' } });
      await fireEvent.keyDown(size, { key: 'Enter' });
      expect(shell.preferences.value.theme.fontSize).toBe(22);
      expect(size.value).toBe('22');
      await fireEvent.change(size, { target: { value: '' } });
      await fireEvent.blur(size);
      expect(shell.preferences.value.theme.fontSize).toBeNull();
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      const width = screen.getByTestId('pref-sidebar.width') as HTMLInputElement;
      await fireEvent.change(width, { target: { value: '' } });
      await fireEvent.blur(width);
      expect(width.value).toBe('240');
      await fireEvent.change(width, { target: { value: '-' } });
      await fireEvent.blur(width);
      expect(width.value).toBe('240');
    });

    it('分段按钮与页签的激活态类名完整（类名拼接回归）', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      expect([...screen.getByTestId('pref-tab-appearance').classList]).toEqual(['tab', 'tab-active']);
      expect([...screen.getByTestId('pref-tab-layout').classList]).toEqual(['tab']);
      expect([...screen.getByTestId('pref-theme.radius-default').classList]).toEqual([
        'btn',
        'btn-xs',
        'join-item',
        'btn-primary'
      ]);
      expect([...screen.getByTestId('pref-theme.radius-0.5').classList]).toEqual(['btn', 'btn-xs', 'join-item']);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      expect([...screen.getByTestId('pref-tab-layout').classList]).toEqual(['tab', 'tab-active']);
      expect([...screen.getByTestId('pref-tab-appearance').classList]).toEqual(['tab']);
    });

    it('数字：当前值已在上限时输入越界值，提交后输入框回到被约束的值', async () => {
      const { shell } = mount({ defaults: { theme: { fontSize: 22 } } });
      await openDrawer(shell);
      const size = screen.getByTestId('pref-theme.fontSize') as HTMLInputElement;
      expect(size.value).toBe('22');
      await fireEvent.change(size, { target: { value: '99' } });
      await fireEvent.keyDown(size, { key: 'Enter' });
      expect(shell.preferences.value.theme.fontSize).toBe(22);
      expect(size.value).toBe('22');
    });

    it('下拉（ui-sdk 下拉）与卡片', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      await fireEvent.click(screen.getByTestId('pref-app.layout-header-nav'));
      expect(shell.preferences.value.app.layout).toBe('header-nav');
      await choose('pref-tabbar.persist', '本机长期');
      expect(shell.preferences.value.tabbar.persist).toBe('local');
      await fireEvent.click(screen.getByTestId('pref-tabbar.styleType-card'));
      expect(shell.preferences.value.tabbar.styleType).toBe('card');
    });

    it('切换动画：六张卡片（无动画在最前）点选写入偏好；没有单独的启用开关', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-general'));
      const cards = [
        ...screen.getByTestId('pref-row-transition.name').querySelectorAll('[data-testid^="pref-transition.name-"]')
      ];
      expect(cards.map(card => card.getAttribute('data-testid')?.replace('pref-transition.name-', ''))).toEqual([
        'none',
        'fade',
        'fade-slide',
        'fade-up',
        'fade-down',
        'fade-scale'
      ]);
      expect(cards.map(card => card.textContent?.trim())).toEqual(['无动画', '淡入', '滑入', '上浮', '下沉', '缩放']);
      expect(screen.getByTestId('pref-transition.name-fade-slide').getAttribute('aria-pressed')).toBe('true');
      await fireEvent.click(screen.getByTestId('pref-transition.name-none'));
      expect(shell.preferences.value.transition.name).toBe('none');
      expect(screen.getByTestId('pref-transition.name-none').getAttribute('aria-pressed')).toBe('true');
      await fireEvent.click(screen.getByTestId('pref-transition.name-fade-scale'));
      expect(shell.preferences.value.transition.name).toBe('fade-scale');
      expect(screen.queryByTestId('pref-transition.enable')).toBeNull();
    });

    it('文本：失焦提交，回车提交', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-general'));
      await fireEvent.click(screen.getByTestId('pref-app.watermark'));
      const input = screen.getByTestId('pref-app.watermarkContent') as HTMLInputElement;
      await fireEvent.change(input, { target: { value: '机密' } });
      await fireEvent.blur(input);
      expect(shell.preferences.value.app.watermarkContent).toBe('机密');
      await fireEvent.change(input, { target: { value: '内部' } });
      await fireEvent.keyDown(input, { key: 'Enter' });
      expect(shell.preferences.value.app.watermarkContent).toBe('内部');
    });

    it('依赖项在父开关关闭时禁用', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      expect((screen.getByTestId('pref-breadcrumb.hideOnlyOne') as HTMLInputElement).disabled).toBe(false);
      await fireEvent.click(screen.getByTestId('pref-breadcrumb.enable'));
      expect((screen.getByTestId('pref-breadcrumb.hideOnlyOne') as HTMLInputElement).disabled).toBe(true);
      expect(shell.preferences.value.breadcrumb.enable).toBe(false);
    });

    it('语言与时区下拉', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-general'));
      await choose('pref-app.timezone', /^Tokyo/);
      expect(shell.preferences.value.app.timezone).toBe('Asia/Tokyo');
      await fireEvent.click(screen.getByTestId('pref-app.locale'));
      await waitFor(() => expect(screen.queryAllByRole('option').length).toBeGreaterThan(0));
      expect(screen.getAllByRole('option').map(option => option.textContent?.trim())).toEqual([
        '跟随运行时',
        'English',
        '简体中文'
      ]);
    });
  });

  describe('顶栏部件列表', () => {
    const widgetKeys = () =>
      within(screen.getByTestId('pref-widgets'))
        .getAllByTestId(/^pref-widget-(?!toggle)/)
        .map(row => row.getAttribute('data-testid')?.replace('pref-widget-', ''));

    it('方向键调整顺序', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      expect(widgetKeys()[0]).toBe('search');
      await fireEvent.keyDown(screen.getByTestId('pref-widget-search'), { key: 'ArrowDown' });
      expect(shell.preferences.value.widget.order.slice(0, 2)).toEqual(['language', 'search']);
      await fireEvent.keyDown(screen.getByTestId('pref-widget-search'), { key: 'ArrowUp' });
      expect(shell.preferences.value.widget.order[0]).toBe('search');
    });

    /** 给部件列表铺一份假布局：happy-dom 没有排版，行高 30、间距 10，中心依次是 15 / 55 / 95 …… */
    const layOut = () => {
      const list = within(screen.getByTestId('pref-widgets')).getAllByRole('list')[0];
      const rows = [...list.children] as HTMLElement[];
      list.style.rowGap = '10px';
      vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, rows.length * 40));
      for (const [index, row] of rows.entries()) {
        vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 40, 300, 30));
      }
      return { list, rows };
    };
    const dragEvent = (type: string, dataTransfer: DataTransfer | null, clientY = 0) =>
      Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientY }), { dataTransfer });
    const newTransfer = () => {
      const dataTransfer = new DataTransfer();
      vi.spyOn(dataTransfer, 'setDragImage').mockImplementation(() => undefined);
      return dataTransfer;
    };

    it('HTML5 拖放：与页签栏一样在原位留占位、相邻行滑动让位，放下才提交', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      const { list, rows } = layOut();
      const dataTransfer = newTransfer();
      const lock = screen.getByTestId('pref-widget-lock');
      await fireEvent(lock, dragEvent('dragstart', dataTransfer, 255));
      expect(list.hasAttribute('data-reordering')).toBe(false);
      await fireEvent(screen.getByTestId('pref-widget-search'), dragEvent('dragover', dataTransfer, 5));
      expect(list.getAttribute('data-reordering')).toBe('y');
      expect(lock.hasAttribute('data-reorder-placeholder')).toBe(true);
      expect(rows.map(row => row.style.getPropertyValue('--admin-reorder-offset'))).toEqual([
        '40px',
        '40px',
        '40px',
        '40px',
        '40px',
        '40px',
        '-240px',
        '0px'
      ]);
      // 预览期间不改偏好
      expect(shell.preferences.value.widget.order[0]).toBe('search');
      await fireEvent(list, dragEvent('drop', dataTransfer, 5));
      expect(shell.preferences.value.widget.order.slice(0, 2)).toEqual(['lock', 'search']);
      expect(list.hasAttribute('data-reordering')).toBe(false);
      expect(widgetKeys().slice(0, 2)).toEqual(['lock', 'search']);
    });

    it('拖到第一行之上、指针越出部件区（落在本区块标题上）再放手，照样排到最前', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      const { list } = layOut();
      const dataTransfer = newTransfer();
      await fireEvent(screen.getByTestId('pref-widget-lock'), dragEvent('dragstart', dataTransfer, 255));
      await fireEvent(screen.getByTestId('pref-widget-search'), dragEvent('dragover', dataTransfer, 5));
      // 指针停在抽屉顶边附近时浏览器会自动上滚抽屉，列表从静止的指针下移走：指针此刻在列表之上、部件区之外
      const heading = screen.getByRole('heading', { level: 3, name: '顶栏部件' });
      expect(screen.getByTestId('pref-widgets').contains(heading)).toBe(false);
      await fireEvent(heading, dragEvent('dragover', dataTransfer, -6));
      await fireEvent(heading, dragEvent('drop', dataTransfer, -6));
      expect(shell.preferences.value.widget.order.slice(0, 2)).toEqual(['lock', 'search']);
      expect(list.hasAttribute('data-reordering')).toBe(false);
      expect(widgetKeys().slice(0, 2)).toEqual(['lock', 'search']);
    });

    it('拖放被中止（dragend）时撤销占位，不改顺序', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      const { list } = layOut();
      const dataTransfer = newTransfer();
      await fireEvent(screen.getByTestId('pref-widget-lock'), dragEvent('dragstart', dataTransfer, 255));
      await fireEvent(screen.getByTestId('pref-widget-search'), dragEvent('dragover', dataTransfer, 5));
      await fireEvent(screen.getByTestId('pref-widget-lock'), dragEvent('dragend', dataTransfer, 5));
      expect(list.hasAttribute('data-reordering')).toBe(false);
      expect(screen.getByTestId('pref-widget-lock').hasAttribute('data-reorder-placeholder')).toBe(false);
      await fireEvent(list, dragEvent('drop', dataTransfer, 5));
      expect(shell.preferences.value.widget.order[0]).toBe('search');
    });

    it('拖放期间偏好被改动（比如在别的标签里）时撤销占位', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      const { list } = layOut();
      const dataTransfer = newTransfer();
      await fireEvent(screen.getByTestId('pref-widget-lock'), dragEvent('dragstart', dataTransfer, 255));
      await fireEvent(screen.getByTestId('pref-widget-search'), dragEvent('dragover', dataTransfer, 5));
      await act(() => shell.preferences.setPath('app.compact', true));
      expect(list.hasAttribute('data-reordering')).toBe(false);
    });

    it('开始拖拽时写入拖拽数据（Firefox 没有数据就不会启动拖放）', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      layOut();
      const dataTransfer = newTransfer();
      await fireEvent(screen.getByTestId('pref-widget-lock'), dragEvent('dragstart', dataTransfer, 255));
      expect(dataTransfer.getData('text/plain')).toBe('lock');
      expect(dataTransfer.effectAllowed).toBe('move');
      expect(dataTransfer.setDragImage).toHaveBeenCalledOnce();
    });

    it('关闭抽屉（列表卸载）后解绑拖放：留在旧列表上的行不再响应拖动', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      const { list, rows } = layOut();
      await act(() => shell.ui.setPreferencesOpen(false));
      expect(list.isConnected).toBe(false);
      const dataTransfer = newTransfer();
      rows[6].dispatchEvent(dragEvent('dragstart', dataTransfer, 255));
      expect(dataTransfer.getData('text/plain')).toBe('');
      expect(dataTransfer.setDragImage).not.toHaveBeenCalled();
    });

    it('登记的自定义部件出现在列表里：可排序、不可隐藏，经 header-widget 插槽显示在顶栏', async () => {
      const { shell } = mount(
        {
          widgets: [
            { key: 'sync', label: '检查更新', pinned: true },
            { key: 'presence', label: '在线成员' }
          ]
        },
        { slots: { 'header-widget': ({ widget }) => h('i', { 'data-testid': `custom-${widget}` }, widget) } }
      );
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      expect(widgetKeys().slice(-3)).toEqual(['sync', 'presence', 'preferences']);
      expect(within(screen.getByTestId('pref-widget-sync')).getByText('检查更新')).toBeTruthy();
      const toggle = screen.getByTestId('pref-widget-toggle-sync') as HTMLButtonElement;
      expect(toggle.disabled).toBe(true);
      expect(toggle.title).toBe('此项不可隐藏');
      expect((screen.getByTestId('pref-widget-toggle-presence') as HTMLButtonElement).disabled).toBe(false);
      await fireEvent.keyDown(screen.getByTestId('pref-widget-sync'), { key: 'ArrowUp' });
      expect(shell.preferences.value.widget.order.slice(-3)).toEqual(['lock', 'presence', 'preferences']);
      const header = screen.getByTestId('admin-widgets');
      expect([...header.querySelectorAll('[data-testid^="custom-"]')].map(node => node.textContent)).toEqual([
        'sync',
        'presence'
      ]);
      await fireEvent.click(screen.getByTestId('pref-widget-toggle-presence'));
      expect(shell.preferences.value.widget.hidden).toEqual(['presence']);
      expect(header.querySelector('[data-testid="custom-presence"]')).toBeNull();
      expect(header.querySelector('[data-testid="custom-sync"]')).toBeTruthy();
    });

    it('部件名随语言切换（名称经外壳翻译，不在模板里调用 t）', async () => {
      const { shell } = mount({ defaults: { widget: { hidden: ['lock'] } } });
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      expect(screen.getByTestId('pref-widget-search').textContent).toContain('搜索');
      expect(screen.getByTestId('pref-widget-lock').textContent).toContain('锁屏');
      await act(async () => shell.i18n.setLocale('en'));
      expect(screen.getByTestId('pref-widget-search').textContent).toContain('Search');
      expect(screen.getByTestId('pref-widget-lock').textContent).toContain('Lock screen');
    });

    it('隐藏与恢复部件；设置入口不可隐藏', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      expect((screen.getByTestId('pref-widget-toggle-preferences') as HTMLButtonElement).disabled).toBe(true);
      await fireEvent.click(screen.getByTestId('pref-widget-toggle-lock'));
      expect(shell.preferences.value.widget.hidden).toEqual(['lock']);
      expect(screen.queryByTestId('admin-widget-lock')).toBeNull();
      await fireEvent.click(screen.getByTestId('pref-widget-toggle-lock'));
      expect(shell.preferences.value.widget.hidden).toEqual([]);
      expect(screen.getByTestId('admin-widget-lock')).toBeTruthy();
    });

    /** 给两个列表铺假布局：可见行中心 15 / 55 / ……，已隐藏列表紧挨在其下方。 */
    const layOutBoth = () => {
      const [visible, hidden] = [...screen.getByTestId('pref-widgets').querySelectorAll<HTMLElement>('ul')];
      const visibleRows = [...visible.children] as HTMLElement[];
      const hiddenRows = [...hidden.children] as HTMLElement[];
      vi.spyOn(visible, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, visibleRows.length * 40));
      visibleRows.forEach((row, index) =>
        vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 40, 300, 30))
      );
      const hiddenTop = visibleRows.length * 40 + 20;
      vi.spyOn(hidden, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, hiddenTop, 300, hiddenRows.length * 40));
      hiddenRows.forEach((row, index) =>
        vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, hiddenTop + index * 40, 300, 30))
      );
      return { visible, hidden, hiddenTop };
    };

    it('拖到「已隐藏」列表上放下即隐藏；隐藏的行拖回可见列表放下即显示', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      const dataTransfer = newTransfer();

      // 空态：隐藏列表里只有「拖到这里隐藏」占位行
      expect(screen.getByText('拖到这里隐藏')).toBeTruthy();
      const { visible, hidden, hiddenTop } = layOutBoth();
      await fireEvent(screen.getByTestId('pref-widget-lock'), dragEvent('dragstart', dataTransfer, 255));
      await fireEvent(visible, dragEvent('dragover', dataTransfer, hiddenTop + 15));
      expect(hidden.hasAttribute('data-reorder-sink')).toBe(true);
      expect(visible.hasAttribute('data-reordering')).toBe(false);
      await fireEvent(visible, dragEvent('drop', dataTransfer, hiddenTop + 15));
      expect(shell.preferences.value.widget.hidden).toEqual(['lock']);
      expect(hidden.hasAttribute('data-reorder-sink')).toBe(false);
      expect(screen.queryByText('拖到这里隐藏')).toBeNull();

      // 隐藏的行拖回可见列表：落在第一行之上即显示到最前
      const { visible: visibleAfter } = layOutBoth();
      await fireEvent(screen.getByTestId('pref-widget-lock'), dragEvent('dragstart', dataTransfer, 255));
      await fireEvent(visibleAfter, dragEvent('dragover', dataTransfer, 5));
      expect(visibleAfter.hasAttribute('data-reorder-sink')).toBe(true);
      await fireEvent(visibleAfter, dragEvent('drop', dataTransfer, 5));
      expect(shell.preferences.value.widget.hidden).toEqual([]);
      expect(shell.preferences.value.widget.order[0]).toBe('lock');
      expect(visibleAfter.hasAttribute('data-reorder-sink')).toBe(false);
    });

    it('不可隐藏的部件（设置入口）拖到「已隐藏」上不高亮、放下只按排序处理', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-layout'));
      const dataTransfer = newTransfer();
      const { visible, hidden, hiddenTop } = layOutBoth();
      const before = [...shell.preferences.value.widget.order];
      await fireEvent(screen.getByTestId('pref-widget-preferences'), dragEvent('dragstart', dataTransfer, 255));
      await fireEvent(visible, dragEvent('dragover', dataTransfer, hiddenTop + 15));
      expect(hidden.hasAttribute('data-reorder-sink')).toBe(false);
      await fireEvent(visible, dragEvent('drop', dataTransfer, hiddenTop + 15));
      expect(shell.preferences.value.widget.hidden).toEqual([]);
      // 已经是可见列表最后一位：放下没有改动
      expect(shell.preferences.value.widget.order).toEqual(before);
    });
  });

  describe('快捷键列表', () => {
    it('列出内置快捷键与键帽，单独启停', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-shortcuts'));
      expect(screen.getByText('打开命令面板')).toBeTruthy();
      expect(screen.getAllByText('Ctrl').length).toBeGreaterThan(0);
      await fireEvent.click(screen.getByTestId('pref-shortcut-palette'));
      expect(shell.shortcuts.isEnabled('palette')).toBe(false);
      await fireEvent.click(screen.getByTestId('pref-shortcuts.enable'));
      expect((screen.getByTestId('pref-shortcut-lock') as HTMLInputElement).disabled).toBe(true);
    });

    it('应用追加的快捷键自动出现', async () => {
      const { shell } = mount();
      await act(
        () => void shell.shortcuts.register({ id: 'sync', combo: 'Alt+S', label: '立即同步', handler: vi.fn() })
      );
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-tab-shortcuts'));
      expect(screen.getByText('立即同步')).toBeTruthy();
    });
  });

  describe('页脚：重置 / 复制 / 导入', () => {
    it('有改动时重置按钮带红点，重置回到默认', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      expect(screen.queryByTestId('pref-reset-dot')).toBeNull();
      await fireEvent.click(screen.getByTestId('pref-app.compact'));
      expect(screen.getByTestId('pref-reset-dot')).toBeTruthy();
      await fireEvent.click(screen.getByTestId('pref-reset'));
      expect(shell.preferences.value.app.compact).toBe(false);
      expect(screen.queryByTestId('pref-reset-dot')).toBeNull();
    });

    it('复制配置：把差异 JSON 写入剪贴板并短暂提示', async () => {
      const writeText = vi.fn(async () => undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const { shell } = mount();
      await openDrawer(shell);
      await act(() => shell.preferences.setPath('app.compact', true));
      await fireEvent.click(screen.getByTestId('pref-copy'));
      await waitFor(() => expect(screen.getByTestId('pref-copy').textContent).toBe('配置已复制'));
      expect(JSON.parse((writeText.mock.calls[0] as unknown as [string])[0])).toEqual({ app: { compact: true } });
    });

    it('复制配置：剪贴板被拒绝时按钮提示失败，不产生未处理的拒绝', async () => {
      const denied = vi.fn(async () => {
        throw new DOMException('denied', 'NotAllowedError');
      });
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: denied }, configurable: true });
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-copy'));
      await waitFor(() => expect(screen.getByTestId('pref-copy').textContent).toBe('复制失败'));
      expect(denied).toHaveBeenCalledOnce();
    });

    it('复制配置：没有剪贴板接口（非安全上下文）时同样提示失败', async () => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-copy'));
      await waitFor(() => expect(screen.getByTestId('pref-copy').textContent).toBe('复制失败'));
    });

    it('导入配置：合法 JSON 应用并收起面板，非法 JSON 提示且保持当前设置', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-import'));
      await fireEvent.change(screen.getByTestId('pref-import-text'), { target: { value: '{oops' } });
      await fireEvent.click(screen.getByTestId('pref-import-apply'));
      expect(screen.getByRole('alert').textContent).toContain('不是合法的 JSON 对象');
      await fireEvent.change(screen.getByTestId('pref-import-text'), { target: { value: '{"app":{"compact":true}}' } });
      expect(screen.queryByRole('alert')).toBeNull();
      await fireEvent.click(screen.getByTestId('pref-import-apply'));
      expect(shell.preferences.value.app.compact).toBe(true);
      expect(screen.queryByTestId('pref-import-panel')).toBeNull();
    });

    it('导入面板可取消', async () => {
      const { shell } = mount();
      await openDrawer(shell);
      await fireEvent.click(screen.getByTestId('pref-import'));
      await fireEvent.click(screen.getByRole('button', { name: '取消' }));
      expect(screen.queryByTestId('pref-import-panel')).toBeNull();
    });
  });

  it('扩展偏好出现在「拓展」页签并可写入', async () => {
    const { shell } = mount({
      extensions: [
        { key: 'tablePageSize', type: 'number', defaultValue: 20, min: 10, max: 100, step: 10, label: '每页行数' }
      ]
    });
    await openDrawer(shell);
    await fireEvent.click(screen.getByTestId('pref-tab-extension'));
    const input = screen.getByTestId('pref-extension.tablePageSize') as HTMLInputElement;
    expect(input.value).toBe('20');
    await fireEvent.change(input, { target: { value: '50' } });
    await fireEvent.blur(input);
    expect(shell.preferences.value.extension['tablePageSize']).toBe(50);
  });

  it('语言切换后抽屉文案立即更新', async () => {
    const { shell } = mount();
    await openDrawer(shell);
    await act(async () => shell.i18n.setLocale('en'));
    expect(screen.getByRole('heading', { name: 'Preferences' })).toBeTruthy();
    expect(screen.getByTestId('pref-tab-layout').textContent).toBe('Layout');
  });
});
