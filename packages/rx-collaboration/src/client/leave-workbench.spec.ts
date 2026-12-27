import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { setInvitationsEnabled } from '../invitations-switch.js';
import { CollaborationError, type Member, type Permission, type WorkspaceSummary } from '../model.js';
import { rolePresets } from '../roles.js';
import { pageId, type AccountChannel, type AccountMessage } from './account-channel.js';
import { appLocalData } from './app-local-data.js';
import { recordStock, registerStock } from './app-local-data.testing.js';
import { SelectControl, type ModalDialog } from './elements.js';
import {
  leaveWorkbenchItem,
  notifyWorkbenchLeaver,
  registerWorkbenchLeaver,
  subscribeWorkbenchLeaver,
  workbenchLeaver
} from './leave-workbench-entry.js';
import { openLeaveConfirm, startLeave, successorRule, type LeaveController } from './leave-workbench.js';
import type { PendingRequest } from './pending-requests.js';
import { TaskLedger, type TaskEntry } from './task-ledger.js';
import { memoryStorage } from './team.testing.js';
import { disposeUiSdkDom, installUiSdkDom, selectOptions } from './ui-sdk-dom.testing.js';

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

const member = (id: string, permissions: readonly Permission[], generation = 1): Member => ({
  id,
  email: `${id}@example.test`,
  permissions: [...permissions],
  generation,
  active: true
});
const admin = member('admin', rolePresets.admin);
const editor = member('editor', rolePresets.editor, 3);
const custom = member('custom', ['read', 'comment', 'manage']);
const workspace = { teamId: 'team', appId: 'assets', name: 'Team' };

const dialog = () => document.querySelector<ModalDialog>('[data-testid="leave-confirm"]');
const find = (testid: string) => dialog()?.querySelector<HTMLElement>(`[data-testid="${testid}"]`) ?? null;
const effects = () =>
  [...(dialog()?.querySelectorAll<HTMLElement>('[data-testid="leave-confirm-effect"]') ?? [])].map(item => [
    item.dataset['effect'],
    item.textContent
  ]);
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

const pending = (operationId: string, type: string, branchId: string | null): PendingRequest => ({
  operationId,
  type,
  branchId,
  branchName: branchId,
  createdAt: 1,
  command: null,
  range: null,
  code: 'unavailable',
  missing: false
});

/** 一条有未推送修改的本机分支。 */
const entry = (taskId: string, unpushed: number): TaskEntry => ({
  context: { userId: 'editor', teamId: 'team', appId: 'assets', taskId },
  name: taskId,
  nameSource: 'user',
  base: 'root',
  branchId: `task/${taskId}/1`,
  remoteHead: 'root',
  registered: true,
  createdAt: 1,
  unpushed,
  behind: 0,
  uploads: [],
  locked: false,
  verifiedAt: 1
});

/** 只答复询问的账号通道：`answers` 是各标签页此刻的状态。 */
function channelWith(answers: { from: string; workbench: boolean; unsaved: boolean; path: string }[]): AccountChannel {
  const listeners = new Set<(event: { data: AccountMessage }) => void>();
  return {
    postMessage: message => {
      if (message.type !== 'ask') return;
      for (const answer of answers)
        for (const listener of listeners) listener({ data: { type: 'answer', id: message.id, ...answer } });
    },
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    close: vi.fn()
  };
}

/** 退出流程看到的控制器：编辑者乙在工作台里，管理员甲另在。 */
function controllerOf(members: readonly Member[] = [admin, editor], userId = 'editor') {
  const requests: PendingRequest[] = [];
  const controller = {
    user: { id: userId, email: `${userId}@example.test`, verified: true },
    workspace,
    snapshot: { members: [...members] } as WorkspaceSummary,
    online: true,
    reader: { ownedWork: vi.fn().mockResolvedValue({ branches: 1, requests: 1 }) },
    ensureSaved: vi.fn(),
    pendingRequests: vi.fn(() => [...requests]),
    confirmRequest: vi.fn(async (operationId: string) => {
      const index = requests.findIndex(item => item.operationId === operationId);
      const accepted = requests[index].type === 'upload';
      if (accepted) requests.splice(index, 1);
      return accepted ? ('accepted' as const) : ('missing' as const);
    }),
    setMember: vi.fn().mockResolvedValue(undefined),
    leaveWorkbench: vi.fn().mockResolvedValue(undefined)
  };
  return { controller, requests, typed: controller as unknown as LeaveController };
}

describe('接任规则（ADMIN-US-272 AC#5、AC#6，C08 六项俱全不变式）', () => {
  it('唯一的管理员退出必须先选接任者，只持有成员管理的自定义成员不算；候选是除本人之外的全部有效成员', () => {
    expect(successorRule([admin, editor, custom], 'admin')).toEqual({ candidates: [editor, custom], required: true });
    expect(successorRule([admin, member('second', rolePresets.admin), editor], 'admin').required).toBe(false);
    expect(successorRule([admin, editor], 'editor')).toEqual({ candidates: [admin], required: false });
    expect(successorRule([admin], 'admin').candidates).toEqual([]);
  });
});

describe('退出确认框（ADMIN-US-272 AC#1、AC#5、AC#6、AC#8）', () => {
  const input = {
    members: [admin, editor],
    userId: 'editor',
    unpushed: 2,
    appData: [],
    owned: { branches: 1, requests: 1 },
    tabs: 2,
    unsent: [pending('op-comment', 'reply', null)]
  };
  const actions = () => ({
    promote: vi.fn().mockResolvedValue(undefined),
    leave: vi.fn().mockResolvedValue(undefined),
    invite: vi.fn()
  });

  it('写明未推送的修改会锁定保留、不会上传、退出后不能再导出（可先导出）；名下的分支与变更请求不会自动处置；没送达的评论不会再发出；标签页数', () => {
    openLeaveConfirm(input, actions());
    expect(effects()).toEqual([
      [
        'unpushed',
        expect.stringContaining(
          '此设备有 2 项未推送的修改：退出后锁定保留在此设备、不会上传，也不能再导出；确认之前可以导出修改清单'
        )
      ],
      [
        'owned',
        '你名下有 1 条进行中的分支、1 条进行中的变更请求（已合并的不计入），不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢'
      ],
      ['unsent', '评论没有送达：退出后不会再发出'],
      ['tabs', '此浏览器有 2 个标签页开着工作台，确认后都会离开']
    ]);
    expect(find('unpushed-export')).not.toBeNull();
    expect(dialog()!.textContent).toContain('重新加入需要新的邀请');
    expect(find('leave-successor')).toBeNull();
    expect(find('leave-confirm-submit')!.getAttribute('aria-disabled')).toBe('false');
  });

  it('应用自己的本机数据还有未推送的操作（ADMIN-US-284 AC#11、契约 C14）：另起一行，文案与条数取应用登记的', () => {
    const unregister = registerStock();
    openLeaveConfirm({ ...input, appData: [{ data: appLocalData()[0], unpushed: 3 }] }, actions());
    unregister();
    const lines = effects();
    expect(lines.map(([effect]) => effect)).toEqual(['unpushed', 'stock', 'owned', 'unsent', 'tabs']);
    expect(lines[1][1]).toBe('此设备有 3 条未推送的盘点');
    expect(
      find('leave-confirm-effect')!.parentElement!.querySelector('[data-effect="stock"]')!.getAttribute('data-count')
    ).toBe('3');
  });

  it('普通成员确认：只发退出，不改任何人的角色；成功后关闭确认框', async () => {
    const act = actions();
    openLeaveConfirm(input, act);
    find('leave-confirm-submit')!.click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(act.promote).not.toHaveBeenCalled();
    expect(act.leave).toHaveBeenCalledOnce();
  });

  it('唯一的管理员：先不选接任者时确认停用并读出原因、点了也不发出；选编辑者之后先设他为管理员再退出', async () => {
    const act = actions();
    openLeaveConfirm({ ...input, members: [admin, editor, custom], userId: 'admin' }, act);
    const picker = find('leave-successor') as SelectControl;
    expect(selectOptions(picker).map(option => option.value)).toEqual(['', 'editor', 'custom']);
    expect(dialog()!.textContent).toContain('接任者将成为管理员；他已有的批准会因角色调整失效');
    const submit = find('leave-confirm-submit')!;
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(submit.getAttribute('aria-describedby')!)!.textContent).toBe(
      '先选择接任管理员的成员'
    );
    submit.click();
    await settle();
    expect(act.promote).not.toHaveBeenCalled();
    expect(act.leave).not.toHaveBeenCalled();
    picker.value = 'editor';
    picker.dispatchEvent(new window.Event('change') as unknown as Event);
    expect(submit.getAttribute('aria-disabled')).toBe('false');
    submit.click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(act.promote).toHaveBeenCalledWith(editor);
    expect(act.promote.mock.invocationCallOrder[0]).toBeLessThan(act.leave.mock.invocationCallOrder[0]);
  });

  it('接任者设好、退出没有完成：写明已设好接任者、可以重试退出；结果未确认时按钮改为「重试」，重试不再设接任者', async () => {
    const act = actions();
    act.leave
      .mockRejectedValueOnce(new CollaborationError('uncertain', '退出的结果未确认：你仍是工作台的成员，可以重试'))
      .mockResolvedValueOnce(undefined);
    openLeaveConfirm({ ...input, members: [admin, editor], userId: 'admin' }, act);
    const picker = find('leave-successor') as SelectControl;
    picker.value = 'editor';
    picker.dispatchEvent(new window.Event('change') as unknown as Event);
    find('leave-confirm-submit')!.click();
    await vi.waitFor(() => expect(find('leave-confirm-submit')!.textContent).toContain('重试'));
    expect(dialog()!.textContent).toContain('已把 editor@example.test 设为管理员，退出没有完成：可以重试退出');
    expect(dialog()!.textContent).toContain('退出的结果未确认：你仍是工作台的成员，可以重试');
    find('leave-confirm-submit')!.click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(act.promote).toHaveBeenCalledOnce();
    expect(act.leave).toHaveBeenCalledTimes(2);
  });

  it('设接任者被拒：写明原因，不发退出', async () => {
    const act = actions();
    act.promote.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    openLeaveConfirm({ ...input, members: [admin, editor], userId: 'admin' }, act);
    const picker = find('leave-successor') as SelectControl;
    picker.value = 'editor';
    picker.dispatchEvent(new window.Event('change') as unknown as Event);
    find('leave-confirm-submit')!.click();
    await vi.waitFor(() => expect(dialog()!.textContent).toContain('版本已变化，请刷新后重试'));
    expect(act.leave).not.toHaveBeenCalled();
  });

  it('只剩本人一名成员：写明没有可接任的成员、不能退出，给出前往「邀请成员」的入口；没有确认按钮，也没有归档的出路', () => {
    const act = actions();
    openLeaveConfirm({ ...input, members: [admin], userId: 'admin' }, act);
    expect(find('leave-no-successor')!.textContent).toBe(
      '工作台里只剩你一名成员，没有可接任的成员，不能退出：先邀请一名成员并让他接任管理员。'
    );
    expect(find('leave-confirm-submit')).toBeNull();
    expect(find('leave-successor')).toBeNull();
    expect(dialog()!.textContent).not.toContain('归档');
    find('leave-invite')!.click();
    expect(act.invite).toHaveBeenCalledOnce();
    expect(dialog()).toBeNull();
  });

  it('不用邀请的部署：确认框与只剩本人时的说明都不提邀请，也没有前往邀请页的按钮', () => {
    setInvitationsEnabled(false);
    try {
      openLeaveConfirm(input, actions());
      expect(dialog()!.textContent).toContain('重新加入需要管理员把你加为成员');
      expect(dialog()!.textContent).not.toContain('邀请');
      openLeaveConfirm({ ...input, members: [admin], userId: 'admin' }, actions());
      expect(find('leave-no-successor')!.textContent).toBe(
        '工作台里只剩你一名成员，没有可接任的成员，不能退出：先加入另一名成员并让他接任管理员。'
      );
      expect(find('leave-invite')).toBeNull();
      expect(find('leave-confirm-cancel')).not.toBeNull();
    } finally {
      setInvitationsEnabled(true);
    }
  });
});

describe('退出之前的拦截与核对（ADMIN-US-272 AC#1、AC#4、AC#8）', () => {
  const context = { navigate: vi.fn() };

  it('核对待确认请求：已被接受的按成功处理、不再列出，它的分支不再计入未推送项数；服务端没有收到的推送计入未推送项数；没送达的评论写明不会再发出；读名下的工作', async () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.write(entry('a', 2).context, () => entry('a', 2));
    ledger.write(entry('b', 1).context, () => entry('b', 1));
    // 应用数据的本机记录：只计本账号在这个工作台的（别的工作台、别的账号的不计）
    onTestFinished(registerStock());
    recordStock(storage, { userId: 'editor', teamId: 'team', appId: 'assets' }, 2);
    recordStock(storage, { userId: 'editor', teamId: 'team', appId: 'other' }, 5);
    recordStock(storage, { userId: 'admin', teamId: 'team', appId: 'assets' }, 7);
    const { controller, requests, typed } = controllerOf();
    requests.push(
      pending('op-upload', 'upload', 'a'),
      pending('op-lost', 'upload', 'b'),
      pending('op-reply', 'reply', null)
    );
    const confirm = controller.confirmRequest.getMockImplementation()!;
    controller.confirmRequest.mockImplementation(async (operationId: string) => {
      // 「b」的推送服务端没有收到；「a」的已被接受，控制器按已推送记账，本机记录里它的未推送项数归零（ADMIN-US-272 AC#4）
      if (operationId === 'op-lost') return 'missing';
      if (operationId === 'op-upload') ledger.write(entry('a', 2).context, current => ({ ...current!, unpushed: 0 }));
      return confirm(operationId);
    });
    const channel = channelWith([
      { from: pageId, workbench: true, unsaved: false, path: '/pulls' },
      { from: 'other', workbench: true, unsaved: false, path: '/history' }
    ]);
    expect(await startLeave({ controller: typed, storage, channel: () => channel, askWait: 1 }, context)).toBeNull();
    expect(controller.confirmRequest.mock.calls.map(call => call[0])).toEqual(['op-upload', 'op-lost', 'op-reply']);
    expect(controller.reader.ownedWork).toHaveBeenCalledWith(workspace, 'editor');
    expect(effects()).toEqual([
      ['unpushed', expect.stringContaining('此设备有 1 项未推送的修改')],
      ['stock', '此设备有 2 条未推送的盘点'],
      ['owned', expect.stringContaining('你名下有 1 条进行中的分支、1 条进行中的变更请求')],
      ['unsent', '评论没有送达：退出后不会再发出'],
      ['tabs', '此浏览器有 2 个标签页开着工作台，确认后都会离开']
    ]);
  });

  it('核对不出结果（离线或超时）：不打开确认框，写明先联网确认这几条的结果，不发出退出', async () => {
    const { controller, requests, typed } = controllerOf();
    requests.push(pending('op-reply', 'reply', null));
    controller.confirmRequest.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await startLeave({ controller: typed, storage: memoryStorage() }, context)).toBe(
      '有 1 条发往云端的请求核对不出结果：先联网确认这几条的结果，再退出工作台'
    );
    expect(dialog()).toBeNull();
    expect(controller.leaveWorkbench).not.toHaveBeenCalled();
  });

  it('核对到一半查不出结果：只计这一条与之后没核对的，已按成功处理与已确认服务端没有收到的不计；查不出之后不再往下核对', async () => {
    const { controller, requests, typed } = controllerOf();
    requests.push(
      pending('op-upload', 'upload', 'a'),
      pending('op-reply', 'reply', null),
      pending('op-review', 'review', null),
      pending('op-policy', 'policy', null)
    );
    const confirm = controller.confirmRequest.getMockImplementation()!;
    controller.confirmRequest.mockImplementation(async (operationId: string) => {
      if (operationId === 'op-review') throw new TypeError('Failed to fetch');
      return confirm(operationId);
    });
    expect(await startLeave({ controller: typed, storage: memoryStorage() }, context)).toBe(
      '有 2 条发往云端的请求核对不出结果：先联网确认这几条的结果，再退出工作台'
    );
    expect(controller.confirmRequest.mock.calls.map(call => call[0])).toEqual(['op-upload', 'op-reply', 'op-review']);
    expect(controller.reader.ownedWork).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(controller.leaveWorkbench).not.toHaveBeenCalled();
  });

  it('待确认请求都核对出了结果、读名下的工作失败：写明读取失败的原因，不说请求核对不出结果；不打开确认框、不发出退出', async () => {
    const { controller, requests, typed } = controllerOf();
    requests.push(pending('op-upload', 'upload', 'a'));
    controller.reader.ownedWork.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await startLeave({ controller: typed, storage: memoryStorage() }, context)).toBe(
      '网络中断：请求没有送到，联网后可以重试'
    );
    expect(controller.confirmRequest).toHaveBeenCalledWith('op-upload');
    expect(requests).toEqual([]);
    expect(dialog()).toBeNull();
    expect(controller.leaveWorkbench).not.toHaveBeenCalled();
  });

  it('本页有未保存的输入：拦下并回到表单；另一个标签页有未保存的输入：拦下并指出那个标签页，那里的输入不丢', async () => {
    const here = controllerOf();
    here.controller.ensureSaved.mockImplementation(() => {
      throw new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入');
    });
    expect(await startLeave({ controller: here.typed, storage: memoryStorage() }, context)).toBe(
      '先在编辑界面里保存或取消未保存的输入'
    );
    const other = controllerOf();
    const channel = channelWith([
      { from: pageId, workbench: true, unsaved: false, path: '/pulls' },
      { from: 'other', workbench: true, unsaved: true, path: '/entities/AssetCategory' }
    ]);
    expect(
      await startLeave(
        { controller: other.typed, storage: memoryStorage(), channel: () => channel, askWait: 1 },
        context
      )
    ).toBe('标签页「/entities/AssetCategory」有未保存的输入：先在那里保存或取消，再退出');
    expect(other.controller.confirmRequest).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('离线：不打开确认框、写明需要联网，不留下待确认的请求', async () => {
    const { controller, typed } = controllerOf();
    controller.online = false;
    expect(await startLeave({ controller: typed, storage: memoryStorage() }, context)).toBe('需要联网才能退出工作台');
    expect(controller.pendingRequests).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('确认退出：先在本机记下主动退出（其他标签页按退出显示），退出没有成功时清掉；接任者经平台按管理员预设与他当前的代次设置，之后再退出', async () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    const { controller, typed } = controllerOf([admin, editor], 'admin');
    controller.leaveWorkbench.mockImplementationOnce(async () => {
      expect(ledger.leftWorkbench('admin')).toBe(true);
      throw new CollaborationError('state', '退出之后工作台里不再有管理员（六项权限俱全）：先指定一名成员接任管理员');
    });
    await startLeave({ controller: typed, storage }, context);
    const picker = find('leave-successor') as SelectControl;
    picker.value = 'editor';
    picker.dispatchEvent(new window.Event('change') as unknown as Event);
    find('leave-confirm-submit')!.click();
    await vi.waitFor(() => expect(controller.leaveWorkbench).toHaveBeenCalledOnce());
    await settle();
    expect(ledger.leftWorkbench('admin')).toBe(false);
    expect(controller.setMember).toHaveBeenCalledWith('editor', rolePresets.admin, 3);
    expect(controller.setMember.mock.invocationCallOrder[0]).toBeLessThan(
      controller.leaveWorkbench.mock.invocationCallOrder[0]
    );
    find('leave-confirm-submit')!.click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(ledger.leftWorkbench('admin')).toBe(true);
    // 退出没有幂等键（ADMIN-US-290 阶段 M）：两次都不带参数，平台按状态裁决
    expect(controller.leaveWorkbench.mock.calls).toEqual([[], []]);
  });

  it('只剩本人：说明里的「邀请成员」前往邀请页', async () => {
    const navigate = vi.fn();
    const { typed } = controllerOf([admin], 'admin');
    await startLeave({ controller: typed, storage: memoryStorage() }, { navigate });
    find('leave-invite')!.click();
    expect(navigate).toHaveBeenCalledWith('/invite');
  });
});

describe('账号菜单里的入口（ADMIN-US-272 AC#7、AC#8）', () => {
  it('登记与撤销退出流程时通知订阅者；只撤自己登记的那一个', () => {
    const heard = vi.fn();
    const unsubscribe = subscribeWorkbenchLeaver(heard);
    const leaver = vi.fn().mockResolvedValue(null);
    const unregister = registerWorkbenchLeaver(leaver);
    expect(workbenchLeaver()).toBe(leaver);
    const other = vi.fn().mockResolvedValue(null);
    const unregisterOther = registerWorkbenchLeaver(other);
    unregister();
    expect(workbenchLeaver()).toBe(other);
    unregisterOther();
    expect(workbenchLeaver()).toBeUndefined();
    expect(heard).toHaveBeenCalledTimes(3);
    unsubscribe();
  });

  it('联网状态变了时通知订阅者：账号菜单重绘，离线时这一项停用、恢复联网后不刷新即可用', () => {
    const heard = vi.fn();
    const unsubscribe = subscribeWorkbenchLeaver(heard);
    notifyWorkbenchLeaver();
    expect(heard).toHaveBeenCalledOnce();
    unsubscribe();
    notifyWorkbenchLeaver();
    expect(heard).toHaveBeenCalledOnce();
  });

  it('联网时是可用的「退出工作台」；离线时保留、可聚焦但停用，data-disabled-reason="offline" 并读出需要联网，点它不发出', () => {
    const leave = vi.fn();
    const online = leaveWorkbenchItem(true, leave);
    const button = online.querySelector<HTMLButtonElement>('[data-testid="workbench-leave"]')!;
    expect(button.textContent).toBe('退出工作台');
    button.click();
    expect(leave).toHaveBeenCalledOnce();
    const offline = leaveWorkbenchItem(false, leave);
    document.body.append(offline);
    const disabled = offline.querySelector<HTMLButtonElement>('[data-testid="workbench-leave"]')!;
    expect(disabled.disabled).toBe(false);
    expect(disabled.getAttribute('aria-disabled')).toBe('true');
    expect(disabled.dataset['disabledReason']).toBe('offline');
    expect(document.getElementById(disabled.getAttribute('aria-describedby')!)!.textContent).toBe(
      '需要联网才能退出工作台'
    );
    disabled.click();
    expect(leave).toHaveBeenCalledOnce();
  });
});
