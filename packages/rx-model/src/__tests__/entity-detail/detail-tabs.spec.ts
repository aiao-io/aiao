import { RelationKind, type EntityMetadata, type EntityRelationMetadata } from '@aiao/rx';
import { describe, expect, it } from 'vitest';

import {
  buildDetailTabs,
  buildRelationFixedFormData,
  buildRelationFixedQuery
} from '../../entity-detail/detail-tabs.js';
import type { DetailFormTab, DetailTableTab } from '../../entity-detail/interfaces.js';

function makeMeta(overrides: Partial<EntityMetadata> = {}): EntityMetadata {
  return {
    name: 'Test',
    namespace: 'public',
    displayName: 'Test',
    tableName: 'test',
    repository: 'Repository',
    extends: [],
    properties: [],
    computedProperties: [],
    relations: [],
    indexes: [],
    propertyMap: new Map(),
    computedPropertyMap: new Map(),
    relationMap: new Map(),
    foreignKeyRelationMap: new Map(),
    foreignKeyRelations: [],
    foreignKeyNames: [],
    foreignKeyColumnNames: [],
    columnNameToPropertyName: new Map(),
    indexMap: new Map(),
    defaultValueProperties: [],
    isForeignKey: () => false,
    ...overrides
  } as EntityMetadata;
}

describe('buildDetailTabs', () => {
  it('should return only form tab when no relations', () => {
    const tabs = buildDetailTabs(makeMeta());
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toEqual<DetailFormTab>({ key: 'basic', label: '基本信息', type: 'form' });
  });

  it('should create table tab for ONE_TO_MANY relation', () => {
    const meta = makeMeta({
      relationMap: new Map([
        [
          'items',
          {
            name: 'items',
            kind: RelationKind.ONE_TO_MANY,
            mappedEntity: 'OrderItem',
            mappedNamespace: 'public',
            mappedProperty: 'order',
            displayName: '订单项'
          } as EntityRelationMetadata
        ]
      ])
    });

    const tabs = buildDetailTabs(meta);
    expect(tabs).toHaveLength(2);
    expect(tabs[1]).toEqual<DetailTableTab>({
      key: 'items',
      label: '订单项',
      type: 'table',
      relationName: 'items',
      relatedEntityName: 'OrderItem',
      relatedNamespace: 'public',
      relationKind: RelationKind.ONE_TO_MANY,
      foreignKeyField: 'orderId'
    });
  });

  it('should create table tab for MANY_TO_MANY relation without foreignKeyField', () => {
    const meta = makeMeta({
      relationMap: new Map([
        [
          'tags',
          {
            name: 'tags',
            kind: RelationKind.MANY_TO_MANY,
            mappedEntity: 'Tag',
            mappedNamespace: 'public',
            mappedProperty: 'posts',
            displayName: '标签'
          } as EntityRelationMetadata
        ]
      ])
    });

    const tabs = buildDetailTabs(meta);
    expect(tabs).toHaveLength(2);
    const tab = tabs[1] as DetailTableTab;
    expect(tab.relationKind).toBe(RelationKind.MANY_TO_MANY);
    expect(tab.foreignKeyField).toBeUndefined();
  });

  it('should skip MANY_TO_ONE and ONE_TO_ONE relations', () => {
    const meta = makeMeta({
      relationMap: new Map([
        [
          'author',
          {
            name: 'author',
            kind: RelationKind.MANY_TO_ONE,
            mappedEntity: 'User',
            mappedNamespace: 'public',
            mappedProperty: 'posts'
          } as EntityRelationMetadata
        ],
        [
          'profile',
          {
            name: 'profile',
            kind: RelationKind.ONE_TO_ONE,
            mappedEntity: 'Profile',
            mappedNamespace: 'public',
            mappedProperty: 'user'
          } as EntityRelationMetadata
        ]
      ])
    });

    const tabs = buildDetailTabs(meta);
    expect(tabs).toHaveLength(1);
  });

  it('should use relation name as fallback label when displayName is missing', () => {
    const meta = makeMeta({
      relationMap: new Map([
        [
          'comments',
          {
            name: 'comments',
            kind: RelationKind.ONE_TO_MANY,
            mappedEntity: 'Comment',
            mappedNamespace: 'public',
            mappedProperty: 'post'
          } as EntityRelationMetadata
        ]
      ])
    });

    const tabs = buildDetailTabs(meta);
    expect((tabs[1] as DetailTableTab).label).toBe('comments');
  });

  it('should default relatedNamespace to public when mappedNamespace is missing', () => {
    const meta = makeMeta({
      relationMap: new Map([
        [
          'items',
          {
            name: 'items',
            kind: RelationKind.ONE_TO_MANY,
            mappedEntity: 'Item',
            mappedProperty: 'parent'
          } as EntityRelationMetadata
        ]
      ])
    });

    const tabs = buildDetailTabs(meta);
    expect((tabs[1] as DetailTableTab).relatedNamespace).toBe('public');
  });
});

describe('关系页签的固定查询与新建预填（US-403 AC#12）', () => {
  const o2m: DetailTableTab = {
    key: 'items',
    label: '订单项',
    type: 'table',
    relationName: 'items',
    relatedEntityName: 'OrderItem',
    relatedNamespace: 'public',
    relationKind: RelationKind.ONE_TO_MANY,
    foreignKeyField: 'orderId'
  };
  const m2m: DetailTableTab = {
    key: 'tags',
    label: '标签',
    type: 'table',
    relationName: 'tags',
    relatedEntityName: 'Tag',
    relatedNamespace: 'public',
    relationKind: RelationKind.MANY_TO_MANY,
    mappedProperty: 'orders'
  };

  it('一对多按外键只列出当前实体的关联记录，新建时预填外键', () => {
    expect(buildRelationFixedQuery(o2m, 'o-1')).toStrictEqual({
      combinator: 'and',
      rules: [{ field: 'orderId', operator: '=', value: 'o-1' }]
    });
    expect(buildRelationFixedFormData(o2m, 'o-1')).toStrictEqual({ orderId: 'o-1' });
  });

  it('多对多按映射属性的 id 过滤，新建时不预填', () => {
    expect(buildRelationFixedQuery(m2m, 'o-1')).toStrictEqual({
      combinator: 'and',
      rules: [{ field: 'orders.id', operator: '=', value: 'o-1' }]
    });
    expect(buildRelationFixedFormData(m2m, 'o-1')).toBeUndefined();
  });

  it('没有主键、页签缺少关系字段或关系类型不支持时不给条件', () => {
    for (const id of [undefined, null, '']) {
      expect(buildRelationFixedQuery(o2m, id)).toBeUndefined();
      expect(buildRelationFixedFormData(o2m, id)).toBeUndefined();
    }
    const withoutForeignKey: DetailTableTab = { ...o2m, foreignKeyField: undefined };
    expect(buildRelationFixedQuery(withoutForeignKey, 'o-1')).toBeUndefined();
    expect(buildRelationFixedFormData(withoutForeignKey, 'o-1')).toBeUndefined();
    expect(buildRelationFixedQuery({ ...m2m, mappedProperty: undefined }, 'o-1')).toBeUndefined();
    const manyToOne: DetailTableTab = { ...o2m, relationKind: RelationKind.MANY_TO_ONE };
    expect(buildRelationFixedQuery(manyToOne, 'o-1')).toBeUndefined();
    expect(buildRelationFixedFormData(manyToOne, 'o-1')).toBeUndefined();
  });

  it('按实体元数据生成的关系页签可直接换算，外键沿用 buildDetailTabs 的约定', () => {
    const meta = makeMeta({
      relationMap: new Map([
        [
          'comments',
          {
            name: 'comments',
            kind: RelationKind.ONE_TO_MANY,
            mappedEntity: 'Comment',
            mappedProperty: 'post'
          } as EntityRelationMetadata
        ]
      ])
    });
    const tab = buildDetailTabs(meta)[1] as DetailTableTab;
    expect(buildRelationFixedQuery(tab, 'p-1')?.rules).toStrictEqual([
      { field: 'postId', operator: '=', value: 'p-1' }
    ]);
    expect(buildRelationFixedFormData(tab, 'p-1')).toStrictEqual({ postId: 'p-1' });
  });
});
