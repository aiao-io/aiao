/**
 * 分支页在真实浏览器里的版式与点击：列宽、断点与「按下的元素被换掉就不派发点击」都由浏览器决定，happy-dom 里测不出来。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { collaborationEnglish } from '../messages.js';
import './app-styles.testing.css';
import type { BranchRow } from './branch-list.js';
import type { BranchesSource } from './branch-management.js';
import { mountBranches } from './branches-view.js';
import { centerOf, holdMouse } from './real-mouse.testing.js';
import type { Translate } from './translate.js';
import './ui-sdk-elements.js';

/** 应用左侧导航的宽度：分支页只占窗口里它右边的部分。 */
const sidebarWidth = 240;
/** 外壳的移动端判定：不大于 768 像素时没有左侧导航，页签横排。 */
const mobileWidth = 768;

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

const branch = (patch: Partial<BranchRow> & Pick<BranchRow, 'id' | 'name'>): BranchRow => ({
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

const actions = (...names: BranchRow['actions'][number]['action'][]) =>
  names.map(action => ({ action, blocked: null }));

/** 我的分支，各列都有内容的几行：当前所在的、已推送的、名称很长的。 */
const mineRows = (): BranchRow[] => [
  branch({
    id: 'current',
    name: '秋季调价',
    current: true,
    unpushed: 3,
    behind: 0,
    actions: actions('rename', 'archive', 'delete')
  }),
  branch({
    id: 'pushed',
    name: '库存盘点',
    state: 'pushed',
    registered: true,
    ahead: 2,
    behind: 1,
    pushedAt: '2026-12-31T08:00:00.000Z',
    newRequest: { mode: 'submit', blocked: null, draftId: null },
    actions: actions('switch', 'rename', 'archive', 'delete', 'changes', 'transfer')
  }),
  branch({ id: 'long', name: '二〇二六年第四季度华东仓库盘点差异调整与补录', actions: actions('switch', 'rename') })
];

/** 同事的分支：名称一列里另有所有者的邮箱，一长一短；邮箱长的那条待我接收。 */
const teamRows = (): BranchRow[] => [
  branch({
    id: 'team',
    name: '门店调拨',
    state: 'pushed',
    partition: 'team',
    registered: true,
    ownerId: 'zhang.wei',
    ahead: 120,
    behind: 120,
    pushedAt: '2026-12-31T08:00:00.000Z',
    actions: actions('changes')
  }),
  branch({
    id: 'incoming',
    name: '退货核对',
    state: 'in-review',
    partition: 'team',
    registered: true,
    ownerId: 'christopher.montgomery',
    transferPending: 'incoming',
    transferTo: 'me',
    ahead: 1,
    behind: 0,
    pushedAt: '2026-12-31T08:00:00.000Z',
    request: { id: 'pr-1', status: 'review' } as BranchRow['request'],
    actions: actions('changes', 'transfer-accept', 'transfer-decline')
  })
];

/** 移交过的分支：名称一列里另有写着邮箱的两句标注。 */
const archivedRows = (): BranchRow[] => [
  branch({
    id: 'handed',
    name: '年终盘点',
    state: 'archived',
    partition: 'archived',
    registered: true,
    transferredFrom: 'christopher.montgomery',
    transferPending: 'outgoing',
    transferTo: 'christopher.montgomery',
    actions: actions('restore', 'delete')
  })
];

const english: Translate = (key, values) =>
  collaborationEnglish[key.replace('collaboration.', '')]!.replace(/\{(v\d+)\}/g, (_match, name: string) =>
    String(values?.[name])
  );

/** 照应用的布局挂上分支页：左边留出导航的宽度，窄到移动端时导航收起。`refresh()` 是一次数据刷新。 */
function open(translate?: Translate) {
  const host = document.createElement('div');
  document.body.style.margin = '0';
  document.body.append(host);
  const resized = new Set<() => void>();
  const changed = new Set<() => void>();
  const mobile = {
    get value() {
      return window.innerWidth <= mobileWidth;
    },
    subscribe: (listener: () => void) => {
      resized.add(listener);
      return () => resized.delete(listener);
    }
  };
  const rows = { mine: mineRows(), team: teamRows(), archived: archivedRows(), teamArchived: [] };
  const source = {
    rows: () => rows,
    subscribe: (listener: () => void) => {
      changed.add(listener);
      return () => changed.delete(listener);
    },
    refreshOverview: async () => undefined,
    trunk: () => ({ current: false }),
    newBranch: () => null,
    requestPath: (row: BranchRow) => (row.request ? '/pull/1' : null),
    teamReadAt: () => null,
    online: () => true,
    personName: (id: string) => `${id}@company.com`
  } as unknown as BranchesSource;
  disposers.push(mountBranches(host, { source, navigate: () => undefined, mobile, ...(translate && { translate }) }));
  return {
    host,
    refresh: () => changed.forEach(listener => listener()),
    resize: async (width: number) => {
      await page.viewport(width, 900);
      host.style.marginInlineStart = mobile.value ? '0' : `${sidebarWidth}px`;
      resized.forEach(listener => listener());
    }
  };
}

const q = (host: HTMLElement, selector: string) => {
  const node = host.querySelector<HTMLElement>(selector);
  if (!node) throw new Error(`没有 ${selector}`);
  return node;
};
const nameOf = (host: HTMLElement, id: string) => q(host, `[data-branch-id="${id}"] [data-user-content]`);
/** 「我的分支」的表头里看得见的列标题。 */
const columnTitles = (host: HTMLElement) =>
  [...q(host, '[data-testid="branches-mine"] > header').querySelectorAll<HTMLElement>(':scope > [aria-hidden="true"]')]
    .filter(node => node.offsetWidth > 0)
    .map(node => node.textContent);

/** 此刻版式上的毛病，一处一句；没有时是空数组。 */
function faults(host: HTMLElement): string[] {
  const found: string[] = [];
  for (const section of host.querySelectorAll<HTMLElement>('[role="tabpanel"] > section')) {
    const { testid } = section.dataset;
    // 分区自己裁掉伸出去的部分，外面量不出来，要逐个分区量
    if (section.scrollWidth > section.clientWidth) found.push(`${testid} 里的内容被裁掉`);
    const title = q(section, 'h2');
    if (title.offsetHeight > 24) found.push(`${testid} 的标题折行`);
    for (const cell of section.querySelectorAll<HTMLElement>('header > *, [data-testid="branch-row"] > *')) {
      const over = cell.scrollWidth - cell.clientWidth;
      // 行里的名称一列一点也不许伸出去；别处（英文的 Behind 100+ 比它的一格宽 2 像素）只要不越过列间距
      const strict = cell.matches('[data-testid="branch-row"] > :first-child');
      const room = strict ? 0 : parseFloat(getComputedStyle(cell.parentElement!).columnGap);
      if (over > room) found.push(`${testid} 的「${cell.textContent}」伸到旁边 ${over} 像素`);
    }
  }
  for (const id of ['current', 'pushed', 'team', 'incoming', 'handed']) {
    const name = nameOf(host, id);
    if (name.clientWidth < name.scrollWidth) found.push(`「${name.textContent}」被截断`);
  }
  const long = nameOf(host, 'long');
  if (long.clientWidth < 80) found.push(`长名称只剩 ${long.clientWidth} 像素`);
  return found;
}

describe('分支名始终看得见', () => {
  it.each([
    ['中文', undefined],
    ['英文', english]
  ])(
    '%s界面，窗口从 1920 收到 360，含刚放得下表格的那一档：短名称不截断，长名称至少露出 80 像素，标题不折行，哪一列都不伸到旁边，内容不被裁掉',
    async (_language, translate) => {
      const { host, resize } = open(translate);
      const broken: string[] = [];
      const check = async (width: number) => {
        await resize(width);
        broken.push(...faults(host).map(fault => `${width}：${fault}`));
      };
      for (let width = 1920; width >= 360; width -= 40) await check(width);
      // 表格最紧的是刚放得下的那一档：从放得下的宽度逐像素收，到列标题收起为止
      let tightest = 1440;
      await resize(tightest);
      while (columnTitles(host).length) await resize(--tightest);
      await check(tightest);
      await check(tightest + 1);
      expect(columnTitles(host)).not.toEqual([]);
      expect(broken).toEqual([]);
    }
  );

  it('放得下时是一张表，放不下时收起列标题、每行折成卡片', async () => {
    const { host, resize } = open();
    await resize(1440);
    expect(columnTitles(host)).toEqual(['更新', '落后 | 领先', '变更请求']);
    await resize(1280);
    expect(columnTitles(host)).toEqual([]);
    const name = nameOf(host, 'pushed').getBoundingClientRect();
    const change = q(host, '[data-testid="branch-row-new-request"]').getBoundingClientRect();
    expect(change.top).toBeGreaterThan(name.bottom);
  });
});

describe('真实鼠标：按下与松开之间来了刷新', () => {
  const rename = (host: HTMLElement) => q(host, '[data-branch-id="current"] [data-testid="branch-row-rename"]');

  it('按住「改名…」、刷新、松开：对话框打开，松开之后补画', async () => {
    const { host, refresh, resize } = open();
    await resize(1440);
    const pressed = rename(host);
    const mouse = await holdMouse(pressed);
    refresh();
    await mouse.release();
    await vi.waitFor(() => expect(document.querySelector('[data-testid="branch-row-dialog"]')).not.toBeNull());
    await vi.waitFor(() => expect(rename(host)).not.toBe(pressed));
  });

  it('按住之后拖到窗口外、在外面松开：没有点击，推迟的刷新照样补上', async () => {
    const { host, refresh, resize } = open();
    await resize(1440);
    const pressed = rename(host);
    const [x, y] = centerOf(pressed);
    const mouse = await holdMouse(pressed);
    await mouse.moveTo(x - 100, y);
    refresh();
    expect(rename(host)).toBe(pressed);
    await mouse.moveTo(-50, -50);
    await mouse.release(-50, -50);
    await vi.waitFor(() => expect(rename(host)).not.toBe(pressed));
    expect(document.querySelector('[data-testid="branch-row-dialog"]')).toBeNull();
  });
});
