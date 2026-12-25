import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollaborationError, type Member, type Permission, type Stage, type WorkspaceSummary } from '../model.js';
import { rolePresets } from '../roles.js';
import type { CollaborationController } from './controller.js';
import type { Perform, SelectControl } from './elements.js';
import { invitationText, inviteView, type InviteViewOptions } from './invite-view.js';
import { disposeUiSdkDom, installUiSdkDom, selectOptions } from './ui-sdk-dom.testing.js';

/**
 * 「邀请成员」页（ADMIN-US-245）：按角色邀请、默认角色随主干保护、超出自己权限的角色不可选并写明原因、给现有成员的邀请在表单内被拦下、
 * 结果框的复制、结果不确定时的核对与重试、离线停用；令牌不进本机存储。
 */
let window: Window;
beforeEach(async () => {
  window = new Window({ url: 'https://app.example/' });
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('location', window.location);
  vi.stubGlobal('Event', window.Event);
  vi.stubGlobal('navigator', { onLine: true, clipboard: { writeText: vi.fn(async () => undefined) } });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const strict: Perform = async work => {
  await work();
};
const review: Stage = { id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] };
const member = (id: string, permissions: readonly Permission[]): Member => ({
  id,
  email: `${id}@example.test`,
  permissions: [...permissions],
  generation: 1,
  active: true
});

/** 平台生成的一次性令牌（64 位十六进制）。 */
const serverToken = 'f'.repeat(64);
/** 控制器的邀请入参。 */
type InviteRequest = Parameters<CollaborationController['inviteMember']>[0];
interface Setup {
  held?: readonly Permission[];
  stages?: Stage[];
  online?: boolean;
  members?: Member[];
  invitations?: { id: string; version: number }[];
}
function setup(options: Setup = {}, view: InviteViewOptions = {}, perform: Perform = strict) {
  const snapshot = {
    teamId: 'team',
    appId: 'assets',
    name: '资产工作台',
    members: [
      member('alice', options.held ?? rolePresets.admin),
      ...(options.members ?? [member('bob', rolePresets.editor)])
    ],
    invitations: options.invitations ?? [],
    policy: { version: 2, stages: options.stages ?? [review] }
  } as unknown as WorkspaceSummary;
  const controller = {
    user: { id: 'alice', email: 'alice@example.test', verified: true },
    online: options.online ?? true,
    snapshot,
    // 平台生成令牌（ADMIN-US-290 阶段 M）：只在邀请的应答里出现一次
    inviteMember: vi.fn<(target: InviteRequest) => Promise<{ invitationId: string; version: number; token: string }>>(
      async target => ({ invitationId: target.id, version: target.expectedVersion + 1, token: serverToken })
    ),
    refresh: vi.fn<(force?: boolean) => Promise<void>>(async () => undefined)
  };
  const render = () => {
    const built = inviteView(controller as unknown as CollaborationController, perform, view);
    document.body.append(built);
    return built;
  };
  const page = render();
  const find = (testid: string, root: ParentNode = page) =>
    root.querySelector<HTMLElement>(`[data-testid="${testid}"]`)!;
  const role = () => find('invite-role') as SelectControl;
  const email = () => find('invite-email') as HTMLInputElement;
  const options_ = () => selectOptions(role());
  const result = () => document.querySelector<HTMLElement>('[data-testid="invite-result"]');
  const create = () => find('invite-create');
  return { controller, page, render, find, role, email, create, result, optionsOf: options_ };
}

describe('创建邀请（AC#1）', () => {
  it('选一个角色并填邮箱创建：经平台邀请（角色对应的权限集合、邮箱、到期时刻与预期版本 0），结果框给出带服务端令牌片段的链接，提供复制链接与复制邀请文案', async () => {
    const { controller, page, role, email, create, result, find } = setup();
    document.body.append(page);
    email().value = 'new@example.test';
    role().value = 'reviewer';
    create().click();
    await vi.waitFor(() => expect(result()).not.toBeNull());
    expect(controller.inviteMember).toHaveBeenCalledTimes(1);
    const [target] = controller.inviteMember.mock.calls[0];
    expect(target).toMatchObject({
      email: 'new@example.test',
      permissions: ['read', 'comment', 'review'],
      expectedVersion: 0
    });
    expect(Object.keys(target).sort()).toEqual(['email', 'expectedVersion', 'expiresAt', 'id', 'permissions']);
    const link = find('invite-link', result()!) as HTMLInputElement;
    expect(link.readOnly).toBe(true);
    expect(link.value).toContain('https://app.example/#join=');
    expect(decodeURIComponent(link.value)).toContain(serverToken);
    expect(decodeURIComponent(link.value)).toContain(target.id);
    expect(result()!.textContent).toContain('7 天内有效');
    expect(find('invite-copy-link', result()!)).not.toBeNull();
    expect(find('invite-copy-text', result()!)).not.toBeNull();
  });

  it('「复制链接」复制链接本身，「复制邀请文案」复制含邀请人、工作台名、角色、链接、有效期与须用受邀邮箱登录的文案', async () => {
    const { page, email, role, create, result, find } = setup();
    document.body.append(page);
    email().value = 'new@example.test';
    role().value = 'editor';
    create().click();
    await vi.waitFor(() => expect(result()).not.toBeNull());
    const link = (find('invite-link', result()!) as HTMLInputElement).value;
    const write = vi.mocked(navigator.clipboard.writeText);
    find('invite-copy-link', result()!).click();
    await vi.waitFor(() => expect(write).toHaveBeenCalledWith(link));
    find('invite-copy-text', result()!).click();
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    const text = write.mock.calls[1][0];
    expect(text).toContain('alice@example.test');
    expect(text).toContain('「资产工作台」');
    expect(text).toContain('编辑者');
    expect(text).toContain(link);
    expect(text).toContain('须用受邀邮箱登录');
    expect(text).toContain('new@example.test');
    // 令牌只出现在链接的片段里：文案里除了链接没有别处
    const token = new URLSearchParams(new URL(link).hash.slice(1)).get('join')!;
    const secret = JSON.parse(token).token as string;
    expect(text.split(link).join('')).not.toContain(secret);
    expect(result()!.textContent).toContain('已复制到剪贴板');
  });

  it('剪贴板不可用：选中文字并提示手动复制', async () => {
    const { page, email, create, result, find } = setup();
    document.body.append(page);
    vi.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error('denied'));
    email().value = 'new@example.test';
    create().click();
    await vi.waitFor(() => expect(result()).not.toBeNull());
    find('invite-copy-text', result()!).click();
    await vi.waitFor(() => expect(result()!.textContent).toContain('浏览器不允许直接复制'));
  });

  it('邀请文案由词条生成，令牌只在链接里', () => {
    const text = invitationText({
      inviter: 'alice@example.test',
      workbench: '资产工作台',
      role: 'merger',
      link: 'https://app.example/#join=x',
      expiresAt: Date.UTC(2026, 11, 9, 8, 30),
      email: 'new@example.test'
    });
    expect(text.split('\n')).toHaveLength(3);
    expect(text).toContain('alice@example.test 邀请你加入工作台「资产工作台」，角色是合并者。');
    expect(text).toContain('https://app.example/#join=x');
    expect(text).toContain('须用受邀邮箱登录（new@example.test）');
  });

  it('邀请有效期给本机时钟偏快留出余量：本机比服务端快几分钟，服务端的七天窗口仍接受', async () => {
    const serverNow = Date.UTC(2026, 11, 1);
    vi.spyOn(Date, 'now').mockReturnValue(serverNow + 10 * 60_000);
    const { controller, email, create } = setup();
    email().value = 'new@example.test';
    create().click();
    await vi.waitFor(() => expect(controller.inviteMember).toHaveBeenCalled());
    const { expiresAt } = controller.inviteMember.mock.calls[0][0];
    // 与服务端邀请校验相同的窗口：晚于服务端此刻，且不超过服务端此刻 + 7 天
    expect(expiresAt).toBeGreaterThan(serverNow);
    expect(expiresAt).toBeLessThanOrEqual(serverNow + 7 * 86_400_000);
  });

  it('命令被服务端拒绝：原样交给调用方显示原因，不弹结果框', async () => {
    const { controller, email, create, result } = setup({}, {}, async work => {
      await work().catch(() => undefined);
    });
    controller.inviteMember.mockRejectedValueOnce(new CollaborationError('forbidden', '邀请权限超出可授予范围'));
    email().value = 'new@example.test';
    create().click();
    await vi.waitFor(() => expect(controller.inviteMember).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(result()).toBeNull();
  });
});

describe('默认角色随主干保护，五个角色各带一句说明（AC#1）', () => {
  it.each([
    ['无需审核', [], 'merger'],
    ['需要审核', [review], 'editor'],
    ['多级审批', [review, { ...review, id: 'second', name: '复核' }], 'editor']
  ] as const)('主干保护为%s时默认角色是 %s，可改', (_name, stages, expected) => {
    const { role, find } = setup({ stages: [...stages] });
    expect(role().value).toBe(expected);
    expect(find('invite-role-default').dataset['defaultRole']).toBe(expected);
    expect(find('invite-role-default').textContent).toContain(`主干保护为「${_name}」`);
    expect(find('invite-role-default').textContent).toContain('可以改选');
    role().value = 'viewer';
    expect(role().value).toBe('viewer');
  });

  it('五个角色各列一句说明，管理员能授予全部五个', () => {
    const { find, optionsOf } = setup();
    const items = [...find('invite-role-list').querySelectorAll<HTMLElement>('li[data-role]')];
    expect(items.map(item => item.dataset['role'])).toEqual(['admin', 'merger', 'editor', 'reviewer', 'viewer']);
    expect(items.map(item => item.querySelectorAll('span').length)).toEqual([1, 1, 1, 1, 1]);
    expect(items[1].textContent).toContain('合并者');
    expect(items[1].textContent).toContain('编辑、评论、审核，并能把修改合并到主干');
    expect(items.every(item => item.dataset['grantable'] === 'true')).toBe(true);
    expect(optionsOf().map(option => option.disabled)).toEqual([false, false, false, false, false]);
    expect(optionsOf().map(option => option.textContent)).toEqual(['管理员', '合并者', '编辑者', '审核者', '只读成员']);
  });
});

describe('超出自己权限的角色不可选（AC#17）', () => {
  const noMerge: Permission[] = ['read', 'edit', 'comment', 'review', 'manage'];

  it('成员管理者没有合并权：管理员与合并者不可选并写明不能授予自己没有的权限；无需审核时默认的合并者授不了，预选编辑者并写明原因', () => {
    const { role, find, optionsOf } = setup({ held: noMerge, stages: [] });
    expect(optionsOf().map(option => [option.value, option.disabled])).toEqual([
      ['admin', true],
      ['merger', true],
      ['editor', false],
      ['reviewer', false],
      ['viewer', false]
    ]);
    const items = [...find('invite-role-list').querySelectorAll<HTMLElement>('li[data-role]')];
    expect(items.map(item => item.dataset['grantable'])).toEqual(['false', 'false', 'true', 'true', 'true']);
    for (const item of items.slice(0, 2)) expect(item.textContent).toContain('不能授予自己没有的权限');
    expect(items[1].textContent).toContain('合并权');
    expect(items[0].textContent).toContain('合并权');
    expect(items[2].textContent).not.toContain('不能授予自己没有的权限');
    expect(role().value).toBe('editor');
    const note = find('invite-role-default');
    expect(note.dataset['defaultRole']).toBe('merger');
    expect(note.dataset['preselected']).toBe('editor');
    expect(note.textContent).toBe('默认角色是合并者（主干保护为「无需审核」），你没有合并权，所以改为编辑者');
  });

  it('只有查看与成员管理：默认角色一路退到只读成员', () => {
    const { role, find } = setup({ held: ['read', 'manage'], stages: [] });
    expect(role().value).toBe('viewer');
    expect(find('invite-role-default').textContent).toContain('你没有编辑权');
    expect(find('invite-role-default').textContent).toBe(
      '默认角色是合并者（主干保护为「无需审核」），你没有编辑权，所以改为只读成员'
    );
  });

  it('需要审核时默认的编辑者授得了就不退选；授不了（没有编辑权）才退，原因写没有编辑权', () => {
    expect(setup({ held: noMerge }).role().value).toBe('editor');
    const { role, find } = setup({ held: ['read', 'comment', 'review', 'manage'] });
    expect(role().value).toBe('viewer');
    expect(find('invite-role-default').textContent).toBe(
      '默认角色是编辑者（主干保护为「需要审核」），你没有编辑权，所以改为只读成员'
    );
  });
});

describe('给已是成员的邮箱发邀请在表单内被拦下（AC#10）', () => {
  it('说明对方已是成员、改角色去成员与权限，给出前往成员表里那一行的入口；不发请求', () => {
    const showMember = vi.fn();
    const { controller, email, create, find, page } = setup({}, { showMember });
    email().value = ' Bob@Example.test'.trim();
    create().click();
    const blocked = find('invite-exists');
    expect(blocked).not.toBeNull();
    expect(blocked.textContent).toContain('对方已是工作台成员，要改角色请在「成员与权限」页调整');
    expect(page.textContent).toContain('成员与权限');
    expect(controller.inviteMember).not.toHaveBeenCalled();
    expect(document.querySelector('ui-dialog')).toBeNull();
    find('invite-goto-member').click();
    expect(showMember).toHaveBeenCalledWith('bob');
  });

  it('没有前往成员表的入口时只写说明；改了邮箱就清掉说明，重绘之后说明还在', () => {
    const { controller, email, create, find, page, render } = setup();
    email().value = 'bob@example.test';
    create().click();
    expect(find('invite-exists')).not.toBeNull();
    expect(page.querySelector('[data-testid="invite-goto-member"]')).toBeNull();
    // 页面整块重绘（实时通知、语言切换）：同一个邮箱的说明仍在，改了邮箱才清掉
    const again = render();
    const exists = () => again.querySelector('[data-testid="invite-exists"]');
    expect(exists()).not.toBeNull();
    const input = again.querySelector<HTMLInputElement>('[data-testid="invite-email"]')!;
    input.value = 'bob@example.test';
    input.dispatchEvent(new window.Event('input') as unknown as Event);
    expect(exists()).not.toBeNull();
    input.value = 'other@example.test';
    input.dispatchEvent(new window.Event('input') as unknown as Event);
    expect(exists()).toBeNull();
    expect(controller.inviteMember).not.toHaveBeenCalled();
  });

  it('对方已不是成员（被移出）时旧的说明不再显示', () => {
    const { controller, email, create, render } = setup();
    email().value = 'bob@example.test';
    create().click();
    (controller.snapshot as unknown as WorkspaceSummary).members = [member('alice', rolePresets.admin)];
    expect(render().querySelector('[data-testid="invite-exists"]')).toBeNull();
  });
});

describe('结果不确定（AC#11）', () => {
  const lost = () => new CollaborationError('uncertain', '请求结果不确定，请确认或重试原请求');

  it('核对邀请记录：版本已变就是已生效，此时链接无法再显示，结果框写明请到邀请记录里重发', async () => {
    const { controller, email, create, result, page } = setup();
    document.body.append(page);
    controller.inviteMember.mockRejectedValueOnce(lost());
    controller.refresh.mockImplementation(async () => {
      const id = controller.inviteMember.mock.calls[0][0].id;
      (controller.snapshot as unknown as { invitations: unknown[] }).invitations = [{ id, version: 1 }];
    });
    email().value = 'new@example.test';
    create().click();
    await vi.waitFor(() => expect(result()?.dataset['state']).toBe('applied'));
    expect(result()!.textContent).toContain('请在「邀请记录」里点「重发邀请」生成新链接');
    expect(result()!.querySelector('[data-testid="invite-link"]')).toBeNull();
    expect(result()!.querySelector('[data-testid="invite-retry"]')).toBeNull();
  });

  it('核对不出：写明结果未确认并给出「重试」，重试用原邀请标识、原到期时间与原预期版本，成功后显示服务端令牌的链接', async () => {
    const { controller, email, create, result, find, page } = setup();
    document.body.append(page);
    controller.inviteMember.mockRejectedValueOnce(lost());
    email().value = 'new@example.test';
    create().click();
    await vi.waitFor(() => expect(result()?.dataset['state']).toBe('uncertain'));
    expect(result()!.textContent).toContain('结果未确认');
    expect(result()!.textContent).toContain('重试不会重复创建');
    find('invite-retry', result()!).click();
    await vi.waitFor(() => expect(result()?.dataset['state']).toBe('created'));
    expect(document.querySelectorAll('[data-testid="invite-result"]')).toHaveLength(1);
    expect(controller.inviteMember).toHaveBeenCalledTimes(2);
    expect(controller.inviteMember.mock.calls[1]).toEqual(controller.inviteMember.mock.calls[0]);
    expect(decodeURIComponent((find('invite-link', result()!) as HTMLInputElement).value)).toContain(serverToken);
  });

  it('重试时平台以版本已变化拒绝（上一次其实已生效）：按读回核对，版本已前进即已生效，链接拿不回来', async () => {
    const { controller, email, create, result, find, page } = setup();
    document.body.append(page);
    controller.inviteMember
      .mockRejectedValueOnce(lost())
      .mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    email().value = 'new@example.test';
    create().click();
    await vi.waitFor(() => expect(result()?.dataset['state']).toBe('uncertain'));
    controller.refresh.mockImplementation(async () => {
      const id = controller.inviteMember.mock.calls[0][0].id;
      (controller.snapshot as unknown as { invitations: unknown[] }).invitations = [{ id, version: 1 }];
    });
    find('invite-retry', result()!).click();
    await vi.waitFor(() => expect(result()?.dataset['state']).toBe('applied'));
    expect(controller.inviteMember).toHaveBeenCalledTimes(2);
  });

  it('重读邀请记录本身失败也只是「结果未确认」', async () => {
    const { controller, email, create, result } = setup();
    controller.inviteMember.mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用'));
    controller.refresh.mockRejectedValueOnce(new Error('network'));
    email().value = 'new@example.test';
    create().click();
    await vi.waitFor(() => expect(result()?.dataset['state']).toBe('uncertain'));
  });

  it('创建不写本机存储：成功、不确定与重试的全程，localStorage 与 sessionStorage 里没有令牌', async () => {
    const { controller, email, create, result, find, page } = setup();
    document.body.append(page);
    controller.inviteMember.mockRejectedValueOnce(lost());
    email().value = 'new@example.test';
    create().click();
    await vi.waitFor(() => expect(result()?.dataset['state']).toBe('uncertain'));
    find('invite-retry', result()!).click();
    await vi.waitFor(() => expect(result()?.dataset['state']).toBe('created'));
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(JSON.stringify(Object.entries(window.localStorage))).not.toContain(serverToken);
    expect(JSON.stringify(Object.entries(window.sessionStorage))).not.toContain(serverToken);
  });
});

describe('离线停用并写明原因（AC#15）', () => {
  it('创建入口保留、可聚焦（aria-disabled），写明需要联网；点击不发请求', () => {
    const { controller, create, find, email } = setup({ online: false });
    email().value = 'new@example.test';
    expect(create().getAttribute('aria-disabled')).toBe('true');
    expect((create() as HTMLButtonElement).disabled).toBe(false);
    expect(create().getAttribute('aria-describedby')).toBe('invite-offline-note');
    expect(find('invite-offline-note').hidden).toBe(false);
    expect(find('invite-offline-note').textContent).toBe('离线时不能创建、重发与撤销邀请，联网后可用');
    create().click();
    expect(controller.inviteMember).not.toHaveBeenCalled();
  });

  it('在线时没有停用也没有说明', () => {
    const { create, find } = setup();
    expect(create().getAttribute('aria-disabled')).toBeNull();
    expect(find('invite-offline-note').hidden).toBe(true);
  });
});

describe('入口参数只决定焦点', () => {
  it('从「邀请审核者」进入：渲染后焦点在角色下拉上，默认值与可选范围不变；从侧栏进入不移焦点', async () => {
    const entered = setup({ held: ['read', 'edit', 'comment', 'review', 'manage'], stages: [] }, { focusRole: true });
    document.body.append(entered.page);
    await Promise.resolve();
    expect(document.activeElement).toBe(entered.role().querySelector('button'));
    expect(entered.role().value).toBe('editor');
    entered.page.remove();
    const sidebar = setup({ held: ['read', 'edit', 'comment', 'review', 'manage'], stages: [] });
    document.body.append(sidebar.page);
    await Promise.resolve();
    expect(document.activeElement).not.toBe(sidebar.role().querySelector('button'));
    expect(sidebar.role().value).toBe('editor');
  });
});
