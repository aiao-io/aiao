import { readFileSync } from 'node:fs';
import { diffRecords } from './changes.js';
import type { CollaborationLabels } from './client/labels.js';
import type { ChangeSet, DataRow, Records, SchemaManifest } from './model.js';
import { canonical } from './records.js';
import { fitRow, isMissing, namespaceOf, parseSchemaManifest, schemaModel, uniqueValue } from './schema.js';

/** 产品的数据模式清单（`rx-admin-template/schema/collaboration-schema.json`）：三端注册清单生成的结果。 */
const product = JSON.parse(
  readFileSync(new URL('../../../rx-admin-template/schema/collaboration-schema.json', import.meta.url), 'utf8')
) as { entities: { namespace: string }[] };

/**
 * 资产三个实体的数据模式清单（编号 1）：产品清单里资产的部分，就是产品清单编号 1 的内容。产品清单从编号 2 起并入 planning
 * （ADMIN-US-246，注册即进工作台），协作包的用例大多沿用资产数据，按这份只有资产的清单校验（不经实体元数据，单测可以替换
 * `@aiao/rx`）；`channel-entities.spec.ts` 核对它与测试用的资产实体生成的清单相同。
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

/** 记录表的每条记录都必须属于清单里的实体、只含该实体的记录字段与系统字段（用例核对记录的结构）。 */
export function assertRecordsFit(manifest: SchemaManifest, records: Records): void {
  const model = schemaModel(manifest);
  for (const row of Object.values(records)) fitRow(model, row);
}

/**
 * 主干记录的一个检查键：`unique` 是唯一字段的取值（`value` 为归一后的规范化 JSON 文本，同 `uniqueKey()`），`reference` 是单值关联指向的记录
 * 标识（`value` 即标识）。唯一与关联由平台的合并按键检查，用例拿它对照。
 */
export interface RecordKey {
  kind: 'unique' | 'reference';
  entity: string;
  field: string;
  value: string;
}
/** {@link RecordKey}（`unique`）对应的唯一键文本，与 `uniqueKey()` 一致。 */
export const recordKeyText = (key: RecordKey) => JSON.stringify([key.entity, key.field, key.value]);

/**
 * 一条主干记录按清单该有的全部键：唯一字段的非缺失取值（`unique`），以及单值关联指向的记录标识（`reference`，只收非缺失的文本）。
 * 记录必须符合清单。
 */
export function recordKeys(manifest: SchemaManifest, row: DataRow): RecordKey[] {
  const entity = fitRow(schemaModel(manifest), row);
  const keys: RecordKey[] = [];
  for (const field of entity.fields) {
    const value = row.fields[field.name];
    if (isMissing(value)) continue;
    if (field.descriptor.unique)
      keys.push({
        kind: 'unique',
        entity: entity.entity,
        field: field.name,
        value: canonical(uniqueValue(field, value))
      });
    if (field.target !== undefined && typeof value === 'string')
      keys.push({ kind: 'reference', entity: entity.entity, field: field.name, value });
  }
  return keys;
}
