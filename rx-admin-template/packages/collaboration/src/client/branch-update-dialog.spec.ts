import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmBranchUpdate, type UpdateCopyInput } from './branch-update.js';
import { closeModals } from './elements.js';
import { disposeUiSdkDom, installUiSdkDom, pressEscape } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const q = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
const input: UpdateCopyInput = {
  kind: 'local',
  name: '调价',
  mainVersions: 2,
  pushedVersions: 0,
  unpushed: 0,
  offline: false,
  empty: false,
  batches: 0,
  request: false
};

describe('更新分支的确认框（ADMIN-US-256）', () => {
  it('确认交回 true', async () => {
    const answer = confirmBranchUpdate(input);
    q('branch-update-accept')!.click();
    await expect(answer).resolves.toBe(true);
    expect(q('branch-update-confirm')).toBeNull();
  });

  it.each([
    ['取消', () => q('branch-update-cancel')!.click()],
    ['Esc', () => pressEscape(q('branch-update-confirm')!)],
    ['标题栏的「关闭」', () => q('dialog-close')!.click()],
    ['协作界面卸载', () => closeModals()]
  ])('%s：交回 false，对话框移除', async (_, leave) => {
    const answer = confirmBranchUpdate(input);
    await leave();
    await expect(answer).resolves.toBe(false);
    expect(q('branch-update-confirm')).toBeNull();
  });
});
