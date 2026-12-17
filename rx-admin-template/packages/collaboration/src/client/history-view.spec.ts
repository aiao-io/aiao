import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unitsOf } from '../commit.testing.js';
import type { ChangeSet, CommitContent, CommitSummary, Records } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import type { Disclosures } from './disclosure.js';
import { FormDrafts } from './form-drafts.js';
import { historyPath, versionRow, type HistoryRowSource, type VersionRowOptions } from './history-view.js';
import { icon } from './icons.js';
import type { VersionFact } from './version-facts.js';

const records = (name: string): Records => ({ c: { entity: 'AssetCategory', fields: { name } } });
const rename = (id: string): ChangeSet => ({
  namespace: 'assets',
  entity: 'AssetCategory',
  entityId: 'c',
  operation: 'update',
  patch: { name: `Name ${id}` },
  inversePatch: { name: 'Before' }
});
/** 共享分支上升级前形状的合并提交：第一父是上一个共享头，第二父是被合并的任务头，带合并预览。 */
const commit = (id: string, parent: string): CommitContent => ({
  id,
  parentIds: [parent, `task-${id}`],
  kind: 'merge',
  authorId: 'u1',
  message: `Merge 标题 ${id}`,
  createdAt: '2026-11-18T00:00:00.000Z',
  candidateId: `k-${id}`,
  changes: unitsOf([rename(id)], id),
  records: records(`Name ${id}`)
});
const metadata = (content: CommitContent): CommitSummary => {
  const { id, parentIds, kind, authorId, message, createdAt, candidateId } = content;
  return { id, parentIds, kind, authorId, message, createdAt, candidateId };
};

let window: Window;
beforeEach(() => {
  window = new Window({ url: 'https://admin.example.test/changes' });
  vi.stubGlobal('window', window);
  vi.stubGlobal('HTMLElement', window.HTMLElement);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('Event', window.Event);
  vi.stubGlobal('sessionStorage', window.sessionStorage);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** 一组版本行（变更请求页的版本历史、更新前的历史等处的用法）：控制器替身给出已读到的内容。 */
function setup() {
  const requested: string[] = [];
  const contents: Record<string, CommitContent> = {};
  const local = { online: true };
  const controller: HistoryRowSource = {
    user: { id: 'u1', email: 'u1@example.test' },
    snapshot: { members: [{ id: 'u1', email: 'u1@example.test' }] },
    get online() {
      return local.online;
    },
    commitContent: (id: string) => {
      requested.push(id);
      return contents[id];
    },
    loadedCommitContent: (id: string) => contents[id],
    schema: () => assetSchema
  } as unknown as HistoryRowSource;
  const open = new Set<string>();
  const reveal = vi.fn();
  const draw = (
    commits: readonly CommitSummary[],
    options: Partial<VersionRowOptions> = {},
    disclosures: Disclosures = { isOpen: key => open.has(key), reveal }
  ) => {
    const list = document.createElement('ul');
    for (const item of commits)
      list.append(versionRow(controller, disclosures, item, { kind: 'merge', pulled: true, key: 'rows', ...options }));
    return list;
  };
  const details = (root: Element, id: string) =>
    [...root.querySelectorAll('details')].find(node => node.dataset['disclosureKey'] === `rows:${id}`)!;
  return { controller, contents, requested, open, reveal, draw, details, local };
}

describe('版本行（ADMIN-US-258）', () => {
  it('折叠时只显示摘要：主干版本写「合并：〈标题〉」与合并人，不显示服务端的英文前缀；不请求、不渲染任何内容', () => {
    const { draw, details, requested, reveal } = setup();
    const root = draw([metadata(commit('b', 'a')), metadata(commit('a', 'root'))]);
    for (const id of ['a', 'b']) {
      const item = details(root, id);
      expect(item.dataset['commitId']).toBe(id);
      const summary = item.querySelector('summary')?.textContent ?? '';
      expect(summary).toContain(`合并：标题 ${id}`);
      expect(summary).not.toContain('Merge');
      expect(summary).toContain('合并人：u1@example.test');
      expect(item.querySelector('summary [data-user-content]')?.textContent).toBe(`标题 ${id}`);
      expect(item.querySelector('summary code')?.textContent).toBe(id);
      expect(item.querySelector('table')).toBeNull();
    }
    expect(requested).toEqual([]);
    expect(reveal).not.toHaveBeenCalled();
  });

  it('首次展开时通知重绘；展开的行先显示占位，读到后渲染这个版本的改动，再展开才列完整数据', () => {
    const value = setup();
    const item = value.details(value.draw([metadata(commit('a', 'root'))]), 'a');
    item.open = true;
    item.dispatchEvent(new Event('toggle'));
    expect(value.reveal).toHaveBeenCalledTimes(1);
    value.open.add('rows:a');
    expect(
      value.details(value.draw([metadata(commit('a', 'root'))]), 'a').querySelector('[data-loading]')
    ).not.toBeNull();
    value.contents['a'] = commit('a', 'root');
    const loaded = value.details(value.draw([metadata(commit('a', 'root'))]), 'a');
    const rows = [...loaded.querySelectorAll('table')[0].querySelectorAll('tr')].map(tr =>
      [...tr.querySelectorAll('th, td')].map(cell => cell.textContent)
    );
    expect(rows).toEqual([['字段', '改前', '改后'], ['修改Name a技术详情'], ['分类名', 'Before', 'Name a']]);
    expect(loaded.querySelector('[data-testid="history-full-data"]')?.textContent).toBe('查看这个版本的完整数据');
    value.open.add('rows:a:full');
    const full = value.details(value.draw([metadata(commit('a', 'root'))]), 'a');
    expect(full.querySelectorAll('table')).toHaveLength(2);
    expect(full.querySelector('details details input, details details textarea')).toBeNull();
  });

  it('离线且没读过：展开后写明需要联网才能读取这个版本的改动', () => {
    const value = setup();
    value.local.online = false;
    value.open.add('rows:a');
    const item = value.details(value.draw([metadata(commit('a', 'root'))]), 'a');
    expect(item.querySelector('[data-testid="history-needs-online"]')?.textContent).toBe(
      '需要联网才能读取这个版本的改动'
    );
  });

  it('压缩合并版本（单父 normal、带合并预览）写「合并：〈标题〉」、标合并人、用合并图标；不带合并预览的 normal 写说明原文与作者（ADMIN-US-275）', () => {
    const { draw, details } = setup();
    const squash: CommitSummary = { ...metadata(commit('c', 'b')), parentIds: ['b'], kind: 'normal' };
    const plain: CommitSummary = {
      id: 'x',
      parentIds: ['b'],
      kind: 'normal',
      authorId: 'u1',
      message: '分支上的修改',
      createdAt: '2026-11-18T00:00:00.000Z'
    };
    const root = draw([squash, plain]);
    const kindIcon = (id: string) => details(root, id).querySelectorAll('summary svg')[1].innerHTML;
    expect(details(root, 'c').querySelector('summary')?.textContent).toContain('合并：标题 c');
    expect(kindIcon('c')).toBe(icon('git-merge').innerHTML);
    const summary = details(root, 'x').querySelector('summary')?.textContent ?? '';
    expect(summary).toContain('分支上的修改');
    expect(summary).toContain('作者：u1@example.test');
    expect(kindIcon('x')).toBe(icon('git-commit-horizontal').innerHTML);
  });

  it('行上写明来自哪条分支、改了几条记录与尚未拉取；行首与展开后的动作由所在页面给出', () => {
    const { draw } = setup();
    const fact: VersionFact = {
      records: 2,
      origin: { candidateId: 'k-v3', prId: 'pr-3', title: '调价', taskId: 'x', branch: '乙的调价' }
    };
    const lead = document.createElement('input');
    const row = draw([metadata(commit('v3', 'v2'))], { pulled: false, fact, lead }).firstElementChild as HTMLElement;
    expect([row.dataset['testid'], row.dataset['versionId'], row.dataset['pulled'], row.dataset['kind']]).toEqual([
      'history-row',
      'v3',
      'false',
      'merge'
    ]);
    expect(row.firstElementChild).toBe(lead);
    expect(row.querySelector('[data-testid="history-origin"]')?.textContent).toBe('来自分支「乙的调价」');
    expect(row.querySelector('[data-testid="history-records"]')?.textContent).toBe('改了 2 条记录');
    expect(row.querySelector('[data-testid="history-not-pulled"]')?.textContent).toBe('尚未拉取到此设备');
  });
});

describe('与重绘循环的配合', () => {
  it('展开折叠的行只重绘一次，保持展开与焦点；重绘自己引起的 toggle 不再触发重绘', () => {
    const value = setup();
    const host = document.createElement('div');
    document.body.append(host);
    const drafts = new FormDrafts(host);
    let renders = 0;
    const render = (): void => {
      renders++;
      drafts.rememberDisclosures();
      const focused = drafts.focusedDisclosure();
      host.replaceChildren(
        value.draw([metadata(commit('a', 'root'))], {}, { isOpen: key => drafts.isOpen(key), reveal: render })
      );
      drafts.restore('context');
      if (focused) drafts.focusDisclosure(focused);
    };
    render();
    const first = value.details(host, 'a');
    const summary = first.querySelector('summary')!;
    summary.tabIndex = 0;
    summary.focus();
    first.open = true;
    first.dispatchEvent(new Event('toggle'));
    expect(renders).toBe(2);
    const second = value.details(host, 'a');
    expect(second).not.toBe(first);
    expect(second.open).toBe(true);
    expect(document.activeElement).toBe(second.querySelector('summary'));
    second.dispatchEvent(new Event('toggle'));
    expect(renders).toBe(2);
    host.remove();
  });
});

describe('历史的地址（2026-12-08 起并进「我的修改」页的历史页签；2026-12-11 起页签用路径）', () => {
  it('是「我的修改」页的历史页签 /my-changes/history，要定位的版本写在 version 里；位置参数不再生效', () => {
    expect(historyPath()).toBe('/my-changes/history');
    expect(historyPath({ version: 'v1' })).toBe('/my-changes/history?version=v1');
    expect(historyPath({ branch: 'x', version: 'v1' })).toBe('/my-changes/history?version=v1');
  });
});
