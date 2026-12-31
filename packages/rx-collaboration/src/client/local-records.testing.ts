import { getEntityMetadata, type AiaoRx, type EntityType } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import type { Records, SchemaManifest, Value } from '../model.js';
import { assertRecordsFit } from '../records-fit.testing.js';
import { schemaModel, type RecordField } from '../schema.js';

/**
 * 用例读一个本机库里属于数据模式清单的全部记录（验证页 V5 与重放对照的集成测试）：保留原记录标识，每条只取清单里的记录字段，
 * 日期写成 ISO 时刻文本；清单之外的实体不读。D-28 撤下「从本机数据导入」之后只剩用例在用，所以放在测试助手里。
 *
 * @param database - 本机库
 * @param entities - 库里注册的实体类
 * @param schema - 数据模式清单
 * @returns 记录
 */
export async function readLocalRecords(
  database: AiaoRx,
  entities: readonly EntityType[],
  schema: SchemaManifest
): Promise<Records> {
  const model = schemaModel(schema);
  const everything = { where: { combinator: 'and' as const, rules: [] } };
  const sources: { found: NonNullable<ReturnType<typeof model.entity>>; repository: Repository }[] = [];
  for (const entity of entities) {
    const found = model.entity(getEntityMetadata(entity).name);
    if (found) sources.push({ found, repository: database.entityManager.getRepository(entity) });
  }
  const records: Records = {};
  for (const { found, repository } of sources) {
    const rows = await firstValueFrom(repository.findAll(everything));
    for (const row of rows) {
      const values = row as unknown as Record<string, unknown>;
      const data = Object.fromEntries(
        found.fields
          .filter(field => values[field.name] !== undefined)
          .map(field => [field.name, serializeValue(field, values[field.name])])
      );
      const id = String(values['id']);
      if (Object.hasOwn(records, id)) throw new Error(`记录标识跨实体重复：${id}`);
      records[id] = { entity: found.entity, fields: data };
    }
  }
  assertRecordsFit(schema, records);
  return records;
}

/** 本机库的一个仓储里用到的部分。 */
type Repository = ReturnType<AiaoRx['entityManager']['getRepository']>;

/**
 * 运行时取值换成记录取值：`Date` 写成 `toISOString()` 的 ISO 时刻文本，其余只接受 JSON 原生类型。
 * 与 sqlite-wasm 的落库形态一致：适配器把 `Date` 按 `toISOString()` 存进 TEXT 列，working-tree 捕获的单元里就是这一串，
 * 只显示日期的字段也不截成 `YYYY-MM-DD`（界面显示时再取日期部分）。
 */
function serializeValue(field: RecordField, value: unknown): Value {
  if (value instanceof Date) return value.toISOString();
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw new Error(`字段 ${field.name} 的取值不是记录能存的形态`);
}
