import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  branchStateLabels,
  divergenceCell,
  keepFocusDisabled,
  namePill,
  requestCell,
  smallAvatar,
  stateBadge,
  unpushedBadge,
  updatedCell
} from './branch-cells.js';
import type { BranchRow } from './branch-list.js';
import { dangerIconClass } from './elements.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node', 'SVGElement', 'CSS'] as const)
    vi.stubGlobal(name, window[name]);
});
afterEach(() => vi.unstubAllGlobals());

const request = (status: 'draft' | 'review' | 'closed' | 'merged'): BranchRow['request'] => ({
  id: `pr-${status}`,
  title: status,
  status
});
const row = (patch: Partial<BranchRow>): BranchRow => ({
  id: 'a',
  name: 'A',
  state: 'pushed',
  partition: 'mine',
  current: false,
  registered: true,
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
/** 宽屏里留空位、窄屏里不占位的空单元格。 */
const isPlaceholder = (node: HTMLElement) =>
  node.childElementCount === 0 && node.className === 'hidden @min-[57rem]:block';

describe('分支页的单元格（照 GitHub 的 branches 页）', () => {
  it('状态徽标：文字只有状态词，前面一个对读屏隐藏的小圆点，按状态着色，已合并是合并紫', () => {
    for (const state of Object.keys(branchStateLabels) as (keyof typeof branchStateLabels)[]) {
      const badge = stateBadge(state);
      expect(badge.dataset['testid']).toBe('branch-row-state');
      expect(badge.textContent).toBe(branchStateLabels[state]);
      expect(badge.querySelector('[aria-hidden="true"]')?.textContent).toBe('');
    }
    expect(stateBadge('merged').querySelector('span')?.className).toContain('bg-[#8957e5]');
    expect(stateBadge('in-review').querySelector('span')?.className).toContain('bg-warning');
    expect(stateBadge('pushed').querySelector('span')?.className).toContain('bg-info');
  });

  it('未推送徽标：页面上写「未推送 N」（对读屏隐藏），读屏读「未推送 N 条记录」', () => {
    const badge = unpushedBadge(3);
    expect(badge.dataset['testid']).toBe('branch-row-unpushed');
    expect(badge.querySelector('[aria-hidden="true"]')?.textContent).toBe('未推送 3');
    expect(badge.querySelector('.sr-only')?.textContent).toBe('未推送 3 条记录');
  });

  it('小号头像：首字母与配色取自头像函数，只把尺寸换成 16 或 20 像素，对读屏隐藏', () => {
    const small = smallAvatar('jia@example.test', 'sm');
    const medium = smallAvatar('jia@example.test', 'md');
    expect(small.textContent).toBe('J');
    expect(small.getAttribute('aria-hidden')).toBe('true');
    expect(small.className).toContain('size-4');
    expect(small.className).not.toContain('size-6');
    expect(medium.className).toContain('size-5');
    expect(medium.className).not.toContain('size-6');
  });

  it('名称胶囊：名称是用户内容（原样、带 data-user-content），复制按钮的可访问名称写明用途', () => {
    const pill = namePill('<b>调价</b>', 'copy:a');
    expect(pill.querySelector('[data-user-content]')?.textContent).toBe('<b>调价</b>');
    expect(pill.querySelector('b')).toBeNull();
    const copy = pill.querySelector<HTMLElement>('[data-testid="branch-row-copy"]')!;
    expect(copy.getAttribute('aria-label')).toBe('复制分支名称');
    expect(copy.dataset['focusKey']).toBe('copy:a');
  });

  it('更新一列：没有推送过时是留空位的占位；有时是头像加相对时间', () => {
    expect(isPlaceholder(updatedCell(null, 'me@example.test'))).toBe(true);
    const cell = updatedCell(new Date(Date.now() - 60_000).toISOString(), 'me@example.test');
    expect(cell.querySelector('[data-testid="branch-row-pushed-at"] time')).not.toBeNull();
    expect(cell.firstElementChild?.textContent).toBe('M');
  });

  it('落后｜领先：两个数都没读到时是占位；只有一边时另一边留等宽的空位、没有数字；0 没有细条，数字照写', () => {
    expect(isPlaceholder(divergenceCell(null, null))).toBe(true);
    const local = divergenceCell(null, 2);
    expect(local.querySelector('[data-testid="branch-row-ahead"]')).toBeNull();
    expect(local.querySelector('[data-testid="branch-row-behind"]')?.textContent).toContain('落后 2');
    const spacer = local.lastElementChild!;
    expect(spacer.getAttribute('aria-hidden')).toBe('true');
    expect(spacer.textContent).toBe('');
    const zero = divergenceCell(0, 0);
    expect(zero.querySelectorAll('span[style]')).toHaveLength(0);
    expect(zero.querySelector('[data-testid="branch-row-ahead"]')?.textContent).toContain('领先 0');
  });

  it('落后｜领先：落后的细条贴着中间的竖线向左长、领先的向右长，条长随数量；读屏只读数字里的完整说法', () => {
    const cell = divergenceCell(30, 5);
    const tracks = [...cell.querySelectorAll<HTMLElement>('span[aria-hidden="true"]')].filter(
      node => node.querySelector('span[style]') !== null
    );
    expect(
      tracks.map(track => [track.className.includes('justify-end'), track.querySelector('span')?.style.width])
    ).toEqual([
      [true, '25%'],
      [false, '100%']
    ]);
    expect(cell.querySelector('[data-testid="branch-row-behind"] .sr-only')?.textContent).toBe('落后 5 个主干版本');
    expect(cell.querySelector('[data-testid="branch-row-ahead"] .sr-only')?.textContent).toBe('领先 30 个版本');
  });

  it('变更请求一列：四种状态各有图标颜色（打开绿、已合并紫、关闭红、未送审灰）与状态词；没有变更请求时是占位', () => {
    const open = vi.fn();
    const create = vi.fn();
    const colors = Object.fromEntries(
      (['draft', 'review', 'closed', 'merged'] as const).map(status => {
        const cell = requestCell(row({ request: request(status) }), `/changes/pr-${status}`, open, create);
        const control = cell.querySelector<HTMLElement>('[data-testid="branch-row-request"]')!;
        expect(control.dataset['requestStatus']).toBe(status);
        return [status, [control.querySelector('svg')?.getAttribute('class'), control.textContent]];
      })
    );
    expect(colors['draft']?.[1]).toBe('变更请求：未送审');
    expect(colors['review']?.[0]).toContain('text-success');
    expect(colors['closed']?.[0]).toContain('text-error');
    expect(colors['merged']?.[0]).toContain('text-[#8957e5]');
    expect(isPlaceholder(requestCell(row({}), null, open, create))).toBe(true);
  });

  it('变更请求一列：点按钮打开变更请求；升级前遗留、未送审的变更请求只是一句说明', () => {
    const open = vi.fn();
    const create = vi.fn();
    const link = requestCell(row({ request: request('review') }), '/changes/pr-review', open, create);
    link.querySelector<HTMLElement>('[data-testid="branch-row-request"]')!.click();
    expect(open).toHaveBeenCalledWith('/changes/pr-review');
    const note = requestCell(row({ unsubmitted: true }), null, open, create).querySelector(
      '[data-testid="branch-row-request"]'
    )!;
    expect(note.tagName).toBe('SPAN');
    expect(note.textContent).toBe('变更请求：未送审');
    expect(note.hasAttribute('data-request-id')).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('变更请求一列里的「新建变更请求」（D-33，照 GitHub 的 New pull request）', () => {
  const entry = (patch: Partial<NonNullable<BranchRow['newRequest']>> = {}): BranchRow['newRequest'] => ({
    mode: 'submit',
    draftId: null,
    blocked: null,
    ...patch
  });
  const newButton = (cell: HTMLElement) =>
    cell.querySelector<HTMLButtonElement>('[data-testid="branch-row-new-request"]')!;

  it('没有变更请求时列里只有这个文字按钮：小号、前面是新建变更请求的图标，带模式与焦点标识，没有 data-draft-id；点了执行发起的回调', () => {
    const create = vi.fn();
    const cell = requestCell(row({ newRequest: entry() }), null, vi.fn(), create);
    expect(isPlaceholder(cell)).toBe(false);
    expect(cell.children).toHaveLength(1);
    const control = newButton(cell);
    expect(control.tagName).toBe('BUTTON');
    expect(control.type).toBe('button');
    expect(control.textContent).toBe('新建变更请求');
    expect(control.className).toContain('btn-xs');
    expect(control.querySelector('svg')).not.toBeNull();
    expect(control.dataset['mode']).toBe('submit');
    expect(control.hasAttribute('data-draft-id')).toBe(false);
    expect(control.dataset['focusKey']).toBe('new-request:a');
    expect(control.getAttribute('aria-disabled')).toBeNull();
    expect(cell.querySelector('[data-testid="branch-row-request"]')).toBeNull();
    control.click();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('无需审核时 data-mode 是 request-merge；升级前未送审的那一条带 data-draft-id（原地送审它）', () => {
    const merge = newButton(requestCell(row({ newRequest: entry({ mode: 'request-merge' }) }), null, vi.fn(), vi.fn()));
    expect(merge.dataset['mode']).toBe('request-merge');
    expect(merge.hasAttribute('data-draft-id')).toBe(false);
    const draft = newButton(requestCell(row({ newRequest: entry({ draftId: 'old' }) }), null, vi.fn(), vi.fn()));
    expect(draft.dataset['draftId']).toBe('old');
  });

  it('上一条已撤回时两样都显示：状态链接在前、按钮在后，放不下时折行；各自只执行自己的回调', () => {
    const open = vi.fn();
    const create = vi.fn();
    const cell = requestCell(
      row({ request: request('closed'), newRequest: entry() }),
      '/changes/pr-closed',
      open,
      create
    );
    expect(cell.className).toContain('flex-wrap');
    expect([...cell.children].map(node => node.getAttribute('data-testid'))).toEqual([
      'branch-row-request',
      'branch-row-new-request'
    ]);
    cell.querySelector<HTMLElement>('[data-testid="branch-row-request"]')!.click();
    expect(open).toHaveBeenCalledWith('/changes/pr-closed');
    expect(create).not.toHaveBeenCalled();
    newButton(cell).click();
    expect(create).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('升级前遗留、未送审的变更请求：说明在前、按钮在后（按钮带它的标识）', () => {
    const cell = requestCell(row({ unsubmitted: true, newRequest: entry({ draftId: 'old' }) }), null, vi.fn(), vi.fn());
    const [note, control] = [...cell.children];
    expect(note?.tagName).toBe('SPAN');
    expect(note?.textContent).toBe('变更请求：未送审');
    expect(control).toBe(newButton(cell));
    expect((control as HTMLElement).dataset['draftId']).toBe('old');
  });

  it('停用时按钮保留、可聚焦：aria-disabled 加读得出的原因与悬停提示，点了不执行；模式、标识与焦点标识照旧', () => {
    const create = vi.fn();
    const reason = '这条分支还没有推送过修改：先推送，再新建变更请求';
    const cell = requestCell(row({ newRequest: entry({ draftId: 'old', blocked: reason }) }), null, vi.fn(), create);
    const control = newButton(cell);
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.disabled).toBe(false);
    expect(control.getAttribute('aria-description')).toBe(reason);
    expect(control.title).toBe(reason);
    expect(control.className).toContain('btn-disabled');
    expect(control.className).toContain('pointer-events-auto');
    expect(control.textContent).toBe('新建变更请求');
    expect([control.dataset['mode'], control.dataset['draftId'], control.dataset['focusKey']]).toEqual([
      'submit',
      'old',
      'new-request:a'
    ]);
    control.click();
    expect(create).not.toHaveBeenCalled();
  });

  it('保留焦点的停用副本：读出原因、不带事件监听、去掉危险色', () => {
    const control = document.createElement('button');
    control.className = `btn ${dangerIconClass}`;
    const clicks = vi.fn();
    control.addEventListener('click', clicks);
    const copy = keepFocusDisabled(control, '这是当前所在的分支：先切到别的分支');
    expect(copy).not.toBe(control);
    expect(copy.getAttribute('aria-disabled')).toBe('true');
    expect(copy.getAttribute('aria-description')).toBe('这是当前所在的分支：先切到别的分支');
    expect(copy.classList.contains(dangerIconClass)).toBe(false);
    copy.click();
    expect(clicks).not.toHaveBeenCalled();
  });
});
