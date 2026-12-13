import type { AdminShell, AdminShellOptions, MenuNode, PasswordHasher, WidgetKey } from '@aiao/rxdb-admin';
import { createTestShell, type FakeWindowOptions, type TestShell } from '@aiao/rxdb-admin/testing';
import { mount as mountVue, type VueWrapper } from '@vue/test-utils';
import { vi } from 'vitest';
import { defineComponent, h, nextTick, shallowReactive, type Component, type VNodeChild } from 'vue';
import AdminShellProvider from '../admin-shell-provider.vue';
import AdminLayout from '../layout/admin-layout.vue';

export const fakeHasher: PasswordHasher = { hash: async (password, salt) => `${salt}:${password}` };

export const menu: MenuNode<Component>[] = [
  {
    id: 'entities',
    label: '实体',
    expanded: true,
    children: [
      { id: 'asset', label: '资产', route: '/entities/assets/Asset', testId: 'nav-asset' },
      { id: 'category', label: '资产分类', route: '/entities/assets/AssetCategory', testId: 'nav-category' }
    ]
  },
  {
    id: 'data',
    label: '数据',
    expanded: true,
    children: [{ id: 'search', label: '搜索', route: '/search', testId: 'nav-search' }]
  }
];

/**
 * {@link AdminLayout} 的插槽，写法对应 React 版的 `brandIcon` / `renderMenuExtra` / `renderHeaderWidget` /
 * `headerStart` / `headerEnd` / `statusBarStart` / `statusBarEnd`；`default` 替换缺省的页面内容。
 */
export interface LayoutSlots {
  default?: () => VNodeChild;
  'brand-icon'?: () => VNodeChild;
  'menu-extra'?: (props: { node: MenuNode<Component> }) => VNodeChild;
  'header-widget'?: (props: { widget: WidgetKey }) => VNodeChild;
  'sidebar-start'?: () => VNodeChild;
  'sidebar-end'?: () => VNodeChild;
  'header-start'?: () => VNodeChild;
  'header-end'?: () => VNodeChild;
  'status-bar-start'?: () => VNodeChild;
  'status-bar-end'?: () => VNodeChild;
}

/** 挂载时可改的布局输入，`rerender` 传入同样的形状。 */
export interface LayoutInput {
  menu: readonly MenuNode<Component>[];
  /** 可见导航树，缺省使用完整菜单。 */
  navigationMenu?: readonly MenuNode<Component>[];
  url: string;
  navigating: boolean;
  /** 已移到其他区域的顶栏部件。 */
  hiddenHeaderWidgets?: readonly WidgetKey[];
  /** 显式控制顶栏菜单开关的显示；缺省按「提供了 sidebar-end 插槽」推导。 */
  menuToggle?: boolean;
  slots: LayoutSlots;
}

export interface Mounted extends TestShell<Component> {
  readonly wrapper: VueWrapper;
  /** 改布局输入并等一次更新（对应 React 的 `rerender`）。 */
  rerender(input: Partial<LayoutInput>): Promise<void>;
}

const mounted = new Set<VueWrapper>();

/** 登记挂载的树，手动 `unmount` 之后从登记里移除，避免 `cleanup` 重复卸载。 */
function track(wrapper: VueWrapper): VueWrapper {
  const unmount = wrapper.unmount.bind(wrapper);
  wrapper.unmount = () => {
    mounted.delete(wrapper);
    unmount();
  };
  mounted.add(wrapper);
  return wrapper;
}

/** 卸载本文件挂载的所有树并清空文档（对应 `@testing-library/react` 的 `cleanup`）。 */
export function cleanup(): void {
  for (const wrapper of [...mounted]) wrapper.unmount();
  document.body.innerHTML = '';
}

/**
 * 把任意组件挂到文档上（对应 `@testing-library/react` 的 `render`）。
 * 外壳不经 VTU 的 `props` 传入：VTU 会把 props 深度代理，外壳里的 `#private` 字段在代理上读不到。
 */
export function render(component: Component): VueWrapper {
  return track(mountVue(component, { attachTo: document.body }));
}

/**
 * 把子组件放进 `AdminShellProvider` 里挂载，用于不需要整个布局的用例。
 * 外壳经渲染函数的闭包传入，不走 VTU 的 `props`（理由同 {@link render}）。
 */
export function renderWithShell(shell: AdminShell<Component>, child: Component): VueWrapper {
  return render({ render: () => h(AdminShellProvider, { shell }, { default: () => h(child) }) });
}

/**
 * 用测试外壳挂载 `AdminShellProvider` + `AdminLayout`。
 * 布局输入放在 `shallowReactive` 里而不是 VTU 的 props：VTU 会把 props 深度代理，菜单图标（组件对象）会被代理后触发 Vue 的告警。
 */
export function mount(
  options: Partial<AdminShellOptions<Component>> = {},
  input: Partial<LayoutInput> = {},
  windowOptions: FakeWindowOptions = {}
): Mounted {
  const test = createTestShell<Component>(
    { brand: { title: '工作台' }, lockHasher: fakeHasher, ...options },
    windowOptions
  );
  const state = shallowReactive<LayoutInput>({
    menu,
    url: '/entities/assets/Asset',
    navigating: false,
    slots: {},
    ...input
  });
  const Host = defineComponent({
    setup: () => () =>
      h(
        AdminShellProvider,
        { shell: test.shell },
        {
          default: () =>
            h(
              AdminLayout,
              {
                menu: state.menu,
                navigationMenu: state.navigationMenu,
                url: state.url,
                navigating: state.navigating,
                hiddenHeaderWidgets: state.hiddenHeaderWidgets,
                menuToggle: state.menuToggle
              },
              { default: () => h('p', { 'data-testid': 'page' }, '页面内容'), ...state.slots }
            )
        }
      )
  });
  const wrapper = render(Host);
  return {
    ...test,
    wrapper,
    rerender: async next => {
      Object.assign(state, next);
      await nextTick();
    }
  };
}

/** 菜单里一串页面，每个页面一个页签：`/p1`…`/pN`，标题「页1」…「页N」。 */
export function pageMenu(count: number): MenuNode<Component>[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    label: `页${index + 1}`,
    route: `/p${index + 1}`
  }));
}

/** {@link stubTabbarLayout} 的几何（px）：视口宽、页签宽、页签间距。 */
export const TABBAR_LAYOUT = { view: 250, tab: 100, gap: 10 } as const;

/**
 * happy-dom 没有布局引擎，「更多页签」要有页签的屏幕位置才测得了：给 `.admin-tabbar-scroll` 一个 {@link TABBAR_LAYOUT} 宽的视口，
 * 页签按下标排成一行，位置随列表的 `scrollLeft` 移动。必须在挂载之前调用，用 `vi.restoreAllMocks()` 还原。
 */
export function stubTabbarLayout(): void {
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const { view, tab, gap } = TABBAR_LAYOUT;
    if (this.classList.contains('admin-tabbar-scroll')) return new DOMRect(0, 0, view, 32);
    if (!this.classList.contains('admin-tab') || !this.parentElement) return original.call(this);
    const list = this.parentElement;
    return new DOMRect(Array.from(list.children).indexOf(this) * (tab + gap) - list.scrollLeft, 0, tab, 32);
  });
}
