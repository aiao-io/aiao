import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollaborationError, type CommitSummary } from '../model.js';
import { assetLabels, assetSchema } from '../schema.testing.js';
import { branchChangesPanel, type BranchChangesSource } from './branch-changes.js';
import { useLabels } from './labels.js';

beforeEach(() => {
  const window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node', 'SVGElement', 'CSS'] as const)
    vi.stubGlobal(name, window[name]);
  useLabels(assetLabels);
});
afterEach(() => {
  useLabels(undefined);
  vi.unstubAllGlobals();
});

const version = (id: string, message: string, authorId: string): CommitSummary => ({
  id,
  parentIds: ['m1'],
  kind: 'normal',
  authorId,
  message,
  createdAt: '2026-12-01T10:00:00.000Z'
});

/** 甲的分支 P：两个版本，改了分类「办公」的名称、新增「仓储」、删除「旧的」。 */
function source(patch: Partial<BranchChangesSource> = {}): BranchChangesSource {
  return {
    id: 'p',
    name: '甲的调价',
    owner: 'jia@example.test',
    members: [{ id: 'jia', email: 'jia@example.test' }],
    user: { id: 'viewer', email: 'viewer@example.test' },
    schema: () => assetSchema,
    loadChanges: vi.fn(async () => ({
      before: {
        office: { entity: 'AssetCategory', fields: { name: '办公' } },
        old: { entity: 'AssetCategory', fields: { name: '旧的' } }
      },
      after: {
        office: { entity: 'AssetCategory', fields: { name: '办公用品' } },
        store: { entity: 'AssetCategory', fields: { name: '仓储' } }
      },
      changed: 3
    })),
    loadVersions: vi.fn(async (before: string | null) =>
      before === null ?
        { commits: [version('v2', '新增仓储', 'jia')], nextBefore: 'v2' }
      : { commits: [version('v1', '改名并删除', 'jia')], nextBefore: null }
    ),
    ...patch
  };
}
const panel = () => document.querySelector<HTMLElement>('[data-testid="branch-changes-panel"]')!;
const part = (testid: string) => panel().querySelector<HTMLElement>(`[data-testid="${testid}"]`)!;

describe('团队分支的查看改动面板（ADMIN-US-254 AC#1）', () => {
  it('净改动按记录与字段列出改前与改后，版本列出说明、作者与时间并可加载更早的；只有关闭一个动作', async () => {
    const given = source();
    branchChangesPanel(given);
    expect(panel().dataset['branchId']).toBe('p');
    expect(panel().textContent).toContain('分支「甲的调价」，所有者 jia@example.test');
    await vi.waitFor(() => expect(part('branch-changes-diff').dataset['state']).toBe('loaded'));
    const diff = part('branch-changes-diff');
    expect(diff.querySelectorAll('[data-testid="diff-record"]')).toHaveLength(3);
    for (const text of ['办公', '办公用品', '仓储', '旧的']) expect(diff.textContent).toContain(text);
    await vi.waitFor(() => expect(panel().querySelectorAll('[data-testid="branch-changes-version"]')).toHaveLength(1));
    const first = part('branch-changes-version');
    expect(first.dataset['versionId']).toBe('v2');
    expect(first.textContent).toContain('新增仓储');
    expect(first.textContent).toContain('作者');
    expect(first.textContent).toContain('jia@example.test');
    expect(first.querySelector('time')).not.toBeNull();
    part('branch-changes-more').click();
    await vi.waitFor(() => expect(panel().querySelectorAll('[data-testid="branch-changes-version"]')).toHaveLength(2));
    expect(given.loadVersions).toHaveBeenLastCalledWith('v2');
    expect(panel().querySelector('[data-testid="branch-changes-more"]')).toBeNull();
    // 只读：除展开差异表的控件外，动作只有关闭
    expect([...panel().querySelectorAll<HTMLElement>('[data-action]')].map(node => node.dataset['action'])).toEqual([
      'close'
    ]);
    expect(panel().textContent).not.toMatch(/切换|推送|移交|编辑/);
    panel().querySelector<HTMLElement>('[data-action="close"]')!.click();
    expect(document.querySelector('[data-testid="branch-changes-panel"]')).toBeNull();
  });

  it('读取失败（离线）时写明原因，不显示部分结果；分支还没有版本时写明', async () => {
    const offline = new CollaborationError('offline', '当前离线：联网后再试，离线时不会发出请求');
    branchChangesPanel(
      source({
        loadChanges: vi.fn(async () => Promise.reject(offline)),
        loadVersions: vi.fn(async () => ({ commits: [], nextBefore: null }))
      })
    );
    await vi.waitFor(() => expect(part('branch-changes-diff').dataset['state']).toBe('error'));
    expect(part('branch-changes-diff').textContent).toContain('当前离线');
    await vi.waitFor(() => expect(part('branch-changes-versions').textContent).toContain('这条分支还没有版本'));
  });
});
