import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ModalDialog } from './elements.js';
import {
  confirmSignOut,
  requestGotoPush,
  takeGotoPush,
  unpushedBranches,
  type UnpushedBranch
} from './sign-out-confirm.js';
import { TaskLedger, type TaskEntry } from './task-ledger.js';
import { memoryStorage } from './team.testing.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const context = (taskId: string, userId = 'alice') => ({ userId, teamId: 'team', appId: 'app', taskId });
const entry = (taskId: string, unpushed: number, userId = 'alice', createdAt = 1): TaskEntry => ({
  context: context(taskId, userId),
  name: `分支${taskId}`,
  nameSource: 'user',
  base: 'root',
  branchId: `task/${taskId}/1`,
  remoteHead: 'root',
  registered: true,
  createdAt,
  unpushed,
  behind: 0,
  uploads: [],
  locked: false,
  verifiedAt: 1
});

const branches: UnpushedBranch[] = [
  { taskId: 'a', name: '分支甲', unpushed: 3 },
  { taskId: 'b', name: '分支乙', unpushed: 1 }
];
const dialog = () => document.querySelector<ModalDialog>('[data-testid="sign-out-confirm"]');
const click = (testid: string) => dialog()!.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!.click();

describe('退出确认（ADMIN-US-234 AC#1、AC#2）', () => {
  it('汇总只读本机记录：当前账号有未推送修改的分支，按建分支时间；别的账号与没有未推送修改的分支不计', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.write(context('b'), () => entry('b', 1, 'alice', 2));
    ledger.write(context('a'), () => entry('a', 3, 'alice', 1));
    ledger.write(context('c'), () => entry('c', 0, 'alice', 3));
    ledger.write(context('d', 'bob'), () => entry('d', 5, 'bob'));
    expect(unpushedBranches(storage, 'alice')).toEqual([
      { taskId: 'a', name: '分支a', unpushed: 3 },
      { taskId: 'b', name: '分支b', unpushed: 1 }
    ]);
    expect(unpushedBranches(storage, 'carol')).toEqual([]);
  });

  it('逐行列出分支名与项数，写明退出会清理本机数据；三个动作各自交回选择', async () => {
    const cancelled = confirmSignOut(branches, true);
    const rows = [...dialog()!.querySelectorAll<HTMLElement>('[data-testid="sign-out-confirm-row"]')];
    expect(rows.map(row => [row.dataset['branchId'], row.dataset['unpushed'], row.textContent])).toEqual([
      ['a', '3', '分支甲：3 项未推送的修改'],
      ['b', '1', '分支乙：1 项未推送的修改']
    ]);
    expect(dialog()!.textContent).toContain('只保存在此设备');
    expect(dialog()!.textContent).toContain('退出会清除此设备上的当前账号数据');
    expect(dialog()!.textContent).toContain('未推送修改将永久丢失');
    expect(dialog()!.textContent).toContain('其他设备看不到');
    // 可导出修改清单（一个文件覆盖这些分支）：本页没开着工作台时保留但停用并读出原因
    expect(dialog()!.querySelector('[data-testid="unpushed-export"]')).not.toBeNull();
    click('sign-out-cancel');
    await expect(cancelled).resolves.toBe('cancel');
    expect(dialog()).toBeNull();
    const push = confirmSignOut(branches, true);
    click('sign-out-goto-push');
    await expect(push).resolves.toBe('push');
    const anyway = confirmSignOut(branches, true);
    click('sign-out-anyway');
    await expect(anyway).resolves.toBe('anyway');
  });

  it('离线：写明未推送修改会随退出清除；「先去推送」停用但可聚焦并读出原因，点了不交回；其余动作可用', async () => {
    const offline = confirmSignOut(branches, false);
    const push = dialog()!.querySelector<HTMLButtonElement>('[data-testid="sign-out-goto-push"]')!;
    expect(push.getAttribute('aria-disabled')).toBe('true');
    expect(push.disabled).toBe(false);
    const reason = document.getElementById(push.getAttribute('aria-describedby')!)!;
    expect(reason.textContent).toBe('当前离线，不能推送；未推送的修改会在退出时删除');
    push.click();
    expect(dialog()).not.toBeNull();
    click('sign-out-anyway');
    await expect(offline).resolves.toBe('anyway');
  });

  it('「先去推送」的去向按账号记在会话存储里，读一次即清', () => {
    const storage = memoryStorage();
    requestGotoPush(storage, 'alice', 'a');
    expect(takeGotoPush(storage, 'bob')).toBeNull();
    expect(takeGotoPush(storage, 'alice')).toBe('a');
    expect(takeGotoPush(storage, 'alice')).toBeNull();
  });
});
