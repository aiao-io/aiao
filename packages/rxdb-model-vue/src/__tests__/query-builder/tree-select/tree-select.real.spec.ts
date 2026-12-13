import type { FieldTreeNode } from '@aiao/rxdb-model';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, expect, it } from 'vitest';
import { nextTick } from 'vue';
import TreeSelect from '../../../query-builder/tree-select/TreeSelect.vue';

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

enableAutoUnmount(afterEach);

it('展开关系不提交，选中同路径的存在性选项才提交', async () => {
  const wrapper = mount(TreeSelect, { props: { nodes: NODES }, attachTo: document.body });
  await wrapper.get('button').trigger('click');
  const branch = document.querySelector<HTMLElement>('[data-rxdb-field="author"]')!;
  expect(branch.getAttribute('aria-expanded')).toBe('false');
  branch.click();
  await nextTick();
  expect(branch.getAttribute('aria-expanded')).toBe('true');
  expect(wrapper.emitted('selectChange')).toBeUndefined();
  const exists = [...document.querySelectorAll<HTMLElement>('[data-rxdb-field="author"]')].find(
    item => !item.hasAttribute('aria-expanded')
  )!;
  exists.click();
  await nextTick();
  expect(wrapper.emitted('selectChange')).toEqual([['author']]);
});

it('按描述筛选时展开匹配路径，不保留不匹配的兄弟项', async () => {
  const wrapper = mount(TreeSelect, { props: { nodes: NODES }, attachTo: document.body });
  await wrapper.get('button').trigger('click');
  const search = document.querySelector<HTMLInputElement>('input[type=search]')!;
  search.value = '  联系邮箱  ';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  expect(document.querySelector('[data-rxdb-field="author"]')?.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelector('[data-rxdb-field="author.email"]')?.textContent).toContain('邮箱');
  expect(document.querySelector('[data-rxdb-field="author.name"]')).toBeNull();
});
