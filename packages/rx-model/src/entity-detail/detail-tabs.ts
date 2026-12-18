import { modelText, type ModelI18n } from '../i18n.js';
import { localizeEntityMetadata } from '../localized-metadata.js';
/**
 * Entity Detail 标签构建工具
 * 根据实体元数据生成详情页标签配置
 * @module entity-detail/detail-tabs
 */
import { RelationKind, type EntityMetadata } from '@aiao/rx';

import type { EntityFormData } from '../entity-form/interfaces.js';
import type { DetailFormTab, DetailTab, DetailTableTab, RelationFixedQuery } from './interfaces.js';

/**
 * 根据实体元数据构建详情页标签列表
 * @remarks 基本信息表单标签固定排在首位，其后为每个一对多 / 多对多关系生成一个表格标签
 * @param metadata - 实体元数据
 * @returns 详情页标签配置列表
 */
export function buildDetailTabs(metadata: EntityMetadata, i18n?: ModelI18n): DetailTab[] {
  const formTab: DetailFormTab = {
    key: 'basic',
    label: modelText('detail.basic', undefined, i18n),
    type: 'form'
  };

  const relationTabs: DetailTableTab[] = [];

  localizeEntityMetadata(metadata, i18n).relationMap.forEach((relation, name) => {
    if (relation.kind !== RelationKind.ONE_TO_MANY && relation.kind !== RelationKind.MANY_TO_MANY) return;

    const tab: DetailTableTab = {
      key: name,
      label: relation.displayName ?? name,
      type: 'table',
      relationName: name,
      relatedEntityName: relation.mappedEntity,
      relatedNamespace: relation.mappedNamespace ?? 'public',
      relationKind: relation.kind
    };

    if (relation.kind === RelationKind.ONE_TO_MANY) {
      tab.foreignKeyField = `${relation.mappedProperty}Id`;
    } else if (relation.kind === RelationKind.MANY_TO_MANY) {
      tab.mappedProperty = relation.mappedProperty;
    }

    relationTabs.push(tab);
  });

  return [formTab, ...relationTabs];
}

/** 关系页签里用来筛出当前实体关联记录的字段：一对多是外键，多对多是映射属性的主键。 */
function relationFilterField(tab: DetailTableTab): string | undefined {
  if (tab.relationKind === RelationKind.ONE_TO_MANY) return tab.foreignKeyField;
  if (tab.relationKind === RelationKind.MANY_TO_MANY && tab.mappedProperty) return `${tab.mappedProperty}.id`;
  return undefined;
}

/**
 * 关系页签的固定查询：只列出当前实体的关联记录，与默认详情页关系表格的 `fixedQuery` 相同。
 * @param tab - 关系页签（如 `buildDetailTabs` 生成的表格页签）
 * @param entityId - 当前实体主键
 * @returns 一对多按外键、多对多按映射属性的 `id` 过滤；没有主键、页签缺少关系字段或关系类型不支持时为 `undefined`
 */
export function buildRelationFixedQuery(tab: DetailTableTab, entityId: unknown): RelationFixedQuery | undefined {
  if (!entityId) return undefined;
  const field = relationFilterField(tab);
  return field ? { combinator: 'and', rules: [{ field, operator: '=', value: entityId }] } : undefined;
}

/**
 * 关系页签里新建关联记录时的固定表单数据，与默认详情页关系表格的 `fixedFormData` 相同。
 * @param tab - 关系页签
 * @param entityId - 当前实体主键
 * @returns 一对多预填外键；多对多、没有主键或页签缺少外键字段时为 `undefined`
 */
export function buildRelationFixedFormData(tab: DetailTableTab, entityId: unknown): EntityFormData | undefined {
  if (!entityId || tab.relationKind !== RelationKind.ONE_TO_MANY || !tab.foreignKeyField) return undefined;
  return { [tab.foreignKeyField]: entityId };
}
