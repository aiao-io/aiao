import { describe, expect, it } from 'vitest';
import {
  changeNodes,
  entityTotals,
  folderIndexOf,
  folderKey,
  nodeFocusKey,
  type ChangeNode
} from './my-changes-tree.js';
import type { PendingRow } from './pending-rows.js';

const row = (entity: string, recordId: string): PendingRow => ({
  key: `assets:${entity}:${recordId}`,
  entity,
  recordId,
  operation: 'update',
  before: { name: 'a' },
  after: { name: 'b' },
  fields: ['name'],
  unchanged: false
});

const rows = [row('Asset', 'a1'), row('Asset', 'a2'), row('Asset', 'a3'), row('Category', 'c1')];
const totals = entityTotals(rows);

describe('修改清单的节点模型', () => {
  it('entityTotals：各实体全部未推送的记录数', () => {
    expect([...totals]).toEqual([
      ['Asset', 3],
      ['Category', 1]
    ]);
  });

  it('列表视图：只有记录，一条一个节点，位置与总数按整份清单算', () => {
    const nodes = changeNodes(rows, { view: 'list', collapsed: new Set(), totals });
    expect(nodes.map(node => [node.kind, node.key])).toEqual(rows.map(item => ['row', item.key]));
    expect(nodes.map(node => (node.kind === 'row' ? [node.level, node.posinset, node.setsize] : null))).toEqual([
      [1, 1, 4],
      [1, 2, 4],
      [1, 3, 4],
      [1, 4, 4]
    ]);
  });

  it('树形视图：每个实体一个文件夹，展开的文件夹后面跟它的记录，位置与总数按同级算', () => {
    const nodes = changeNodes(rows, { view: 'tree', collapsed: new Set(), totals });
    expect(nodes.map(nodeFocusKey)).toEqual([
      'folder:Asset',
      'row:assets:Asset:a1',
      'row:assets:Asset:a2',
      'row:assets:Asset:a3',
      'folder:Category',
      'row:assets:Category:c1'
    ]);
    expect(nodes[0]).toMatchObject({
      kind: 'folder',
      entity: 'Asset',
      total: 3,
      expanded: true,
      posinset: 1,
      setsize: 2
    });
    expect(nodes[4]).toMatchObject({ kind: 'folder', entity: 'Category', total: 1, posinset: 2, setsize: 2 });
    expect(nodes[2]).toMatchObject({ kind: 'row', level: 2, posinset: 2, setsize: 3 });
  });

  it('折叠的实体只留文件夹；文件夹写的是全部的条数，不是眼下要显示的条数', () => {
    const shown = rows.filter(item => item.recordId !== 'a2');
    const nodes = changeNodes(shown, { view: 'tree', collapsed: new Set(['Category']), totals });
    expect(nodes.map(nodeFocusKey)).toEqual([
      'folder:Asset',
      'row:assets:Asset:a1',
      'row:assets:Asset:a3',
      'folder:Category'
    ]);
    expect(nodes[0]).toMatchObject({ total: 3 });
    expect(nodes[3]).toMatchObject({ expanded: false, total: 1 });
  });

  it('没有要显示的记录时没有节点；总数里没有的实体用它眼下的条数', () => {
    expect(changeNodes([], { view: 'tree', collapsed: new Set(), totals })).toEqual([]);
    const nodes = changeNodes(rows, { view: 'tree', collapsed: new Set(), totals: new Map() });
    expect(nodes[0]).toMatchObject({ kind: 'folder', total: 3 });
  });

  it('folderIndexOf：树形里的记录回到它所在的文件夹；文件夹、列表里的记录与越界都是 -1', () => {
    const tree = changeNodes(rows, { view: 'tree', collapsed: new Set(), totals });
    expect(folderIndexOf(tree, 2)).toBe(0);
    expect(folderIndexOf(tree, 5)).toBe(4);
    expect(folderIndexOf(tree, 0)).toBe(-1);
    expect(folderIndexOf(tree, 99)).toBe(-1);
    const list: ChangeNode[] = changeNodes(rows, { view: 'list', collapsed: new Set(), totals });
    expect(folderIndexOf(list, 1)).toBe(-1);
    expect(folderKey('Asset')).toBe('folder:Asset');
  });
});
