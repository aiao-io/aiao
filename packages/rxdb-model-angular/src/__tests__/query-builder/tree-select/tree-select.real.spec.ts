import type { FieldTreeNode } from '@aiao/rxdb-model';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, expect, it, vi } from 'vitest';
import { TreeSelectComponent } from '../../../query-builder/tree-select/tree-select.component';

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

beforeEach(() => TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] }));

function open() {
  const fixture = TestBed.createComponent(TreeSelectComponent);
  fixture.componentRef.setInput('nodes', NODES);
  fixture.detectChanges();
  (fixture.nativeElement as HTMLElement).querySelector('button')!.click();
  fixture.detectChanges();
  return fixture;
}

it('展开关系不提交，选中同路径的存在性选项才提交', () => {
  const fixture = open();
  const select = vi.fn();
  fixture.componentInstance.selectChange.subscribe(select);
  const branch = document.querySelector<HTMLElement>('[data-rxdb-field="author"]')!;
  expect(branch.getAttribute('aria-expanded')).toBe('false');
  branch.click();
  fixture.detectChanges();
  expect(branch.getAttribute('aria-expanded')).toBe('true');
  expect(select).not.toHaveBeenCalled();
  const exists = [...document.querySelectorAll<HTMLElement>('[data-rxdb-field="author"]')].find(
    item => !item.hasAttribute('aria-expanded')
  )!;
  exists.click();
  fixture.detectChanges();
  expect(select).toHaveBeenCalledExactlyOnceWith('author');
});

it('按描述筛选时展开匹配路径，不保留不匹配的兄弟项', () => {
  const fixture = open();
  const search = document.querySelector<HTMLInputElement>('input[type=search]')!;
  search.value = '  联系邮箱  ';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  fixture.detectChanges();
  expect(document.querySelector('[data-rxdb-field="author"]')?.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelector('[data-rxdb-field="author.email"]')?.textContent).toContain('邮箱');
  expect(document.querySelector('[data-rxdb-field="author.name"]')).toBeNull();
});

it('分支折叠时不渲染子项：同值的存在性选项只在展开后出现（与 React / Vue 同构）', () => {
  const fixture = open();
  const branch = document.querySelector<HTMLElement>('[data-rxdb-field="author"]')!;
  expect(document.querySelectorAll('[data-rxdb-field="author"]')).toHaveLength(1);
  expect(document.querySelector('[data-rxdb-field="author.name"]')).toBeNull();
  branch.click();
  fixture.detectChanges();
  expect(document.querySelectorAll('[data-rxdb-field="author"]')).toHaveLength(2);
});
