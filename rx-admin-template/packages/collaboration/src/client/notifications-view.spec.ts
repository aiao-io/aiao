import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notice, PullRequest, WorkspaceSummary } from '../model.js';
import type { CollaborationController } from './controller.js';
import type { Perform } from './elements.js';
import { noticeRow } from './notifications-view.js';

beforeEach(() => {
  vi.stubGlobal('document', new Window().document);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const notice = (id: string, overrides: Partial<Extract<Notice, { prId: string }>> = {}): Notice =>
  ({
    id,
    userId: 'alice',
    prId: 'p1',
    threadId: null,
    candidateId: null,
    read: false,
    at: Date.now(),
    kind: 'change-request',
    details: {},
    ...overrides
  }) as Notice;
/** 受邀人拒绝了一份邀请（ADMIN-US-245）：没有变更请求，详情只有邀请标识。 */
const declined = (id: string, invitationId: string, read = false): Notice => ({
  id,
  userId: 'alice',
  prId: null,
  threadId: null,
  candidateId: null,
  read,
  at: Date.now(),
  kind: 'invite-declined',
  details: { invitationId }
});
/** 我的角色被调整（ADMIN-US-233）：没有变更请求，详情是调整人、原角色与新角色。 */
const roleChanged = (id: string, from: string, to: string, read = false): Notice =>
  ({
    id,
    userId: 'alice',
    prId: null,
    threadId: null,
    candidateId: null,
    read,
    at: Date.now(),
    kind: 'role-changed',
    details: { actorId: 'admin-1', from, to, permissions: ['read'] }
  }) as Notice;
const pullRequest = (id: string, title: string, status: PullRequest['status'] = 'review'): PullRequest => ({
  id,
  taskId: 't1',
  authorId: 'alice',
  title,
  description: '',
  target: 'shared',
  status,
  revision: 1,
  candidateId: null,
  subscribers: ['alice'],
  autoMerge: null
});
function setup(
  notifications: Notice[],
  earlier = false,
  prs: PullRequest[] = [pullRequest('p1', '采购电脑')],
  held: string[] = [],
  extra: Record<string, unknown> = {}
) {
  const snapshot = {
    unread: notifications.filter(item => !item.read).length,
    notifications,
    prs,
    members: [{ id: 'admin-1', email: 'admin@example.test' }],
    invitations: [{ id: 'invite-1', email: 'invitee@example.test' }],
    earlier: { prs: false, tasks: false, notices: earlier }
  } as unknown as WorkspaceSummary;
  const calls: string[] = [];
  const controller = {
    snapshot,
    heldNotices: new Set(held),
    online: true,
    run: vi.fn(async (command: { type: string; id: string }) => {
      calls.push(`${command.type}:${command.id}`);
      return {};
    }),
    loadEarlierNotices: vi.fn(async () => undefined),
    loadPr: vi.fn(async (prId: string) => {
      calls.push(`load_pr:${prId}`);
    }),
    feature: vi.fn(() => ({ state: 'hidden' })),
    ...extra
  };
  const perform: Perform = async work => {
    await work();
  };
  const open = vi.fn((item: Notice) => calls.push(`open:${item.id}`));
  // 铃铛面板（ADMIN-US-265）按同一份行渲染：新的在上，「需要处理」承接的不列出
  const render = () => {
    const list = document.createElement('ul');
    const shown = controller.snapshot.notifications.filter(item => !controller.heldNotices.has(item.id)).reverse();
    for (const item of shown) {
      const li = document.createElement('li');
      li.append(noticeRow(controller as unknown as CollaborationController, perform, async () => open(item), item));
      list.append(li);
    }
    return list;
  };
  return { view: render(), render, controller, open, calls };
}

describe('通知', () => {
  it('标题显示未读数；新的在上；未读的另有读屏文字与圆点；每条显示 PR 标题与状态', () => {
    const { view } = setup([notice('n1', { read: true, at: 1 }), notice('n2', { threadId: 'th', at: 2 })]);
    const items = [...view.querySelectorAll<HTMLButtonElement>('ul button')];
    expect(items.map(item => item.dataset['noticeId'])).toEqual(['n2', 'n1']);
    expect(items[0].textContent).toContain('采购电脑');
    expect(items[0].textContent).toContain('待审核');
    expect(items[0].textContent).toContain('讨论里有新的意见');
    expect(items[0].textContent).toContain('未读');
    expect(items[0].querySelector('.status')).not.toBeNull();
    expect(items[1].textContent).toContain('你订阅的变更请求有新动态');
    expect(items[1].textContent).toContain('已读');
    expect(items[1].querySelector('.status')).toBeNull();
  });
  it('点一条通知：先标为已读，再按标识把它指向的 PR 读进团队页，然后交给挂载方打开', async () => {
    const { view, calls, open } = setup([notice('n1')]);
    view.querySelector<HTMLButtonElement>('ul button')!.click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['read_notice:n1', 'load_pr:p1', 'open:n1']);
  });
  it('通知指向已加载窗口之外的 PR：标题是「较早的数据 PR」加短标识，不是裸 UUID', () => {
    const prId = '01937c5e-7f1a-7000-8000-00000000abcd';
    const { view } = setup([notice('n1', { prId })]);
    const title = view.querySelector('ul button')!.textContent!;
    expect(title).toContain('较早的变更请求 0000abcd');
    expect(title).not.toContain(prId);
  });
  it('点开窗口之外 PR 的通知：按标识把它读进团队页（不逐窗往前读），再打开；之后重绘显示它的真实标题与状态', async () => {
    const prId = '01937c5e-7f1a-7000-8000-00000000abcd';
    const { view, render, controller, open, calls } = setup([notice('n1', { prId })], false, []);
    controller.loadPr.mockImplementation(async (id: string) => {
      calls.push(`load_pr:${id}`);
      controller.snapshot = { ...controller.snapshot, prs: [pullRequest(prId, '去年的 PR', 'merged')] };
    });
    view.querySelector<HTMLButtonElement>('ul button')!.click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['read_notice:n1', `load_pr:${prId}`, 'open:n1']);
    const title = render().querySelector('ul button')!.textContent!;
    expect(title).toContain('去年的 PR');
    expect(title).toContain('已合并');
    expect(title).not.toContain('较早的数据 PR');
  });
  it('读不到通知指向的 PR（已删除或无权访问）时照常交给挂载方打开，标题仍是「较早的数据 PR」', async () => {
    const { view, render, open, calls } = setup([notice('n1', { prId: 'gone' })], false, []);
    view.querySelector<HTMLButtonElement>('ul button')!.click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['read_notice:n1', 'load_pr:gone', 'open:n1']);
    expect(render().querySelector('ul button')!.textContent).toContain('较早的变更请求 gone');
  });
  it('邀请被拒绝的通知（AC#3）：写明哪份邀请（团队页里读得到就写受邀邮箱，读不到写短标识），不当作变更请求；点开标为已读并交给挂载方打开邀请记录，不读变更请求', async () => {
    const { view, calls, open, controller } = setup([
      declined('n1', 'invite-1'),
      declined('n2', '01937c5e-7f1a-7000-8000-00000000abcd', true),
      notice('n3', { at: 1 })
    ]);
    const items = [...view.querySelectorAll<HTMLButtonElement>('ul button')];
    expect(items.map(item => item.dataset['noticeId'])).toEqual(['n3', 'n2', 'n1']);
    const known = items.find(item => item.dataset['noticeId'] === 'n1')!;
    expect(known.dataset['noticeKind']).toBe('invite-declined');
    expect(known.textContent).toContain('邀请被拒绝');
    expect(known.textContent).toContain('invitee@example.test');
    expect(known.textContent).toContain('未读');
    const unknown = items.find(item => item.dataset['noticeId'] === 'n2')!;
    expect(unknown.textContent).toContain('0000abcd');
    expect(unknown.textContent).not.toContain('invitee@example.test');
    expect(items.find(item => item.dataset['noticeId'] === 'n3')!.dataset['noticeKind']).toBeUndefined();
    known.click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['read_notice:n1', 'open:n1']);
    expect(controller.loadPr).not.toHaveBeenCalled();
  });
  it('角色变更的通知（ADMIN-US-233 AC#2）：写明调整人、原角色与新角色，行上带 data-notice-kind；点开只标为已读，交给挂载方（留在通知页），不读变更请求', async () => {
    const { view, calls, controller } = setup([roleChanged('n1', 'merger', 'reviewer')]);
    const [item] = [...view.querySelectorAll<HTMLButtonElement>('ul button')];
    expect(item.dataset['noticeKind']).toBe('role-changed');
    expect(item.textContent).toContain('你的角色已调整');
    expect(item.textContent).toContain('admin@example.test 把你的角色由「合并者」改为「审核者」');
    item.click();
    await vi.waitFor(() => expect(calls).toEqual(['read_notice:n1', 'open:n1']));
    expect(controller.loadPr).not.toHaveBeenCalled();
  });
  it('成员离开后的遗留通知（ADMIN-US-272 AC#3）：写明谁退出了工作台、名下进行中的分支与变更请求数，变更请求可在变更请求页关闭、分支可由管理员移交；行上带 data-notice-kind="member-left"，点开只标为已读', async () => {
    const left: Notice = {
      id: 'n1',
      userId: 'alice',
      prId: null,
      threadId: null,
      candidateId: null,
      read: false,
      at: Date.now(),
      kind: 'member-left',
      details: { userId: 'editor-1', email: 'editor@example.test', branches: 1, requests: 1 }
    };
    const { view, calls, controller } = setup([left]);
    const [item] = [...view.querySelectorAll<HTMLButtonElement>('ul button')];
    expect(item.dataset).toMatchObject({ noticeKind: 'member-left', branches: '1', requests: '1' });
    expect(item.textContent).toContain('editor@example.test 已退出工作台');
    expect(item.textContent).toContain(
      '名下有 1 条进行中的分支、1 条进行中的变更请求：变更请求可以在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢'
    );
    expect(item.querySelector('[data-user-content]')?.textContent).toBe('editor@example.test');
    item.click();
    await vi.waitFor(() => expect(calls).toEqual(['read_notice:n1', 'open:n1']));
    expect(controller.loadPr).not.toHaveBeenCalled();
  });
  it('被移出成员的遗留通知（ADMIN-US-254 AC#16）：写明已被移出；管理员行下有「逐条处置」，现读他名下的分支与变更请求，分支带移交、变更请求带关闭；关闭发 pr_state 后重读', async () => {
    const removed: Notice = {
      id: 'n1',
      userId: 'admin-1',
      prId: null,
      threadId: null,
      candidateId: null,
      read: true,
      at: Date.now(),
      kind: 'member-left',
      details: { userId: 'editor-1', email: 'editor@example.test', branches: 1, requests: 1, removedBy: 'admin-1' }
    };
    const leftover = vi.fn(async () => ({
      tasks: [{ id: 't1', name: '调价', ownerId: 'editor-1', stateRevision: 0, transfer: null }],
      prs: [{ id: 'p9', title: '调价送审', revision: 3 }]
    }));
    const { view, controller, render } = setup([removed], false, undefined, [], {
      feature: vi.fn(() => ({ state: 'available' })),
      online: true,
      workspace: { teamId: 'team', appId: 'assets' },
      reader: { leftover },
      changed: vi.fn()
    });
    expect(view.textContent).toContain('editor@example.test 已被移出工作台');
    view.querySelector<HTMLButtonElement>('[data-testid="notice-leftover-open"]')!.click();
    await vi.waitFor(() => expect((controller as Record<string, unknown>)['changed']).toHaveBeenCalled());
    expect(leftover).toHaveBeenCalledWith({ teamId: 'team', appId: 'assets' }, 'editor-1');
    // 整页重绘之后列表仍在（读到的遗留按通知记下）
    const again = render();
    expect(again.querySelector('[data-testid="notice-leftover"]')).not.toBeNull();
    expect(again.querySelector('[data-testid="notice-leftover-transfer"]')).not.toBeNull();
    again.querySelector<HTMLButtonElement>('[data-testid="notice-leftover-close"]')!.click();
    await vi.waitFor(() => expect(leftover).toHaveBeenCalledTimes(2));
    expect(controller.run).toHaveBeenCalledWith({
      type: 'pr_state',
      prId: 'p9',
      status: 'closed',
      expectedRevision: 3
    });
  });
  it('遗留里已处置的行标「已处理」（ADMIN-US-265 AC#1）：移交被接收的分支（团队页里所有者已换人）与关闭后重读不再遗留的变更请求留在列表里、没有动作；已发起待接收的分支写明待谁接收、没有「移交」', async () => {
    const removed: Notice = {
      id: 'n-handled',
      userId: 'admin-1',
      prId: null,
      threadId: null,
      candidateId: null,
      read: true,
      at: Date.now(),
      kind: 'member-left',
      details: { userId: 'editor-1', email: 'editor@example.test', branches: 2, requests: 1, removedBy: 'admin-1' }
    };
    const handed = {
      id: 't1',
      name: '调价',
      ownerId: 'editor-1',
      stateRevision: 0,
      transfer: null,
      deletedAt: null,
      succeededBy: null
    };
    const waiting = {
      id: 't2',
      name: '盘点',
      ownerId: 'editor-1',
      stateRevision: 1,
      transfer: null,
      deletedAt: null,
      succeededBy: null
    };
    const leftover = vi
      .fn()
      .mockResolvedValueOnce({ tasks: [handed, waiting], prs: [{ id: 'p9', title: '调价送审', revision: 3 }] })
      .mockResolvedValueOnce({ tasks: [waiting], prs: [] });
    const { view, controller, render } = setup([removed], false, [], [], {
      feature: vi.fn(() => ({ state: 'available' })),
      online: true,
      workspace: { teamId: 'team', appId: 'assets' },
      reader: { leftover },
      changed: vi.fn()
    });
    const snapshot = controller.snapshot as unknown as { tasks: unknown[]; members: unknown[] };
    snapshot.members = [
      { id: 'admin-1', email: 'admin@example.test', permissions: ['read', 'edit', 'manage'], active: true },
      { id: 'heir', email: 'heir@example.test', permissions: ['read', 'edit'], active: true }
    ];
    snapshot.tasks = [
      { ...handed, ownerId: 'heir' },
      { ...waiting, transfer: { toId: 'heir', byId: 'admin-1', at: 1 } }
    ];
    view.querySelector<HTMLButtonElement>('[data-testid="notice-leftover-open"]')!.click();
    await vi.waitFor(() => expect(leftover).toHaveBeenCalledTimes(1));
    let list = render().querySelector<HTMLElement>('[data-testid="notice-leftover"]')!;
    const rowOf = (key: string, id: string) => list.querySelector<HTMLElement>(`[data-${key}="${id}"]`)!;
    expect(rowOf('branch-id', 't1').dataset['handled']).toBe('true');
    expect(rowOf('branch-id', 't1').textContent).toContain('已处理');
    expect(rowOf('branch-id', 't1').querySelector('button')).toBeNull();
    expect(rowOf('branch-id', 't2').dataset['transferPending']).toBe('outgoing');
    expect(rowOf('branch-id', 't2').textContent).toContain('待 heir@example.test 接收');
    expect(rowOf('branch-id', 't2').querySelector('[data-testid="notice-leftover-transfer"]')).toBeNull();
    rowOf('pr-id', 'p9').querySelector<HTMLButtonElement>('[data-testid="notice-leftover-close"]')!.click();
    await vi.waitFor(() => expect(leftover).toHaveBeenCalledTimes(2));
    list = render().querySelector<HTMLElement>('[data-testid="notice-leftover"]')!;
    expect(rowOf('pr-id', 'p9').dataset['handled']).toBe('true');
    expect(rowOf('pr-id', 'p9').querySelector('button')).toBeNull();
  });
  it('不是管理员时遗留通知没有「逐条处置」', () => {
    const left: Notice = {
      id: 'n1',
      userId: 'alice',
      prId: null,
      threadId: null,
      candidateId: null,
      read: true,
      at: Date.now(),
      kind: 'member-left',
      details: { userId: 'editor-1', email: 'editor@example.test', branches: 1, requests: 0 }
    };
    const { view } = setup([left]);
    expect(view.querySelector('[data-testid="notice-leftover-open"]')).toBeNull();
  });
  it('需要处理条目承接的通知（ADMIN-US-233 AC#1，同一事件只进一个入口）：不进列表，也不计入未读数', () => {
    const { view } = setup([roleChanged('n1', 'editor', 'viewer'), notice('n2', { at: 1 })], false, undefined, ['n1']);
    expect([...view.querySelectorAll<HTMLButtonElement>('ul button')].map(item => item.dataset['noticeId'])).toEqual([
      'n2'
    ]);
  });
  it('一步送审的三类通知（ADMIN-US-262 步骤三）：被请求审核、被请求合并、有新版本各有文案，行上带 data-notice-kind；写明是哪条变更请求；点开标为已读、读进变更请求并交给挂载方打开', async () => {
    const { view, calls, open } = setup([
      notice('n1', { kind: 'review-requested', at: 1 }),
      notice('n2', { kind: 'merge-requested', at: 2 }),
      notice('n3', { kind: 'new-version', at: 3, read: true })
    ]);
    const row = (id: string) => view.querySelector<HTMLButtonElement>(`[data-notice-id="${id}"]`)!;
    expect(
      [...view.querySelectorAll<HTMLButtonElement>('ul button')].map(item => [
        item.dataset['noticeId'],
        item.dataset['noticeKind']
      ])
    ).toEqual([
      ['n3', 'new-version'],
      ['n2', 'merge-requested'],
      ['n1', 'review-requested']
    ]);
    expect(row('n1').textContent).toContain('采购电脑');
    expect(row('n1').textContent).toContain('请你审核这条变更请求');
    expect(row('n1').textContent).toContain('未读');
    expect(row('n2').textContent).toContain('请你合并这条变更请求');
    expect(row('n3').textContent).toContain('你批准或退回修改过的变更请求有了新版本');
    expect(row('n3').textContent).toContain('已读');
    row('n1').click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['read_notice:n1', 'load_pr:p1', 'open:n1']);
  });
  it('后续阶段可以审核了（ADMIN-US-263 AC#4）：写明前置审批阶段已完成、现在可以审核，行上带 data-notice-kind="stage-ready"；点开标为已读、读进变更请求并交给挂载方打开', async () => {
    const { view, calls, open } = setup([
      notice('n1', { kind: 'stage-ready', details: { actorId: 'admin-1', stageId: 'second' } })
    ]);
    const row = view.querySelector<HTMLButtonElement>('[data-notice-id="n1"]')!;
    expect(row.dataset['noticeKind']).toBe('stage-ready');
    expect(row.textContent).toContain('采购电脑');
    expect(row.textContent).toContain('前置审批阶段已完成，现在可以审核这条变更请求');
    row.click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['read_notice:n1', 'load_pr:p1', 'open:n1']);
  });

  it('被提及、被退回修改与已合并（ADMIN-US-263 AC#8）：各写明操作者——谁在讨论里提及了你、谁退回了修改、谁合并了它（称合并人，不称作者），行上带 data-notice-kind；点开标为已读、读进变更请求并交给挂载方打开', async () => {
    const { view, calls, open } = setup([
      notice('n1', { kind: 'mentioned', threadId: 'th', details: { actorId: 'admin-1' }, at: 1 }),
      notice('n2', { kind: 'returned', details: { actorId: 'admin-1' }, at: 2 }),
      notice('n3', { kind: 'merged', details: { mergedBy: 'admin-1' }, at: 3, read: true })
    ]);
    const row = (id: string) => view.querySelector<HTMLButtonElement>(`[data-notice-id="${id}"]`)!;
    expect(
      [...view.querySelectorAll<HTMLButtonElement>('ul button')].map(item => [
        item.dataset['noticeId'],
        item.dataset['noticeKind']
      ])
    ).toEqual([
      ['n3', 'merged'],
      ['n2', 'returned'],
      ['n1', 'mentioned']
    ]);
    expect(row('n1').textContent).toContain('采购电脑');
    expect(row('n1').textContent).toContain('admin@example.test 在讨论里提及了你');
    expect(row('n2').textContent).toContain('admin@example.test 退回了修改');
    expect(row('n3').textContent).toContain('admin@example.test 合并了这条变更请求');
    expect(row('n3').textContent).not.toContain('作者');
    // 操作者的邮箱是用户内容：原样显示、带 data-user-content，不经词条表
    expect([...row('n1').querySelectorAll('[data-user-content]')].map(node => node.textContent)).toEqual([
      '采购电脑',
      'admin@example.test'
    ]);
    row('n1').click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['read_notice:n1', 'load_pr:p1', 'open:n1']);
    expect(open.mock.calls[0][0]).toMatchObject({ kind: 'mentioned', threadId: 'th' });
    // 提及另有一类：讨论里的通用新动态只发给没被提及的订阅者，那一行不再说「提及了你」
    const generic = setup([notice('n4', { threadId: 'th' })]).view.querySelector('ul button')!.textContent!;
    expect(generic).toContain('讨论里有新的意见');
    expect(generic).not.toContain('提及');
  });
});

describe('移交通知（ADMIN-US-254）', () => {
  const offered = (id: string, at: number, read = false): Notice => ({
    id,
    userId: 'alice',
    prId: null,
    threadId: null,
    candidateId: null,
    read,
    at: 1,
    kind: 'branch-transfer-offered',
    details: { taskId: 'p', fromId: 'jia', toId: 'alice', byId: 'jia', offeredAt: at }
  });
  const task = (transfer: { toId: string; byId: string; at: number } | null) => ({
    id: 'p',
    name: '调价',
    ownerId: 'jia',
    stateRevision: 1,
    deletedAt: null,
    succeededBy: null,
    transfer
  });
  function draw(notifications: Notice[], transfer: { toId: string; byId: string; at: number } | null, edit = true) {
    const snapshot = {
      unread: notifications.filter(item => !item.read).length,
      notifications,
      prs: [],
      tasks: [task(transfer)],
      members: [
        { id: 'alice', email: 'alice@example.test', permissions: edit ? ['read', 'edit'] : ['read'], active: true },
        { id: 'jia', email: 'jia@example.test', permissions: ['read', 'edit'], active: true }
      ],
      invitations: [],
      earlier: { prs: false, tasks: false, notices: false }
    } as unknown as WorkspaceSummary;
    const run = vi.fn(async (command: Record<string, unknown>) => command);
    const controller = {
      snapshot,
      user: { id: 'alice', email: 'alice@example.test', verified: true },
      heldNotices: new Set<string>(),
      online: true,
      run,
      feature: () => ({ state: edit ? 'available' : 'hidden' })
    };
    const perform: Perform = async work => void (await work());
    const view = document.createElement('ul');
    for (const item of [...notifications].reverse()) {
      const li = document.createElement('li');
      li.append(noticeRow(controller as unknown as CollaborationController, perform, async () => undefined, item));
      view.append(li);
    }
    return { view, run };
  }

  it('AC#4：待答复时写明谁要移交哪条分支与接收后的后果，行下有接收与拒绝，发答复命令（带状态修订号）并标为已读', async () => {
    const { view, run } = draw([offered('n1', 5)], { toId: 'alice', byId: 'jia', at: 5 });
    const item = view.querySelector<HTMLElement>('[data-notice-kind="branch-transfer-offered"]')!;
    expect(item.textContent).toContain('jia@example.test 要把分支「调价」移交给你');
    expect(item.textContent).toContain('接收后你不能审核这条分支的变更请求');
    expect(view.querySelector('[data-testid="notice-transfer-decline"]')).not.toBeNull();
    view.querySelector<HTMLElement>('[data-testid="notice-transfer-accept"]')!.click();
    await vi.waitFor(() =>
      expect(run.mock.calls.map(([command]) => command)).toEqual([
        { type: 'answer_transfer', taskId: 'p', accept: true, expectedRevision: 1 },
        { type: 'read_notice', id: 'n1' }
      ])
    );
  });

  it('AC#5、AC#8：撤回之后写明已撤回，接收方失去编辑权之后写明已失效，都不再有接收与拒绝', () => {
    const withdrawn = draw([offered('n1', 5)], null).view;
    const state = (view: HTMLElement) =>
      view.querySelector<HTMLElement>('[data-testid="notice-transfer-state"]')!.dataset['state'];
    expect(state(withdrawn)).toBe('withdrawn');
    expect(withdrawn.querySelector('[data-testid="notice-transfer-accept"]')).toBeNull();
    const expired = draw([offered('n1', 5)], { toId: 'alice', byId: 'jia', at: 5 }, false).view;
    expect(state(expired)).toBe('expired');
    expect(expired.querySelector('[data-testid="notice-transfer-accept"]')).toBeNull();
  });

  it('已被接收写明对方与分支', () => {
    const accepted = { ...offered('n2', 5), kind: 'branch-transferred', userId: 'jia' } as Notice;
    const view = draw([accepted], null).view;
    expect(view.querySelector('[data-notice-kind="branch-transferred"]')!.textContent).toContain('接收了分支「调价」');
  });
});
