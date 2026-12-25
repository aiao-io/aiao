import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeModals, type ModalDialog } from './elements.js';
import type { MyChangesOptions } from './my-changes.js';
import { openPushDialog, type PushDialogOptions } from './push-dialog.js';
import { disposeUiSdkDom, installUiSdkDom, pressEscape } from './ui-sdk-dom.testing.js';

/** 页面换成替身：只验弹窗这一层（外壳、关闭、焦点、选项）；真实页面在弹窗里的形态由页面自己的单测（`embedded`）与浏览器用例覆盖。 */
const page = vi.hoisted(() => ({
  mount: undefined as unknown as typeof import('./my-changes.js').mountMyChanges
}));
vi.mock('./my-changes.js', () => ({ mountMyChanges: (...args: Parameters<typeof page.mount>) => page.mount(...args) }));

let window: Window;
beforeEach(async () => {
  window = new Window({ url: 'https://app.test/entities/assets/Asset' });
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

/** 打开弹窗：页面替身往里放一个说明框，记下收到的选项与卸载次数。 */
function open(extra: Partial<PushDialogOptions> = {}, navigate = vi.fn<(path: string) => void>()) {
  const unmount = vi.fn();
  const mounted = vi.fn<(host: HTMLElement, options: MyChangesOptions) => () => void>(host => {
    const message = document.createElement('textarea');
    message.dataset['testid'] = 'my-changes-message';
    host.append(message);
    return unmount;
  });
  page.mount = mounted;
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
  const pageOptions = {
    workbench: {},
    controller: { task: { name: '调价' } },
    perform: vi.fn(),
    navigate,
    mobile: { value: false, subscribe: () => () => undefined }
  } as unknown as PushDialogOptions['page'];
  const settled = vi.fn();
  const done = openPushDialog({ page: pageOptions, ...extra }).then(request => {
    settled(request);
    return request;
  });
  const dialog = () => document.querySelector<ModalDialog>('[data-testid="push-dialog"]');
  return { opener, mounted, unmount, navigate, settled, done, dialog, pageOptions };
}

describe('推送弹窗（顶栏的「推送」，ADMIN-US-229，2026-12-10）', () => {
  it('在任何页面上弹在原地：模态对话框 push-dialog，标题写明推送到哪条分支，里面挂「我的修改」页的提交视图，焦点落在说明框；不改地址', () => {
    const { dialog, mounted, pageOptions } = open();
    const shown = dialog()!;
    expect(shown.open).toBe(true);
    expect(shown.querySelector('h2')?.textContent).toBe('推送到分支「调价」');
    expect(shown.querySelector('ui-dialog-content')?.getAttribute('aria-labelledby')).toBe(
      shown.querySelector('h2')?.id
    );
    const message = shown.querySelector('[data-testid="my-changes-message"]');
    expect(message).not.toBeNull();
    expect(document.activeElement).toBe(message);
    expect(window.location.pathname).toBe('/entities/assets/Asset');
    // 页面选项：整页的共用项原样给，只属于整页的项一个都没有，多一个 embedded
    const options = mounted.mock.calls[0][1];
    expect(options).toMatchObject({
      workbench: pageOptions.workbench,
      controller: pageOptions.controller,
      perform: pageOptions.perform
    });
    for (const key of ['tab', 'selectTab', 'address', 'mainActions', 'openChangeRequest'])
      expect(options).not.toHaveProperty(key);
    expect(options.embedded).toEqual({ submit: expect.any(Function) });
  });

  it('右上角的关闭是取消：关掉并移除弹窗、卸载页面、交回 null；焦点回到打开前有焦点的元素', async () => {
    const { dialog, opener, unmount, settled, done } = open();
    dialog()!.querySelector<HTMLElement>('[data-testid="dialog-close"]')!.click();
    await expect(done).resolves.toBeNull();
    expect(dialog()).toBeNull();
    expect(unmount).toHaveBeenCalledOnce();
    expect(settled).toHaveBeenCalledExactlyOnceWith(null);
    expect(document.activeElement).toBe(opener);
  });

  it('标题栏里只有一个「关闭」（ADMIN-US-291 AC#24）', () => {
    const { dialog } = open();
    const named = [...dialog()!.querySelectorAll('button')].filter(
      node => (node.getAttribute('aria-label') ?? node.textContent) === '关闭'
    );
    expect(named).toHaveLength(1);
  });

  it('给了 restoreFocus 时焦点交给它（顶栏同步组重绘后按钮已是新元素），不再还给打开前的元素', async () => {
    const restoreFocus = vi.fn();
    const { dialog, opener, done } = open({ restoreFocus });
    dialog()!.querySelector<HTMLElement>('[data-testid="dialog-close"]')!.click();
    await done;
    expect(restoreFocus).toHaveBeenCalledOnce();
    expect(document.activeElement).not.toBe(opener);
  });

  it('页面里点推送（交回 submit）：弹窗关闭、页面卸载、焦点回到打开它的按钮，交回说明与捕获位——推送由内核在弹窗关闭之后执行', async () => {
    const restoreFocus = vi.fn();
    const { dialog, mounted, unmount, done } = open({ restoreFocus });
    const request = { message: '调整报价', captured: { entryCount: 3 } as never };
    mounted.mock.calls[0][1].embedded!.submit(request);
    await expect(done).resolves.toBe(request);
    expect(dialog()).toBeNull();
    expect(unmount).toHaveBeenCalledOnce();
    expect(restoreFocus).toHaveBeenCalledOnce();
    // 之后的 close 事件不再重复收尾，也不会把交回的请求改成 null
    mounted.mock.calls[0][1].embedded!.submit(request);
    expect(unmount).toHaveBeenCalledOnce();
  });

  it('Esc 只有 cancel（modal() 随即把对话框移出文档，浏览器不再发 close）也要收尾：交回 null、卸载、取回焦点，之后的 close 不再重复', async () => {
    const restoreFocus = vi.fn();
    const { dialog, unmount, done } = open({ restoreFocus });
    const shown = dialog()!;
    await pressEscape(shown);
    expect(dialog()).toBeNull();
    await expect(done).resolves.toBeNull();
    expect(unmount).toHaveBeenCalledOnce();
    expect(restoreFocus).toHaveBeenCalledOnce();
    shown.dispatchEvent(new window.Event('close') as unknown as Event);
    expect(unmount).toHaveBeenCalledOnce();
    expect(restoreFocus).toHaveBeenCalledOnce();
  });

  it('协作界面卸载时的 closeModals() 只有 close：同样收尾，只卸载一次', async () => {
    const { dialog, unmount, done } = open();
    closeModals();
    await expect(done).resolves.toBeNull();
    expect(dialog()).toBeNull();
    expect(unmount).toHaveBeenCalledOnce();
  });

  it('弹窗里的站内导航（记录显示名的链接等）先关弹窗再跳，用户去到别的页面时弹窗不留在原地', async () => {
    const order: string[] = [];
    const navigate = vi.fn<(path: string) => void>(path => {
      order.push(`navigate:${path}:${document.querySelector('[data-testid="push-dialog"]') ? 'open' : 'closed'}`);
    });
    const { mounted, done } = open({}, navigate);
    mounted.mock.calls[0][1].navigate('/entities/assets/Asset?filter=a1');
    await expect(done).resolves.toBeNull();
    expect(order).toEqual(['navigate:/entities/assets/Asset?filter=a1:closed']);
  });
});
