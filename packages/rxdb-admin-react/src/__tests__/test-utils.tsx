import type { AdminShellOptions, MenuNode, PasswordHasher } from '@aiao/rxdb-admin';
import { createTestShell, type FakeWindowOptions, type TestShell } from '@aiao/rxdb-admin/testing';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { AdminShellProvider } from '../context.js';
import { AdminLayout, type AdminLayoutProps } from '../layout/admin-layout.js';

export const fakeHasher: PasswordHasher = { hash: async (password, salt) => `${salt}:${password}` };

export const menu: MenuNode<ReactNode>[] = [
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

export interface Mounted extends TestShell<ReactNode> {
  readonly view: RenderResult;
  rerender(props: Partial<AdminLayoutProps>): void;
}

export function mount(
  options: Partial<AdminShellOptions<ReactNode>> = {},
  props: Partial<AdminLayoutProps> = {},
  windowOptions: FakeWindowOptions = {}
): Mounted {
  const test = createTestShell<ReactNode>(
    { brand: { title: '工作台' }, lockHasher: fakeHasher, ...options },
    windowOptions
  );
  const tree = (extra: Partial<AdminLayoutProps>): ReactNode => (
    <AdminShellProvider shell={test.shell}>
      <AdminLayout menu={menu} url='/entities/assets/Asset' {...props} {...extra}>
        <p data-testid='page'>页面内容</p>
      </AdminLayout>
    </AdminShellProvider>
  );
  const view = render(tree({}));
  return { ...test, view, rerender: extra => view.rerender(tree(extra)) };
}

/** 菜单里一串页面，每个页面一个页签：`/p1`…`/pN`，标题「页1」…「页N」。 */
export function pageMenu(count: number): MenuNode<ReactNode>[] {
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
