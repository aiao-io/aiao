/**
 * 分支页在真实浏览器里的版式：列宽与断点由浏览器决定，happy-dom 里测不出来。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import './app-styles.testing.css';
import type { BranchRow } from './branch-list.js';
import type { BranchesSource } from './branch-management.js';
import { mountBranches } from './branches-view.js';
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

/** 各列都有内容的几行：当前所在的、已推送的、名称很长的。 */
const rows = (): BranchRow[] => [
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

/** 照应用的布局挂上分支页：左边留出导航的宽度，窄到移动端时导航收起。 */
function open() {
  const host = document.createElement('div');
  document.body.style.margin = '0';
  document.body.append(host);
  const resized = new Set<() => void>();
  const mobile = {
    get value() {
      return window.innerWidth <= mobileWidth;
    },
    subscribe: (listener: () => void) => {
      resized.add(listener);
      return () => resized.delete(listener);
    }
  };
  const mine = rows();
  const source = {
    rows: () => ({ mine, team: [], archived: [], teamArchived: [] }),
    subscribe: () => () => undefined,
    refreshOverview: async () => undefined,
    trunk: () => ({ current: false }),
    newBranch: () => null,
    requestPath: () => null,
    teamReadAt: () => null,
    online: () => true,
    personName: (id: string) => `${id}@example.test`
  } as unknown as BranchesSource;
  disposers.push(mountBranches(host, { source, navigate: () => undefined, mobile }));
  return {
    host,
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

describe('分支名始终看得见', () => {
  it('窗口从 1920 收到 360：短名称不截断，长名称至少露出 80 像素，分区标题不折行、不与旁边的列重叠，内容不横向溢出', async () => {
    const { host, resize } = open();
    const broken: string[] = [];
    for (let width = 1920; width >= 360; width -= 40) {
      await resize(width);
      for (const id of ['current', 'pushed']) {
        const name = nameOf(host, id);
        if (name.clientWidth < name.scrollWidth) broken.push(`${width}：「${name.textContent}」被截断`);
      }
      if (nameOf(host, 'long').clientWidth < 80)
        broken.push(`${width}：长名称只剩 ${nameOf(host, 'long').clientWidth}`);
      const title = q(host, '#branches-mine-title');
      if (title.getClientRects().length !== 1 || title.offsetHeight > 24) broken.push(`${width}：分区标题折行`);
      const heading = title.parentElement!;
      const next = heading.nextElementSibling as HTMLElement;
      if (next.offsetWidth && heading.scrollWidth > heading.clientWidth) broken.push(`${width}：分区标题压到旁边的列`);
      const panel = q(host, '[role="tabpanel"]');
      if (panel.scrollWidth > panel.clientWidth) broken.push(`${width}：内容横向溢出`);
    }
    expect(broken).toEqual([]);
  });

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
