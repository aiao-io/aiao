/**
 * 注册实体进提交通道的启动期校验与数据模式清单的生成（ADMIN-US-246）。
 *
 * @remarks
 * 三端 `entities/workbench-entities.ts` 的注册清单就是工作台实体的唯一声明：注册即进工作台，没有「仅本机」。提交通道放不下的
 * 声明（JSON、数组、键值、大整数与二进制字段，加密的记录字段，单值关联指向不在注册清单里的实体）在建任何库之前就报配置错误，
 * 不静默降级为只在本机。服务端解析清单（`schema.ts` 的 {@link parseSchemaManifest}）的规则在这里先跑一遍，所以通过启动期校验的
 * 注册清单生成的清单一定能被服务端登记。
 *
 * 与框架无关的纯函数，放在 `src/` 而不是 `client/`：清单的生成命令（产品根 `scripts/schema-manifest.mjs`）、三端的一致性用例与
 * 服务端测试都用它。三端只经声明校验的入口（`space-features.ts` 的 `validateWorkbenchDeclarations()`）调用。
 */
import {
  describeEntityFields,
  getEntityMetadata,
  type EntityFieldsDescriptor,
  type EntityMetadata,
  type EntityMetadataResolver,
  type EntityType
} from '@aiao/rxdb';
import { CollaborationError, type SchemaManifest } from './model.js';
import { parseSchemaManifest, supportedValueTypes } from './schema.js';

/** 一处不能进提交通道的声明的成因。 */
export type ChannelEntityReason =
  /** 记录字段的取值类型不在提交通道支持的类型里（JSON、数组、键值、大整数、二进制） */
  | 'value-type'
  /** 记录字段或单值关联加密 */
  | 'encrypted'
  /** 关联指向不在注册清单里的实体 */
  | 'unregistered-target'
  /** 两个注册的实体同名（工作台按实体名区分实体，命名空间不同也不行） */
  | 'duplicate-name'
  /** 生成的清单被服务端的解析规则拒绝（名称不是安全标识、实体或字段超过上限） */
  | 'manifest';

/** 一处不能进提交通道的声明：实体、字段与成因。 */
export interface ChannelEntityProblem {
  /** `<命名空间>/<实体名>` */
  readonly entity: string;
  /** 属性名或关联名；整个实体的问题为空串 */
  readonly field: string;
  readonly reason: ChannelEntityReason;
  /** 写明实体、字段、成因与出路的一行说明 */
  readonly message: string;
}

/**
 * 注册清单不能进工作台的配置错误：列出每一处问题（实体、字段与成因）。三端在建任何库之前抛出它，应用不带着错误配置继续运行。
 */
export class WorkbenchEntityError extends Error {
  constructor(readonly problems: readonly ChannelEntityProblem[]) {
    super(
      `Workbench entity declaration is invalid (entities/workbench-entities.ts ENTITIES):\n${problems
        .map(problem => `  - ${problem.message}`)
        .join('\n')}`
    );
    this.name = 'WorkbenchEntityError';
  }
}

/** 本轮不能进工作台的那几类字段类型的说明（含不支持的类型时附在原因之后，AC#2）。 */
const unsupportedTypeNote =
  'entities with JSON, array, key-value, bigint or binary fields cannot join the workbench in this release ' +
  '(there is no local-only fallback)';

const keyOf = (metadata: Pick<EntityMetadata, 'namespace' | 'name'>) => `${metadata.namespace}/${metadata.name}`;

/** 关联指向的实体：`mappedNamespace` 缺省时与本实体同一命名空间（与 `describeEntityFields()` 同一规则）。 */
const targetOf = (metadata: EntityMetadata, relation: { mappedEntity: string; mappedNamespace?: string }) =>
  `${relation.mappedNamespace ?? metadata.namespace}/${relation.mappedEntity}`;

/** 实体名重复：同名的第二个起报错（工作台、清单与修改单元都只按实体名区分实体）。 */
function duplicateProblems(metadata: readonly EntityMetadata[]): ChannelEntityProblem[] {
  const seen = new Map<string, string>();
  return metadata.flatMap(item => {
    const first = seen.get(item.name);
    if (first === undefined) {
      seen.set(item.name, keyOf(item));
      return [];
    }
    const message =
      `workbench entity "${keyOf(item)}": entity name "${item.name}" is already registered as "${first}"; ` +
      'entity names must be unique in the workbench, even across namespaces';
    return [{ entity: keyOf(item), field: '', reason: 'duplicate-name' as const, message }];
  });
}

/** 关联指向不在注册清单里的实体：单值关联的外键与一对多 / 多对多的反向都要能在清单里解析。 */
function targetProblems(metadata: EntityMetadata, registered: ReadonlySet<string>): ChannelEntityProblem[] {
  return [...metadata.relationMap.values()].flatMap(relation => {
    const target = targetOf(metadata, relation);
    if (registered.has(target)) return [];
    const message =
      `workbench entity "${keyOf(metadata)}" relation "${relation.name}": points to "${target}", ` +
      'which is not in the registration list; register that entity too or remove the relation';
    return [{ entity: keyOf(metadata), field: relation.name, reason: 'unregistered-target' as const, message }];
  });
}

/** 一个实体的记录字段（属性与单值关联）里提交通道放不下的：取值类型不受支持，或加密。 */
function fieldProblems(descriptor: EntityFieldsDescriptor): ChannelEntityProblem[] {
  const entity = `${descriptor.namespace}/${descriptor.entity}`;
  return descriptor.fields.flatMap(field => {
    const property = field.source === 'property';
    if (!property && !(field.source === 'relation' && field.cardinality === 'single')) return [];
    const where = `workbench entity "${entity}" ${property ? 'field' : 'relation'} "${field.field}"`;
    const problems: ChannelEntityProblem[] = [];
    if (property && !supportedValueTypes.includes(field.valueType))
      problems.push({
        entity,
        field: field.field,
        reason: 'value-type',
        message: `${where}: value type "${field.valueType}" cannot travel the commit channel; ${unsupportedTypeNote}`
      });
    if (field.encrypted)
      problems.push({
        entity,
        field: field.field,
        reason: 'encrypted',
        message: `${where}: encrypted fields cannot travel the commit channel (the server would only see ciphertext)`
      });
    return problems;
  });
}

/** 服务端解析规则拒绝生成的清单时（名称不安全、超过上限），换成配置错误的一行。 */
function manifestProblem(error: CollaborationError, manifest: { entities: readonly EntityFieldsDescriptor[] }) {
  const located = error.details['entity'];
  const descriptor =
    typeof located === 'number' ? manifest.entities[located] : manifest.entities.find(item => item.entity === located);
  const entity = descriptor ? `${descriptor.namespace}/${descriptor.entity}` : String(located ?? '');
  const field = typeof error.details['field'] === 'string' ? error.details['field'] : '';
  const message = `workbench entity "${entity}"${field ? ` field "${field}"` : ''}: ${error.message} (rejected by the collaboration server's manifest rules)`;
  return { entity, field, reason: 'manifest' as const, message };
}

/**
 * 注册清单里提交通道放不下的声明（不抛出）：取值类型不受支持或加密的记录字段与单值关联、指向未注册实体的关联、同名实体，
 * 以及生成的清单不合服务端解析规则的地方。
 *
 * @param entities - 注册清单（三端 `entities/workbench-entities.ts` 的全部实体，注册顺序）
 * @returns 每一处问题；为空表示全部实体都能进工作台
 */
export function channelEntityProblems(entities: readonly EntityType[]): ChannelEntityProblem[] {
  const metadata = entities.map(entity => getEntityMetadata(entity));
  const registered = new Set(metadata.map(keyOf));
  const resolve: EntityMetadataResolver = (entity, namespace) =>
    metadata.find(item => item.name === entity && item.namespace === namespace);
  const problems = duplicateProblems(metadata);
  const descriptors: EntityFieldsDescriptor[] = [];
  for (const item of metadata) {
    const unresolved = targetProblems(item, registered);
    problems.push(...unresolved);
    // 关联目标没注册时字段描述生成不出来（`describeEntityFields()` 不猜测主键类型），这个实体的字段等目标注册之后再查
    if (unresolved.length) continue;
    const descriptor = describeEntityFields(item, resolve);
    descriptors.push(descriptor);
    problems.push(...fieldProblems(descriptor));
  }
  if (problems.length) return problems;
  try {
    parseSchemaManifest(JSON.parse(JSON.stringify({ schemaVersion: 1, entities: descriptors })));
    return [];
  } catch (error) {
    if (error instanceof CollaborationError) return [manifestProblem(error, { entities: descriptors })];
    throw error;
  }
}

/**
 * 启动期校验注册清单能不能进工作台（AC#2）：有任何一处提交通道放不下的声明就抛出 {@link WorkbenchEntityError}，列出实体、字段与
 * 成因；含不支持的字段类型时写明这类实体本轮不能进工作台。三端经 `validateWorkbenchDeclarations()` 在建任何库之前调用。
 *
 * @param entities - 注册清单
 * @throws {@link WorkbenchEntityError} 有不能进工作台的声明
 */
export function validateChannelEntities(entities: readonly EntityType[]): void {
  const problems = channelEntityProblems(entities);
  if (problems.length) throw new WorkbenchEntityError(problems);
}

/**
 * 按注册清单生成数据模式清单：先做启动期校验，再按注册顺序逐个实体取 `describeEntityFields()` 输出（JSON 形态，键的顺序就是
 * 平台输出的顺序），并经服务端同一套解析规则核对一遍。清单的生成命令与三端的一致性用例都用它，三端生成的结果因此逐字相同。
 *
 * @param entities - 注册清单（注册顺序就是清单顺序）
 * @param schemaVersion - 清单编号：三端内置的 `WORKBENCH_SCHEMA_VERSION`
 * @returns 清单
 * @throws {@link WorkbenchEntityError} 有不能进工作台的声明
 */
export function channelManifest(entities: readonly EntityType[], schemaVersion: number): SchemaManifest {
  validateChannelEntities(entities);
  const metadata = entities.map(entity => getEntityMetadata(entity));
  const resolve: EntityMetadataResolver = (entity, namespace) =>
    metadata.find(item => item.name === entity && item.namespace === namespace);
  const manifest = JSON.parse(
    JSON.stringify({ schemaVersion, entities: metadata.map(item => describeEntityFields(item, resolve)) })
  ) as SchemaManifest;
  parseSchemaManifest(manifest);
  return manifest;
}
