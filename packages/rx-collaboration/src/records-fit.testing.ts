import type { Records, SchemaManifest } from './model.js';
import { fitRow, schemaModel } from './schema.js';

/**
 * 记录表的每条记录都必须属于清单里的实体、只含该实体的记录字段与系统字段（用例核对记录的结构）。
 *
 * @remarks
 * 单独一个文件：浏览器里的验证页也用它，不能带上 `schema.testing.ts` 读文件的 Node 代码。
 */
export function assertRecordsFit(manifest: SchemaManifest, records: Records): void {
  const model = schemaModel(manifest);
  for (const row of Object.values(records)) fitRow(model, row);
}
