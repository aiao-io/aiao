/**
 * 数据模式清单的工具入口（`@rx-admin-template/collaboration/schema`）：业务用自己的实体注册清单生成清单、维护只追加的指纹表，
 * 并在流水线里核对。都是纯函数，读写文件由业务自己的脚本做（模板的那一份是产品根的 `scripts/schema-manifest.mjs`）。
 */
export { WorkbenchEntityError, channelManifest, validateChannelEntities } from './channel-entities.js';
export type { SchemaManifest } from './model.js';
export {
  checkSchemaManifest,
  manifestDifferences,
  parseSchemaLock,
  planSchemaGeneration,
  schemaFingerprint,
  schemaLockEntry,
  type SchemaGenerationPlan,
  type SchemaLock,
  type SchemaLockEntry
} from './schema-lock.js';
export { parseSchemaManifest } from './schema.js';
