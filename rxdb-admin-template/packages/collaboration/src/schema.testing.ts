import { readFileSync } from 'node:fs';
import { diffRecords } from './changes.js';
import type { CollaborationLabels } from './client/labels.js';
import type { ChangeSet, Records, SchemaManifest } from './model.js';
import { namespaceOf, parseSchemaManifest } from './schema.js';

/** 产品的数据模式清单（`rxdb-admin-template/schema/collaboration-schema.json`）：三端注册清单生成的结果。 */
const product = JSON.parse(
  readFileSync(new URL('../../../schema/collaboration-schema.json', import.meta.url), 'utf8')
) as { entities: { namespace: string }[] };

/**
 * 资产三个实体的数据模式清单（编号 1）：产品清单里资产的部分，就是产品清单编号 1 的内容。产品清单从编号 2 起并入 planning
 * （ADMIN-US-246，注册即进工作台），协作包的用例大多沿用资产数据，按这份只有资产的清单校验（不经实体元数据，单测可以替换
 * `@aiao/rxdb`）；`channel-entities.spec.ts` 核对它与测试用的资产实体生成的清单相同。
 */
export const assetSchema: SchemaManifest = parseSchemaManifest({
  schemaVersion: 1,
  entities: product.entities.filter(entity => entity.namespace === 'assets')
});
/** 资产实体的命名空间（清单里全部是 `assets`）。 */
export const assetNamespaces = namespaceOf(assetSchema);
/** 按资产清单的命名空间比较两份记录，得到字段级变更。 */
export const diffAssets = (before: Records, after: Records): ChangeSet[] => diffRecords(before, after, assetNamespaces);
/** 资产实体在协作编辑器里的标签，与三端应用 `entities/collaboration-labels.ts` 传给协作界面的相同。 */
const assetEntityLabels: Readonly<Record<string, string>> = {
  AssetCategory: '分类',
  Asset: '资产',
  AssetEvent: '维护记录'
};
export const assetLabels: CollaborationLabels = {
  entity: entity => assetEntityLabels[entity] ?? entity,
  field: (entity, field, declared) => (entity === 'AssetCategory' && field === 'name' ? '名称' : declared)
};
