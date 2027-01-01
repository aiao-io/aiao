import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mainActionLabels, mountMainAction, runMainAction, type MainActionHost } from './main-action.js';
import { press } from './press.testing.js';
import type { SubmitOutcome } from './submit-command.js';
import type { SyncMainAction } from './sync-workbench.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(() => vi.unstubAllGlobals());

/** 内核替身：快照里只有主动作，送审交回给定的去向。 */
function fakeWorkbench(initial: SyncMainAction | null, outcome: SubmitOutcome = { kind: 'stopped' }) {
  let mainAction = initial;
  const listeners = new Set<() => void>();
  const workbench = {
    get state() {
      return { mainAction } as MainActionHost['workbench']['state'];
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    submit: vi.fn(async () => outcome)
  };
  return {
    workbench,
    set(next: SyncMainAction | null) {
      mainAction = next;
      for (const listener of [...listeners]) listener();
    }
  };
}
const offline = { code: 'offline' as const, reason: '当前离线', next: '联网后可用；不会排队，联网后需要再点一次' };

describe('主动作入口（ADMIN-US-262）', () => {
  it('「我的修改」页的主动作：写明动作与说法，可用时点了执行；停用时保留、可聚焦并读出原因，点了不执行；没有主动作时不渲染', async () => {
    const fake = fakeWorkbench({ action: 'push-and-submit', prId: null, disabledReason: null });
    const navigate = vi.fn();
    const host = document.createElement('div') as unknown as HTMLElement;
    document.body.append(host);
    const unmount = mountMainAction(host, { workbench: fake.workbench, navigate, testid: 'my-changes-main-action' });
    const button = () => host.querySelector<HTMLButtonElement>('[data-testid="my-changes-main-action"]');
    expect(button()?.dataset['action']).toBe('push-and-submit');
    expect(button()?.textContent).toContain('推送并送审');
    expect(button()?.getAttribute('aria-disabled')).toBeNull();
    button()!.click();
    await vi.waitFor(() => expect(fake.workbench.submit).toHaveBeenCalledOnce());
    fake.set({ action: 'submit', prId: null, disabledReason: offline });
    expect(button()?.getAttribute('aria-disabled')).toBe('true');
    expect(button()?.dataset['disabledReason']).toBe('offline');
    const reason = host.ownerDocument.getElementById(button()!.getAttribute('aria-describedby')!);
    expect(reason?.textContent).toBe('当前离线。联网后可用；不会排队，联网后需要再点一次');
    expect(button()!.disabled).toBe(false);
    button()!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fake.workbench.submit).toHaveBeenCalledOnce();
    fake.set({ action: 'view-change-request', prId: 'cr-1', disabledReason: null });
    expect(button()?.dataset['action']).toBe('view-change-request');
    expect(button()?.textContent).toContain('查看变更请求');
    button()!.click();
    expect(navigate).toHaveBeenCalledWith('/pull/cr-1');
    fake.set(null);
    expect(button()).toBeNull();
    unmount();
    expect(host.childElementCount).toBe(0);
  });

  it('按下与松开之间来了刷新：点击照常到达；松开之后换上新的按钮', async () => {
    const fake = fakeWorkbench({ action: 'push-and-submit', prId: null, disabledReason: null });
    const host = document.createElement('div') as unknown as HTMLElement;
    document.body.append(host as never);
    mountMainAction(host, { workbench: fake.workbench, navigate: vi.fn(), testid: 'main' });
    const button = () => host.querySelector<HTMLButtonElement>('button')!;
    const pressed = button();
    press(button, '主动作', () => fake.set({ action: 'submit', prId: null, disabledReason: null }));
    expect(fake.workbench.submit).toHaveBeenCalledOnce();
    expect(button()).toBe(pressed);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(button().dataset['action']).toBe('submit');
  });

  it('执行：查看变更请求直接打开它；送审类送出去或已有那一条时打开它，没有送出时不导航；停用时什么都不做', async () => {
    const navigate = vi.fn();
    const run = (main: SyncMainAction | null, outcome?: SubmitOutcome) => {
      const fake = fakeWorkbench(main, outcome);
      return { done: runMainAction(main, () => fake.workbench.submit(), navigate), fake };
    };
    await run({ action: 'view-change-request', prId: 'cr-1', disabledReason: null }).done;
    expect(navigate).toHaveBeenLastCalledWith('/pull/cr-1');
    await run(
      { action: 'submit', prId: null, disabledReason: null },
      { kind: 'submitted', prId: 'cr-2', conflictCount: 0, checkCount: 0 }
    ).done;
    expect(navigate).toHaveBeenLastCalledWith('/pull/cr-2');
    await run({ action: 'request-merge', prId: null, disabledReason: null }, { kind: 'exists', prId: 'cr-3' }).done;
    expect(navigate).toHaveBeenLastCalledWith('/pull/cr-3');
    navigate.mockClear();
    await run({ action: 'submit', prId: null, disabledReason: null }).done;
    const blocked = run({ action: 'submit', prId: null, disabledReason: offline });
    await blocked.done;
    expect(blocked.fake.workbench.submit).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('入口可以排除某几种主动作（「我的修改」页不挂「合并到主干」）：排掉的同没有主动作，其余照常渲染并执行', async () => {
    const fake = fakeWorkbench({ action: 'merge-to-main', prId: null, disabledReason: null });
    const navigate = vi.fn();
    const host = document.createElement('div') as unknown as HTMLElement;
    document.body.append(host);
    const unmount = mountMainAction(host, {
      workbench: fake.workbench,
      navigate,
      testid: 'my-changes-main-action',
      exclude: ['merge-to-main']
    });
    const button = () => host.querySelector<HTMLButtonElement>('[data-testid="my-changes-main-action"]');
    expect(button()).toBeNull();
    fake.set({ action: 'push-and-submit', prId: null, disabledReason: null });
    expect(button()?.dataset['action']).toBe('push-and-submit');
    button()!.click();
    await vi.waitFor(() => expect(fake.workbench.submit).toHaveBeenCalledOnce());
    unmount();
    expect(host.childElementCount).toBe(0);
  });

  it('六种主动作各有说法：送审、推送并送审、请求合并、推送并请求合并、合并到主干（步骤四）、查看变更请求', () => {
    expect(mainActionLabels).toEqual({
      submit: '送审',
      'push-and-submit': '推送并送审',
      'request-merge': '请求合并',
      'push-and-request-merge': '推送并请求合并',
      'merge-to-main': '合并到主干',
      'view-change-request': '查看变更请求'
    });
  });

  it('合并到主干（ADMIN-US-262 步骤四）：同一个执行入口；合并成功之后留在原地、不导航（结果提示写明已合并），没有合并时同样不导航', async () => {
    const navigate = vi.fn();
    const main: SyncMainAction = { action: 'merge-to-main', prId: null, disabledReason: null };
    const merged = fakeWorkbench(main, { kind: 'merged', prId: 'cr-9' });
    await runMainAction(main, () => merged.workbench.submit(), navigate);
    expect(merged.workbench.submit).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });
});
