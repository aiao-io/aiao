import { describe, expect, it } from 'vitest';
import type { FieldMetadata, QueryBuilderRuleGroup } from '../../../query-builder/models/query-builder-state.js';
import {
  defaultQueryRule,
  defaultQuerySubcondition,
  queryRuleFieldChange,
  queryRuleOperatorChange,
  resolveQueryDrop
} from '../../../query-builder/utils/rule-linkage.js';

const fields: FieldMetadata[] = [
  { name: 'title', displayName: '标题', type: 'string' },
  { name: 'views', displayName: '浏览量', type: 'number' },
  { name: 'published', displayName: '已发布', type: 'boolean' },
  { name: 'meta', displayName: '元数据', type: 'keyValue' },
  {
    name: 'author',
    displayName: '作者',
    type: 'relation',
    isRelation: true,
    relationFields: [
      { name: 'active', displayName: '启用', type: 'boolean' },
      { name: 'name', displayName: '姓名', type: 'string' }
    ]
  }
];
const field = (name: string): FieldMetadata => fields.find(item => item.name === name)!;

describe('查询规则联动（与默认查询构建器同一规则）', () => {
  it.each([
    ['title', { field: 'title', operator: '=', value: '' }],
    ['views', { field: 'views', operator: '=', value: '' }],
    ['published', { field: 'published', operator: '=', value: false }],
    ['meta', { field: 'meta', operator: 'null', value: '' }],
    ['author', { field: 'author', operator: 'exists', value: '' }]
  ])('新规则从字段 %s 起步', (name, expected) => {
    expect(defaultQueryRule(field(name))).toEqual(expected);
  });

  // `where: undefined` 必须是显式的键：`updateRule` 按展开合并，缺键等于保留旧子查询，所以这里用 toStrictEqual
  it('换字段按新字段重置操作符与值并清掉子查询；未知字段按普通字段处理', () => {
    expect(queryRuleFieldChange(fields, 'author')).toStrictEqual({
      field: 'author',
      operator: 'exists',
      value: '',
      where: undefined
    });
    expect(queryRuleFieldChange(fields, 'published')).toStrictEqual({
      field: 'published',
      operator: '=',
      value: false,
      where: undefined
    });
    expect(queryRuleFieldChange(fields, 'gone')).toStrictEqual({
      field: 'gone',
      operator: '=',
      value: '',
      where: undefined
    });
  });

  it('换操作符：exists 类与 null 类清空值，非 exists 类清掉子查询', () => {
    expect(queryRuleOperatorChange('exists')).toStrictEqual({ operator: 'exists', value: null });
    expect(queryRuleOperatorChange('notExists')).toStrictEqual({ operator: 'notExists', value: null });
    expect(queryRuleOperatorChange('null')).toStrictEqual({ operator: 'null', value: null, where: undefined });
    expect(queryRuleOperatorChange('notNull')).toStrictEqual({ operator: 'notNull', value: null, where: undefined });
    expect(queryRuleOperatorChange('>')).toStrictEqual({ operator: '>', where: undefined });
    expect(queryRuleOperatorChange('exists')).not.toHaveProperty('where');
    expect(queryRuleOperatorChange('>')).not.toHaveProperty('value');
  });

  it('子条件从关系字段的第一个可选字段起步；没有可选字段时不建子条件', () => {
    expect(defaultQuerySubcondition(field('author').relationFields ?? [])).toEqual({
      id: '',
      combinator: 'and',
      rules: [{ id: '', field: 'active', operator: '=', value: false }]
    });
    expect(defaultQuerySubcondition([])).toBeUndefined();
  });
});

describe('resolveQueryDrop：拖放落点换算成目标分组与插入位置', () => {
  const tree: QueryBuilderRuleGroup = {
    id: 'root',
    combinator: 'and',
    rules: [
      { id: 'a', field: 'title', operator: '=', value: 'A' },
      { id: 'b', field: 'title', operator: '=', value: 'B' },
      {
        id: 'g',
        combinator: 'or',
        rules: [
          { id: 'c', field: 'title', operator: '=', value: 'C' },
          { id: 'd', field: 'title', operator: '=', value: 'D' }
        ]
      },
      { id: 'e', field: 'title', operator: '=', value: 'E' }
    ]
  };

  it('同组内放到目标前后：被拖项在目标之前时，按移除后的位置换算', () => {
    expect(resolveQueryDrop(tree, 'a', 'e', 'before')).toEqual({ groupId: 'root', index: 2 });
    expect(resolveQueryDrop(tree, 'a', 'e', 'after')).toEqual({ groupId: 'root', index: 3 });
    expect(resolveQueryDrop(tree, 'e', 'a', 'before')).toEqual({ groupId: 'root', index: 0 });
    expect(resolveQueryDrop(tree, 'e', 'b', 'after')).toEqual({ groupId: 'root', index: 2 });
  });

  it('跨组放到目标前后：落进目标所在的分组', () => {
    expect(resolveQueryDrop(tree, 'a', 'd', 'before')).toEqual({ groupId: 'g', index: 1 });
    expect(resolveQueryDrop(tree, 'c', 'b', 'after')).toEqual({ groupId: 'root', index: 2 });
  });

  it('放进分组：追加到末尾，被拖项本就在该组里时按移除后的长度', () => {
    expect(resolveQueryDrop(tree, 'a', 'g', 'into')).toEqual({ groupId: 'g', index: 2 });
    expect(resolveQueryDrop(tree, 'c', 'g', 'into')).toEqual({ groupId: 'g', index: 1 });
  });

  it('目标不存在、放进规则、拖到自身时没有落点', () => {
    expect(resolveQueryDrop(tree, 'a', 'missing', 'before')).toBeUndefined();
    expect(resolveQueryDrop(tree, 'a', 'b', 'into')).toBeUndefined();
    expect(resolveQueryDrop(tree, 'a', 'a', 'after')).toBeUndefined();
  });

  it('字段限定了操作符时，新规则与换字段都从第一个限定的操作符起步（US-551）', () => {
    const email: FieldMetadata = { name: 'email', displayName: '邮箱', type: 'string', operators: ['contains'] };
    expect(defaultQueryRule(email)).toEqual({ field: 'email', operator: 'contains', value: '' });
    expect(queryRuleFieldChange([email], 'email').operator).toBe('contains');
  });
});
