import { describe, expect, it } from 'vitest';

import type { RemoteFileEntry } from './remote-files-protocol';
import { directoriesOf, filterRows, operable, remoteTree, rowKey, visibleRows } from './remote-files-tree';

const file = (path: string, root = 'r0'): RemoteFileEntry => ({
  root,
  path,
  kind: 'file',
  size: 1,
  mtime: 1,
  version: '1:1'
});
const folder = (path: string, root = 'r0'): RemoteFileEntry => ({ root, path, kind: 'directory' });
const roots = [
  { id: 'r0', name: 'project' },
  { id: 'r1', name: 'logs' }
];

describe('远程文件目录树', () => {
  const entries = [
    file('b.txt'),
    folder('docs'),
    file('docs/inner.txt'),
    file('a.txt'),
    file('deep/er/notes.md'),
    file('other.txt', 'r1')
  ];

  it('授权目录作顶层，目录在前、按名称排序，只铺开展开了的目录', () => {
    const tree = remoteTree(entries);
    const closed = visibleRows(roots, tree, new Set());
    expect(closed.rows.map(row => row.name)).toEqual(['project', 'logs']);
    const open = visibleRows(roots, tree, new Set([rowKey('r0', ''), rowKey('r0', 'docs')]));
    expect(open.rows.map(row => [row.depth, row.name])).toEqual([
      [0, 'project'],
      [1, 'deep'],
      [1, 'docs'],
      [2, 'inner.txt'],
      [1, 'a.txt'],
      [1, 'b.txt'],
      [0, 'logs']
    ]);
  });

  it('上级目录还没到（截断或分页中途）时补成目录行，真正的目录条目到了再替换', () => {
    const tree = remoteTree(entries);
    const expanded = new Set([rowKey('r0', ''), rowKey('r0', 'deep'), rowKey('r0', 'deep/er')]);
    const rows = visibleRows(roots, tree, expanded).rows;
    expect(rows.find(row => row.path === 'deep')).toMatchObject({ folder: true, entry: null });
    expect(rows.find(row => row.path === 'deep/er/notes.md')).toMatchObject({ depth: 3 });
    const replaced = remoteTree([...entries, folder('deep')]);
    expect(visibleRows(roots, replaced, expanded).rows.find(row => row.path === 'deep')?.entry).toEqual(folder('deep'));
  });

  it('超过上限的行只计数不渲染', () => {
    const many = Array.from({ length: 30 }, (_, index) => file(`f${String(index).padStart(2, '0')}.txt`));
    const result = visibleRows(roots.slice(0, 1), remoteTree(many), new Set([rowKey('r0', '')]), 10);
    expect(result.rows).toHaveLength(10);
    expect(result.hidden).toBe(21);
  });

  it('按文件名过滤（不分大小写），结果平铺并保留相对路径', () => {
    const result = filterRows(entries, ' INNER ');
    expect(result.rows.map(row => [row.name, row.depth])).toEqual([['docs/inner.txt', 0]]);
    expect(filterRows(entries, 'txt', 2)).toMatchObject({ hidden: 2 });
    expect(filterRows(entries, 'deep').rows).toEqual([]);
  });

  it('远程内复制的候选目录含顶层与补出的上级目录；只有普通文件可操作', () => {
    expect(directoriesOf(remoteTree(entries), 'r0')).toEqual(['', 'deep', 'deep/er', 'docs']);
    expect(directoriesOf(remoteTree(entries), 'r1')).toEqual(['']);
    expect(operable(file('a.txt'))).toBe(true);
    expect(operable({ ...file('a.txt'), linked: true })).toBe(false);
    expect(operable({ root: 'r0', path: 'l', kind: 'link' })).toBe(false);
    expect(operable(null)).toBe(false);
  });
});
