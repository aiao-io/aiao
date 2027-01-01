import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import { CollaborationError } from '../model.js';
import type { BranchRow } from './branch-list.js';
import type { BranchCreation, BranchesSource } from './branch-management.js';
import { mountBranches } from './branches-view.js';
import { dangerIconClass, type ModalDialog } from './elements.js';
import { press, pressDown } from './press.testing.js';
import { disposeUiSdkDom, installUiSdkDom, selectOptions } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node', 'SVGElement', 'CSS'] as const)
    vi.stubGlobal(name, window[name]);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const row = (patch: Partial<BranchRow> & Pick<BranchRow, 'id'>): BranchRow => ({
  name: patch.id,
  state: 'local',
  partition: 'mine',
  current: false,
  registered: false,
  unpushed: 0,
  ahead: null,
  behind: null,
  pushedAt: null,
  request: null,
  unsubmitted: false,
  newRequest: null,
  revision: 0,
  ownerId: 'me',
  transferPending: null,
  transferTo: null,
  transferredFrom: null,
  fetched: true,
  actions: [],
  ...patch
});

/** 新建分支入口的替身：确认时记下调用。 */
function creationStub(calls: string[], patch: Partial<BranchCreation> = {}): BranchCreation {
  return {
    unpushed: 0,
    ensureSaved: () => undefined,
    carryBlocker: () => null,
    create: async (name, mode) => void calls.push(`create:${name}:${mode}`),
    ...patch
  };
}

/** 数据来源的替身：行可换，动作记下调用。 */
function stub(
  given: { mine: BranchRow[]; archived: BranchRow[]; team?: BranchRow[]; teamArchived?: BranchRow[] },
  online = true,
  extra: {
    onTrunk?: boolean;
    creation?: () => BranchCreation | null;
    /** 新建变更请求交回的变更请求标识；缺省为取消（null） */
    newRequest?: (target: BranchRow) => Promise<string | null>;
  } = {}
) {
  const listeners = new Set<() => void>();
  const calls: string[] = [];
  const full = (value: typeof given) => ({ team: [], teamArchived: [], ...value });
  let current = full(given);
  let onTrunk = extra.onTrunk ?? true;
  const source: BranchesSource = {
    rows: () => current,
    subscribe: listener => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refreshOverview: vi.fn(async () => undefined),
    rename: vi.fn(async (target: BranchRow, name: string) => {
      if (!name.trim()) throw new CollaborationError('invalid', '名称不能为空');
      if (name === '重名') throw new CollaborationError('conflict', '与我已有的分支重名');
      calls.push(`rename:${target.id}:${name}`);
    }),
    archive: vi.fn(async (target: BranchRow) => void calls.push(`archive:${target.id}`)),
    restore: vi.fn(async (target: BranchRow) => void calls.push(`restore:${target.id}`)),
    remove: vi.fn(async (target: BranchRow) => void calls.push(`remove:${target.id}`)),
    switchTo: vi.fn(async (target: BranchRow) => void calls.push(`switch:${target.id}`)),
    switchToTrunk: vi.fn(async () => {
      calls.push('switch:trunk');
      onTrunk = true;
    }),
    trunk: () => ({ current: onTrunk }),
    newBranch: () => (extra.creation ? extra.creation() : null),
    changes: vi.fn((target: BranchRow) => ({
      id: target.id,
      name: target.name,
      owner: `${target.ownerId}@example.test`,
      members: [],
      user: null,
      schema: () => undefined,
      loadChanges: vi.fn(async () => ({ before: {}, after: {}, changed: 0 })),
      loadVersions: vi.fn(async () => ({ commits: [], nextBefore: null }))
    })),
    requestPath: target => (target.request ? `/changes/${target.request.id}` : null),
    newRequest: vi.fn(async (target: BranchRow) => {
      calls.push(`new-request:${target.id}`);
      return extra.newRequest ? extra.newRequest(target) : null;
    }),
    teamReadAt: () => (online ? null : Date.UTC(2026, 11, 6, 2, 0)),
    online: () => online,
    personName: id => (id === 'gone' ? `已离开的成员 ${id}` : `${id}@example.test`),
    recipients: () => [
      { id: 'yi', email: 'yi@example.test', permissions: ['read', 'edit'], generation: 1, active: true }
    ],
    transfer: vi.fn(async (target: BranchRow, toId: string) => void calls.push(`transfer:${target.id}:${toId}`)),
    cancelTransfer: vi.fn(async (target: BranchRow) => void calls.push(`cancel:${target.id}`)),
    answerTransfer: vi.fn(
      async (target: BranchRow, accept: boolean) => void calls.push(`answer:${target.id}:${accept}`)
    )
  };
  const set = (next: typeof given) => {
    current = full(next);
    listeners.forEach(listener => listener());
  };
  return { source, calls, set, listeners };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const host = () => document.createElement('div') as unknown as HTMLElement;
/** 挂在文档上的容器（焦点、对话框要在文档里才生效）。 */
const attached = () => {
  const node = host();
  document.body.append(node);
  return node;
};
const rowsOf = (node: HTMLElement, partition: string) => [
  ...node.querySelectorAll<HTMLElement>(`[data-testid="${partition}"] [data-testid="branch-row"]`)
];
const idsOf = (node: HTMLElement, partition: string) => rowsOf(node, partition).map(item => item.dataset['branchId']);
const action = (node: HTMLElement, id: string, name: string) =>
  node.querySelector<HTMLButtonElement>(`[data-branch-id="${id}"] [data-testid="branch-row-${name}"]`)!;
const testids = (node: HTMLElement, testid: string) => [
  ...node.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)
];
const boxes = (node: HTMLElement) =>
  [...node.querySelectorAll<HTMLElement>('[role="tabpanel"] > section')].map(section => section.dataset['testid']);
const tab = (node: HTMLElement, id: string) =>
  node.querySelector<HTMLButtonElement>(`[data-testid="branches-tab"][data-tab="${id}"]`)!;
const search = (node: HTMLElement, text: string) => {
  const control = node.querySelector<HTMLInputElement>('[data-testid="branches-search"]')!;
  control.value = text;
  control.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
};

describe('团队分支与移交（ADMIN-US-254）', () => {
  it('AC#1：团队分支分区列出同事的行，带所有者与 data-owner-id，只有查看改动；已归档切到全部成员时列出同事的已归档分支', async () => {
    const { source } = stub({
      mine: [],
      archived: [row({ id: 'mine-old', state: 'archived', partition: 'archived', registered: true })],
      team: [
        row({
          id: 'p',
          state: 'pushed',
          partition: 'team',
          registered: true,
          ownerId: 'jia',
          actions: [{ action: 'changes', blocked: null }]
        })
      ],
      teamArchived: [row({ id: 's', state: 'archived', partition: 'team-archived', registered: true, ownerId: 'jia' })]
    });
    const host = document.createElement('div');
    mountBranches(host as unknown as HTMLElement, { source, navigate: vi.fn() });
    const team = host.querySelector('[data-testid="branches-team"]')!;
    const peer = team.querySelector<HTMLElement>('[data-testid="branch-row"]')!;
    expect(peer.dataset['ownerId']).toBe('jia');
    const owner = peer.querySelector<HTMLElement>('[data-testid="branch-row-owner"]')!;
    expect(owner.textContent).toBe('所有者：jia@example.test');
    expect(owner.title).toBe('所有者：jia@example.test');
    expect([...peer.querySelectorAll<HTMLElement>('[data-action]')].map(node => node.dataset['action'])).toEqual([
      'changes'
    ]);
    const archived = () =>
      [...host.querySelectorAll<HTMLElement>('[data-testid="branches-archived"] [data-testid="branch-row"]')].map(
        node => node.dataset['branchId']
      );
    expect(archived()).toEqual(['mine-old']);
    host.querySelector<HTMLElement>('[data-testid="branches-archived-filter"] [data-filter="all"]')!.click();
    expect(archived()).toEqual(['mine-old', 's']);
  });

  it('AC#4：待接收的移交在行上标 data-transfer-pending 并写明待谁接收；移交对话框只列可选的成员、写明接收后的后果，确认后发移交；接收、拒绝与撤回各调一次', async () => {
    const { source, calls } = stub({
      mine: [
        row({
          id: 'out',
          state: 'pushed',
          registered: true,
          transferPending: 'outgoing',
          transferTo: 'yi',
          actions: [{ action: 'transfer-cancel', blocked: null }]
        }),
        row({ id: 'free', state: 'pushed', registered: true, actions: [{ action: 'transfer', blocked: null }] })
      ],
      archived: [],
      team: [
        row({
          id: 'in',
          state: 'pushed',
          partition: 'team',
          registered: true,
          ownerId: 'jia',
          transferPending: 'incoming',
          transferTo: 'me',
          actions: [
            { action: 'transfer-accept', blocked: null },
            { action: 'transfer-decline', blocked: null }
          ]
        })
      ]
    });
    const host = document.createElement('div');
    document.body.append(host);
    mountBranches(host as unknown as HTMLElement, { source, navigate: vi.fn() });
    const rowOf = (id: string) =>
      host.querySelector<HTMLElement>(`[data-testid="branch-row"][data-branch-id="${id}"]`)!;
    expect(rowOf('out').dataset['transferPending']).toBe('outgoing');
    expect(rowOf('out').querySelector('[data-testid="branch-row-transfer-state"]')!.textContent).toBe(
      '待 yi@example.test 接收'
    );
    expect(rowOf('in').querySelector('[data-testid="branch-row-transfer-state"]')!.textContent).toBe('待你接收');
    rowOf('free').querySelector<HTMLElement>('[data-testid="branch-row-transfer"]')!.click();
    const dialog = document.querySelector<HTMLElement>('[data-testid="branch-transfer-dialog"]')!;
    expect(dialog.querySelector('[data-testid="branch-transfer-consequence"]')!.textContent).toContain(
      '接收后你不能审核这条分支的变更请求'
    );
    const options = selectOptions(dialog.querySelector('[data-testid="branch-transfer-recipient"]')!).map(
      option => option.value
    );
    expect(options).toEqual(['yi']);
    dialog.querySelector<HTMLElement>('[data-action="transfer"]')!.click();
    rowOf('out').querySelector<HTMLElement>('[data-testid="branch-row-transfer-cancel"]')!.click();
    rowOf('in').querySelector<HTMLElement>('[data-testid="branch-row-transfer-accept"]')!.click();
    rowOf('in').querySelector<HTMLElement>('[data-testid="branch-row-transfer-decline"]')!.click();
    await vi.waitFor(() =>
      expect(calls).toEqual(['transfer:free:yi', 'cancel:out', 'answer:in:true', 'answer:in:false'])
    );
  });

  it('AC#4：我接收移交得到的分支在「我的分支」行上写明移交自谁；此设备还没有它时标未取回', () => {
    const { source } = stub({
      mine: [
        row({ id: 'handed', state: 'pushed', registered: true, transferredFrom: 'jia', fetched: false }),
        row({ id: 'own', state: 'pushed', registered: true })
      ],
      archived: []
    });
    const host = document.createElement('div');
    mountBranches(host as unknown as HTMLElement, { source, navigate: vi.fn() });
    const rowOf = (id: string) =>
      host.querySelector<HTMLElement>(`[data-testid="branch-row"][data-branch-id="${id}"]`)!;
    const from = rowOf('handed').querySelector<HTMLElement>('[data-testid="branch-row-transferred-from"]')!;
    expect(from.textContent).toBe('移交自 jia@example.test');
    expect(from.querySelector('[data-user-content]')!.textContent).toBe('jia@example.test');
    expect(rowOf('handed').querySelector('[data-testid="branch-row-unfetched"]')!.textContent).toBe('未取回');
    expect(rowOf('own').querySelector('[data-testid="branch-row-transferred-from"]')).toBeNull();
    expect(rowOf('own').querySelector('[data-testid="branch-row-unfetched"]')).toBeNull();
  });

  it('AC#3：离线时团队分支写明需要联网才能刷新，读到过的标明读取时间', () => {
    const { source } = stub({ mine: [], archived: [] }, false);
    const host = document.createElement('div');
    mountBranches(host as unknown as HTMLElement, { source, navigate: vi.fn() });
    const note = host.querySelector('[data-testid="branches-team-offline"]')!;
    expect(note.getAttribute('role')).toBe('note');
    expect(note.textContent).toContain('需要联网才能刷新团队分支；下面是');
  });
});

describe('分支页（ADMIN-US-253）', () => {
  it('AC#1：两个分区按给定顺序列出行，每行带标识、状态与当前标记，列出名称、状态词、未推送、领先、落后、最近推送与变更请求；数字的完整说法带单位', () => {
    const { source } = stub({
      mine: [
        row({ id: 'a', name: 'A', unpushed: 3, behind: 1 }),
        row({
          id: 'c',
          name: 'C',
          state: 'in-review',
          registered: true,
          ahead: 1,
          behind: 0,
          request: { id: 'pr-c', title: 'C', status: 'review' }
        }),
        row({
          id: 'b',
          name: 'B',
          state: 'pushed',
          registered: true,
          current: true,
          ahead: 2,
          behind: 1,
          pushedAt: '2026-01-01T00:00:00.000Z'
        })
      ],
      archived: [row({ id: 'h', name: 'H', state: 'archived', partition: 'archived', registered: true, behind: 101 })]
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    expect(node.querySelector('[data-testid="branches-page"]')).not.toBeNull();
    const mine = rowsOf(node, 'branches-mine');
    expect(mine.map(item => [item.dataset['branchId'], item.dataset['branchState'], item.dataset['current']])).toEqual([
      ['a', 'local', 'false'],
      ['c', 'in-review', 'false'],
      ['b', 'pushed', 'true']
    ]);
    const [a, c, b] = mine;
    expect(a?.textContent).toContain('仅在此设备');
    expect(a?.querySelector('[data-testid="branch-row-state"]')?.textContent).toBe('仅在此设备');
    expect(a?.querySelector('[data-testid="branch-row-unpushed"]')?.textContent).toContain('未推送 3 条记录');
    expect(a?.querySelector('[data-testid="branch-row-behind"]')?.textContent).toContain('落后 1 个主干版本');
    expect(a?.querySelector('[data-testid="branch-row-ahead"]')).toBeNull();
    expect(a?.querySelector('[data-testid="branch-row-pushed-at"]')).toBeNull();
    expect(b?.querySelector('[data-testid="branch-row-current"]')?.textContent).toBe('当前所在');
    expect(b?.querySelector('[data-testid="branch-row-ahead"]')?.textContent).toContain('领先 2');
    expect(b?.querySelector('[data-testid="branch-row-pushed-at"]')).not.toBeNull();
    expect(c?.querySelector<HTMLElement>('[data-testid="branch-row-request"]')?.dataset['requestId']).toBe('pr-c');
    const [h] = rowsOf(node, 'branches-archived');
    expect(h?.dataset['branchState']).toBe('archived');
    // AC#6：超过 100 显示「100+」，读屏读出「超过 100 个」；细条不在计数里面，计数里只有一处对读屏隐藏、一处视觉隐藏
    const behind = h?.querySelector('[data-testid="branch-row-behind"]');
    expect(behind?.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
    expect(behind?.querySelector('[aria-hidden="true"]')?.textContent).toBe('落后 100+');
    expect(behind?.querySelectorAll('.sr-only')).toHaveLength(1);
    expect(behind?.querySelector('.sr-only')?.textContent).toBe('落后超过 100 个主干版本');
  });

  it('没有未推送的修改时不显示未推送徽标；落后与领先为 0 时仍写出数字', () => {
    const { source } = stub({
      mine: [row({ id: 'b', state: 'pushed', registered: true, unpushed: 0, ahead: 0, behind: 0 })],
      archived: []
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    expect(node.querySelector('[data-testid="branch-row-unpushed"]')).toBeNull();
    expect(node.querySelector('[data-testid="branch-row-behind"]')?.textContent).toContain('落后 0');
    expect(node.querySelector('[data-testid="branch-row-ahead"]')?.textContent).toContain('领先 0');
  });

  it('GitHub 式双向细条：落后向左、领先向右，长度随数量成比例（至少 15%，到 20 个版本占满）；0 与没读到时没有细条', () => {
    const { source } = stub({
      mine: [
        row({ id: 'b', state: 'pushed', registered: true, ahead: 2, behind: 40 }),
        row({ id: 'z', state: 'pushed', registered: true, ahead: 0, behind: 0 }),
        row({ id: 'n', state: 'pushed', registered: true })
      ],
      archived: []
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    const widths = (id: string) =>
      [...node.querySelectorAll<HTMLElement>(`[data-branch-id="${id}"] [aria-hidden="true"] > span[style]`)].map(
        fill => fill.style.width
      );
    expect(widths('b')).toEqual(['100%', '15%']);
    expect(widths('z')).toEqual([]);
    expect(widths('n')).toEqual([]);
    // 细条与竖线对读屏隐藏：数字与带单位的说法在 branch-row-behind / branch-row-ahead 里
    expect(node.querySelector('[data-branch-id="n"] [data-testid="branch-row-behind"]')).toBeNull();
  });

  it('更新一列：推送者的头像加相对时间，带完整时刻的悬停提示，读屏读「最近推送 〈完整时刻〉」；没有推送过时没有这一列的内容', () => {
    const pushedAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const { source } = stub({
      mine: [
        row({ id: 'b', state: 'pushed', registered: true, pushedAt, ownerId: 'me' }),
        row({ id: 'a', state: 'local' })
      ],
      archived: []
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    const pushed = node.querySelector<HTMLElement>('[data-branch-id="b"] [data-testid="branch-row-pushed-at"]')!;
    const time = pushed.querySelector('time')!;
    expect(time.getAttribute('datetime')).toBe(pushedAt);
    expect(time.getAttribute('aria-hidden')).toBe('true');
    expect(time.title).not.toBe('');
    expect(pushed.querySelector('.sr-only')?.textContent).toBe(`最近推送 ${time.title}`);
    // 小头像：取所有者的首字母，对读屏隐藏
    const avatar = pushed.parentElement!.querySelector('[aria-hidden="true"]')!;
    expect(avatar.textContent).toBe('M');
    expect(node.querySelector('[data-branch-id="a"] [data-testid="branch-row-pushed-at"]')).toBeNull();
  });

  it('变更请求一列：按状态着色的图标加状态词，可点进；读屏读「变更请求：〈状态〉」，窄屏里前缀看得见、宽屏里留给列标题', () => {
    const { source } = stub({
      mine: [
        row({ id: 'r', state: 'in-review', registered: true, request: { id: 'pr-r', title: 'R', status: 'review' } }),
        row({ id: 'm', state: 'pushed', registered: true, request: { id: 'pr-m', title: 'M', status: 'merged' } }),
        row({ id: 'd', state: 'pushed', registered: true, unsubmitted: true }),
        row({ id: 'n', state: 'pushed', registered: true })
      ],
      archived: []
    });
    const visited: string[] = [];
    const node = host();
    mountBranches(node, { source, navigate: path => void visited.push(path) });
    const request = (id: string) =>
      node.querySelector<HTMLElement>(`[data-branch-id="${id}"] [data-testid="branch-row-request"]`);
    expect(request('r')?.textContent).toBe('变更请求：审核中');
    expect(request('r')?.dataset['requestStatus']).toBe('review');
    expect(request('r')?.querySelector('svg')?.getAttribute('class')).toContain('text-success');
    expect(request('m')?.querySelector('svg')?.getAttribute('class')).toContain('text-[#8957e5]');
    expect(request('r')?.querySelector('span[class$=":sr-only"]')?.textContent).toBe('变更请求：');
    // 升级前遗留的未送审：一句说明，不是按钮
    expect(request('d')?.textContent).toBe('变更请求：未送审');
    expect(request('d')?.tagName).toBe('SPAN');
    expect(request('n')).toBeNull();
    request('r')!.click();
    request('m')!.click();
    expect(visited).toEqual(['/changes/pr-r', '/changes/pr-m']);
  });

  it('名称是带复制按钮的胶囊：名称是用户内容（原样、带 data-user-content），点复制把名称写进剪贴板；浏览器不允许时选中名称、写明手动复制', async () => {
    const written: string[] = [];
    const clipboard = { writeText: vi.fn(async (text: string) => void written.push(text)) };
    vi.stubGlobal('navigator', { clipboard });
    const { source } = stub({ mine: [row({ id: 'a', name: '调价 <A>' })], archived: [] });
    const node = attached();
    mountBranches(node, { source, navigate: () => undefined });
    const pill = node.querySelector<HTMLElement>('[data-branch-id="a"] [data-user-content]')!;
    expect(pill.textContent).toBe('调价 <A>');
    const copy = node.querySelector<HTMLButtonElement>('[data-testid="branch-row-copy"]')!;
    expect(copy.getAttribute('aria-label')).toBe('复制分支名称');
    copy.click();
    await settle();
    expect(written).toEqual(['调价 <A>']);
    expect(copy.getAttribute('aria-label')).toBe('已复制到剪贴板');
    // 还原对勾的定时器（1.5s）在这里跑完，不留到文件结束之后（那时测试文档已拆，回调会打到未定义的 document 上报未处理错误）
    await new Promise(resolve => setTimeout(resolve, 1600));
    expect(copy.getAttribute('aria-label')).toBe('复制分支名称');
    clipboard.writeText.mockRejectedValueOnce(new Error('denied'));
    copy.click();
    await settle();
    expect(copy.getAttribute('aria-label')).toBe('浏览器不允许直接复制，已选中文字，请手动复制');
  });

  it('空的分区写明没有分支；未送审的变更请求写在关联的变更请求一列', () => {
    const { source } = stub({
      mine: [row({ id: 'b', state: 'pushed', registered: true, unsubmitted: true })],
      archived: []
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    expect(node.querySelector('[data-testid="branches-archived"]')?.textContent).toContain('没有已归档的分支');
    expect(node.querySelector('[data-testid="branch-row-request"]')?.textContent).toBe('变更请求：未送审');
  });

  it('行内动作是图标按钮：可访问名称与悬停提示是原来的动作文字，接收与拒绝保留文字按钮', () => {
    const { source } = stub({
      mine: [
        row({
          id: 'a',
          state: 'pushed',
          registered: true,
          actions: [
            { action: 'switch', blocked: null },
            { action: 'rename', blocked: null },
            { action: 'archive', blocked: null },
            { action: 'delete', blocked: null },
            { action: 'changes', blocked: null },
            { action: 'transfer', blocked: null }
          ]
        }),
        row({
          id: 'g',
          state: 'archived',
          partition: 'archived',
          registered: true,
          actions: [
            { action: 'restore', blocked: null },
            { action: 'transfer-cancel', blocked: null }
          ]
        })
      ],
      archived: [],
      team: [
        row({
          id: 'in',
          state: 'pushed',
          partition: 'team',
          registered: true,
          ownerId: 'jia',
          transferPending: 'incoming',
          transferTo: 'me',
          actions: [
            { action: 'transfer-accept', blocked: null },
            { action: 'transfer-decline', blocked: null }
          ]
        })
      ]
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    const label = (id: string, name: string) => action(node, id, name).getAttribute('aria-label');
    expect(
      ['switch', 'rename', 'archive', 'delete', 'changes', 'transfer'].map(name => [name, label('a', name)])
    ).toEqual([
      ['switch', '切换'],
      ['rename', '改名…'],
      ['archive', '归档'],
      ['delete', '删除…'],
      ['changes', '查看改动'],
      ['transfer', '移交…']
    ]);
    expect(action(node, 'a', 'rename').title).toBe('改名…');
    expect(action(node, 'a', 'rename').querySelector('svg')).not.toBeNull();
    expect(action(node, 'a', 'rename').textContent).toBe('');
    // 删除的颜色在每个主题里的对比度由 theme-contrast.spec.ts 按同一个常量算
    expect(action(node, 'a', 'delete').className).toContain(dangerIconClass);
    expect([label('g', 'restore'), label('g', 'transfer-cancel')]).toEqual(['恢复', '撤回移交']);
    // 接收与拒绝需要显眼：保留文字按钮
    for (const [name, text] of [
      ['transfer-accept', '接收'],
      ['transfer-decline', '拒绝']
    ] as const) {
      expect(action(node, 'in', name).textContent).toBe(text);
      expect(action(node, 'in', name).querySelector('svg')).toBeNull();
    }
  });

  it('停用的行内动作保留、可聚焦，aria-disabled 并读出原因与出路，点击不执行；可用的动作执行并跟随数据来源重绘', async () => {
    const { source, calls, set } = stub({
      mine: [
        row({
          id: 'a',
          current: true,
          actions: [
            { action: 'rename', blocked: null },
            { action: 'archive', blocked: '这是当前所在的分支：先切到别的分支' }
          ]
        }),
        row({
          id: 'b',
          actions: [
            { action: 'switch', blocked: null },
            { action: 'archive', blocked: null }
          ]
        })
      ],
      archived: [
        row({ id: 'g', state: 'archived', partition: 'archived', actions: [{ action: 'restore', blocked: null }] })
      ]
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    const blocked = action(node, 'a', 'archive');
    expect(blocked.getAttribute('aria-disabled')).toBe('true');
    expect(blocked.disabled).toBe(false);
    expect(blocked.getAttribute('aria-description')).toBe('这是当前所在的分支：先切到别的分支');
    expect(blocked.title).toBe('这是当前所在的分支：先切到别的分支');
    expect(blocked.getAttribute('aria-label')).toBe('归档');
    blocked.click();
    action(node, 'b', 'switch').click();
    action(node, 'b', 'archive').click();
    action(node, 'g', 'restore').click();
    await settle();
    expect(calls).toEqual(['switch:b', 'archive:b', 'restore:g']);
    set({ mine: [], archived: [] });
    expect(rowsOf(node, 'branches-mine')).toEqual([]);
  });

  it('重绘之后焦点还在原来的行内动作上（包括停用的动作）', () => {
    const { source, set } = stub({
      mine: [
        row({
          id: 'a',
          current: true,
          actions: [
            { action: 'rename', blocked: null },
            { action: 'archive', blocked: '这是当前所在的分支：先切到别的分支' }
          ]
        })
      ],
      archived: []
    });
    const node = attached();
    mountBranches(node, { source, navigate: () => undefined });
    for (const name of ['rename', 'archive']) {
      action(node, 'a', name).focus();
      expect(document.activeElement).toBe(action(node, 'a', name));
      set({
        mine: [
          row({
            id: 'a',
            current: true,
            actions: [
              { action: 'rename', blocked: null },
              { action: 'archive', blocked: '这是当前所在的分支：先切到别的分支' }
            ]
          })
        ],
        archived: []
      });
      expect(document.activeElement).toBe(action(node, 'a', name));
    }
  });

  it('AC#2：改名对话框——空白与重名在对话框里写明原因、对话框保留；保存后关闭', async () => {
    const { source, calls } = stub({
      mine: [row({ id: 'a', name: 'A', actions: [{ action: 'rename', blocked: null }] })],
      archived: []
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    action(node, 'a', 'rename').click();
    const dialog = document.querySelector<ModalDialog>('[data-testid="branch-row-dialog"]')!;
    const field = dialog.querySelector('input')!;
    expect(field.value).toBe('A');
    const save = dialog.querySelector<HTMLButtonElement>('[data-action="save"]')!;
    field.value = '   ';
    save.click();
    await settle();
    expect(dialog.textContent).toContain('名称不能为空');
    field.value = '重名';
    save.click();
    await settle();
    expect(dialog.textContent).toContain('与我已有的分支重名');
    expect(dialog.isConnected).toBe(true);
    field.value = '新名';
    save.click();
    await settle();
    expect(calls).toEqual(['rename:a:新名']);
    expect(dialog.isConnected).toBe(false);
  });

  it('AC#2：名称输入框里按回车等同点「保存名称」：确认改名并关闭对话框；输入法选词的回车不算', async () => {
    const { source, calls } = stub({
      mine: [row({ id: 'a', name: 'A', actions: [{ action: 'rename', blocked: null }] })],
      archived: []
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    action(node, 'a', 'rename').click();
    const dialog = document.querySelector<ModalDialog>('[data-testid="branch-row-dialog"]')!;
    const field = dialog.querySelector('input')!;
    field.value = '新名';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }));
    await settle();
    expect(calls).toEqual([]);
    expect(dialog.isConnected).toBe(true);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(calls).toEqual(['rename:a:新名']);
    expect(dialog.isConnected).toBe(false);
  });

  it('AC#2：改名对话框标题栏的「关闭」按钮：不改名，关闭对话框', async () => {
    const { source, calls } = stub({
      mine: [row({ id: 'a', name: 'A', actions: [{ action: 'rename', blocked: null }] })],
      archived: []
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    action(node, 'a', 'rename').click();
    const dialog = document.querySelector<ModalDialog>('[data-testid="branch-row-dialog"]')!;
    const closeButton = dialog.querySelector<HTMLButtonElement>('button[data-testid="dialog-close"]')!;
    expect(closeButton).not.toBeNull();
    closeButton.click();
    await settle();
    expect(calls).toEqual([]);
    expect(dialog.isConnected).toBe(false);
  });

  it('改名被服务端拒绝或结果不确定：关掉对话框，交给统一的失败提示', async () => {
    const { source } = stub({
      mine: [row({ id: 'b', registered: true, actions: [{ action: 'rename', blocked: null }] })],
      archived: []
    });
    source.rename = vi.fn(async () => {
      throw new CollaborationError('network', '网络中断');
    });
    const failures: unknown[] = [];
    const node = host();
    mountBranches(node, {
      source,
      navigate: () => undefined,
      perform: async work => {
        await work().catch((error: unknown) => void failures.push(error));
      }
    });
    action(node, 'b', 'rename').click();
    const dialog = document.querySelector<ModalDialog>('[data-testid="branch-row-dialog"]')!;
    dialog.querySelector<HTMLButtonElement>('[data-action="save"]')!.click();
    await settle();
    expect(dialog.isConnected).toBe(false);
    expect(failures).toEqual([expect.objectContaining({ code: 'network' })]);
  });

  it('AC#4、AC#9：删除确认框写明分支名、将丢失的未推送项数、云端版本会保留（只对已登记的）与不能撤销；取消零变化，确认后删除', async () => {
    const { source, calls } = stub({
      mine: [row({ id: 'a', name: 'A', unpushed: 3, actions: [{ action: 'delete', blocked: null }] })],
      archived: [
        row({
          id: 'b',
          name: 'B',
          state: 'archived',
          partition: 'archived',
          registered: true,
          unpushed: 2,
          actions: [{ action: 'delete', blocked: null }]
        })
      ]
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    const lines = () =>
      [...document.querySelectorAll('[data-testid="branch-delete-confirm"] [data-testid="branch-delete-line"]')].map(
        line => line.textContent
      );
    action(node, 'a', 'delete').click();
    expect(lines()).toEqual(['删除分支「A」', '将丢失 3 项未推送的修改', '删除后不能撤销']);
    document.querySelector<HTMLButtonElement>('[data-testid="branch-delete-confirm"] [data-action="cancel"]')!.click();
    await settle();
    expect(calls).toEqual([]);
    expect(document.querySelector('[data-testid="branch-delete-confirm"]')).toBeNull();
    action(node, 'b', 'delete').click();
    expect(lines()).toEqual(['删除分支「B」', '将丢失 2 项未推送的修改', '云端已有的版本会保留', '删除后不能撤销']);
    document.querySelector<HTMLButtonElement>('[data-testid="branch-delete-confirm"] [data-action="delete"]')!.click();
    await settle();
    expect(calls).toEqual(['remove:b']);
  });

  it('查看改动：团队分支与我自己的已登记分支都打开同一个只读面板（ADMIN-US-254 AC#1），不经站内导航', async () => {
    const changes = { action: 'changes' as const, blocked: null };
    const { source } = stub({
      mine: [row({ id: 'mine', registered: true, state: 'pushed', actions: [changes] })],
      archived: [],
      team: [row({ id: 'peer', name: '甲的调价', partition: 'team', ownerId: 'jia', actions: [changes] })]
    });
    const visited: string[] = [];
    const node = host();
    document.body.append(node);
    mountBranches(node, { source, navigate: path => void visited.push(path) });
    action(node, 'peer', 'changes').click();
    const panel = await vi.waitFor(() => document.querySelector<HTMLElement>('[data-testid="branch-changes-panel"]')!);
    expect(panel.dataset['branchId']).toBe('peer');
    expect(source.changes).toHaveBeenCalledWith(expect.objectContaining({ id: 'peer' }));
    panel.remove();
    action(node, 'mine', 'changes').click();
    const mine = await vi.waitFor(() => document.querySelector<HTMLElement>('[data-testid="branch-changes-panel"]')!);
    expect(mine.dataset['branchId']).toBe('mine');
    expect(source.changes).toHaveBeenCalledWith(expect.objectContaining({ id: 'mine' }));
    expect(visited).toEqual([]);
    mine.remove();
  });

  it('变更请求经站内导航打开，查看改动只开只读面板、不导航；挂载时读一次概览；卸载后不再跟随', async () => {
    const { source, listeners } = stub({
      mine: [
        row({
          id: 'b',
          registered: true,
          state: 'pushed',
          request: { id: 'pr-b', title: 'B', status: 'merged' },
          actions: [{ action: 'changes', blocked: null }]
        })
      ],
      archived: []
    });
    const visited: string[] = [];
    const node = host();
    document.body.append(node);
    const dispose = mountBranches(node, { source, navigate: path => void visited.push(path) });
    expect(source.refreshOverview).toHaveBeenCalledTimes(1);
    action(node, 'b', 'changes').click();
    const panel = await vi.waitFor(() => document.querySelector<HTMLElement>('[data-testid="branch-changes-panel"]')!);
    expect(panel.dataset['branchId']).toBe('b');
    panel.remove();
    node.querySelector<HTMLButtonElement>('[data-testid="branch-row-request"]')!.click();
    expect(visited).toEqual(['/changes/pr-b']);
    dispose();
    expect(listeners.size).toBe(0);
    expect(node.childElementCount).toBe(0);
    node.remove();
  });
});

describe('新建变更请求（变更请求一列，D-33，照 GitHub 的 New pull request）', () => {
  const entry = (patch: Partial<NonNullable<BranchRow['newRequest']>> = {}): BranchRow['newRequest'] => ({
    mode: 'submit',
    draftId: null,
    blocked: null,
    ...patch
  });
  const pushed = (id: string, patch: Partial<BranchRow> = {}) =>
    row({ id, state: 'pushed', registered: true, newRequest: entry(), ...patch });
  const newButton = (node: HTMLElement, id: string) =>
    node.querySelector<HTMLButtonElement>(`[data-branch-id="${id}"] [data-testid="branch-row-new-request"]`);
  const blockedReason = '这条分支还没有推送过修改：先推送，再新建变更请求';

  it('有入口的行在变更请求一列放文字按钮「新建变更请求」（data-mode，升级前未送审的带 data-draft-id）；上一条已撤回的与状态链接并排、链接在前；没有入口的行没有', () => {
    const { source } = stub({
      mine: [
        pushed('b'),
        pushed('m', { newRequest: entry({ mode: 'request-merge' }) }),
        pushed('c', { request: { id: 'pr-c', title: 'C', status: 'closed' } }),
        pushed('d', { unsubmitted: true, newRequest: entry({ draftId: 'old' }) }),
        row({ id: 'r', state: 'in-review', registered: true, request: { id: 'pr-r', title: 'R', status: 'review' } }),
        row({ id: 'a' })
      ],
      archived: [row({ id: 'h', state: 'archived', partition: 'archived', registered: true })],
      team: [row({ id: 'p', partition: 'team', state: 'pushed', registered: true, ownerId: 'jia' })]
    });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    expect(newButton(node, 'b')?.textContent).toBe('新建变更请求');
    expect(newButton(node, 'b')?.dataset['mode']).toBe('submit');
    expect(newButton(node, 'b')?.hasAttribute('data-draft-id')).toBe(false);
    expect(newButton(node, 'm')?.dataset['mode']).toBe('request-merge');
    expect(newButton(node, 'd')?.dataset['draftId']).toBe('old');
    expect(newButton(node, 'b')?.querySelector('svg')).not.toBeNull();
    const cell = newButton(node, 'c')!.parentElement!;
    expect([...cell.children].map(child => child.getAttribute('data-testid'))).toEqual([
      'branch-row-request',
      'branch-row-new-request'
    ]);
    expect((cell.firstElementChild as HTMLElement).dataset['requestStatus']).toBe('closed');
    // 审核中、仅在此设备、已归档与同事的分支没有这个按钮
    for (const id of ['r', 'a', 'h', 'p']) expect(newButton(node, id)).toBeNull();
    expect(testids(node, 'branch-row-new-request')).toHaveLength(4);
  });

  it('点按钮交给数据来源新建这一行；送出去了就导航到 /pull/<标识>，取消或失败（交回 null）时不导航、留在原处', async () => {
    const answers: (string | null)[] = ['pr-new', null];
    const { source, calls } = stub({ mine: [pushed('b')], archived: [] }, true, {
      newRequest: async () => answers.shift() ?? null
    });
    const visited: string[] = [];
    const node = host();
    mountBranches(node, { source, navigate: path => void visited.push(path) });
    newButton(node, 'b')!.click();
    await settle();
    expect(source.newRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
    expect(visited).toEqual(['/pull/pr-new']);
    newButton(node, 'b')!.click();
    await settle();
    expect(visited).toEqual(['/pull/pr-new']);
    expect(calls).toEqual(['new-request:b', 'new-request:b']);
  });

  it('新建失败（数据来源抛出）交给统一的失败提示，不导航', async () => {
    const failure = new CollaborationError('network', '网络中断');
    const { source } = stub({ mine: [pushed('b')], archived: [] }, true, {
      newRequest: async () => {
        throw failure;
      }
    });
    const failures: unknown[] = [];
    const visited: string[] = [];
    const node = host();
    mountBranches(node, {
      source,
      navigate: path => void visited.push(path),
      perform: async work => {
        await work().catch((error: unknown) => void failures.push(error));
      }
    });
    newButton(node, 'b')!.click();
    await settle();
    expect(failures).toEqual([failure]);
    expect(visited).toEqual([]);
  });

  it('停用的按钮（没推送过版本、离线）保留、可聚焦：aria-disabled 并读出原因与出路，点了不新建、不导航', async () => {
    const { source, calls } = stub({
      mine: [pushed('b', { newRequest: entry({ blocked: blockedReason }) })],
      archived: []
    });
    const visited: string[] = [];
    const node = attached();
    mountBranches(node, { source, navigate: path => void visited.push(path) });
    const control = newButton(node, 'b')!;
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.disabled).toBe(false);
    expect(control.getAttribute('aria-description')).toBe(blockedReason);
    expect(control.title).toBe(blockedReason);
    control.focus();
    expect(document.activeElement).toBe(control);
    control.click();
    await settle();
    expect(source.newRequest).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(visited).toEqual([]);
  });

  it('重绘之后焦点还在这一行的「新建变更请求」上，可用的与停用的都一样', () => {
    const states = [entry(), entry({ blocked: blockedReason })];
    for (const state of states) {
      const { source, set } = stub({ mine: [pushed('b', { newRequest: state })], archived: [] });
      const node = attached();
      mountBranches(node, { source, navigate: () => undefined });
      newButton(node, 'b')!.focus();
      expect(document.activeElement).toBe(newButton(node, 'b'));
      set({ mine: [pushed('b', { newRequest: state })], archived: [] });
      expect(document.activeElement).toBe(newButton(node, 'b'));
    }
  });

  it('英文界面：按钮写 New change request，停用的原因也是英文（登记了词条）', () => {
    const { source } = stub({ mine: [pushed('b', { newRequest: entry({ blocked: blockedReason }) })], archived: [] });
    const node = host();
    mountBranches(node, {
      source,
      navigate: () => undefined,
      translate: key => collaborationEnglish[key.replace(/^collaboration\./, '')] ?? key
    });
    const control = newButton(node, 'b')!;
    expect(control.textContent).toBe('New change request');
    expect(control.title).toBe('This branch has no pushed changes yet: push first, then create a change request');
  });
});

describe('页签与搜索（照 GitHub 的 branches 页）', () => {
  const sample = () =>
    stub({
      mine: [
        row({ id: 'm1', name: '调价 Alpha', state: 'pushed', registered: true }),
        row({ id: 'm2', name: 'beta-整理', state: 'local' })
      ],
      archived: [row({ id: 'a1', name: '旧的 Alpha', state: 'archived', partition: 'archived', registered: true })],
      team: [
        row({ id: 't1', name: '甲的 Gamma', partition: 'team', state: 'pushed', registered: true, ownerId: 'jia' })
      ],
      teamArchived: [
        row({
          id: 't2',
          name: '甲的旧分支',
          partition: 'team-archived',
          state: 'archived',
          registered: true,
          ownerId: 'jia'
        })
      ]
    });

  it('五个页签：概览（默认）、我的、团队分支、已归档、全部；role=tablist/tab，data-tab 取 overview、mine、team、archived、all，选中的页签 aria-selected', () => {
    const { source } = sample();
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    expect(node.querySelector('[role="tablist"]')).not.toBeNull();
    const tabs = testids(node, 'branches-tab');
    expect(tabs.map(item => [item.dataset['tab'], item.getAttribute('role'), item.textContent])).toEqual([
      ['overview', 'tab', '概览'],
      ['mine', 'tab', '我的'],
      ['team', 'tab', '团队分支'],
      ['archived', 'tab', '已归档'],
      ['all', 'tab', '全部']
    ]);
    expect(tabs.map(item => item.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false', 'false']);
    expect(node.querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe(tabs[0]!.id);
  });

  it('清单刷新落在按下与松开之间不吞掉点击：页签仍是原来的元素，只更新选中状态', () => {
    const { source, set } = sample();
    const node = attached();
    mountBranches(node, { source, navigate: () => undefined });
    const before = testids(node, 'branches-tab');
    const archived = () => testids(node, 'branches-tab').find(tab => tab.dataset['tab'] === 'archived');
    press(archived, '已归档页签', () =>
      set({ mine: [row({ id: 'm3', name: '新来的' })], archived: [], team: [], teamArchived: [] })
    );
    expect(testids(node, 'branches-tab')).toEqual(before);
    expect(before.map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'false', 'false', 'true', 'false']);
    expect(node.querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe(archived()?.id);
  });

  it('概览依次是主干、我的分支、团队分支、已归档四个 Box，各分区照旧全部列出；其余页签只显示对应的那一个，「全部」是我的、团队与全部成员的已归档', () => {
    const { source } = sample();
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    expect(boxes(node)).toEqual(['branches-trunk', 'branches-mine', 'branches-team', 'branches-archived']);
    expect(idsOf(node, 'branches-mine')).toEqual(['m1', 'm2']);
    expect(idsOf(node, 'branches-team')).toEqual(['t1']);
    expect(idsOf(node, 'branches-archived')).toEqual(['a1']);
    const shown = (id: string) => {
      tab(node, id).click();
      return [boxes(node), tab(node, id).getAttribute('aria-selected')];
    };
    expect(shown('mine')).toEqual([['branches-mine'], 'true']);
    expect(shown('team')).toEqual([['branches-team'], 'true']);
    expect(shown('archived')).toEqual([['branches-archived'], 'true']);
    expect(shown('all')).toEqual([['branches-mine', 'branches-team', 'branches-archived'], 'true']);
    // 「全部」里已归档是全部成员的，没有筛选；回到概览仍按「我的」筛选
    expect(idsOf(node, 'branches-archived')).toEqual(['a1', 't2']);
    expect(node.querySelector('[data-testid="branches-archived-filter"]')).toBeNull();
    expect(shown('overview')).toEqual([
      ['branches-trunk', 'branches-mine', 'branches-team', 'branches-archived'],
      'true'
    ]);
    expect(idsOf(node, 'branches-archived')).toEqual(['a1']);
  });

  it('已归档页签带「我的 / 全部成员」筛选，放在该 Box 表头右侧；筛选在页签之间保持', () => {
    const { source } = sample();
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    tab(node, 'archived').click();
    const filter = node.querySelector<HTMLElement>('[data-testid="branches-archived-filter"]')!;
    expect(filter.closest('header')).not.toBeNull();
    expect(filter.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
    filter.querySelector<HTMLElement>('[data-filter="all"]')!.click();
    expect(idsOf(node, 'branches-archived')).toEqual(['a1', 't2']);
    tab(node, 'overview').click();
    expect(idsOf(node, 'branches-archived')).toEqual(['a1', 't2']);
  });

  it('键盘：方向键在页签间移动，选中并把焦点放到新页签上（大屏竖排菜单用上下，窄屏横排页签条用左右）', () => {
    const { source } = sample();
    const node = attached();
    const listeners = new Set<() => void>();
    const mobile = {
      value: false,
      subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener))
    };
    mountBranches(node, { source, navigate: () => undefined, mobile });
    tab(node, 'overview').focus();
    tab(node, 'overview').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }) as unknown as Event
    );
    expect(tab(node, 'mine').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab(node, 'mine'));
    expect(boxes(node)).toEqual(['branches-mine']);
    // 窄屏：上下方向键不再移动，左右方向键移动（重绘换回横排页签条）
    mobile.value = true;
    for (const listener of [...listeners]) listener();
    tab(node, 'overview').click();
    tab(node, 'overview').focus();
    tab(node, 'overview').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }) as unknown as Event
    );
    expect(tab(node, 'overview').getAttribute('aria-selected')).toBe('true');
    tab(node, 'overview').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }) as unknown as Event
    );
    expect(tab(node, 'mine').getAttribute('aria-selected')).toBe('true');
  });

  it('大屏：页签是左侧竖排菜单（aria-orientation=vertical），左栏吸顶、分区内容在右侧，搜索框在页头顶栏；窄屏：单列排布、页签横排、左栏不吸顶', () => {
    const { source } = sample();
    const node = host();
    const listeners = new Set<() => void>();
    const mobile = {
      value: false,
      subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener))
    };
    mountBranches(node, { source, navigate: () => undefined, mobile });
    const pageNode = node.querySelector<HTMLElement>('[data-testid="branches-page"]')!;
    const header = pageNode.querySelector<HTMLElement>(':scope > header')!;
    expect(header.querySelector('h2')!.textContent).toBe('分支');
    expect(header.className).toContain('sticky');
    const searchInput = node.querySelector<HTMLInputElement>('[data-testid="branches-search"]')!;
    expect(header.contains(searchInput)).toBe(true);
    const columns = pageNode.querySelector<HTMLElement>(':scope > div:last-child')!;
    expect(columns.className).toContain('grid');
    expect(columns.className).toContain('md:grid-cols-[13rem_minmax(0,1fr)]');
    const tablist = node.querySelector<HTMLElement>('[role="tablist"]')!;
    expect(tablist.getAttribute('aria-orientation')).toBe('vertical');
    // 页签组在 tabsHost 里，tabsHost 是左栏 aside 的唯一内容，左栏吸顶在顶栏之下、不随右栏滚动
    const aside = tablist.parentElement!.parentElement!;
    expect(aside.tagName).toBe('ASIDE');
    expect(aside.children[0]).toBe(tablist.parentElement);
    expect(aside.contains(searchInput)).toBe(false);
    expect(aside.className).toContain('md:sticky');
    expect(aside.className).toContain('md:top-14');
    // 右栏是分区内容面板，列在 aside 之后
    expect(columns.children[0]).toBe(aside);
    expect(columns.children[1]).toBe(node.querySelector('[role="tabpanel"]'));
    // 窄屏：单列、页签横排（没有 aria-orientation），左栏不吸顶
    mobile.value = true;
    for (const listener of [...listeners]) listener();
    expect(columns.className).toContain('flex');
    expect(columns.className).not.toContain('grid');
    expect(aside.className).not.toContain('md:sticky');
    expect(node.querySelector<HTMLElement>('[role="tablist"]')!.getAttribute('aria-orientation')).toBeNull();
  });

  it('搜索框按名称过滤可见的分区，大小写不敏感；没有匹配时每个分区写「没有匹配的分支」，主干对不上时不出现；清空之后恢复', () => {
    const { source } = sample();
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    const input = node.querySelector<HTMLInputElement>('[data-testid="branches-search"]')!;
    expect(input.getAttribute('type')).toBe('search');
    expect(input.placeholder).toBe('搜索分支…');
    expect(input.getAttribute('aria-label')).toBe('搜索分支');
    search(node, ' ALPHA ');
    expect(idsOf(node, 'branches-mine')).toEqual(['m1']);
    expect(idsOf(node, 'branches-team')).toEqual([]);
    expect(idsOf(node, 'branches-archived')).toEqual(['a1']);
    expect(node.querySelector('[data-testid="branches-team"]')?.textContent).toContain('没有匹配的分支');
    expect(node.querySelector('[data-testid="branches-trunk"]')).toBeNull();
    search(node, 'zzz');
    for (const box of ['branches-mine', 'branches-team', 'branches-archived'])
      expect(node.querySelector(`[data-testid="${box}"]`)?.textContent).toContain('没有匹配的分支');
    // 页签之间搜索词保持
    tab(node, 'mine').click();
    expect(node.querySelector('[data-testid="branches-mine"]')?.textContent).toContain('没有匹配的分支');
    search(node, '');
    expect(idsOf(node, 'branches-mine')).toEqual(['m1', 'm2']);
    tab(node, 'overview').click();
    expect(boxes(node)).toEqual(['branches-trunk', 'branches-mine', 'branches-team', 'branches-archived']);
  });

  it('主干一行的名称也受搜索：搜「主」时主干还在', () => {
    const { source } = sample();
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    search(node, '主');
    expect(node.querySelector('[data-testid="branches-trunk"]')).not.toBeNull();
    expect(idsOf(node, 'branches-mine')).toEqual([]);
  });

  it('数据来源变化重绘时，搜索框、搜索词与页签都留在原处（输入不被打断）', () => {
    const { source, set } = sample();
    const node = attached();
    mountBranches(node, { source, navigate: () => undefined });
    tab(node, 'mine').click();
    const input = node.querySelector<HTMLInputElement>('[data-testid="branches-search"]')!;
    input.focus();
    search(node, 'alpha');
    set({ mine: [row({ id: 'm1', name: '调价 Alpha' }), row({ id: 'm3', name: 'alpha-new' })], archived: [] });
    expect(node.querySelector('[data-testid="branches-search"]')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('alpha');
    expect(idsOf(node, 'branches-mine')).toEqual(['m1', 'm3']);
    expect(tab(node, 'mine').getAttribute('aria-selected')).toBe('true');
  });

  it('每个 Box 的表头行：标题（分区的可访问名称）、数量与对读屏隐藏的列标题；窄屏的列标题由样式隐藏', () => {
    const { source } = sample();
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    const mine = node.querySelector<HTMLElement>('[data-testid="branches-mine"]')!;
    const title = mine.querySelector('h2')!;
    expect(title.textContent).toBe('我的分支');
    expect(mine.getAttribute('aria-labelledby')).toBe(title.id);
    const header = mine.querySelector('header')!;
    expect(header.textContent).toContain('2');
    const columns = [...header.querySelectorAll('[aria-hidden="true"]')];
    expect(columns.map(item => item.textContent)).toEqual(['更新', '落后 | 领先', '变更请求']);
    expect(columns.every(item => item.className.includes('hidden'))).toBe(true);
  });
});

describe('按下与松开之间来了刷新（各行随每次变化换成新的元素，按下的按钮被换掉时浏览器不派发点击）', () => {
  const rename = { action: 'rename', blocked: null } as const;
  const dialog = () => document.querySelector('[data-testid="branch-row-dialog"]');
  /** 我的分支里一行「甲」；`refresh()` 是一次刷新，又多一行。 */
  function page() {
    const mine = [row({ id: 'a', name: '甲', actions: [rename] })];
    const { source, set } = stub({ mine, archived: [] });
    const node = attached();
    const dispose = mountBranches(node, { source, navigate: () => undefined });
    const refresh = (id: string) => {
      mine.push(row({ id, name: id, actions: [rename] }));
      set({ mine, archived: [] });
    };
    return { node, refresh, dispose, button: () => action(node, 'a', 'rename') };
  }

  it('按住「改名…」时来了两次刷新：点击照常到达、对话框打开；松开之后补画最新的一次', async () => {
    const { node, refresh, button } = page();
    press(button, '改名', () => {
      refresh('乙');
      refresh('丙');
    });
    expect(dialog()).not.toBeNull();
    await settle();
    expect(idsOf(node, 'branches-mine')).toEqual(['a', '乙', '丙']);
  });

  it('按住时没有刷新：松开不重画，行还是原来的元素', async () => {
    const { button } = page();
    const pressed = button();
    press(button, '改名', () => undefined);
    await settle();
    expect(button()).toBe(pressed);
  });

  it.each<[string, () => void]>([
    ['指针被取消', () => document.dispatchEvent(new window.PointerEvent('pointercancel') as unknown as Event)],
    ['切走窗口', () => void window.dispatchEvent(new window.Event('blur'))],
    [
      '在窗口外松开后移回来',
      () => document.dispatchEvent(new window.PointerEvent('pointermove', { buttons: 0 }) as unknown as Event)
    ],
    ['在页面别处松开', () => document.dispatchEvent(new window.PointerEvent('pointerup') as unknown as Event)]
  ])('按下之后%s：推迟的刷新补上，之后的刷新马上画', async (_name, end) => {
    const { node, refresh, button } = page();
    pressDown(button, '改名');
    refresh('乙');
    await settle();
    expect(idsOf(node, 'branches-mine')).toEqual(['a']);
    end();
    await settle();
    expect(idsOf(node, 'branches-mine')).toEqual(['a', '乙']);
    refresh('丙');
    expect(idsOf(node, 'branches-mine')).toEqual(['a', '乙', '丙']);
  });

  it('按下时焦点落在按钮上：补画换上新的按钮之后，焦点仍在它上面', async () => {
    const { refresh, button } = page();
    const pressed = button();
    pressDown(button, '改名');
    pressed.focus();
    refresh('乙');
    document.dispatchEvent(new window.PointerEvent('pointercancel') as unknown as Event);
    await settle();
    expect(button()).not.toBe(pressed);
    expect(document.activeElement).toBe(button());
  });

  it('按着时卸载：不再画', async () => {
    const { node, refresh, dispose, button } = page();
    const release = pressDown(button, '改名');
    refresh('乙');
    release();
    dispose();
    await settle();
    expect(node.childElementCount).toBe(0);
  });
});

describe('主干一行（GitHub 的默认分支）', () => {
  it('写「主干」与「默认」标签；停在主干位置时写「当前所在」、没有切换', () => {
    const { source } = stub({ mine: [], archived: [] }, true, { onTrunk: true });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    const trunk = node.querySelector<HTMLElement>('[data-testid="branches-trunk"]')!;
    expect(trunk.querySelector('h2')?.textContent).toBe('主干');
    const line = trunk.querySelector<HTMLElement>('[data-testid="branches-trunk-row"]')!;
    expect(line.dataset['current']).toBe('true');
    expect(line.textContent).toContain('默认');
    expect(line.querySelector('[data-testid="branches-trunk-current"]')?.textContent).toBe('当前所在');
    expect(line.querySelector('[data-testid="branches-trunk-switch"]')).toBeNull();
    // 主干一行不是分支行，不带 branch-row
    expect(trunk.querySelector('[data-testid="branch-row"]')).toBeNull();
  });

  it('不在主干位置时有「切换」，点了切到主干并跟随数据来源重绘', async () => {
    const { source, calls, set } = stub({ mine: [], archived: [] }, true, { onTrunk: false });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    const control = node.querySelector<HTMLButtonElement>('[data-testid="branches-trunk-switch"]')!;
    expect(control.getAttribute('aria-label')).toBe('切换');
    expect(node.querySelector('[data-testid="branches-trunk-row"]')?.getAttribute('data-current')).toBe('false');
    control.click();
    await settle();
    expect(calls).toEqual(['switch:trunk']);
    set({ mine: [], archived: [] });
    expect(node.querySelector('[data-testid="branches-trunk-current"]')).not.toBeNull();
    expect(node.querySelector('[data-testid="branches-trunk-switch"]')).toBeNull();
  });
});

describe('新建分支（页头右侧的主题色主按钮）', () => {
  it('功能权限表不放行（数据来源给不出入口）时没有这个按钮', () => {
    const { source } = stub({ mine: [], archived: [] });
    const node = host();
    mountBranches(node, { source, navigate: () => undefined });
    expect(node.querySelector('[data-testid="branches-new"]')).toBeNull();
    expect(node.querySelector('h2')?.textContent).toBe('分支');
  });

  it('点按钮打开分支菜单里「新建分支…」的同一个对话框（branch-dialog），确认后新建；当前分支有未推送修改时先选带走还是留下', async () => {
    const calls: string[] = [];
    const { source } = stub({ mine: [], archived: [] }, true, { creation: () => creationStub(calls, { unpushed: 2 }) });
    const node = attached();
    mountBranches(node, { source, navigate: () => undefined });
    const create = node.querySelector<HTMLButtonElement>('[data-testid="branches-new"]')!;
    // 一级标题由外壳给出（ADMIN-US-291 AC#24）
    expect([node.querySelector('h1'), node.querySelector('h2')?.textContent]).toEqual([null, '分支']);
    expect(create.textContent).toBe('新建分支');
    expect(create.className).toContain('btn-primary');
    create.click();
    const dialog = document.querySelector<ModalDialog>('[data-testid="branch-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('当前有 2 项未推送的修改，选择怎么处理');
    const confirm = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(
      item => item.textContent === '新建分支'
    )!;
    expect(confirm.disabled).toBe(true);
    dialog.querySelector('input')!.value = '新分支';
    const stay = dialog.querySelector<HTMLInputElement>('[data-testid="branch-carry-stay"]')!;
    stay.checked = true;
    stay.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    confirm.click();
    await vi.waitFor(() => expect(calls).toEqual(['create:新分支:stay']));
    await vi.waitFor(() => expect(document.querySelector('[data-testid="branch-dialog"]')).toBeNull());
  });

  it('没有未推送修改时直接是名称对话框；有未保存的输入时与分支菜单同样拦下，不打开对话框、交给统一的失败提示', async () => {
    const calls: string[] = [];
    const { source } = stub({ mine: [], archived: [] }, true, { creation: () => creationStub(calls) });
    const node = attached();
    mountBranches(node, { source, navigate: () => undefined });
    node.querySelector<HTMLButtonElement>('[data-testid="branches-new"]')!.click();
    const dialog = document.querySelector<ModalDialog>('[data-testid="branch-dialog"]')!;
    expect(dialog.querySelector('fieldset')).toBeNull();
    dialog.remove();

    const failures: unknown[] = [];
    const unsaved = new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入');
    const blocked = stub({ mine: [], archived: [] }, true, {
      creation: () =>
        creationStub(calls, {
          ensureSaved: () => {
            throw unsaved;
          }
        })
    });
    const other = attached();
    mountBranches(other, {
      source: blocked.source,
      navigate: () => undefined,
      perform: async work => {
        await work().catch((error: unknown) => void failures.push(error));
      }
    });
    other.querySelector<HTMLButtonElement>('[data-testid="branches-new"]')!.click();
    await settle();
    expect(failures).toEqual([unsaved]);
    expect(document.querySelector('[data-testid="branch-dialog"]')).toBeNull();
  });
});
