import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Audit,
  Candidate,
  CandidateSummary,
  CommitContent,
  CommitSummary,
  PullRequestDetail,
  Review,
  Stage
} from '../model.js';
import { rolePresets } from '../roles.js';
import { assetLabels, assetSchema } from '../schema.testing.js';
import type { AuditFeedFilter, AuditFeedView } from './audit-timeline.js';
import { auditFilterOf, auditPath, auditQueryKeys, auditView, type AuditViewSource } from './audit-view.js';
import { setBasePath } from './base-path.js';
import type { Disclosures } from './disclosure.js';
import type { Perform, SelectControl } from './elements.js';
import { historyPath } from './history-view.js';
import { useLabels } from './labels.js';
import { disposeUiSdkDom, installUiSdkDom, selectOptions, setSelectValue } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window({ url: 'https://admin.example.test/audit' });
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node', 'Event'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const at = Date.UTC(2026, 11, 1, 10);
/** 控制器交回的时间线是时间正序：页面倒过来，新的在上。 */
const events: Audit[] = [
  {
    id: 'e1',
    actorId: 'u-admin',
    action: 'bootstrap',
    operationId: 'op-1',
    at,
    details: { initialAdminId: 'u-admin', protection: 'review' }
  },
  {
    id: 'e2',
    actorId: 'u-admin',
    action: 'member',
    operationId: 'op-2',
    at: at + 1000,
    details: {
      userId: 'u-yi',
      permissions: rolePresets.viewer,
      active: true,
      expectedGeneration: 1,
      result: { userId: 'u-yi', generation: 2, previousPermissions: rolePresets.editor, previousActive: true }
    }
  },
  {
    id: 'e3',
    actorId: '018f2b9e-0000-7000-8000-00000000abcd',
    action: 'task',
    operationId: 'op-3',
    at: at + 2000,
    details: { id: 'task-1', name: '报价<b>调整</b>', expectedHead: 'c0' }
  },
  {
    id: 'e4',
    actorId: 'u-admin',
    action: 'transfer_branch',
    operationId: 'op-4',
    at: at + 3000,
    details: { taskId: 'task-1', to: 'u-yi' }
  },
  {
    id: 'e5',
    actorId: 'deploy:run-42',
    action: 'policy',
    operationId: 'op-5',
    at: at + 4000,
    details: { stages: [], expectedVersion: 1, result: { from: 'review', to: 'none' } }
  }
];

const members = [
  { id: 'u-admin', email: 'admin@example.test', permissions: rolePresets.admin },
  { id: 'u-yi', email: 'yi@example.test', permissions: rolePresets.viewer }
];
const readAt = Date.UTC(2026, 11, 1, 11, 30);

function setup(
  options: { online?: boolean; events?: Audit[] | undefined; earlier?: boolean; search?: string; mobile?: boolean } = {}
) {
  const calls: (AuditFeedFilter | 'earlier')[] = [];
  const failures: unknown[] = [];
  const open = new Set<string>();
  const reveal = vi.fn();
  const navigate = vi.fn();
  const mobileListeners = new Set<() => void>();
  // 缺省按窄屏（原用例描述的版式）；大屏版式单独画
  const mobile = {
    value: options.mobile ?? true,
    subscribe: (listener: () => void) => (mobileListeners.add(listener), () => mobileListeners.delete(listener))
  };
  const state = {
    online: options.online ?? true,
    events: 'events' in options ? options.events : events,
    earlier: options.earlier ?? false,
    search: options.search ?? ''
  };
  const feed = (): AuditFeedView | undefined =>
    state.events && { events: state.events, hasEarlier: state.earlier, readAt };
  const controller = {
    user: { id: 'u-admin', email: 'admin@example.test', verified: true },
    snapshot: {
      auditCount: 1234,
      members,
      prs: [],
      tasks: [{ id: 'task-1', name: '报价调整' }]
    },
    get online() {
      return state.online;
    },
    auditFeed: vi.fn((filter: AuditFeedFilter) => {
      calls.push(filter);
      return feed();
    }),
    // 交给它的筛选条件经 toHaveBeenCalledWith 断言
    loadEarlierAuditFeed: vi.fn(async () => {
      calls.push('earlier');
    })
  } as unknown as AuditViewSource;
  const perform: Perform = async work => {
    try {
      await work();
    } catch (error) {
      failures.push(error);
    }
  };
  const disclosures: Disclosures = { isOpen: key => open.has(key), reveal };
  const draw = () => {
    const root = auditView(controller, perform, disclosures, { navigate, search: state.search, mobile });
    document.body.append(root);
    return root;
  };
  const entries = (root: Element) => [...root.querySelectorAll<HTMLElement>('[data-testid="audit-entry"]')];
  const part = (root: Element, testid: string) => root.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  return { controller, draw, entries, part, open, reveal, calls, failures, state, navigate, mobile, mobileListeners };
}

/** 点一下链接；返回浏览器的跳转有没有被拦下。 */
function press(link: Element, init: MouseEventInit = {}): boolean {
  const click = new window.MouseEvent('click', { bubbles: true, cancelable: true, ...init } as never);
  link.dispatchEvent(click as unknown as Event);
  return click.defaultPrevented;
}

describe('审计页的链接与标题（ADMIN-US-291 AC#20、AC#24）', () => {
  it('按着修饰键点类别、清除筛选时交给浏览器开新标签页，页面不跳转；离线时停用的类别仍拦下', () => {
    const { draw, part, navigate } = setup({ search: '?category=nonsense' });
    const root = draw();
    const links = [root.querySelector('[data-testid="audit-category-tab"]')!, part(root, 'audit-filter-reset')!];
    for (const link of links)
      for (const key of ['ctrlKey', 'metaKey', 'shiftKey']) expect(press(link, { [key]: true })).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    for (const link of links) expect(press(link)).toBe(true);
    expect(navigate).toHaveBeenCalledTimes(2);

    const offline = setup({ online: false, earlier: true });
    const disabled = offline
      .draw()
      .querySelector('[data-testid="audit-category-tab"][data-disabled-reason="offline"]')!;
    expect(press(disabled, { ctrlKey: true })).toBe(true);
    expect(offline.navigate).not.toHaveBeenCalled();
  });
  it('页内标题是二级：一级标题由外壳给出', () => {
    const root = setup().draw();
    expect(root.querySelector('h1')).toBeNull();
    expect(root.querySelector('h2')?.textContent).toBe('审计');
  });
});

describe('审计页（ADMIN-US-259 步骤一）', () => {
  it('一页条目，新的在上：每条带动作、类别、是否已登记与事件标识；操作者带状态；时间是相对时间、悬停给出完整时间', () => {
    const { draw, entries, part } = setup();
    const root = draw();
    expect(root.dataset['testid']).toBe('audit-page');
    // 每天一个二级标题与一个以它命名的列表
    const list = root.querySelector('ol')!;
    const heading = part(root, 'audit-day')!;
    expect(heading.tagName).toBe('H2');
    expect(list.getAttribute('aria-labelledby')).toBe(heading.id);
    const items = entries(root);
    expect(items.map(item => item.dataset['eventId'])).toEqual(['e5', 'e4', 'e3', 'e2', 'e1']);
    expect(items.map(item => item.dataset['action'])).toEqual([
      'policy',
      'transfer_branch',
      'task',
      'member',
      'bootstrap'
    ]);
    expect(items.map(item => item.dataset['registered'])).toEqual(['true', 'false', 'true', 'true', 'true']);
    expect(items.map(item => item.dataset['category'])).toEqual([
      'workbench',
      undefined,
      'branches',
      'members',
      'workbench'
    ]);
    const member = items[3];
    expect(member.querySelector('[data-testid="audit-entry-actor"]')).toMatchObject({
      textContent: 'admin@example.test'
    });
    expect(part(member, 'audit-entry-actor')!.dataset['state']).toBe('member');
    expect(member.textContent).toContain('调整了 yi@example.test 的角色：编辑者 → 只读成员');
    expect(part(member, 'audit-entry-change')!.textContent).toBe('编辑者 → 只读成员');
    const time = member.querySelector('time')!;
    expect(time.dateTime).toBe(new Date(at + 1000).toISOString());
    expect(time.title).not.toBe('');
    expect(part(root, 'audit-end')!.textContent).toBe('没有更早的事件');
    expect(part(root, 'audit-load-more')).toBeNull();
  });

  it('默认不出现 JSON 与内部标识：技术详情默认收起、不生成内容；页面不显示事件总数', () => {
    const { draw, part, entries } = setup();
    const root = draw();
    const visible = entries(root)
      .filter(item => item.dataset['registered'] === 'true')
      .map(item => item.textContent ?? '')
      .join('\n');
    expect(visible).not.toMatch(/[{}"]/);
    for (const id of ['e1', 'e2', 'e3', 'op-1', 'op-2', 'u-yi', 'task-1', 'run-42']) expect(visible).not.toContain(id);
    for (const item of entries(root)) {
      const details = part(item, 'audit-entry-details') as HTMLDetailsElement;
      expect(details.open).toBe(false);
      expect(details.querySelector('dl')).toBeNull();
    }
    expect(root.textContent).not.toContain('1234');
    expect(root.textContent).not.toMatch(/条审计事件/);
  });

  it('展开技术详情才列出事件标识、操作标识、操作者标识、对象标识与完整时间；部署身份另列运行标识；仍没有 JSON', () => {
    const { draw, part, entries, open, reveal } = setup();
    const folded = part(entries(draw())[3], 'audit-entry-details') as HTMLDetailsElement;
    folded.open = true;
    folded.dispatchEvent(new Event('toggle'));
    expect(reveal).toHaveBeenCalledTimes(1);
    open.add('audit-details:e2');
    open.add('audit-details:e5');
    const root = draw();
    const details = part(entries(root)[3], 'audit-entry-details')!;
    const rows = [...details.querySelectorAll('dt')].map(term => [
      term.textContent,
      term.nextElementSibling?.textContent
    ]);
    expect(rows).toEqual([
      ['事件标识', 'e2'],
      ['操作标识', 'op-2'],
      ['操作者标识', 'u-admin'],
      ['对象标识', 'u-yi'],
      ['完整时间', expect.any(String)]
    ]);
    expect(details.textContent).not.toMatch(/[{}"]/);
    const deploy = part(entries(root)[0], 'audit-entry-details')!;
    expect([...deploy.querySelectorAll('dt')].map(term => term.textContent)).toContain('部署运行标识');
    expect(deploy.textContent).toContain('run-42');
  });

  it('操作者：部署身份显示「部署方」；解析不到的成员显示「已离开的成员」加短标识，状态写在 data-state 上', () => {
    const { draw, entries, part } = setup();
    const items = entries(draw());
    expect(part(items[0], 'audit-entry-actor')).toMatchObject({ textContent: '部署方' });
    expect(part(items[0], 'audit-entry-actor')!.dataset['state']).toBe('deploy');
    expect(part(items[2], 'audit-entry-actor')).toMatchObject({ textContent: '已离开的成员 0000abcd' });
    expect(part(items[2], 'audit-entry-actor')!.dataset['state']).toBe('departed-unknown');
  });

  it('写入时记下了称呼的已离开成员：显示那份称呼，并带「已离开」标记', () => {
    const departed: Audit = {
      ...events[2],
      id: 'e9',
      actorId: 'u-gone',
      details: { ...events[2].details, snapshot: { actor: 'j***@example.com' } }
    };
    const { draw, entries, part } = setup({ events: [departed] });
    const actor = part(entries(draw())[0], 'audit-entry-actor')!;
    expect(actor.dataset['state']).toBe('departed');
    expect(actor.textContent).toBe('j***@example.com');
    expect(actor.nextElementSibling?.textContent).toBe('已离开');
  });

  it('用户录入的名称原样显示为文本，不当作标记解释', () => {
    const { draw, entries } = setup();
    const created = entries(draw())[2];
    expect(created.querySelector('b')).toBeNull();
    expect(created.querySelector('[data-user-content]')?.textContent).toBe('报价<b>调整</b>');
  });

  it('未登记的事件原样呈现：「未登记的事件」加动作名，技术详情照样可以展开，其余条目不受影响、不丢条目', () => {
    const { draw, entries, part, open } = setup();
    open.add('audit-details:e4');
    const root = draw();
    const unknown = entries(root)[1];
    expect(unknown.dataset['registered']).toBe('false');
    expect(unknown.hasAttribute('data-category')).toBe(false);
    expect(unknown.querySelector('code')?.textContent).toBe('transfer_branch');
    expect(unknown.textContent).toContain('未登记的事件');
    expect(part(unknown, 'audit-entry-details')!.querySelectorAll('dt').length).toBeGreaterThan(0);
    expect(entries(root)).toHaveLength(5);
    expect(entries(root)[2].textContent).toContain('新建了分支');
  });

  it('还有更早的事件时末尾是「加载更早的事件」，点击读取下一页；没有时写明没有更早的事件', async () => {
    const { draw, part, calls, controller } = setup({ earlier: true });
    const root = draw();
    expect(part(root, 'audit-end')).toBeNull();
    const more = part(root, 'audit-load-more') as HTMLButtonElement;
    expect(more.textContent).toBe('加载更早的事件');
    expect(more.getAttribute('aria-disabled')).toBeNull();
    more.click();
    await flush();
    expect(controller.loadEarlierAuditFeed).toHaveBeenCalledTimes(1);
    expect(controller.loadEarlierAuditFeed).toHaveBeenCalledWith({ actions: null, actorId: null, prId: null });
    expect(calls).toContain('earlier');
  });

  it('第一页还没读到：显示占位，不显示空列表', () => {
    const { draw, part } = setup({ events: undefined });
    const root = draw();
    expect(root.querySelector('[data-loading]')).not.toBeNull();
    expect(root.querySelector('ol')).toBeNull();
    expect(part(root, 'audit-end')).toBeNull();
  });
});

describe('审计页的呈现：照 GitHub 拉取请求的列表与对话时间线', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  /** 本地某天某时的时刻（组头按本地日期分组，与时区无关）。 */
  const stamp = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
  const made = (id: string, action: string, time: number, details: Record<string, unknown> = {}): Audit => ({
    id,
    actorId: 'u-admin',
    action,
    operationId: `op-${id}`,
    at: time,
    details
  });
  const linesOf = (root: Element) =>
    [...root.querySelectorAll<HTMLElement>('[data-testid="audit-entry"]')].map(item => item.dataset['eventId']);
  /** 条目里的竖线：徽章之外、装饰用、没有标识的行内块。 */
  const connectorsOf = (item: Element) =>
    [...item.children].filter(
      child =>
        child.tagName === 'SPAN' && child.getAttribute('aria-hidden') === 'true' && !child.hasAttribute('data-testid')
    );

  it('按本地日期分组：今天与昨天写「今天」「昨天」，更早的写完整日期；组与组内都是新的在上，每组一个二级标题与一个以它命名的列表', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(stamp(8, 12));
    window.document.documentElement.lang = 'en-US';
    const { draw } = setup({
      events: [
        made('a', 'leave', stamp(5, 9)),
        made('b', 'leave', stamp(7, 22)),
        made('c', 'leave', stamp(8, 8)),
        made('d', 'leave', stamp(8, 10))
      ]
    });
    const root = draw();
    const days = [...root.querySelectorAll<HTMLElement>('[data-testid="audit-day"]')];
    expect(days.map(day => day.textContent)).toEqual(['今天', '昨天', 'Saturday, December 5, 2026']);
    expect(days.map(day => day.dataset['day'])).toEqual(['2026-12-08', '2026-12-07', '2026-12-05']);
    expect(days.every(day => day.tagName === 'H2')).toBe(true);
    const lists = [...root.querySelectorAll('ol')];
    expect(lists.map(list => list.getAttribute('aria-labelledby'))).toEqual(days.map(day => day.id));
    expect(lists.map(list => linesOf(list))).toEqual([['d', 'c'], ['b'], ['a']]);
    expect(linesOf(root)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('时间不单调时不重排：同一天不相邻的条目分成两组，组头的标识各不相同', () => {
    const { draw } = setup({
      events: [made('a', 'leave', stamp(7, 22)), made('b', 'leave', stamp(8, 8)), made('c', 'leave', stamp(7, 23))]
    });
    const root = draw();
    const days = [...root.querySelectorAll<HTMLElement>('[data-testid="audit-day"]')];
    expect(days.map(day => day.dataset['day'])).toEqual(['2026-12-07', '2026-12-08', '2026-12-07']);
    expect(new Set(days.map(day => day.id)).size).toBe(3);
    expect([...root.querySelectorAll('ol')].map(list => linesOf(list))).toEqual([['c'], ['b'], ['a']]);
  });

  it('同一天里相邻的条目用竖线串起来：第一条只有往下的一段，最后一条只有往上的一段，一天只有一条时没有；竖线是装饰', () => {
    const { draw, entries } = setup({
      events: [
        made('a', 'leave', stamp(5, 9)),
        made('b', 'leave', stamp(7, 8)),
        made('c', 'leave', stamp(7, 9)),
        made('d', 'leave', stamp(7, 10))
      ]
    });
    const items = entries(draw());
    expect(items.map(item => item.dataset['eventId'])).toEqual(['d', 'c', 'b', 'a']);
    expect(items.map(item => connectorsOf(item).length)).toEqual([1, 2, 1, 0]);
    for (const item of items) for (const line of connectorsOf(item)) expect(line.textContent).toBe('');
  });

  it('每条左边是按动作着色的圆形图标徽章（装饰，对辅助技术隐藏）：合并紫、批准绿、退回修改红、分支蓝、移出与删除红、工作台灰；未登记的事件是灰色的信息图标', () => {
    const { draw, part, entries } = setup({
      events: [
        made('m', 'merge', stamp(7, 1), { prId: 'pr-1' }),
        made('r1', 'review', stamp(7, 2), { decision: 'approve' }),
        made('r2', 'review', stamp(7, 3), { decision: 'request_changes', reason: '价格不对' }),
        made('t', 'task', stamp(7, 4), { id: 'task-1', name: '报价调整' }),
        made('x', 'member', stamp(7, 5), { userId: 'u-yi', permissions: [], active: false }),
        made('p', 'policy', stamp(7, 6), { stages: [] }),
        made('u', 'transfer_branch', stamp(7, 7))
      ]
    });
    const badges = entries(draw()).map(item => {
      const mark = part(item, 'audit-entry-badge')!;
      expect(mark.getAttribute('aria-hidden')).toBe('true');
      expect(mark.querySelector('svg')).not.toBeNull();
      return [item.dataset['eventId'], mark.dataset['tone'], mark.dataset['icon']];
    });
    expect(badges).toEqual([
      ['u', 'neutral', 'info'],
      ['p', 'neutral', 'shield-check'],
      ['x', 'danger', 'user-minus'],
      ['t', 'info', 'git-branch'],
      ['r2', 'danger', 'file-diff'],
      ['r1', 'success', 'check'],
      ['m', 'merged', 'git-merge']
    ]);
  });

  it('每条第二行：相对时间（悬停是完整时间）、类别名与收起的技术详情，用圆点隔开；未登记的事件没有类别名', () => {
    const { draw, entries, part } = setup();
    const items = entries(draw());
    // 新的在上：policy（工作台）、未登记的 transfer_branch、task（分支）、member（成员与邀请）、bootstrap（工作台）
    expect(items.map(item => part(item, 'audit-entry-category')?.textContent ?? null)).toEqual([
      '工作台',
      null,
      '分支',
      '成员与邀请',
      '工作台'
    ]);
    for (const item of items) {
      const meta = item.querySelector('time')!.parentElement!;
      expect(meta.contains(part(item, 'audit-entry-details'))).toBe(true);
      expect(meta.querySelectorAll('[aria-hidden="true"]')).toHaveLength(item.dataset['registered'] === 'true' ? 2 : 1);
    }
  });

  it('第一行：头像（装饰）、加粗的操作者与句子；对象名称是用户内容，随句子加粗', () => {
    const { draw, entries, part } = setup();
    const created = entries(draw())[2];
    const line = part(created, 'audit-entry-actor')!.parentElement!;
    expect(line.firstElementChild!.getAttribute('aria-hidden')).toBe('true');
    // 头像取操作者称呼的首字
    expect(line.firstElementChild!.textContent).toBe('已');
    expect(line.textContent).toContain('新建了分支 报价<b>调整</b>');
    expect(part(created, 'audit-entry-actor')!.classList.contains('font-semibold')).toBe(true);
    expect(created.querySelector('[data-user-content]')!.parentElement!.className).toContain('font-semibold');
  });

  it('表头行：类别的快捷切换是「全部」加六个类别（带图标），当前的加粗并带 aria-current；点了与在类别下拉里选它是同一个跳转，操作者的筛选保留', () => {
    const { draw, part, navigate } = setup({ search: '?category=members&actor=u-yi' });
    const root = draw();
    expect(root.querySelector('nav')!.getAttribute('aria-label')).toBe('按类别查看');
    const tabs = [...root.querySelectorAll<HTMLAnchorElement>('[data-testid="audit-category-tab"]')];
    expect(tabs.map(tab => tab.dataset['category'])).toEqual([
      '',
      'workbench',
      'members',
      'branches',
      'requests',
      'main',
      'discussion'
    ]);
    expect(tabs.map(tab => tab.textContent)).toEqual([
      '全部',
      '工作台',
      '成员与邀请',
      '分支',
      '变更请求与审核',
      '进入主干',
      '讨论'
    ]);
    expect(tabs.every(tab => tab.querySelector('svg'))).toBe(true);
    expect(tabs.filter(tab => tab.hasAttribute('aria-current')).map(tab => tab.dataset['category'])).toEqual([
      'members'
    ]);
    expect(tabs[2].classList.contains('font-semibold')).toBe(true);
    expect(tabs[0].getAttribute('href')).toBe('/audit?actor=u-yi');
    expect(tabs[3].getAttribute('href')).toBe('/audit?category=branches&actor=u-yi');
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    tabs[3].dispatchEvent(click as unknown as Event);
    expect(click.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenLastCalledWith('/audit?category=branches&actor=u-yi');
    tabs[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event);
    expect(navigate).toHaveBeenLastCalledWith('/audit?actor=u-yi');
    // 取值只来自地址：重绘换掉了点击的链接之后，挂载方按这个键把焦点接回同一个切换项
    expect(tabs.map(tab => tab.dataset['routeControl'])).toEqual([
      'audit-category-tab:',
      'audit-category-tab:workbench',
      'audit-category-tab:members',
      'audit-category-tab:branches',
      'audit-category-tab:requests',
      'audit-category-tab:main',
      'audit-category-tab:discussion'
    ]);
    // 两个下拉在页头顶栏里，是无边框的文字下拉；名称只给辅助技术（sr-only），可访问名称不变
    const header = root.querySelector<HTMLElement>(':scope > header')!;
    for (const [testid, name] of [
      ['audit-filter-category', '类别'],
      ['audit-filter-actor', '操作者']
    ] as const) {
      const control = header.querySelector<SelectControl>(`[data-testid="${testid}"]`)!;
      const trigger = control.querySelector('button')!;
      expect(control.localName).toBe('ui-select');
      expect(trigger.classList.contains('select-ghost')).toBe(true);
      const caption = control.querySelector('ui-select-label')!;
      expect(caption.textContent).toBe(name);
      expect(caption.classList.contains('sr-only')).toBe(true);
    }
    // 窄屏：类别快捷切换仍在表头行里
    expect(part(root, 'audit-filters')!.querySelector('nav')).not.toBeNull();
  });

  it('不筛类别时「全部」是当前的切换项；整页只有这一个页头与一个 Box，列表与分页区都在 Box 里', () => {
    const { draw, part } = setup();
    const root = draw();
    const current = root.querySelectorAll('[data-testid="audit-category-tab"][aria-current]');
    expect(current).toHaveLength(1);
    expect((current[0] as HTMLElement).dataset['category']).toBe('');
    expect([...root.querySelectorAll('h2')].filter(title => title.textContent === '审计')).toHaveLength(1);
    const box = part(root, 'audit-box')!;
    expect(box.contains(part(root, 'audit-filters'))).toBe(true);
    expect(box.contains(root.querySelector('ol'))).toBe(true);
    expect(box.contains(part(root, 'audit-end'))).toBe(true);
  });

  it('大屏：类别快捷切换是左侧栏竖排菜单（audit-category-menu，吸顶），列表在右侧 Box（audit-columns），页头只有操作者下拉；窄屏：回到 Box 表头行的横排菜单，页头两个下拉', () => {
    const { draw, part, mobile, mobileListeners } = setup({ mobile: false });
    const root = draw();
    const columns = part(root, 'audit-columns')!;
    expect(columns.className).toContain('grid');
    expect(columns.className).toContain('md:grid-cols-[13rem_minmax(0,1fr)]');
    const aside = columns.children[0] as HTMLElement;
    expect(aside.tagName).toBe('ASIDE');
    expect(aside.className).toContain('md:sticky');
    expect(aside.className).toContain('md:top-14');
    const header = root.querySelector<HTMLElement>(':scope > header')!;
    expect(header.className).toContain('sticky');
    const menu = part(root, 'audit-category-menu')!;
    expect(menu.getAttribute('aria-label')).toBe('按类别查看');
    expect(menu.classList.contains('flex-col')).toBe(true);
    expect(aside.contains(menu)).toBe(true);
    const box = part(root, 'audit-box')!;
    expect(columns.children[1]).toBe(box);
    expect(box.contains(part(root, 'audit-filter-fields'))).toBe(false);
    expect(header.contains(part(root, 'audit-filter-fields'))).toBe(true);
    // 大屏：类别在左侧栏的快捷切换里，页头不重复类别下拉，只保留操作者
    expect(part(root, 'audit-filter-category')).toBeNull();
    expect(header.querySelector('[data-testid="audit-filter-actor"]')).not.toBeNull();
    expect(box.contains(root.querySelector('ol'))).toBe(true);
    expect(box.contains(part(root, 'audit-end'))).toBe(true);
    // 窄屏：没有左侧栏，横排菜单在表头行里，仍在 Box 内；类别与操作者两个下拉在页头顶栏
    mobile.value = true;
    for (const listener of [...mobileListeners]) listener();
    const narrow = draw();
    expect(part(narrow, 'audit-columns')).toBeNull();
    expect(part(narrow, 'audit-category-menu')).toBeNull();
    const bar = part(narrow, 'audit-filters')!;
    expect(bar.querySelector('nav')!.classList.contains('overflow-x-auto')).toBe(true);
    expect(bar.querySelector('[data-testid="audit-filter-fields"]')).toBeNull();
    expect(part(narrow, 'audit-filter-category')).not.toBeNull();
    const narrowBox = part(narrow, 'audit-box')!;
    expect(narrowBox.contains(bar)).toBe(true);
    expect(narrowBox.contains(narrow.querySelector('ol'))).toBe(true);
  });
});

describe('审计页离线（ADMIN-US-259 AC#7）', () => {
  it('离线时类别的快捷切换同样停用：保留、可聚焦，写明需要联网，点了不跳转', () => {
    const { draw, part, navigate } = setup({ online: false, earlier: true });
    const root = draw();
    const tabs = [...root.querySelectorAll<HTMLAnchorElement>('[data-testid="audit-category-tab"]')];
    expect(tabs).toHaveLength(7);
    for (const tab of tabs) {
      expect(tab.getAttribute('aria-disabled')).toBe('true');
      expect(tab.dataset['disabledReason']).toBe('offline');
      expect(tab.getAttribute('aria-describedby')).toBe(part(root, 'audit-filter-reason')!.id);
      expect(tab.getAttribute('href')).not.toBeNull();
      tab.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event);
    }
    expect(navigate).not.toHaveBeenCalled();
  });

  it('已加载的条目保留：写明离线与这些条目的读取时间；加载更早与切换筛选停用并写明需要联网，点击不发请求', async () => {
    const { draw, part, entries, controller, state } = setup({ earlier: true });
    draw();
    state.online = false;
    const root = draw();
    expect(entries(root)).toHaveLength(5);
    const note = part(root, 'audit-offline')!;
    expect(note.dataset['reason']).toBe('offline');
    expect(note.textContent).toMatch(/^当前离线：显示的是 .+ 读到的条目；加载更早的事件与切换筛选需要联网$/);
    const more = part(root, 'audit-load-more')!;
    expect(more.getAttribute('aria-disabled')).toBe('true');
    expect(more.dataset['disabledReason']).toBe('offline');
    expect(part(root, 'audit-load-more-reason')!.textContent).toBe('需要联网');
    expect(more.getAttribute('aria-describedby')).toBe(part(root, 'audit-load-more-reason')!.id);
    more.click();
    await flush();
    expect(controller.loadEarlierAuditFeed).not.toHaveBeenCalled();
    for (const testid of ['audit-filter-category', 'audit-filter-actor']) {
      const control = part(root, testid) as SelectControl;
      expect(control.disabled, testid).toBe(true);
      expect(control.dataset['disabledReason']).toBe('offline');
      expect(control.querySelector('button')!.getAttribute('aria-describedby')).toBe(
        part(root, 'audit-filter-reason')!.id
      );
    }
    expect(part(root, 'audit-filter-reason')!.textContent).toBe('需要联网');
  });

  it('本次没读到过任何条目时离线：写明查看审计需要联网，不显示空列表', () => {
    const { draw, part } = setup({ online: false, events: undefined });
    const root = draw();
    expect(root.dataset['testid']).toBe('audit-page');
    const note = part(root, 'audit-offline')!;
    expect(note.dataset['reason']).toBe('never-loaded');
    expect(note.textContent).toBe('查看审计需要联网：恢复联网后即可查看');
    expect(root.querySelector('ol')).toBeNull();
    expect(root.querySelector('[data-loading]')).toBeNull();
    expect(part(root, 'audit-load-more')).toBeNull();
    expect(part(root, 'audit-end')).toBeNull();
  });

  it('离线冷启动（还没有工作台页）：同样写明需要联网，不读任何东西', () => {
    const { controller, draw, part } = setup({ online: false, events: undefined });
    (controller as { snapshot: unknown }).snapshot = undefined;
    const root = draw();
    expect(part(root, 'audit-offline')!.dataset['reason']).toBe('never-loaded');
  });

  it('离线冷启动打开带操作者筛选的地址：成员名单还没读到，操作者判断不了、不算认不出，同样写明查看审计需要联网', () => {
    for (const search of ['?actor=u-yi', '?category=members&actor=u-yi']) {
      const { controller, draw, part } = setup({ online: false, events: undefined, search });
      (controller as { snapshot: unknown }).snapshot = undefined;
      const root = draw();
      expect(part(root, 'audit-filter-unknown'), search).toBeNull();
      expect(part(root, 'audit-offline')?.dataset['reason'], search).toBe('never-loaded');
    }
    // 没有成员名单时操作者原样留在条件里；类别照常按六个类别判断
    expect(auditFilterOf('?actor=u-yi', undefined)).toEqual({ filter: { category: null, actor: 'u-yi' }, unknown: [] });
    expect(auditFilterOf('?category=transfers&actor=u-yi', undefined)).toEqual({
      filter: { category: null, actor: 'u-yi' },
      unknown: [{ key: 'category', value: 'transfers' }]
    });
  });
});

describe('审计页的筛选（ADMIN-US-259 AC#4、AC#6）', () => {
  it('筛选条件与地址互转：参数名只有 category 与 actor；写进地址再读回来不变，不筛的项不进地址', () => {
    expect(auditQueryKeys).toEqual(['category', 'actor']);
    expect(auditPath({ category: null, actor: null })).toBe('/audit');
    expect(auditPath({ category: 'members', actor: 'u-yi' })).toBe('/audit?category=members&actor=u-yi');
    expect(auditPath({ category: null, actor: 'u-yi' })).toBe('/audit?actor=u-yi');
    for (const filter of [
      { category: null, actor: null },
      { category: 'members', actor: null },
      { category: null, actor: 'u-yi' },
      { category: 'branches', actor: 'u-admin' }
    ] as const) {
      const path = auditPath(filter);
      expect(auditFilterOf(path.slice('/audit'.length), members), path).toEqual({ filter, unknown: [] });
    }
    // 空的取值等于不筛；与筛选无关的参数不读
    expect(auditFilterOf('?category=&actor=&tab=x', members)).toEqual({
      filter: { category: null, actor: null },
      unknown: []
    });
  });

  it('地址里认不出的取值不悄悄丢掉：不是六个类别之一的类别、不是工作台有效成员的操作者、重复给出的参数都列为认不出', () => {
    expect(auditFilterOf('?category=transfers&actor=u-yi', members)).toEqual({
      filter: { category: null, actor: 'u-yi' },
      unknown: [{ key: 'category', value: 'transfers' }]
    });
    expect(auditFilterOf('?actor=u-gone', members)).toEqual({
      filter: { category: null, actor: null },
      unknown: [{ key: 'actor', value: 'u-gone' }]
    });
    expect(auditFilterOf('?category=members&category=branches', members)).toEqual({
      filter: { category: null, actor: null },
      unknown: [{ key: 'category', value: 'members, branches' }]
    });
  });

  it('按地址里的筛选条件读：类别展开成它的动作名、操作者原样交给控制器；不带筛选时两项都是 null；加载更早沿用同一组条件', async () => {
    const plain = setup();
    plain.draw();
    expect(plain.calls).toEqual([{ actions: null, actorId: null, prId: null }]);
    const filtered = setup({ search: '?category=members&actor=u-yi', earlier: true });
    const root = filtered.draw();
    const wanted = {
      actions: ['invite', 'revoke_invite', 'accept_invite', 'decline_invite', 'member', 'leave', 'add_member'],
      actorId: 'u-yi',
      prId: null
    };
    expect(filtered.calls).toEqual([wanted]);
    (filtered.part(root, 'audit-load-more') as HTMLButtonElement).click();
    await flush();
    expect(filtered.controller.loadEarlierAuditFeed).toHaveBeenCalledWith(wanted);
  });

  it('筛选条：类别是「全部」加六个类别，操作者是「全部成员」加工作台的有效成员；取值来自地址、不进表单草稿；选了就把新条件写进地址', () => {
    const { draw, part, navigate } = setup({ search: '?category=members&actor=u-yi' });
    const root = draw();
    const category = part(root, 'audit-filter-category') as SelectControl;
    const actor = part(root, 'audit-filter-actor') as SelectControl;
    expect(selectOptions(category).map(option => [option.value, option.textContent])).toEqual([
      ['', '全部'],
      ['workbench', '工作台'],
      ['members', '成员与邀请'],
      ['branches', '分支'],
      ['requests', '变更请求与审核'],
      ['main', '进入主干'],
      ['discussion', '讨论']
    ]);
    expect(selectOptions(actor).map(option => [option.value, option.textContent])).toEqual([
      ['', '全部成员'],
      ['u-admin', 'admin@example.test'],
      ['u-yi', 'yi@example.test']
    ]);
    expect(category.value).toBe('members');
    expect(actor.value).toBe('u-yi');
    expect(category.querySelector('ui-select-label')!.textContent).toBe('类别');
    expect(actor.querySelector('ui-select-label')!.textContent).toBe('操作者');
    expect(category.dataset['formKey']).toBeUndefined();
    expect(actor.dataset['formKey']).toBeUndefined();
    // 取值只来自地址：挂载方重绘时按这个键把焦点接回新的下拉（AC#10 的键盘）
    expect(category.querySelector('button')!.dataset['routeControl']).toBe('audit-filter-category');
    expect(actor.querySelector('button')!.dataset['routeControl']).toBe('audit-filter-actor');
    setSelectValue(category, 'branches');
    expect(navigate).toHaveBeenLastCalledWith('/audit?category=branches&actor=u-yi');
    actor.value = '';
    actor.dispatchEvent(new Event('change'));
    expect(navigate).toHaveBeenLastCalledWith('/audit?category=members');
    expect(category.disabled).toBe(false);
    expect(part(root, 'audit-filter-reason')).toBeNull();
  });

  it('地址里有认不出的筛选条件：写明是哪几项（原样、标为数据），不读也不显示列表，给出清除筛选的链接；筛选条照常可以重新选择', () => {
    const { draw, part, entries, navigate, controller } = setup({ search: '?category=<b>x</b>&actor=u-yi' });
    const root = draw();
    expect(controller.auditFeed).not.toHaveBeenCalled();
    expect(entries(root)).toHaveLength(0);
    expect(part(root, 'audit-end')).toBeNull();
    const note = part(root, 'audit-filter-unknown')!;
    expect(note.textContent).toContain('地址里有认不出的筛选条件：category=<b>x</b>');
    expect(note.querySelector('b')).toBeNull();
    expect(note.querySelector('[data-user-content]')?.textContent).toBe('category=<b>x</b>');
    const reset = part(root, 'audit-filter-reset') as HTMLAnchorElement;
    expect(reset.textContent).toBe('清除筛选，查看全部事件');
    expect(reset.getAttribute('href')).toBe('/audit');
    reset.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event);
    expect(navigate).toHaveBeenLastCalledWith('/audit');
    // 应用在子路径下：链接带上子路径（新标签页打开也到得了），交给路由的仍是路由路径
    setBasePath('/admin/');
    const nested = part(draw(), 'audit-filter-reset') as HTMLAnchorElement;
    setBasePath('/');
    expect(nested.getAttribute('href')).toBe('/admin/audit');
    nested.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event);
    expect(navigate).toHaveBeenLastCalledWith('/audit');
    // 认得出的部分留在筛选条上；重新选择即换成干净的地址
    const actor = part(root, 'audit-filter-actor') as SelectControl;
    expect(actor.value).toBe('u-yi');
    const category = part(root, 'audit-filter-category') as SelectControl;
    expect(category.value).toBe('');
    setSelectValue(category, 'main');
    expect(navigate).toHaveBeenLastCalledWith('/audit?category=main&actor=u-yi');
  });

  it('筛选后没有条目：写明没有符合筛选条件的事件，末尾写明没有更早的事件；不带筛选时写还没有审计事件', () => {
    const filtered = setup({ events: [], search: '?category=main' });
    const root = filtered.draw();
    expect(root.textContent).toContain('没有符合筛选条件的事件');
    expect(filtered.part(root, 'audit-end')!.textContent).toBe('没有更早的事件');
    const plain = setup({ events: [] });
    expect(plain.draw().textContent).toContain('还没有审计事件');
  });

  it('第一页还在读：筛选条照常可用（可以换条件），列表处显示占位', () => {
    const { draw, part } = setup({ events: undefined, search: '?category=branches' });
    const root = draw();
    expect(root.querySelector('[data-loading]')).not.toBeNull();
    expect((part(root, 'audit-filter-category') as SelectControl).value).toBe('branches');
    expect((part(root, 'audit-filter-category') as SelectControl).disabled).toBe(false);
  });
});

describe('合并追溯（ADMIN-US-259 AC#5）', () => {
  const people = [
    { id: 'u-admin', email: 'admin@example.test', permissions: rolePresets.admin },
    { id: 'u-yi', email: 'yi@example.test', permissions: rolePresets.merger },
    { id: 'u-bing', email: 'bing@example.test', permissions: rolePresets.reviewer },
    { id: 'u-ding', email: 'ding@example.test', permissions: rolePresets.reviewer }
  ];
  const stage: Stage = { id: 's1', name: '一审', minimum: 2, reviewers: [], after: [] };
  /** 乙合并了一条经过冲突选择、一次退回修改被撤销、两人批准的变更请求（服务端白名单写下的形状）。 */
  const merged: Audit = {
    id: 'm1',
    actorId: 'u-yi',
    action: 'merge',
    operationId: 'op-m1',
    at: at + 10_000,
    details: {
      type: 'merge',
      operationId: 'op-m1',
      prId: 'pr-1',
      candidateId: 'cand-1',
      expectedSource: 'c2',
      expectedTarget: 'main-0',
      result: {
        head: 'main-1',
        prId: 'pr-1',
        taskId: 'task-1',
        candidateId: 'cand-1',
        source: 'c2',
        policy: { version: 3, stages: [stage] },
        approvals: ['r-old', 'r-changes', 'r-dismiss', 'r-1', 'r-2'],
        mergedBy: 'u-yi'
      },
      // 合并时服务端按合并条件同一份归入算出的批准人，与合并追溯点名的人的脱敏邮箱
      approvedBy: ['u-admin', 'u-bing'],
      snapshot: {
        actor: 'y***@example.test',
        branch: '报价调整',
        request: '三季度报价',
        people: {
          'u-admin': 'a***@example.test',
          'u-bing': 'b***@example.test',
          'u-ding': 'd***@example.test'
        }
      }
    }
  };
  /** 一键合并到主干：变更请求由服务端新建（在结果里），不经批准。 */
  const oneStep: Audit = {
    id: 'm2',
    actorId: 'u-admin',
    action: 'merge_branch',
    operationId: 'op-m2',
    at: at + 20_000,
    details: {
      type: 'merge_branch',
      taskId: 'task-2',
      title: '一键合并的分支',
      result: {
        head: 'main-2',
        prId: 'pr-2',
        taskId: 'task-2',
        candidateId: 'cand-2',
        policy: { version: 3, stages: [] }
      },
      snapshot: { actor: 'a***@example.test', branch: '一键合并的分支', request: '一键合并的分支' }
    }
  };
  const review = (
    id: string,
    reviewerId: string,
    decision: Review['decision'],
    candidateId: string | null,
    extra = {}
  ) =>
    ({
      id,
      prId: 'pr-1',
      reviewerId,
      decision,
      candidateId,
      source: 'c2',
      stageId: '',
      generation: 1,
      revision: 1,
      reason: '',
      at: at + 5000,
      ...extra
    }) as Review;
  const summary: CandidateSummary = {
    id: 'cand-1',
    prId: 'pr-1',
    base: 'c0',
    source: 'c2',
    target: 'main-0',
    schemaVersion: 1,
    policyVersion: 3,
    resolutions: [
      { key: 'asset-1/purchasePrice', choice: 'target' },
      { key: 'asset-2/$record', choice: 'source' },
      { key: 'asset-1/name', choice: 'custom', value: '手动填写的私密取值' }
    ],
    conflicts: [],
    checks: [],
    actorId: 'u-admin',
    at: at + 4000,
    overrides: []
  };
  const detail = {
    prId: 'pr-1',
    candidates: { 'cand-1': summary },
    reviews: [
      review('r-old', 'u-bing', 'approve', 'cand-0'),
      review('r-changes', 'u-ding', 'request_changes', 'cand-0', { reason: '价格不对' }),
      review('r-dismiss', 'u-admin', 'dismiss', null, { dismissedReviewerId: 'u-ding', reason: '已与作者核对' }),
      review('r-1', 'u-admin', 'approve', 'cand-1'),
      review('r-2', 'u-bing', 'approve', 'cand-1'),
      review('r-late', 'u-admin', 'dismiss', null, {
        dismissedReviewerId: 'u-bing',
        reason: '合并之后',
        at: at + 30_000
      })
    ],
    threads: []
  } as unknown as PullRequestDetail;
  const content: Candidate = {
    ...summary,
    records: {
      'asset-1': { entity: 'Asset', fields: { name: '笔记本', purchasePrice: 100 } },
      'asset-2': { entity: 'Asset', fields: { name: '显示器' } }
    }
  };
  const main: CommitContent = {
    id: 'main-1',
    parentIds: ['main-0'],
    kind: 'normal',
    authorId: 'u-yi',
    message: 'Merge 三季度报价',
    createdAt: new Date(at + 10_000).toISOString(),
    candidateId: 'cand-1',
    changes: [],
    records: {}
  };
  const branchVersions = [
    {
      id: 'c2',
      parentIds: ['c1'],
      kind: 'normal',
      authorId: 'u-admin',
      message: '改价格',
      createdAt: '2026-12-01T10:00:02Z'
    },
    {
      id: 'c1',
      parentIds: ['c0'],
      kind: 'normal',
      authorId: 'u-bing',
      message: '加显示器',
      createdAt: '2026-12-01T10:00:01Z'
    }
  ] satisfies CommitSummary[];

  function traceSetup(
    options: {
      loaded?: boolean;
      online?: boolean;
      prs?: { id: string; title: string }[];
      members?: typeof people;
      merges?: Audit[];
      detail?: PullRequestDetail;
      branchVersions?: CommitSummary[];
    } = {}
  ) {
    const loaded = options.loaded ?? true;
    const open = new Set<string>();
    const navigate = vi.fn();
    const failures: unknown[] = [];
    const controller = {
      user: { id: 'u-admin', email: 'admin@example.test', verified: true },
      snapshot: {
        members: options.members ?? people,
        prs: options.prs ?? [{ id: 'pr-1', title: '三季度报价' }],
        tasks: []
      },
      online: options.online ?? true,
      auditFeed: vi.fn(() => ({
        events: [events[0], ...(options.merges ?? [merged, oneStep])],
        hasEarlier: false,
        readAt
      })),
      loadEarlierAuditFeed: vi.fn(async () => undefined),
      loadPr: vi.fn(async () => undefined),
      prDetail: vi.fn((id: string) => (loaded && id === 'pr-1' ? (options.detail ?? detail) : undefined)),
      candidateContent: vi.fn((id: string) => (loaded && id === 'cand-1' ? content : undefined)),
      commitContent: vi.fn((id: string) => (loaded && id === 'main-1' ? main : undefined)),
      commitHistory: vi.fn((branch: { prId?: string }) =>
        loaded && branch.prId === 'pr-1' ?
          { commits: options.branchVersions ?? branchVersions, hasEarlier: true }
        : undefined
      ),
      schema: vi.fn(() => (loaded ? assetSchema : undefined))
    } as unknown as AuditViewSource;
    const perform: Perform = async work => {
      try {
        await work();
      } catch (error) {
        failures.push(error);
      }
    };
    const disclosures: Disclosures = { isOpen: key => open.has(key), reveal: vi.fn() };
    const draw = () => auditView(controller, perform, disclosures, { navigate, search: '' });
    const entryOf = (root: Element, id: string) =>
      root.querySelector<HTMLElement>(`[data-testid="audit-entry"][data-event-id="${id}"]`)!;
    const row = (root: Element, testid: string) => root.querySelector<HTMLElement>(`[data-testid="${testid}"]`)!;
    return { controller, draw, open, navigate, failures, entryOf, row };
  }

  it('合并与一键合并的条目各带一个「合并追溯」展开区，默认收起、什么都不读；其余条目没有', () => {
    const { controller, draw, entryOf } = traceSetup();
    const root = draw();
    for (const id of ['m1', 'm2']) {
      const trace = entryOf(root, id).querySelector<HTMLDetailsElement>('[data-testid="audit-entry-trace"]')!;
      expect(trace.open).toBe(false);
      expect(trace.querySelector('summary')!.textContent).toBe('合并追溯');
      expect(trace.querySelector('dl')).toBeNull();
    }
    expect(entryOf(root, 'e1').querySelector('[data-testid="audit-entry-trace"]')).toBeNull();
    for (const read of ['loadPr', 'prDetail', 'candidateContent', 'commitContent', 'commitHistory'] as const)
      expect(controller[read], read).not.toHaveBeenCalled();
  });

  it('展开之后列出：变更请求、所依据的合并预览、逐项的冲突选择（记录显示名与字段标签，不写取值）、批准人、被撤销的阻塞意见及理由、主干保护修订与档、合并人、主干版本「合并：〈标题〉」只标合并人并链到历史页、来源分支上的版本各标作者', () => {
    const { draw, open, entryOf, row, navigate } = traceSetup();
    open.add('audit-trace:m1');
    const trace = entryOf(draw(), 'm1').querySelector<HTMLElement>('[data-testid="audit-entry-trace"]')!;
    expect([...trace.querySelectorAll('dt')].map(term => term.textContent)).toEqual([
      '变更请求',
      '合并预览',
      '冲突选择',
      '批准人',
      '被撤销的阻塞意见',
      '主干保护',
      '合并人',
      '主干版本',
      '来源分支上的版本'
    ]);
    expect([...trace.querySelectorAll('dd')].every(item => item.dataset['state'] === 'loaded')).toBe(true);
    const request = row(trace, 'audit-trace-request').querySelector('a')!;
    expect(request.textContent).toBe('三季度报价');
    expect(request.getAttribute('href')).toBe('/pull/pr-1');
    expect(row(trace, 'audit-trace-preview').textContent).toContain('admin@example.test');
    expect([...row(trace, 'audit-trace-resolutions').querySelectorAll('li')].map(item => item.textContent)).toEqual([
      '笔记本 · 购入价：用主干的',
      '显示器 · 整条记录：用分支的',
      '笔记本 · 名称：手动填写'
    ]);
    expect(trace.textContent).not.toContain('手动填写的私密取值');
    expect(row(trace, 'audit-trace-approvers').textContent).toBe('admin@example.test、bing@example.test');
    expect([...row(trace, 'audit-trace-dismissed').querySelectorAll('li')].map(item => item.textContent)).toEqual([
      'admin@example.test 撤销了 ding@example.test 的阻塞意见，理由：已与作者核对'
    ]);
    expect(row(trace, 'audit-trace-policy').textContent).toBe('修订 3，多级审批');
    expect(row(trace, 'audit-trace-merger').textContent).toBe('yi@example.test');
    const version = row(trace, 'audit-trace-version');
    expect(version.textContent).toBe('合并：三季度报价 · 合并人 yi@example.test');
    expect(version.textContent).not.toContain('Merge');
    const link = version.querySelector('a')!;
    const inHistory = historyPath({ version: 'main-1' });
    expect(link.getAttribute('href')).toBe(inHistory);
    press(link);
    expect(navigate).toHaveBeenCalledWith(inHistory);
    const branch = row(trace, 'audit-trace-branch-versions');
    expect([...branch.querySelectorAll('li')].map(item => item.textContent)).toEqual([
      '改价格 · 作者 admin@example.test',
      '加显示器 · 作者 bing@example.test'
    ]);
    // 分支上还有更早的版本：链到这条变更请求的版本页签（那里有完整的版本列表，D-33），不再链到历史页
    const all = branch.querySelector('a')!;
    expect(all.textContent).toBe('在变更请求里查看全部版本');
    expect(all.getAttribute('href')).toBe('/pull/pr-1?tab=commits');
    expect(trace.textContent).not.toMatch(/[{}"]/);
  });

  it('展开后是一张 GitHub 详情页头式的卡片：页头是「合并：〈标题〉」加紫色的「已合并」胶囊，下面一句「〈合并人〉 把分支 〈名称〉 合并进主干」（分支名是胶囊）；九行各一个图标、名称与内容；底部是打开变更请求与在历史里查看这个主干版本两个链接', () => {
    const { draw, open, entryOf, row, navigate } = traceSetup();
    open.add('audit-trace:m1');
    const root = draw();
    // 进入主干的条目整行紫色强调：徽章是紫色的合并图标
    expect(row(entryOf(root, 'm1'), 'audit-entry-badge').dataset['tone']).toBe('merged');
    expect(row(entryOf(root, 'm1'), 'audit-entry-badge').dataset['icon']).toBe('git-merge');
    const trace = entryOf(root, 'm1').querySelector<HTMLElement>('[data-testid="audit-entry-trace"]')!;
    expect(trace.querySelector('summary')!.textContent).toBe('合并追溯');
    const card = row(trace, 'audit-trace-card');
    const head = row(card, 'audit-trace-head');
    expect(head.querySelector('h3')!.textContent).toBe('合并：三季度报价');
    expect(head.querySelector('h3 [data-user-content]')!.textContent).toBe('三季度报价');
    expect(row(head, 'audit-trace-merged').textContent).toBe('已合并');
    expect(head.querySelector('p')!.textContent).toBe('yi@example.test 把分支 报价调整 合并进主干');
    const pill = row(head, 'audit-trace-branch');
    expect(pill.textContent).toBe('报价调整');
    expect(pill.dataset['userContent']).toBe('true');
    // 九行：每行一个图标、名称与内容
    const lines = [...card.querySelectorAll('dl > div')];
    expect(lines).toHaveLength(9);
    for (const line of lines) {
      expect(line.firstElementChild!.tagName.toLowerCase()).toBe('svg');
      expect(line.querySelector('dt')).not.toBeNull();
      expect(line.querySelector('dd')).not.toBeNull();
    }
    // 底部两个链接：变更请求页与历史里的那个主干版本
    const links = [...row(card, 'audit-trace-links').querySelectorAll('a')];
    expect(links.map(item => item.textContent)).toEqual(['打开变更请求', '在历史里查看这个主干版本']);
    expect(links.map(item => item.getAttribute('href'))).toEqual(['/pull/pr-1', historyPath({ version: 'main-1' })]);
    navigate.mockClear();
    expect(press(links[0], { ctrlKey: true })).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    press(links[0]);
    expect(navigate).toHaveBeenLastCalledWith('/pull/pr-1');
    press(links[1]);
    expect(navigate).toHaveBeenLastCalledWith(historyPath({ version: 'main-1' }));
  });

  it('卡片的页头不等读取：一键合并的标题与分支名取写入时的快照，读到之前各行占位；事件里没有记下的取已读到的名称、短标识，都没有时只写「合并进了主干」并且没有链接区', () => {
    const { draw, open, entryOf, row } = traceSetup({ loaded: false, prs: [{ id: 'pr-2', title: '一键合并的分支' }] });
    open.add('audit-trace:m2');
    const trace = entryOf(draw(), 'm2').querySelector<HTMLElement>('[data-testid="audit-entry-trace"]')!;
    const head = row(trace, 'audit-trace-head');
    expect(head.querySelector('h3')!.textContent).toBe('合并：一键合并的分支');
    expect(head.querySelector('p')!.textContent).toBe('admin@example.test 把分支 一键合并的分支 合并进主干');
    expect(row(trace, 'audit-trace-version').dataset['state']).toBe('pending');
    expect([...row(trace, 'audit-trace-links').querySelectorAll('a')].map(item => item.getAttribute('href'))).toEqual([
      '/pull/pr-2',
      historyPath({ version: 'main-2' })
    ]);
    // 升级前写下的合并：没有快照，标题取命令里的，分支名取已读到的、再不然是短标识
    const legacy = (taskId: string | null): Audit => ({
      ...oneStep,
      id: 'm9',
      details: {
        type: 'merge_branch',
        ...(taskId === null ? {} : { taskId }),
        title: '一键合并的分支',
        result: { head: 'main-2', prId: 'pr-2', ...(taskId === null ? {} : { taskId }) }
      }
    });
    for (const [taskId, shown] of [
      ['task-2', 'task-2'],
      ['018f2b9e-0000-7000-8000-00000000abcd', '0000abcd']
    ] as const) {
      const named = traceSetup({ merges: [legacy(taskId)] });
      named.open.add('audit-trace:m9');
      const pill = named.row(named.entryOf(named.draw(), 'm9'), 'audit-trace-branch');
      expect(pill.textContent, taskId).toBe(shown);
    }
    const known = traceSetup({ merges: [legacy('task-2')] });
    (known.controller.snapshot as { tasks: unknown }).tasks = [{ id: 'task-2', name: '已读到的分支名' }];
    known.open.add('audit-trace:m9');
    expect(known.row(known.entryOf(known.draw(), 'm9'), 'audit-trace-branch').textContent).toBe('已读到的分支名');
    const bare: Audit = { ...merged, id: 'm8', details: { type: 'merge' } };
    const unknown = traceSetup({ merges: [bare], prs: [] });
    unknown.open.add('audit-trace:m8');
    const trace8 = unknown
      .entryOf(unknown.draw(), 'm8')
      .querySelector<HTMLElement>('[data-testid="audit-entry-trace"]')!;
    const head8 = unknown.row(trace8, 'audit-trace-head');
    expect(head8.querySelector('h3')).toBeNull();
    expect(head8.querySelector('p')!.textContent).toBe('yi@example.test 合并进了主干');
    expect(head8.querySelector('[data-testid="audit-trace-branch"]')).toBeNull();
    expect(trace8.querySelector('[data-testid="audit-trace-links"]')).toBeNull();
  });

  it('一键合并到主干：变更请求取结果里服务端新建的那条，不经批准写「没有批准」；读到之前各部分显示占位，不挡列表', () => {
    const { draw, open, entryOf, row } = traceSetup({ loaded: false, prs: [{ id: 'pr-2', title: '一键合并的分支' }] });
    open.add('audit-trace:m2');
    const root = draw();
    const trace = entryOf(root, 'm2').querySelector<HTMLElement>('[data-testid="audit-entry-trace"]')!;
    expect(row(trace, 'audit-trace-request').querySelector('a')!.getAttribute('href')).toBe('/pull/pr-2');
    expect(row(trace, 'audit-trace-approvers').textContent).toBe('没有批准');
    expect(row(trace, 'audit-trace-policy').textContent).toBe('修订 3，无需审核');
    expect(row(trace, 'audit-trace-merger').textContent).toBe('admin@example.test');
    for (const pending of [
      'audit-trace-preview',
      'audit-trace-resolutions',
      'audit-trace-dismissed',
      'audit-trace-version',
      'audit-trace-branch-versions'
    ]) {
      expect(row(trace, pending).dataset['state'], pending).toBe('pending');
      expect(row(trace, pending).textContent, pending).toBe('还没读到');
    }
    // 列表照常：三条都在
    expect(root.querySelectorAll('[data-testid="audit-entry"]')).toHaveLength(3);
  });

  it('变更请求不在已读到的团队页里时读进来一次（重绘不重复读，离线不读）；在的话不读', () => {
    const outside = traceSetup({ prs: [] });
    outside.open.add('audit-trace:m1');
    outside.draw();
    outside.draw();
    expect(outside.controller.loadPr).toHaveBeenCalledTimes(1);
    expect(outside.controller.loadPr).toHaveBeenCalledWith('pr-1');
    const inside = traceSetup();
    inside.open.add('audit-trace:m1');
    inside.draw();
    expect(inside.controller.loadPr).not.toHaveBeenCalled();
    const offline = traceSetup({ prs: [], online: false });
    offline.open.add('audit-trace:m1');
    offline.draw();
    expect(offline.controller.loadPr).not.toHaveBeenCalled();
  });

  it('批准人取合并时服务端记下的计入批准（approvedBy），不按审核记录重算：先批准后退回修改（阻塞意见又被撤销）的、授权变化而作废的与重复的都不列；不用等变更请求详情；升级前没有记下的写「没有记下」', () => {
    // 丁先批准了这份预览、又退回修改，阻塞意见被撤销；丙批准、退回、再批准——审核记录里都在，合并时的全部审核记录也都列着
    const reviews = [
      review('r-ding-ok', 'u-ding', 'approve', 'cand-1'),
      review('r-ding-back', 'u-ding', 'request_changes', 'cand-1', { reason: '再看看' }),
      review('r-dismiss', 'u-admin', 'dismiss', null, { dismissedReviewerId: 'u-ding', reason: '已与作者核对' }),
      review('r-bing-1', 'u-bing', 'approve', 'cand-1'),
      review('r-bing-back', 'u-bing', 'request_changes', 'cand-1', { reason: '漏了一处' }),
      review('r-bing-2', 'u-bing', 'approve', 'cand-1'),
      review('r-admin', 'u-admin', 'approve', 'cand-1')
    ];
    const reviewed = { ...detail, reviews } as PullRequestDetail;
    const counted: Audit = {
      ...merged,
      details: {
        ...merged.details,
        result: { ...(merged.details['result'] as object), approvals: reviews.map(item => item.id) },
        approvedBy: ['u-bing', 'u-admin']
      }
    };
    for (const loaded of [true, false]) {
      const { draw, open, entryOf, row } = traceSetup({ loaded, merges: [counted], detail: reviewed });
      open.add('audit-trace:m1');
      const approvers = row(entryOf(draw(), 'm1'), 'audit-trace-approvers');
      expect(approvers.dataset['state'], String(loaded)).toBe('loaded');
      expect(approvers.textContent, String(loaded)).toBe('bing@example.test、admin@example.test');
    }
    // 升级前写下的合并只有全部审核记录：谁的批准算数没有记下，不按审核记录重算
    const legacy: Audit = {
      ...merged,
      details: Object.fromEntries(Object.entries(merged.details).filter(([key]) => key !== 'approvedBy'))
    };
    const { draw, open, entryOf, row } = traceSetup({ merges: [legacy] });
    open.add('audit-trace:m1');
    expect(row(entryOf(draw(), 'm1'), 'audit-trace-approvers').textContent).toBe('没有记下');
    // 计入的批准人为空（无需审核时没有人批准）
    const none: Audit = { ...merged, details: { ...merged.details, approvedBy: [] } };
    const empty = traceSetup({ merges: [none] });
    empty.open.add('audit-trace:m1');
    expect(empty.row(empty.entryOf(empty.draw(), 'm1'), 'audit-trace-approvers').textContent).toBe('没有批准');
  });

  it('合并追溯里已离开的人：批准人、撤销阻塞意见的人与被撤销的审核者、合并预览的生成者写合并时记下的脱敏邮箱（单独一格的另标「已离开」），合并人、主干版本的合并人与合并人自己在分支上的版本取操作者的快照；没有记下的写「已离开的成员」加短标识，不出现裸标识', () => {
    const gone = '018f2b9e-0000-7000-8000-0000000000ff';
    // 乙（合并人）、丙（批准人）、丁（被撤销的审核者）与生成预览的管理员之后都离开了，只剩当前用户之外的戊
    const remaining = [{ id: 'u-wu', email: 'wu@example.test', permissions: rolePresets.admin }];
    const departed: Audit = {
      ...merged,
      details: {
        ...merged.details,
        snapshot: {
          ...(merged.details['snapshot'] as object),
          people: { 'u-bing': 'b***@example.test', 'u-ding': 'd***@example.test', 'u-admin': 'a***@example.test' }
        }
      }
    };
    const leftAuthor: CommitSummary = { ...branchVersions[1], authorId: gone };
    const { draw, open, entryOf, row } = traceSetup({
      members: remaining,
      merges: [departed],
      // 合并人自己在来源分支上的版本：同样取操作者写入时记下的称呼
      branchVersions: [{ ...branchVersions[0], authorId: 'u-yi' }, leftAuthor]
    });
    open.add('audit-trace:m1');
    const trace = entryOf(draw(), 'm1');
    // 当前用户（管理员）不在成员列表里时按当前身份显示，与其余页面相同
    expect(row(trace, 'audit-trace-approvers').textContent).toBe('admin@example.test、b***@example.test 已离开');
    expect(row(trace, 'audit-trace-merger').textContent).toBe('y***@example.test 已离开');
    expect(row(trace, 'audit-trace-version').textContent).toBe('合并：三季度报价 · 合并人 y***@example.test 已离开');
    expect([...row(trace, 'audit-trace-dismissed').querySelectorAll('li')].map(item => item.textContent)).toEqual([
      'admin@example.test 撤销了 d***@example.test 的阻塞意见，理由：已与作者核对'
    ]);
    expect([...row(trace, 'audit-trace-branch-versions').querySelectorAll('li')].map(item => item.textContent)).toEqual(
      ['改价格 · 作者 y***@example.test 已离开', '加显示器 · 作者 已离开的成员 000000ff']
    );
    // 没有一处只写短标识或内部标识
    expect(trace.textContent).not.toMatch(/u-yi|u-bing|u-ding/);
    expect(trace.textContent!.replaceAll('已离开的成员 000000ff', '')).not.toContain('000000ff');
  });
});

describe('接替条目逐处列出覆盖了主干的更新（ADMIN-US-259 AC#2）', () => {
  const succession = (result: Record<string, unknown>): Audit => ({
    id: 'e-succeed',
    actorId: 'u-admin',
    action: 'succeed',
    operationId: 'op-succeed',
    at: at + 5000,
    details: { id: 'task-2', taskId: 'task-1', snapshot: { actor: 'a***@example.test', branch: '报价调整' }, result }
  });
  const overridden = [
    { recordId: 'r-1', entity: 'AssetCategory', field: 'name', title: '办公', value: null },
    { recordId: 'r-2', entity: 'Asset', field: null, title: null, value: '笔记本' }
  ];
  const withSchema = (controller: AuditViewSource, schema: typeof assetSchema | undefined) =>
    Object.assign(controller, { schema: () => schema });

  it('记录用写入时的显示名、字段用标签，整条记录写明；少于总处数时写明另有几处；数据模式没读到时写字段名', () => {
    useLabels(assetLabels);
    try {
      const { controller, draw, part } = setup({
        events: [succession({ taskId: 'task-2', prId: null, overrides: 3, mismatches: 1, overridden })]
      });
      withSchema(controller, assetSchema);
      const node = part(draw(), 'audit-entry-overrides')!;
      expect(node.textContent).toContain('覆盖了主干的更新 3 处，与更新前不一致 1 处');
      expect(node.dataset).toMatchObject({ overrides: '3', mismatches: '1' });
      const items = [...node.querySelectorAll<HTMLElement>('[data-testid="audit-entry-override"]')];
      expect(items.map(item => item.textContent)).toEqual(['办公 · 名称', '资产 笔记本 · 整条记录']);
      expect(items.map(item => item.dataset['recordId'])).toEqual(['r-1', 'r-2']);
      expect(node.textContent).toContain('另有 1 处未逐一列出');
      withSchema(controller, undefined);
      expect(part(draw(), 'audit-entry-override')!.textContent).toBe('办公 · name');
    } finally {
      useLabels(undefined);
    }
  });

  it('没有覆盖时只写两个处数；只有处数的接替条目写明另有几处；步骤三之前没有处数的接替条目没有留痕', () => {
    const none = setup({ events: [succession({ taskId: 'task-2', overrides: 0, mismatches: 0, overridden: [] })] });
    withSchema(none.controller, undefined);
    const node = none.part(none.draw(), 'audit-entry-overrides')!;
    expect(node.textContent).toBe('覆盖了主干的更新 0 处，与更新前不一致 0 处');
    const counted = setup({ events: [succession({ taskId: 'task-2', overrides: 2, mismatches: 0 })] });
    withSchema(counted.controller, undefined);
    expect(counted.part(counted.draw(), 'audit-entry-overrides')!.textContent).toContain('另有 2 处未逐一列出');
    const legacy = setup({ events: [succession({ taskId: 'task-2' })] });
    expect(legacy.part(legacy.draw(), 'audit-entry-overrides')).toBeNull();
  });
});
