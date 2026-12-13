import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountWorkbenchUnreachable } from './workbench-unreachable.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(() => vi.unstubAllGlobals());

function mount(online: boolean) {
  const host = document.createElement('div');
  const events = new EventTarget();
  const state = { online };
  const reload = vi.fn();
  const dispose = mountWorkbenchUnreachable(host, { reload, events, online: () => state.online });
  const page = () => host.querySelector<HTMLElement>('[data-testid="space-unavailable"]');
  return { host, page, events, state, reload, dispose };
}

describe('工作台页面代码取不到时的说明页（ADMIN-US-237 AC#5）', () => {
  it('离线：写明首次进入需要联网，没有别的操作', () => {
    const { page } = mount(false);
    expect(page()?.dataset['reason']).toBe('offline-first-entry');
    expect(page()?.textContent).toContain('首次进入需要联网');
    expect(page()?.querySelectorAll('button')).toHaveLength(0);
  });

  it('联网：载入失败并给出「重试」，重试是整页重新载入', () => {
    const { page, host, reload } = mount(true);
    expect(page()?.dataset['reason']).toBe('load-failed');
    host.querySelector<HTMLButtonElement>('[data-testid="space-unavailable-retry"]')!.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('联网状态变化时不刷新就跟着换', () => {
    const { page, events, state } = mount(false);
    state.online = true;
    events.dispatchEvent(new Event('online'));
    expect(page()?.dataset['reason']).toBe('load-failed');
    state.online = false;
    events.dispatchEvent(new Event('offline'));
    expect(page()?.dataset['reason']).toBe('offline-first-entry');
  });

  it('随语言切换重绘；卸载后清空容器、不再跟随联网状态与语言', () => {
    const host = document.createElement('div');
    const events = new EventTarget();
    let listener: (() => void) | undefined;
    let language = 'zh';
    const english: Record<string, string> = {
      'collaboration.首次进入需要联网': 'First entry needs a connection'
    };
    const dispose = mountWorkbenchUnreachable(host, {
      reload: vi.fn(),
      events,
      online: () => false,
      translate: key => (language === 'en' ? (english[key] ?? key) : key.replace(/^collaboration\./, '')),
      subscribeLanguage: next => {
        listener = next;
        return () => (listener = undefined);
      }
    });
    expect(host.textContent).toContain('首次进入需要联网');
    language = 'en';
    listener?.();
    expect(host.textContent).toContain('First entry needs a connection');
    dispose();
    expect(host.childElementCount).toBe(0);
    expect(listener).toBeUndefined();
    events.dispatchEvent(new Event('online'));
    expect(host.childElementCount).toBe(0);
  });
});
