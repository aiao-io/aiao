import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unitsOf } from '../commit.testing.js';
import { collaborationEnglish } from '../messages.js';
import type { CommitContent, CommitSummary } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { priorHistoryDialog, type PriorHistorySource } from './branch-update-view.js';
import type { HistoryBranch } from './commit-history.js';
import { closeModals, type ModalDialog } from './elements.js';
import { press, pressDown } from './press.testing.js';
import { useTranslation } from './translate.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

/** 分支上的一个版本：把分类 c 的名称改成 `名称 〈id〉`，作者 u1。 */
const content = (id: string, parent: string, message: string): CommitContent => ({
  id,
  parentIds: [parent],
  kind: 'normal',
  authorId: 'u1',
  message,
  createdAt: '2026-11-18T00:00:00.000Z',
  changes: unitsOf(
    [
      {
        namespace: 'assets',
        entity: 'AssetCategory',
        entityId: 'c',
        operation: 'update',
        patch: { name: `名称 ${id}` },
        inversePatch: { name: '之前' }
      }
    ],
    id
  ),
  records: { c: { entity: 'AssetCategory', fields: { name: `名称 ${id}` } } }
});
const summary = ({ id, parentIds, kind, authorId, message, createdAt }: CommitContent): CommitSummary => ({
  id,
  parentIds,
  kind,
  authorId,
  message,
  createdAt
});

/** Node 自己的 Event（控制器是 Node 的 EventTarget；`Event` 在每个用例前换成 happy-dom 的）。 */
const NodeEvent = Event;
const changed = () => new NodeEvent('change');
let window: Window;
beforeEach(async () => {
  window = new Window({ url: 'https://admin.example.test/assets' });
  await installUiSdkDom(window);
  vi.stubGlobal('window', window);
  vi.stubGlobal('HTMLElement', window.HTMLElement);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('Event', window.Event);
});
afterEach(async () => {
  useTranslation(undefined);
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

/**
 * 更新过两次的分支「调价」：最早的 t0 有 1 个版本，被 t1 接替；t1 更新前有 2 个版本（a1、a2），被 t2 接替。团队页里三条都在，`commitHistory`
 * 按分支标识交出各自起点之后的版本。
 */
function setup(options: { readonly online?: boolean; readonly earlier?: boolean } = {}) {
  const commits: Record<string, CommitContent> = {
    a2: content('a2', 'a1', '调整报价'),
    a1: content('a1', 'm1', '新增分类'),
    z1: content('z1', 'm0', '最早的版本')
  };
  const histories: Record<string, CommitSummary[]> = {
    t1: [summary(commits['a2']!), summary(commits['a1']!)],
    t0: [summary(commits['z1']!)]
  };
  const source = Object.assign(new EventTarget(), {
    snapshot: {
      members: [{ id: 'u1', email: 'u1@example.test' }],
      tasks: [
        { id: 't0', name: '调价', succeededFrom: null, succeededBy: 't1' },
        { id: 't1', name: '调价', succeededFrom: 't0', succeededBy: 't2' },
        { id: 't2', name: '调价', succeededFrom: 't1', succeededBy: null }
      ]
    },
    user: { id: 'u1', email: 'u1@example.test', verified: true },
    online: options.online ?? true,
    commitHistory: vi.fn((branch: HistoryBranch) =>
      'taskId' in branch ? { commits: histories[branch.taskId] ?? [], hasEarlier: options.earlier ?? false } : undefined
    ),
    loadEarlierCommits: vi.fn(async () => undefined),
    historyBranches: vi.fn(
      (): { tasks: { id: string; name: string; succeededFrom: string | null }[]; earlier: boolean } | undefined =>
        undefined
    ),
    versionFacts: (list: readonly CommitSummary[]) =>
      new Map(list.map(commit => [commit.id, { records: 1, origin: undefined }])),
    commitContent: (id: string) => commits[id],
    loadedCommitContent: (id: string) => commits[id],
    schema: () => assetSchema
  }) as unknown as PriorHistorySource & EventTarget;
  const dialog = () => document.querySelector<ModalDialog>('[data-testid="prior-history-dialog"]');
  return { source, dialog };
}

describe('更新前的历史（ADMIN-US-256 步骤三，AC#3）', () => {
  it('按住「更早」时控制器来了变化：照常翻到更早的分支；按住时关掉对话框之后不再重绘', async () => {
    const { source, dialog } = setup();
    const { close } = priorHistoryDialog(source, 't1');
    const earlier = () => dialog()?.querySelector<HTMLElement>('[data-testid="prior-history-earlier"]');
    press(earlier, '更早', () => source.dispatchEvent(changed()));
    expect(dialog()!.dataset['taskId']).toBe('t0');
    const row = () => dialog()?.querySelector<HTMLElement>('[data-testid="history-row"]');
    pressDown(row, '版本');
    source.dispatchEvent(changed());
    const reads = vi.mocked(source.commitHistory).mock.calls.length;
    close();
    document.dispatchEvent(new window.PointerEvent('pointerup') as unknown as globalThis.Event);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(source.commitHistory).toHaveBeenCalledTimes(reads);
  });

  it('点标题栏的叉，或协作界面卸载时一并关掉：控制器再来变化不再读历史', () => {
    const { source, dialog } = setup();
    const cross = () => dialog()!.querySelector<HTMLButtonElement>('[data-testid="dialog-close"]')!.click();
    for (const shut of [cross, closeModals]) {
      priorHistoryDialog(source, 't1');
      shut();
      expect(dialog()).toBeNull();
      const reads = vi.mocked(source.commitHistory).mock.calls.length;
      source.dispatchEvent(changed());
      expect(source.commitHistory).toHaveBeenCalledTimes(reads);
    }
  });

  it('更新前的历史只读，没有恢复或编辑入口，可沿接替关系往前翻', async () => {
    const { source, dialog } = setup();
    priorHistoryDialog(source, 't1');
    const node = dialog()!;
    expect(node.dataset['taskId']).toBe('t1');
    expect(node.querySelector('h2')?.textContent).toBe('更新前的历史');
    // 原来 2 个版本的说明、作者与时间
    const rows = [...node.querySelectorAll<HTMLElement>('[data-testid="history-row"]')];
    expect(rows.map(row => row.dataset['versionId'])).toEqual(['a2', 'a1']);
    expect(rows.map(row => row.dataset['kind'])).toEqual(['branch', 'branch']);
    expect(rows[0]!.textContent).toContain('调整报价');
    expect(rows[0]!.textContent).toContain('u1');
    expect(rows[0]!.querySelector('time')).not.toBeNull();
    // 展开看改动：逐字段的改前与改后
    vi.stubGlobal('queueMicrotask', (callback: () => void) => callback());
    rows[0]!.querySelector('details')!.open = true;
    const opened = dialog()!.querySelector<HTMLDetailsElement>(
      '[data-testid="history-row"][data-version-id="a2"] details'
    )!;
    expect(opened.open).toBe(true);
    expect(opened.querySelector('[data-testid="diff-table"]')).not.toBeNull();
    // 标题逐级往下：对话框标题是二级，这个版本的改动是三级
    expect(opened.querySelector('h3')?.textContent).toBe('这个版本的改动');
    expect(dialog()!.querySelector('h4')).toBeNull();
    // 没有任何编辑入口：没有勾选框、输入控件、恢复与对比
    const body = dialog()!;
    expect(body.querySelectorAll('input, textarea, select')).toHaveLength(0);
    expect(body.querySelector('[data-testid="history-select"]')).toBeNull();
    expect(body.querySelector('[data-testid="history-restore"]')).toBeNull();
    expect(body.textContent).not.toContain('恢复');
    // 原分支自己也是接替出来的：「更早」翻到被它接替的那条
    body.querySelector<HTMLButtonElement>('[data-testid="prior-history-earlier"]')!.click();
    const earlier = dialog()!;
    expect(earlier.dataset['taskId']).toBe('t0');
    expect(
      [...earlier.querySelectorAll<HTMLElement>('[data-testid="history-row"]')].map(row => row.dataset['versionId'])
    ).toEqual(['z1']);
    // 最早的那条不是接替出来的：没有「更早」
    expect(earlier.querySelector('[data-testid="prior-history-earlier"]')).toBeNull();
    // 关闭：对话框移除，不再跟随控制器的变化
    earlier.querySelector<HTMLButtonElement>('[data-testid="prior-history-close"]')!.click();
    expect(dialog()).toBeNull();
    source.dispatchEvent(changed());
    expect(dialog()).toBeNull();
  });

  it('同一个版本的改动与完整数据各有自己的标识；控制器变化时重绘，焦点留在原来的那张表上（ADMIN-US-291 AC#23）', () => {
    const { source, dialog } = setup();
    priorHistoryDialog(source, 't1');
    vi.stubGlobal('queueMicrotask', (callback: () => void) => callback());
    dialog()!.querySelector<HTMLDetailsElement>('[data-version-id="a2"] details')!.open = true;
    dialog()!.querySelector('[data-testid="history-full-data"]')!.closest('details')!.open = true;
    const frames = () => [...dialog()!.querySelectorAll<HTMLElement>('[data-testid^="table-frame-"]')];
    expect(frames()).toHaveLength(2);
    expect(new Set(frames().map(frame => frame.dataset['testid'])).size).toBe(2);
    for (const index of [0, 1]) {
      const before = frames()[index]!;
      before.focus();
      source.dispatchEvent(changed());
      expect(frames()[index]).not.toBe(before);
      expect(document.activeElement).toBe(frames()[index]);
      // 展开着的完整数据重绘之后仍展开，不是内容在、却收着
      expect(frames()[1]!.closest('details')!.open).toBe(true);
    }
  });

  it('控制器读到之前是加载占位，读到后随 change 重绘；还有更早的版本时可以加载；离线且没读过时写明需要联网', () => {
    const { source, dialog } = setup({ earlier: true });
    const history = vi.mocked(source.commitHistory);
    history.mockReturnValueOnce(undefined);
    priorHistoryDialog(source, 't1');
    expect(dialog()!.querySelector('[data-testid="history-row"]')).toBeNull();
    expect(dialog()!.querySelector('[data-testid="prior-history-offline"]')).toBeNull();
    source.dispatchEvent(changed());
    expect(dialog()!.querySelectorAll('[data-testid="history-row"]')).toHaveLength(2);
    dialog()!.querySelector<HTMLButtonElement>('[data-testid="prior-history-more"]')!.click();
    expect(source.loadEarlierCommits).toHaveBeenCalledWith({ taskId: 't1' });
    dialog()!.querySelector<HTMLButtonElement>('[data-testid="prior-history-close"]')!.click();
    const offline = setup({ online: false });
    vi.mocked(offline.source.commitHistory).mockReturnValue(undefined);
    priorHistoryDialog(offline.source, 't1');
    expect(offline.dialog()!.querySelector('[data-testid="prior-history-offline"]')?.textContent).toBe(
      '需要联网才能读取更新前的历史'
    );
  });

  it('原分支不在团队页里（团队页只带最近的分支）：按标识补读分支清单，读到之前是加载占位，读到后写分支名并列出版本；补读也没有时写明找不到，不一直转圈', () => {
    const { source, dialog } = setup();
    const snapshot = source.snapshot as unknown as { tasks: { id: string }[] };
    snapshot.tasks = snapshot.tasks.filter(task => task.id === 't2');
    const branches = vi.mocked(source.historyBranches);
    const history = vi.mocked(source.commitHistory);
    const listed = { tasks: [{ id: 't1', name: '调价', succeededFrom: 't0' }], earlier: false };
    let loaded = false;
    branches.mockImplementation(() => (loaded ? (listed as never) : undefined));
    history.mockImplementation(branch =>
      loaded && 'taskId' in branch && branch.taskId === 't1' ?
        { commits: [summary(content('a2', 'a1', '调整报价'))], hasEarlier: false }
      : undefined
    );
    priorHistoryDialog(source, 't1');
    expect(branches).toHaveBeenCalledWith('t1');
    expect(dialog()!.querySelector('[data-testid="history-row"]')).toBeNull();
    expect(dialog()!.querySelector('[data-testid="prior-history-missing"]')).toBeNull();
    loaded = true;
    source.dispatchEvent(changed());
    expect(dialog()!.textContent).toContain('分支「调价」更新之前的版本');
    expect(dialog()!.querySelectorAll('[data-testid="history-row"]')).toHaveLength(1);
    expect(dialog()!.querySelector('[data-testid="prior-history-earlier"]')).not.toBeNull();
    dialog()!.querySelector<HTMLButtonElement>('[data-testid="prior-history-close"]')!.click();
    // 补读的清单里也没有（分支不存在或读不到）：写明找不到
    priorHistoryDialog(source, 'gone');
    expect(dialog()!.querySelector('[data-testid="prior-history-missing"]')?.textContent).toBe(
      '找不到这条分支，读不出它更新之前的历史'
    );
  });

  it('英文界面经词条表翻译：除用户数据外没有中文', () => {
    useTranslation((key, values) =>
      collaborationEnglish[key.replace('collaboration.', '')]!.replace(
        /\{(v\d+)\}/g,
        (_m, name: string) => values?.[name] as string
      )
    );
    const { source, dialog } = setup();
    priorHistoryDialog(source, 't1');
    const clone = dialog()!.cloneNode(true) as HTMLElement;
    for (const node of clone.querySelectorAll('[data-user-content], code, time')) node.remove();
    expect(clone.textContent).not.toMatch(/\p{Script=Han}/u);
  });
});
