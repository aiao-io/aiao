import type { FieldTreeNode } from '@aiao/rxdb-model';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TreeSelect } from '../../../query-builder/tree-select/tree-select';

function node(over: Partial<FieldTreeNode> & Pick<FieldTreeNode, 'label' | 'value'>): FieldTreeNode {
  return {
    displayName: over.displayName ?? over.label,
    type: 'string',
    isRelation: false,
    ...over
  } as FieldTreeNode;
}

const NODES: FieldTreeNode[] = [
  node({ label: 'title', value: 'title', displayName: '标题' }),
  node({
    label: 'author',
    value: 'author',
    displayName: '作者',
    isRelation: true,
    children: [
      node({ label: 'exists', value: 'author', displayName: '存在性检查', isExistsOption: true }),
      node({ label: 'name', value: 'author.name', displayName: '姓名' }),
      node({ label: 'email', value: 'author.email', displayName: '邮箱', description: '联系邮箱' })
    ]
  }),
  node({ label: 'views', value: 'views', displayName: '浏览量', type: 'number' })
];

it('显示已选字段路径；展开关系节点不提交，选中同路径的存在性选项才提交', () => {
  const select = vi.fn();
  render(<TreeSelect nodes={NODES} selected='author.name' onSelectChange={select} />);
  fireEvent.click(screen.getByRole('button', { name: /姓名/ }));
  const author = screen.getByRole('treeitem', { name: /作者/ });
  expect(author.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(author);
  expect(select).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('treeitem', { name: '存在性检查' }));
  expect(select).toHaveBeenCalledExactlyOnceWith('author');
  expect(screen.queryByRole('tree')).toBeNull();
});

it('按描述筛选时展开匹配路径，无结果时显示空态', () => {
  render(<TreeSelect nodes={NODES} />);
  fireEvent.click(screen.getByRole('button', { name: '请选择' }));
  const search = screen.getByRole('searchbox');
  fireEvent.input(search, { target: { value: '  联系邮箱  ' } });
  expect(screen.getByRole('treeitem', { name: /作者/ }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('treeitem', { name: '邮箱' })).toBeTruthy();
  expect(screen.queryByRole('treeitem', { name: '姓名' })).toBeNull();
  fireEvent.input(search, { target: { value: 'no match' } });
  expect(screen.queryByRole('tree')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('无匹配');
});
