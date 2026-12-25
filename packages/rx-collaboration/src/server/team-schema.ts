/**
 * @fileoverview Admin 数据模式清单翻成平台的清单（ADMIN-US-290 阶段 C，构建计划 C11、C12、T9）：部署登记把 Admin 的清单翻成
 * `TeamSchemaManifest` 交给平台的 `deployTeamSchema()`，Admin 的描述原样另存在 `schema_meta`（界面、记录名称与 Admin 的检查都读它）。
 *
 * 翻译只用平台清单表达得了的部分：必填、唯一、关联、取值类型、取值集合、文本格式（邮箱、网址、电话、标识）与数值的上下界和步长。
 * 只含空白的文本 Admin 算缺失，翻出来的清单带 `blankText: 'empty'`，平台同样对待（平台 US-340 的后续，D-45 第 4 项）。
 * 平台表达不了的 Admin 规则（网址限定协议）由扩展的合并阻塞 `ext:checks` 补上，合并不比任一边弱（C11）；
 * 两边的差异由检查语料逐条列出（`team-schema.spec.ts`）。纯函数。
 */
import type { FieldFormat } from '@aiao/rx';
import type { TeamSchemaEntity, TeamSchemaField, TeamSchemaManifest } from '@aiao/rx-plugin-team';
import type { SchemaManifest } from '../model.js';
import { schemaModel, type EntityModel, type RecordField, type SchemaModel } from '../schema.js';

/** Admin 记录字段的取值类型对平台取值类型。 */
const valueTypes: Readonly<Record<string, NonNullable<TeamSchemaField['type']>>> = {
  string: 'string',
  enum: 'string',
  uuid: 'string',
  number: 'number',
  integer: 'integer',
  boolean: 'boolean',
  date: 'date'
};

/**
 * 记录字段在平台上的取值类型（唯一值按它规范化，平台的 `findRecords()` 按它比较）；关联字段没有类型。扩展的检查用它。
 *
 * @param field - Admin 清单里的字段
 * @returns 平台的取值类型；关联字段为 undefined
 */
export function teamValueTypeOf(field: RecordField): TeamSchemaField['type'] {
  if (field.target !== undefined) return undefined;
  return valueTypes[field.descriptor.valueType];
}

/** 百分比格式的刻度固有值域：实际值域取它与声明值域的交集（与 `@aiao/rx` 的取值校验相同）。 */
const percentageDomain = { '0..1': [0, 1], '0..100': [0, 100] } as const;

/** 只留下有值的键：平台的清单解析不收值为 `undefined` 的键。 */
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

/** 数值格式的上下界与步长（百分比取声明值域与刻度固有值域的交集）。 */
function numericOf(
  format: Extract<FieldFormat, { kind: 'currency' | 'duration' | 'number' | 'percentage' | 'rating' }>
) {
  if (format.kind !== 'percentage') return { min: format.min, max: format.max, step: format.step };
  const [low, high] = percentageDomain[format.scale];
  return {
    min: format.min === undefined ? low : Math.max(format.min, low),
    max: format.max === undefined ? high : Math.min(format.max, high),
    step: format.step
  };
}

/** 格式约束：文本格式只挂在文本上，数值格式只挂在数字上；只影响展示的格式不约束（穷尽全部格式，新增的种类编译不过）。 */
function formatOf(format: FieldFormat | undefined): Partial<TeamSchemaField> {
  if (format === undefined) return {};
  switch (format.kind) {
    case 'email':
    case 'phone':
      return { format: format.kind };
    // 限定的协议平台表达不了：由扩展的 `ext:checks` 补上（C11）
    case 'url':
      return { format: 'url' };
    case 'currency':
    case 'duration':
    case 'number':
    case 'percentage':
    case 'rating':
      return numericOf(format);
    case 'code':
    case 'color':
    case 'dateTime':
    case 'multiSelect':
    case 'multilineText':
    case 'plainText':
    case 'richText':
    case 'singleSelect':
      return {};
    default:
      return unknownFormat(format);
  }
}

/** 新的格式种类：编译期报出来，运行期走到这里说明 `@aiao/rx` 多了这份代码不认识的格式。 */
function unknownFormat(format: never): never {
  throw new Error(`unknown field format ${JSON.stringify(format)}`);
}

/**
 * 单值关联的外键字段：非空取值指向目标实体的记录；不可空（或必填）时必须有值。
 *
 * 唯一只照抄描述里声明的：一对一关联没有声明时不标，由 Admin 的检查拦（`RecordField.unique`、`ext:checks`）。平台按编号存这份清单、
 * 同一编号的内容不能变，这里标上之后，同一编号的工作台会因登记的先后存着两种平台清单。
 */
function relationOf(model: SchemaModel, field: RecordField, target: string): TeamSchemaField {
  const entity = model.entity(target);
  if (entity === undefined) throw new Error(`relation ${field.name} targets ${target}, which is not in the manifest`);
  const { required, nullable, unique } = field.descriptor;
  return defined({
    name: field.name,
    required: required || !nullable ? true : undefined,
    unique: unique ? true : undefined,
    references: { namespace: entity.namespace, entity: entity.entity }
  });
}

/** 属性字段：必填、唯一、取值类型、取值集合与格式。 */
function propertyOf(field: RecordField): TeamSchemaField {
  const descriptor = field.descriptor;
  const type = valueTypes[descriptor.valueType];
  if (type === undefined) throw new Error(`field ${field.name} has unsupported value type ${descriptor.valueType}`);
  const format = 'format' in descriptor ? descriptor.format : undefined;
  const values =
    'enum' in descriptor && descriptor.enum && descriptor.enum.length > 0 ? [...descriptor.enum] : undefined;
  return defined({
    name: field.name,
    required: descriptor.required ? true : undefined,
    unique: descriptor.unique ? true : undefined,
    type,
    values,
    ...(descriptor.valueType === 'uuid' ? { format: 'uuid' as const } : {}),
    ...defined(formatOf(format))
  });
}

/** 一个实体：记录字段按清单顺序，系统字段照 Admin 的（主键不在补丁里，不算）。 */
function entityOf(model: SchemaModel, entity: EntityModel): TeamSchemaEntity {
  return {
    namespace: entity.namespace,
    entity: entity.entity,
    fields: entity.fields.map(field =>
      field.target === undefined ? propertyOf(field) : relationOf(model, field, field.target)
    ),
    systemFields: [...entity.system]
  };
}

/**
 * Admin 的数据模式清单翻成平台的清单：版本号相同，实体、命名空间、记录字段与系统字段一一对应；只含空白的文本算空
 * （`blankText: 'empty'`，与 Admin 的 `isMissing()` 同一口径）。
 *
 * @param manifest - Admin 的清单（`parseSchemaManifest()` 解析过的）
 * @returns 平台的清单（平台的 `assertTeamSchema()` 收得下）
 * @throws Error 关联指向清单外的实体，或字段的取值类型协作承载不了（Admin 的清单解析本应先拒）
 */
export function teamSchemaOf(manifest: SchemaManifest): TeamSchemaManifest {
  const model = schemaModel(manifest);
  return {
    version: manifest.schemaVersion,
    entities: model.entities.map(entity => entityOf(model, entity)),
    blankText: 'empty'
  };
}
