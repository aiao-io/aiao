import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollaborationError, type InvitationPreview } from '../model.js';
import { rolePresets } from '../roles.js';
import {
  invitationPasteBox,
  leaveInvitationInAddress,
  mountInvitationCard,
  showInvitationInAddress,
  type InvitationCard,
  type InvitationCardActions
} from './invitation-card.js';
import { createInvitationLink, type InvitationTicket } from './invitation-link.js';

/**
 * 落地卡片（ADMIN-US-245）：各状态的呈现只信预览函数的返回；加入与拒绝只信命令；结果不确定时按成员投影或预览核对；
 * 明文令牌只在内存与命令里，不进任何本机存储。
 */
let window: Window;
beforeEach(() => {
  window = new Window({ url: 'https://app.example/' });
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('location', window.location);
  vi.stubGlobal('history', window.history);
  vi.stubGlobal('Event', window.Event);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const ticket: InvitationTicket = { teamId: 'team', appId: 'assets', id: 'invite-1', token: 'secret-token-0123456789' };
const link = createInvitationLink('https://app.example/', ticket);
const joinable: InvitationPreview = {
  status: 'joinable',
  workbench: '资产工作台',
  inviter: 'admin@example.test',
  permissions: [...rolePresets.reviewer],
  expiresAt: Date.UTC(2026, 11, 9, 8, 30)
};
const member: InvitationPreview = {
  status: 'member',
  workbench: '资产工作台',
  currentPermissions: [...rolePresets.editor],
  permissions: [...rolePresets.merger]
};

/** 可以逐项替换的动作：预览按队列依次给出结果。 */
function setup(previews: (InvitationPreview | null | Error)[] = [joinable], online = true) {
  const queue = [...previews];
  const state = { online };
  const actions = {
    preview: vi.fn<InvitationCardActions['preview']>(async () => {
      const next = queue.length > 1 ? queue.shift()! : queue[0];
      if (next instanceof Error) throw next;
      return next;
    }),
    join: vi.fn<InvitationCardActions['join']>(async () => undefined),
    decline: vi.fn<InvitationCardActions['decline']>(async () => undefined),
    joined: vi.fn<InvitationCardActions['joined']>(async () => false),
    enter: vi.fn(),
    switchAccount: vi.fn(async () => undefined),
    leave: vi.fn(),
    online: () => state.online,
    events: new window.EventTarget() as unknown as EventTarget
  } satisfies InvitationCardActions;
  const card: InvitationCard = mountInvitationCard(actions);
  const find = (testid: string) => card.node.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const click = (testid: string) => find(testid)!.click();
  return { card, actions, state, find, click, text: () => card.node.textContent ?? '' };
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0));
const stateOf = (card: InvitationCard) => card.node.dataset['state'];

describe('可加入的邀请（AC#2）', () => {
  it('显示工作台名、邀请人、角色与它的一句说明、有效期，提供加入与拒绝；令牌不在卡片上', async () => {
    const { card, text, find } = setup();
    expect(card.visible()).toBe(false);
    expect(card.node.hidden).toBe(true);
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    expect(card.node.hidden).toBe(false);
    expect(text()).toContain('邀请你加入工作台「资产工作台」');
    expect(text()).toContain('admin@example.test');
    expect(find('invite-role-name')?.textContent).toBe('审核者：查看与评论，批准或退回修改，不能编辑');
    expect(text()).toMatch(/有效期至/);
    expect(find('invite-join')).not.toBeNull();
    expect(find('invite-decline')).not.toBeNull();
    expect(card.node.innerHTML).not.toContain(ticket.token);
  });

  it('预览只读一次，传的是解析出的四个字段', async () => {
    const { card, actions } = setup();
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    expect(actions.preview).toHaveBeenCalledTimes(1);
    expect(actions.preview).toHaveBeenCalledWith(ticket);
  });

  it('点「加入」：用同一份令牌与一个幂等键发加入命令，成功后卡片收起、令牌随之离开内存', async () => {
    const { card, actions, click } = setup();
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    click('invite-join');
    await vi.waitFor(() => expect(card.visible()).toBe(false));
    expect(actions.join).toHaveBeenCalledTimes(1);
    expect(actions.join).toHaveBeenCalledWith(ticket, expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(actions.decline).not.toHaveBeenCalled();
    expect(card.node.hidden).toBe(true);
    expect(card.node.innerHTML).toBe('');
  });
});

describe('拒绝（AC#3）', () => {
  it('点「拒绝」先出确认：取消回到原状、不发命令；确认后拒绝，卡片显示已拒绝、没有加入入口，地址里的邀请片段去掉', async () => {
    const { card, actions, click, find, text } = setup();
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    click('invite-decline');
    await vi.waitFor(() => expect(find('invite-decline-confirm')).not.toBeNull());
    expect(find('invite-join')).toBeNull();
    expect(actions.decline).not.toHaveBeenCalled();
    [...card.node.querySelectorAll('button')].find(node => node.textContent === '取消')!.click();
    await vi.waitFor(() => expect(find('invite-join')).not.toBeNull());
    expect(actions.decline).not.toHaveBeenCalled();
    click('invite-decline');
    await vi.waitFor(() => expect(find('invite-decline-confirm')).not.toBeNull());
    click('invite-decline-confirm');
    await vi.waitFor(() => expect(stateOf(card)).toBe('declined'));
    expect(actions.decline).toHaveBeenCalledWith(ticket, expect.any(String));
    expect(actions.leave).toHaveBeenCalledTimes(1);
    expect(text()).toContain('这份邀请已被拒绝，如需加入请管理员重发邀请');
    expect(find('invite-join')).toBeNull();
    expect(find('invite-decline')).toBeNull();
    expect(text()).not.toContain('资产工作台');
  });

  it('再次打开同一链接：预览是已拒绝，卡片写明已拒绝、请管理员重发，没有加入入口', async () => {
    const { card, find, text } = setup([{ status: 'declined' }]);
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('declined'));
    expect(text()).toContain('如需加入请管理员重发邀请');
    expect(find('invite-join')).toBeNull();
  });
});

describe('只有状态的呈现：不显示工作台名、邀请人与角色（AC#4、AC#6、AC#12）', () => {
  it.each([
    ['expired', '这份邀请已过期，请管理员重发邀请'],
    ['voided', '这份邀请已失效，请管理员重新邀请'],
    ['declined', '这份邀请已被拒绝，如需加入请管理员重发邀请']
  ] as const)('%s：一句话说明，没有加入与拒绝入口', async (status, sentence) => {
    const { card, text, find } = setup([{ status }]);
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe(status));
    expect(text()).toContain(sentence);
    for (const hidden of ['资产工作台', 'admin@example.test', '审核者', '编辑者', '合并者'])
      expect(text(), hidden).not.toContain(hidden);
    for (const testid of ['invite-join', 'invite-decline', 'invite-decline-confirm', 'invite-enter-workbench'])
      expect(find(testid), testid).toBeNull();
  });

  it('已撤销与邀请人失权都是 voided：卡片逐字相同，看不出邀请人被降权或移出', async () => {
    const first = setup([{ status: 'voided' }]);
    first.card.open(link);
    await vi.waitFor(() => expect(stateOf(first.card)).toBe('voided'));
    const second = setup([{ status: 'voided' }]);
    second.card.open(link);
    await vi.waitFor(() => expect(stateOf(second.card)).toBe('voided'));
    expect(first.card.node.innerHTML).toBe(second.card.node.innerHTML);
  });

  it('「关闭」收起卡片并去掉地址里的邀请片段', async () => {
    const { card, actions, click } = setup([{ status: 'voided' }]);
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('voided'));
    click('invite-close');
    expect(card.visible()).toBe(false);
    expect(actions.leave).toHaveBeenCalled();
  });
});

describe('无效或不属于当前邮箱（AC#7）', () => {
  it('预览返回空：不显示工作台名、邀请人、角色与受邀邮箱，给出「换用其他账号」与索取新链接两条出路', async () => {
    const { card, actions, text, click, find } = setup([null]);
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('invalid'));
    expect(text()).toContain('这份邀请无效，或不属于当前登录的邮箱');
    expect(text()).toContain('向发来链接的人索取最新的邀请链接');
    expect(text()).not.toContain('资产工作台');
    expect(find('invite-join')).toBeNull();
    click('invite-switch-account');
    await vi.waitFor(() => expect(actions.switchAccount).toHaveBeenCalledTimes(1));
    expect(actions.join).not.toHaveBeenCalled();
  });

  it('链接被改动（格式不对）也是无效，不读预览', async () => {
    const { card, actions, find } = setup();
    card.open('https://app.example/#join=%7Boops');
    expect(stateOf(card)).toBe('invalid');
    expect(find('invite-switch-account')).not.toBeNull();
    expect(actions.preview).not.toHaveBeenCalled();
  });
});

describe('已是成员（AC#8、AC#10）', () => {
  it('写明已是成员与当前角色、这份邀请不会改变角色；「进入工作台」只导航，不发加入命令', async () => {
    const { card, actions, text, click, find } = setup([member]);
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('member'));
    expect(text()).toContain('你已是工作台「资产工作台」的成员');
    expect(text()).toContain('当前角色：编辑者。这份邀请不会改变你的角色。');
    expect(find('invite-role-name')?.textContent).toContain('合并者');
    expect(find('invite-join')).toBeNull();
    expect(find('invite-decline')).toBeNull();
    click('invite-enter-workbench');
    expect(actions.enter).toHaveBeenCalledTimes(1);
    expect(actions.leave).toHaveBeenCalledTimes(1);
    expect(actions.join).not.toHaveBeenCalled();
    expect(card.visible()).toBe(false);
  });
});

describe('命令被拒时按预览换呈现（AC#5）', () => {
  it('加入被拒：重读一次预览，换成它的状态并移除工作台名与邀请人；不按错误消息拼文案', async () => {
    const { card, actions, click, text } = setup([joinable, { status: 'voided' }]);
    actions.join.mockRejectedValueOnce(new CollaborationError('voided', '邀请已失效，请管理员重新邀请'));
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    click('invite-join');
    await vi.waitFor(() => expect(stateOf(card)).toBe('voided'));
    expect(actions.preview).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain('资产工作台');
    expect(text()).not.toContain('admin@example.test');
    expect(actions.joined).not.toHaveBeenCalled();
  });

  it('拒绝被拒：同样重读预览', async () => {
    const { card, actions, click } = setup([joinable, { status: 'expired' }]);
    actions.decline.mockRejectedValueOnce(new CollaborationError('expired', '邀请已过期，请管理员重发邀请'));
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    click('invite-decline');
    await vi.waitFor(() => expect(card.node.querySelector('[data-testid="invite-decline-confirm"]')).not.toBeNull());
    click('invite-decline-confirm');
    await vi.waitFor(() => expect(stateOf(card)).toBe('expired'));
  });
});

describe('回执丢失、结果不确定（AC#11）', () => {
  const lost = () => new CollaborationError('uncertain', '请求结果不确定，请确认或重试原请求');

  it('加入：先核对成员投影，自己已是有效成员即已加入，不显示成功之外的东西', async () => {
    const { card, actions, click } = setup();
    actions.join.mockRejectedValueOnce(lost());
    actions.joined.mockResolvedValueOnce(true);
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    click('invite-join');
    await vi.waitFor(() => expect(card.visible()).toBe(false));
    expect(actions.joined).toHaveBeenCalledTimes(1);
    expect(actions.join).toHaveBeenCalledTimes(1);
  });

  it('加入核对不出：写明结果未确认并给出「重试」，重试用原幂等键与令牌，成功后收起', async () => {
    const { card, actions, click, text } = setup();
    actions.join.mockRejectedValueOnce(lost());
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    click('invite-join');
    await vi.waitFor(() => expect(stateOf(card)).toBe('uncertain'));
    expect(text()).toContain('结果未确认');
    expect(text()).toContain('重试不会重复加入');
    click('invite-retry');
    await vi.waitFor(() => expect(card.visible()).toBe(false));
    expect(actions.join).toHaveBeenCalledTimes(2);
    expect(actions.join.mock.calls[1]).toEqual(actions.join.mock.calls[0]);
  });

  it('拒绝：重读预览，状态为已拒绝即已生效；核对不出时给出「重试」，重试沿用原幂等键', async () => {
    const effective = setup([joinable, { status: 'declined' }]);
    effective.actions.decline.mockRejectedValueOnce(lost());
    effective.card.open(link);
    await vi.waitFor(() => expect(stateOf(effective.card)).toBe('joinable'));
    effective.click('invite-decline');
    await vi.waitFor(() => expect(effective.find('invite-decline-confirm')).not.toBeNull());
    effective.click('invite-decline-confirm');
    await vi.waitFor(() => expect(stateOf(effective.card)).toBe('declined'));
    expect(effective.actions.decline).toHaveBeenCalledTimes(1);

    const unsure = setup();
    unsure.actions.decline.mockRejectedValueOnce(lost());
    unsure.card.open(link);
    await vi.waitFor(() => expect(stateOf(unsure.card)).toBe('joinable'));
    unsure.click('invite-decline');
    await vi.waitFor(() => expect(unsure.find('invite-decline-confirm')).not.toBeNull());
    unsure.click('invite-decline-confirm');
    await vi.waitFor(() => expect(stateOf(unsure.card)).toBe('uncertain'));
    expect(unsure.text()).toContain('重试只会拒绝一次');
    unsure.click('invite-retry');
    await vi.waitFor(() => expect(stateOf(unsure.card)).toBe('declined'));
    expect(unsure.actions.decline).toHaveBeenCalledTimes(2);
    expect(unsure.actions.decline.mock.calls[1]).toEqual(unsure.actions.decline.mock.calls[0]);
  });

  it('服务暂不可用与内部错误同样按结果不确定核对；核对本身失败也只是「结果未确认」', async () => {
    for (const code of ['unavailable', 'internal']) {
      const { card, actions, click } = setup();
      actions.join.mockRejectedValueOnce(new CollaborationError(code, '服务暂时不可用'));
      actions.joined.mockRejectedValueOnce(new Error('network'));
      card.open(link);
      await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
      click('invite-join');
      await vi.waitFor(() => expect(stateOf(card)).toBe('uncertain'));
      expect(actions.joined, code).toHaveBeenCalledTimes(1);
    }
  });
});

describe('离线与读取失败（AC#15）', () => {
  it('离线：写明查看邀请需要联网，不读预览、不消耗邀请；联网后不用刷新即显示内容', async () => {
    const { card, actions, state, text } = setup([joinable], false);
    card.open(link);
    expect(stateOf(card)).toBe('offline');
    expect(text()).toContain('查看邀请需要联网');
    expect(actions.preview).not.toHaveBeenCalled();
    expect(actions.join).not.toHaveBeenCalled();
    state.online = true;
    actions.events!.dispatchEvent(new window.Event('online') as unknown as Event);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    expect(actions.preview).toHaveBeenCalledTimes(1);
  });

  it('读取预览时断网：卡片改成需要联网', async () => {
    let release: (value: InvitationPreview) => void = () => undefined;
    const { card, actions, state } = setup();
    actions.preview.mockImplementationOnce(() => new Promise<InvitationPreview>(resolve => (release = resolve)));
    card.open(link);
    expect(stateOf(card)).toBe('loading');
    state.online = false;
    actions.events!.dispatchEvent(new window.Event('offline') as unknown as Event);
    expect(stateOf(card)).toBe('offline');
    release(joinable);
    await settled();
    expect(stateOf(card)).toBe('offline');
  });

  it('在线时读取失败：写明结果未确认并给出「重试」，重试重读预览', async () => {
    const { card, actions, click, text } = setup([new Error('network'), joinable]);
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('uncertain'));
    expect(text()).toContain('暂时读不到这份邀请');
    click('invite-retry');
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    expect(actions.preview).toHaveBeenCalledTimes(2);
  });
});

describe('换链接与本机存储', () => {
  it('晚到的旧结果不盖掉新打开的卡片', async () => {
    const { card, actions } = setup();
    let first: (value: InvitationPreview) => void = () => undefined;
    actions.preview.mockImplementationOnce(() => new Promise<InvitationPreview>(resolve => (first = resolve)));
    card.open(link);
    card.open(createInvitationLink('https://app.example/', { ...ticket, id: 'invite-2' }));
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    first({ status: 'voided' });
    await settled();
    expect(stateOf(card)).toBe('joinable');
    expect(actions.preview).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'invite-2' }));
  });

  it('从打开、拒绝到不确定重试的全程，本机存储里没有明文令牌，卡片上也没有', async () => {
    const { card, actions, click, find } = setup();
    actions.join.mockRejectedValueOnce(new CollaborationError('uncertain', '请求结果不确定'));
    card.open(link);
    await vi.waitFor(() => expect(stateOf(card)).toBe('joinable'));
    click('invite-join');
    await vi.waitFor(() => expect(find('invite-retry')).not.toBeNull());
    for (const storage of [window.localStorage, window.sessionStorage])
      expect(JSON.stringify(Object.entries(storage))).not.toContain(ticket.token);
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(card.node.innerHTML).not.toContain(ticket.token);
  });
});

describe('粘贴框', () => {
  it('粘贴有效的邀请链接就打开卡片并清空输入框；不是邀请链接的文字不触发，改完离开输入框时提示格式错误', () => {
    const open = vi.fn();
    const box = invitationPasteBox({ open });
    const control = box.querySelector<HTMLInputElement>('[data-testid="invite-paste"]')!;
    expect(control.getAttribute('aria-label')).toBe('邀请链接');
    const problem = box.querySelector<HTMLElement>('[role="alert"]')!;
    control.value = 'not a link';
    control.dispatchEvent(new window.Event('input') as unknown as Event);
    expect(open).not.toHaveBeenCalled();
    expect(problem.hidden).toBe(true);
    control.dispatchEvent(new window.Event('change') as unknown as Event);
    expect(problem.hidden).toBe(false);
    control.value = link;
    control.dispatchEvent(new window.Event('input') as unknown as Event);
    expect(open).toHaveBeenCalledWith(link);
    expect(control.value).toBe('');
    expect(problem.hidden).toBe(true);
  });

  it('「查看邀请」按钮同样打开；输入框不带表单草稿的键，链接不会进表单草稿', () => {
    const open = vi.fn();
    const box = invitationPasteBox({ open });
    const control = box.querySelector<HTMLInputElement>('[data-testid="invite-paste"]')!;
    expect(control.dataset['formKey']).toBeUndefined();
    expect(control.dataset['persistentDraft']).toBeUndefined();
    control.value = `  ${link}  `;
    box.querySelector<HTMLButtonElement>('[data-testid="invite-paste-open"]')!.click();
    expect(open).toHaveBeenCalledWith(link);
  });
});

describe('地址里的邀请片段', () => {
  it('粘贴之后只换地址的片段，路径、查询与路由器的状态不动；离开时去掉片段', () => {
    window.history.replaceState({ router: 'state' }, '', '/pulls?view=x');
    showInvitationInAddress(link);
    expect(window.location.pathname).toBe('/pulls');
    expect(window.location.search).toBe('?view=x');
    expect(window.location.hash).toMatch(/^#join=/);
    expect(window.history.state).toEqual({ router: 'state' });
    leaveInvitationInAddress();
    expect(window.location.hash).toBe('');
    expect(window.location.pathname + window.location.search).toBe('/pulls?view=x');
    expect(window.history.state).toEqual({ router: 'state' });
  });

  it('不是邀请链接时不动地址', () => {
    showInvitationInAddress('https://app.example/#other=1');
    expect(window.location.hash).toBe('');
  });
});
