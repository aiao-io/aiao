import { installSpaceAccessSwitch, resetSyncWorkbenches } from '@rxdb-admin-template/collaboration/testing';
import { act, cleanup, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import { SpaceAccessGate } from './space-access-gate';

const mocks = vi.hoisted(() => ({ shell: { i18n: undefined as unknown } }));
vi.mock('./workbench-shell', () => ({ workbenchShell: mocks.shell }));

/** 在数据路由里渲染门，门里是一个代表路由内容的探针。 */
function gate(path: string, ready = true) {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <SpaceAccessGate ready={ready}>
            <p data-testid='route-content'>内容</p>
          </SpaceAccessGate>
        )
      }
    ],
    { initialEntries: [path] }
  );
  const view = render(<RouterProvider router={router} />);
  const page = () => view.container.querySelector<HTMLElement>('[data-testid="space-unavailable"]');
  const content = () => view.getByTestId('route-content').parentElement!;
  return { view, router, page, content };
}

describe('React 路由的门（ADMIN-US-242）', () => {
  beforeEach(() => {
    mocks.shell.i18n = createWorkbenchI18n();
  });
  afterEach(() => {
    cleanup();
    resetSyncWorkbenches();
  });

  it('编辑者直达成员与权限：地址不变，内容区是无权访问页，写明需要管理员与当前角色，路由内容不显示（AC#3）', () => {
    installSpaceAccessSwitch(['read', 'edit', 'comment']);
    const { view, router, page, content } = gate('/members');
    const root = view.getByTestId('space-access-gate');
    expect(root.dataset['feature']).toBe('members');
    expect(root.dataset['open']).toBe('false');
    expect(page()?.dataset['reason']).toBe('missing-permission');
    expect(page()?.dataset['requiredRole']).toBe('admin');
    expect(page()?.dataset['currentRole']).toBe('editor');
    expect(page()?.textContent).toContain('这个页面需要管理员的角色。你当前是编辑者');
    expect(content().className).toContain('hidden');
    expect(router.state.location.pathname).toBe('/members');
  });

  it('回到工作台的入口导航到工作台的第一个页面', async () => {
    installSpaceAccessSwitch(['read']);
    const { router, page } = gate('/protection');
    await act(async () => page()!.querySelector<HTMLButtonElement>('[data-testid="space-unavailable-home"]')!.click());
    expect(router.state.location.pathname).toBe('/entities');
  });

  it('管理员放行：没有说明页，路由内容照常显示', () => {
    installSpaceAccessSwitch(['read', 'edit', 'comment', 'review', 'merge', 'manage']);
    const { view, page, content } = gate('/members');
    expect(view.getByTestId('space-access-gate').dataset['open']).toBe('true');
    expect(page()).toBeNull();
    expect(content().className).not.toContain('hidden');
  });

  it('授权未知时直达成员与权限写明还没取到授权；其余页面放行并常驻说明；取到授权后不刷新即按角色放开（AC#4）', async () => {
    const access = installSpaceAccessSwitch(null);
    const members = gate('/members');
    expect(members.page()?.dataset['reason']).toBe('grants-unknown');
    expect(members.page()?.dataset['requiredRole']).toBeUndefined();
    await act(async () => access.set(['read', 'edit', 'comment', 'review', 'merge', 'manage']));
    expect(members.page()).toBeNull();
    expect(members.content().className).not.toContain('hidden');
    cleanup();
    access.set(null);
    const changes = gate('/pulls');
    expect(changes.page()).toBeNull();
    expect(changes.view.getByTestId('grants-unknown-notice').textContent).toContain('还没取到你在工作台的权限');
    await act(async () => access.set(['read']));
    expect(changes.view.queryByTestId('grants-unknown-notice')).toBeNull();
  });

  it('工作台本机库还没打开时不下结论：放行，不显示说明页与常驻说明', () => {
    installSpaceAccessSwitch(null);
    const { view, page, content } = gate('/members', false);
    expect(page()).toBeNull();
    expect(view.queryByTestId('grants-unknown-notice')).toBeNull();
    expect(content().className).not.toContain('hidden');
  });

  it('角色中途变化走同一段代码：管理员被降为编辑者时，成员与权限页不刷新即换成无权访问页（ADMIN-US-233 AC#2）', async () => {
    const access = installSpaceAccessSwitch(['read', 'edit', 'comment', 'review', 'merge', 'manage']);
    const { page } = gate('/invite');
    expect(page()).toBeNull();
    await act(async () => access.set(['read', 'edit', 'comment']));
    expect(page()?.dataset['reason']).toBe('missing-permission');
  });
});
