import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import type { SpaceGate } from '../space-features.js';
import { mountSpaceGate } from './space-gate.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(() => vi.unstubAllGlobals());

const missing: SpaceGate = {
  open: false,
  feature: 'members',
  reason: 'missing-permission',
  requiredRoles: ['admin'],
  currentRole: 'editor'
};
const unknown: SpaceGate = {
  open: false,
  feature: 'members',
  reason: 'grants-unknown',
  requiredRoles: [],
  currentRole: null
};

function mount(gate: SpaceGate, translate?: (key: string, values?: Record<string, unknown>) => string) {
  const host = document.createElement('div');
  const home = vi.fn();
  const view = mountSpaceGate(host, { gate, home, translate });
  const page = () => host.querySelector<HTMLElement>('[data-testid="space-unavailable"]');
  return { host, home, view, page };
}

describe('路由的门的说明（ADMIN-US-242）', () => {
  it('缺权限：沿用不可进入页的标识，原因 missing-permission，写明需要的角色与当前角色，给出回到工作台的入口', () => {
    const { page, home } = mount(missing);
    expect(page()?.dataset['reason']).toBe('missing-permission');
    expect(page()?.dataset['requiredRole']).toBe('admin');
    expect(page()?.dataset['currentRole']).toBe('editor');
    expect(page()?.dataset['feature']).toBe('members');
    expect(page()?.textContent).toContain('没有权限打开这个页面');
    expect(page()?.textContent).toContain('这个页面需要管理员的角色。你当前是编辑者，可以请管理员调整你的角色');
    const back = page()!.querySelector<HTMLButtonElement>('[data-testid="space-unavailable-home"]')!;
    expect(back.textContent).toContain('回到工作台');
    back.click();
    expect(home).toHaveBeenCalledOnce();
  });

  it('并列的角色都列出（只要评论权时是编辑者或审核者），data-required-role 以逗号分隔', () => {
    const { page } = mount({
      ...missing,
      feature: 'browse',
      requiredRoles: ['editor', 'reviewer'],
      currentRole: 'viewer'
    });
    expect(page()?.dataset['requiredRole']).toBe('editor,reviewer');
    expect(page()?.textContent).toContain('这个页面需要编辑者或审核者的角色。你当前是只读成员');
  });

  it('授权未知：写明还没取到授权、联网后自动恢复，不写需要某个角色', () => {
    const { page } = mount(unknown);
    expect(page()?.dataset['reason']).toBe('grants-unknown');
    expect(page()?.dataset['requiredRole']).toBeUndefined();
    expect(page()?.textContent).toContain('还没取到你在工作台的权限，联网后自动恢复，不需要刷新');
    expect(page()?.textContent).not.toContain('需要管理员');
    expect(page()?.querySelector('[data-testid="space-unavailable-home"]')).toBeNull();
  });

  it('放行时不显示说明页；授权未知时在内容上方常驻一句说明（grants-unknown-notice），授权到了不刷新即撤下', () => {
    const { host, view, page } = mount({ open: true, feature: 'browse-changes', notice: true });
    expect(page()).toBeNull();
    const notice = host.querySelector<HTMLElement>('[data-testid="grants-unknown-notice"]');
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toBe('还没取到你在工作台的权限：可以浏览，修改数据的入口都已关闭；联网后自动恢复');
    view.update({ open: true, feature: 'browse-changes', notice: false });
    expect(host.children).toHaveLength(0);
    view.update(missing);
    expect(page()?.dataset['reason']).toBe('missing-permission');
    view.dispose();
    expect(host.children).toHaveLength(0);
  });

  it('说明经应用的翻译函数显示（英文一遍的文案来自协作词条表）', () => {
    const english = (key: string, values: Record<string, unknown> = {}) =>
      (collaborationEnglish[key.replace(/^collaboration\./, '')] ?? key).replace(/\{(v\d+)\}/g, (_, name: string) =>
        String(values[name])
      );
    const { page } = mount(missing, english);
    expect(page()?.textContent).toContain("You don't have permission to open this page");
    expect(page()?.textContent).toContain('This page needs the Admin role. Your role is Editor');
  });
});

describe('门的说明跟随语言切换', () => {
  it('显示着说明时订阅语言切换、换语言即重绘；放行且没有说明时不挂订阅，卸载时退订', () => {
    const host = document.createElement('div');
    const listeners = new Set<() => void>();
    const subscribeLanguage = (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    };
    const view = mountSpaceGate(host, {
      gate: { open: true, feature: 'browse', notice: false },
      home: vi.fn(),
      subscribeLanguage
    });
    expect(listeners.size).toBe(0);
    view.update(missing);
    expect(listeners.size).toBe(1);
    const before = host.firstElementChild;
    for (const listener of [...listeners]) listener();
    expect(host.firstElementChild).not.toBe(before);
    view.update({ open: true, feature: 'members', notice: false });
    expect(listeners.size).toBe(0);
    view.update(unknown);
    view.dispose();
    expect(listeners.size).toBe(0);
  });
});

describe('语言流订阅时立即重放当前语言', () => {
  it('同步回调重绘不会重复订阅', () => {
    const host = document.createElement('div');
    let subscriptions = 0;
    const subscribeLanguage = (listener: () => void) => {
      subscriptions++;
      listener();
      return () => undefined;
    };
    mountSpaceGate(host, { gate: missing, home: vi.fn(), subscribeLanguage });
    expect(subscriptions).toBe(1);
  });
});
