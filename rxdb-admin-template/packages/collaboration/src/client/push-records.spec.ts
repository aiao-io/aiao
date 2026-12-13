import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import { assetLabels, assetSchema } from '../schema.testing.js';
import { useLabels } from './labels.js';
import { foldPending, type PendingUnit } from './pending-rows.js';
import { pushRecordsPageSize, pushSummary, recordGroups } from './push-records.js';
import { useTranslation } from './translate.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(() => vi.unstubAllGlobals());

const unit = (
  entity: string,
  entityId: string,
  operation: PendingUnit['operation'],
  patch: object | null,
  inverse: object | null
): PendingUnit => ({
  namespace: 'public',
  entity,
  entityId,
  operation,
  patch: patch as Record<string, unknown> | null,
  inversePatch: inverse as Record<string, unknown> | null
});
const rows = foldPending([
  unit('Asset', 'a1', 'insert', { name: '笔记本' }, null),
  unit('Asset', 'a2', 'update', { purchasePrice: 2 }, { purchasePrice: 1 }),
  unit('AssetCategory', 'c1', 'delete', null, { name: '旧分类' })
]);

/** 把一份清单渲染进文档，返回所有行。 */
function render(source: typeof rows, schema?: Parameters<typeof recordGroups>[1]) {
  const host = document.createElement('div');
  host.append(...recordGroups(source, schema));
  document.body.append(host);
  return {
    host,
    items: () => [...host.querySelectorAll<HTMLElement>('[data-testid="push-record-row"]')]
  };
}

describe('待推送清单的共用部件（ADMIN-US-229、ADMIN-US-262）', () => {
  it('按实体分组列出每条记录，写明操作；展开是字段的改前 → 改后', () => {
    const { items } = render(rows);
    expect(items().map(item => [item.dataset['entity'], item.dataset['recordId'], item.dataset['operation']])).toEqual([
      ['Asset', 'a1', 'insert'],
      ['Asset', 'a2', 'update'],
      ['AssetCategory', 'c1', 'delete']
    ]);
    expect(items()[1].textContent).toContain('purchasePrice：1 → 2');
  });

  it('自动摘要：按实体汇总新增、修改、删除的条数', () => {
    expect(pushSummary(rows)).toBe('Asset：新增 1、修改 1；AssetCategory：删除 1');
    expect(pushSummary([])).toBe('');
  });

  it('单组超过 100 行先渲染 100 行，「显示更多」再追加', () => {
    const many = foldPending(
      Array.from({ length: pushRecordsPageSize + 5 }, (_, index) =>
        unit('Asset', `a${String(index).padStart(3, '0')}`, 'insert', { name: `n${index}` }, null)
      )
    );
    const { host, items } = render(many);
    expect(items()).toHaveLength(pushRecordsPageSize);
    [...host.querySelectorAll('button')].find(node => node.textContent === '显示更多')!.click();
    expect(items()).toHaveLength(pushRecordsPageSize + 5);
    expect([...host.querySelectorAll('button')].some(node => node.textContent === '显示更多')).toBe(false);
  });

  it('字段差异不列系统字段（更新时间等）；只有系统字段变了的记录写明没有字段差异', () => {
    const touched = foldPending([
      unit(
        'AssetCategory',
        'c2',
        'update',
        { name: '新', updatedAt: '2026-12-02' },
        { name: '旧', updatedAt: '2026-12-01' }
      ),
      unit('AssetCategory', 'c3', 'update', { updatedAt: '2026-12-02' }, { updatedAt: '2026-12-01' })
    ]);
    const [named, onlySystem] = render(touched, assetSchema).items();
    expect(named.textContent).toContain('：旧 → 新');
    expect(named.textContent).not.toContain('更新时间');
    expect(onlySystem.textContent).toContain('没有字段差异');
  });

  it('改前与改后都是空值的字段不列（2026-12-11，与「我的修改」同一口径）：新增只列有数据的字段，一个字段也没填的记录写明没有字段差异', () => {
    const blank = foldPending([
      unit('AssetCategory', 'c4', 'insert', { name: '有名字', description: null, updatedAt: '2026-12-02' }, null),
      unit('AssetCategory', 'c5', 'insert', { name: null, description: '', updatedAt: '2026-12-02' }, null),
      unit('AssetCategory', 'c6', 'update', { description: '' }, { description: null })
    ]);
    const [named, empty, same] = render(blank, assetSchema).items();
    expect(named.textContent).toContain('分类名：— → 有名字');
    expect(named.textContent).not.toContain('description');
    expect(named.textContent).not.toContain('— → —');
    expect(empty.textContent).toContain('没有字段差异');
    expect(empty.textContent).not.toContain('— → —');
    expect(same.textContent).toContain('没有字段差异');
  });

  it('英文界面：组标题、字段的改前 → 改后与自动摘要里的实体名和字段标签同样经词条表翻译，没有未翻译的文字（ADMIN-US-262 AC#9）', () => {
    useLabels(assetLabels);
    useTranslation((key, values) =>
      (collaborationEnglish[key.replace('collaboration.', '')] ?? key).replace(
        /\{(v\d+)\}/g,
        (_match, name: string) => values[name] ?? ''
      )
    );
    try {
      const { host, items } = render(rows, assetSchema);
      expect([...host.querySelectorAll('section > h3')].map(node => node.textContent)).toEqual([
        'Asset (2)',
        'Category (1)'
      ]);
      expect(items()[1].textContent).toContain('Purchase price: 1 → 2');
      expect(pushSummary(rows)).toBe('Asset: Added 1, Modified 1; Category: Deleted 1');
    } finally {
      useTranslation(undefined);
      useLabels(undefined);
    }
  });
});
