import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forkDialog, type ForkController } from './fork-dialog.js';
import type { TaskView } from './team-tasks.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

beforeEach(async () => {
  const window = new Window();
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

function setup(online = true) {
  const controller = {
    task: { name: '采购' } as TaskView,
    online,
    fork: vi.fn(async () => undefined)
  } satisfies ForkController;
  const run = vi.fn((work: () => Promise<unknown>) => void work());
  forkDialog(controller, run);
  const dialog = document.querySelector('ui-dialog')!;
  const confirm = [...dialog.querySelectorAll('button')].find(node => node.textContent === '另存为新分支')!;
  return { controller, run, dialog, confirm };
}

describe('另存为新分支（ADMIN-US-249 AC#17，入口在分支菜单里）', () => {
  it('名称预填「〈原名〉（分叉）」，带上输入的名称另存，确认后对话框关闭', async () => {
    const { controller, run, dialog, confirm } = setup();
    const name = dialog.querySelector<HTMLInputElement>('input[aria-label="新分支名称"]')!;
    expect(name.value).toBe('采购（分叉）');
    name.value = '保留本机';
    confirm.click();
    expect(run).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(controller.fork).toHaveBeenCalledWith('保留本机'));
    expect(document.querySelector('ui-dialog')).toBeNull();
  });
  it('离线时确认按钮停用', () => {
    expect(setup(false).confirm.disabled).toBe(true);
  });
  it('没有当前分支时不打开', () => {
    forkDialog({ task: null, online: true, fork: vi.fn() }, vi.fn());
    expect(document.querySelector('ui-dialog')).toBeNull();
  });
});
