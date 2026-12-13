/**
 * @fileoverview 实体元数据注册期校验
 *
 * `format`、`enum`、`options` 的结构规则由逐属性窄类型在编译期拦截；值语义只能在运行时判定。
 * 本模块是给未类型化元数据来源（生成器回填的 JSON、直接调用 `transitionMetadata()`、
 * 跨版本 d.ts 漂移）兜底的运行时闸门：它覆盖全部类型层结构规则并补齐值语义，
 * 不因输入形状畸形而自身抛出非聚合异常。
 */

import { toEntitySyncResolver, type EntitySyncResolver } from '../sync-contract/entity-sync-resolver.js';
import { advancedIndexesOf, compileAdvancedIndex, isAdvancedIndex } from './advanced-index.js';
import { compileCheckConstraint } from './check-constraint.js';
import { compileConditionalUniqueIndex, conditionalUniqueIndexesOf } from './conditional-unique-index.js';
import { ENTITY_OPERATIONS } from './entity-permissions.js';
import { compileExclusionConstraint } from './exclusion-constraint.js';
import {
  formatConfigLiteralsOf,
  isStepAligned,
  lookupOwn,
  missingFormatConfigKeys,
  percentageDomainOf
} from './format-rules.js';
import { compileGeneratedColumn } from './generated-column.js';
import { firstArrayHole, isPlainRecord } from './json-safe.js';
import {
  EntityPropertyMetadata,
  EntityRelationMetadata,
  FieldFormat,
  PropertyType,
  SyncOptions,
  SyncType
} from './metadata-options.interface.js';
import { EntityMetadata } from './metadata.interface.js';
import { selectPrimaryAdapterKind } from './primary-adapter.js';

/**
 * 注册期元数据校验规则。
 *
 * @remarks
 * 由 {@link validateEntityMetadata} 产出。
 * `missingRelationPrimary` / `unsupportedRelationValueType` 属于 {@link RelationResolutionRule}，
 * 由字段描述 DTO 的生成阶段产出，不在本联合内。
 */
export type MetadataValidationRule =
  | 'unknownFormat'
  | 'formatTypeMismatch'
  | 'formatOnRelation'
  | 'readonlyOnRelation'
  | 'missingFormatConfig'
  | 'invalidFormatConfig'
  | 'invalidRange'
  | 'missingEnum'
  | 'invalidEnumConfig'
  | 'duplicateEnum'
  | 'enumOptionsMismatch'
  | 'invalidOptionsConfig'
  | 'cardinalityConflict'
  | 'unsupportedRepositorySyncType'
  | 'missingQueryCacheAdapter'
  | 'invalidPermissions'
  | 'invalidAccess'
  | 'invalidManualOrder'
  | 'invalidCheck'
  | 'invalidIndexWhere'
  | 'invalidExclusion'
  | 'invalidGeneratedColumn'
  | 'invalidAdvancedIndex'
  | 'reservedName';

/**
 * 关系目标解析规则。
 *
 * @remarks
 * 与 {@link MetadataValidationRule} 故意不合并：两者的产出方、产出时机和错误类型都不同。
 * 本联合由字段描述 DTO 的生成入口产出。
 */
export type RelationResolutionRule =
  'missingRelationPrimary' | 'multipleRelationPrimaries' | 'unsupportedRelationValueType';

/**
 * 单条元数据违规。
 */
export interface EntityMetadataValidationError {
  namespace: string;
  entity: string;
  field: string;
  rule: MetadataValidationRule;
  message: string;
}

/** 支持的 format kind 与其合法载体 PropertyType 的唯一真相源（AC#12 结构 fixture 共用）。 */
export const FIELD_FORMAT_CARRIERS = {
  plainText: [PropertyType.string],
  multilineText: [PropertyType.string],
  richText: [PropertyType.string],
  url: [PropertyType.string],
  email: [PropertyType.string],
  phone: [PropertyType.string],
  code: [PropertyType.string],
  color: [PropertyType.string],
  number: [PropertyType.number, PropertyType.integer],
  currency: [PropertyType.number],
  percentage: [PropertyType.number],
  rating: [PropertyType.number, PropertyType.integer],
  duration: [PropertyType.number, PropertyType.integer],
  dateTime: [PropertyType.date],
  singleSelect: [PropertyType.enum],
  multiSelect: [PropertyType.stringArray]
} as const satisfies Record<FieldFormat['kind'], readonly PropertyType[]>;

/** format kind 全集，顺序即声明顺序。 */
export const FIELD_FORMAT_KINDS = Object.keys(FIELD_FORMAT_CARRIERS) as readonly FieldFormat['kind'][];

/** 单值/多值冲突组合：这两组既是载体不匹配，也是明确的 cardinality 语义错误，优先报后者。 */
const CARDINALITY_CONFLICTS: readonly { kind: FieldFormat['kind']; type: PropertyType }[] = [
  { kind: 'multiSelect', type: PropertyType.enum },
  { kind: 'singleSelect', type: PropertyType.stringArray }
];

/**
 * `format` 配置键全集（不含 `kind` 本身）。
 *
 * @remarks
 * 注册期校验与字段描述 DTO 解析器共用同一份键名字典：前者判「这个 kind 不该有这个键」，
 * 后者判「这个键不属于协议、直接丢弃」。两边各写一份必然漂移。
 */
export type FieldFormatConfigKey =
  | 'colorSpace'
  | 'contentType'
  | 'currency'
  | 'display'
  | 'language'
  | 'max'
  | 'min'
  | 'scale'
  | 'schemes'
  | 'step'
  | 'timezone'
  | 'unit';

/**
 * 各 kind 允许出现的配置键（不含 `kind` 本身）。
 *
 * @remarks
 * 值类型保持 `readonly string[]` 而非字面量元组：调用方需要用任意 `string` 做 `includes`
 * 判存，收窄成字面量只会逼出一堆断言。
 */
export const FIELD_FORMAT_CONFIG_KEYS: Record<FieldFormat['kind'], readonly string[]> = {
  plainText: [],
  multilineText: [],
  richText: ['contentType'],
  url: ['schemes'],
  email: [],
  phone: [],
  code: ['language'],
  color: ['colorSpace'],
  number: ['min', 'max', 'step'],
  currency: ['currency', 'min', 'max', 'step'],
  percentage: ['scale', 'min', 'max', 'step'],
  rating: ['min', 'max', 'step'],
  duration: ['unit', 'min', 'max', 'step'],
  dateTime: ['timezone', 'display'],
  singleSelect: [],
  multiSelect: []
};

const CURRENCY_RE = /^[A-Z]{3}$/;
const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*$/;
const OPTION_DISPLAY_KEYS: readonly string[] = ['label', 'color', 'disabled'];
const NUMERIC_CONFIG_KEYS: readonly string[] = ['min', 'max', 'step'];

/** `enum` / `options` 的合法载体 PropertyType（类型层只有 `EnumProperty` 与 `StringArrayProperty` 声明这两个键）。 */
const ENUM_CARRIER_TYPES: readonly string[] = [PropertyType.enum, PropertyType.stringArray];

/** 校验 `schemes` 数组语法，并按 ASCII 小写判重（US-019 D1：重复即拒绝，本层不做归一化）。 */
const invalidSchemes = (value: unknown): string | null => {
  if (!Array.isArray(value) || firstArrayHole(value) !== undefined) return '必须是字符串数组';
  const bad = value.filter(item => typeof item !== 'string' || !SCHEME_RE.test(item));
  // 判重排在语法之后：语法非法时小写化没有意义，且同一 format 只产出一条错误，先报更具体的那条
  if (bad.length > 0) return `包含非法 scheme ${JSON.stringify(bad)}`;
  // 与 `validateFieldValue()` 比对协议时的小写口径同源，否则会「注册期放行、值校验视作同一协议」
  const lowered = (value as readonly string[]).map(item => item.toLowerCase());
  const duplicates = [...new Set(lowered.filter((item, index) => lowered.indexOf(item) !== index))];
  return duplicates.length > 0 ? `存在大小写重复的 scheme ${JSON.stringify(duplicates)}` : null;
};

/** 校验单个配置键的值语义，返回错误描述或 `null`。 */
const invalidConfigValue = (key: string, value: unknown): string | null => {
  if (key === 'schemes') return invalidSchemes(value);
  if (key === 'currency') {
    return typeof value === 'string' && CURRENCY_RE.test(value) ? null : '必须是 ISO 4217 形状的三位大写代码';
  }
  if (key === 'language' || key === 'timezone') {
    return typeof value === 'string' && value.length > 0 ? null : '必须是非空字符串';
  }
  const literals = formatConfigLiteralsOf(key);
  if (literals) {
    return typeof value === 'string' && literals.includes(value) ? null : `必须是 ${literals.join(' | ')} 之一`;
  }
  if (NUMERIC_CONFIG_KEYS.includes(key)) {
    return typeof value === 'number' ? null : '必须是数字';
  }
  return null;
};

/** 校验数值范围语义（`min/max/step` 与 percentage 固有值域）。 */
const invalidRangeMessage = (format: Record<string, unknown>): string | null => {
  const nums = NUMERIC_CONFIG_KEYS.map(key => ({ key, value: format[key] })).filter(
    (item): item is { key: string; value: number } => typeof item.value === 'number'
  );
  const nonFinite = nums.find(item => !Number.isFinite(item.value));
  if (nonFinite) return `${nonFinite.key} 必须是有限数`;

  const min = typeof format['min'] === 'number' ? format['min'] : undefined;
  const max = typeof format['max'] === 'number' ? format['max'] : undefined;
  const step = typeof format['step'] === 'number' ? format['step'] : undefined;

  if (step !== undefined && step <= 0) return 'step 必须大于 0';
  if (min !== undefined && max !== undefined && min > max) return `min (${min}) 不能大于 max (${max})`;

  const domain = typeof format['scale'] === 'string' ? percentageDomainOf(format['scale']) : undefined;
  if (domain) {
    const outside = [min, max].filter(value => value !== undefined && (value < domain[0] || value > domain[1]));
    if (outside.length > 0) {
      return `min/max ${JSON.stringify(outside)} 超出 scale ${String(format['scale'])} 的固有值域 [${domain[0]}, ${domain[1]}]`;
    }
  }

  if (format['kind'] !== 'rating') return null;
  if (min === undefined || max === undefined || step === undefined) return null;
  if (min >= max) return `rating 要求 min (${min}) 小于 max (${max})`;
  return isStepAligned((max - min) / step) ? null : `rating 端点无法按 step ${step} 对齐`;
};

/** 违规收集器，保证同一字段同一 rule 最多一条。 */
class ViolationCollector {
  private readonly errors: EntityMetadataValidationError[] = [];
  private readonly seen = new Set<string>();

  constructor(
    private readonly namespace: string,
    private readonly entity: string
  ) {}

  add(field: string, rule: MetadataValidationRule, message: string): void {
    const key = `${field}\0${rule}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.errors.push({ namespace: this.namespace, entity: this.entity, field, rule, message: `${field}: ${message}` });
  }

  drain(): EntityMetadataValidationError[] {
    return this.errors;
  }
}

/**
 * 判定 format 违规，命中即停。
 *
 * @param format - 原始 `format` 值（可能是任意 `unknown` 形状）
 * @param type - 载体属性的 `PropertyType`；载体是关系时为 `undefined`
 */
const detectFormatViolation = (
  format: unknown,
  type: string | undefined
): { rule: MetadataValidationRule; message: string } | null => {
  if (!isPlainRecord(format)) return { rule: 'invalidFormatConfig', message: 'format 必须是普通对象' };
  const kind = format['kind'];
  if (typeof kind !== 'string') return { rule: 'invalidFormatConfig', message: 'format 缺少字符串 kind' };
  if (type === undefined) return { rule: 'formatOnRelation', message: '关系不接受 format 声明' };

  // `kind` 是未受信字符串，必须走 lookupOwn：直接索引会把 `toString` / `__proto__` / `constructor`
  // 取成原型链上的成员，绕过 unknownFormat 后在下面的 `.includes()` 上抛 TypeError，
  // 违反本模块「畸形输入只转违规」的契约
  const allowed = lookupOwn(FIELD_FORMAT_CONFIG_KEYS, kind);
  if (!allowed) return { rule: 'unknownFormat', message: `未知的 format.kind "${kind}"` };

  const conflict = CARDINALITY_CONFLICTS.find(item => item.kind === kind && item.type === type);
  if (conflict) {
    return { rule: 'cardinalityConflict', message: `format "${kind}" 与 PropertyType "${type}" 的单值/多值语义冲突` };
  }

  const carriers = FIELD_FORMAT_CARRIERS[kind as FieldFormat['kind']] as readonly string[];
  if (!carriers.includes(type)) {
    return { rule: 'formatTypeMismatch', message: `format "${kind}" 不能用在 PropertyType "${type}" 上` };
  }

  const missing = missingFormatConfigKeys(kind, format);
  if (missing.length > 0) {
    return { rule: 'missingFormatConfig', message: `format "${kind}" 缺少必填配置 ${missing.join('、')}` };
  }

  const unknownKeys = Object.keys(format).filter(key => key !== 'kind' && !allowed.includes(key));
  if (unknownKeys.length > 0) {
    return { rule: 'invalidFormatConfig', message: `format "${kind}" 不接受配置键 ${unknownKeys.join('、')}` };
  }

  const badKey = allowed
    .filter(key => key in format)
    .map(key => ({ key, reason: invalidConfigValue(key, format[key]) }))
    .find(item => item.reason !== null);
  if (badKey) return { rule: 'invalidFormatConfig', message: `format "${kind}" 的 ${badKey.key} ${badKey.reason}` };

  const range = invalidRangeMessage(format);
  return range ? { rule: 'invalidRange', message: `format "${kind}" 的 ${range}` } : null;
};

/** 校验 `enum` 声明本身，返回是否可继续判定重复值与 options 子集。 */
const validateEnumDeclaration = (
  collector: ViolationCollector,
  name: string,
  declared: unknown
): readonly string[] | null => {
  // `some` 跳过空位：`['draft', , 'published']` 这类笔误要在这里拒绝，否则字段描述里带着空位、无法 JSON 往返
  const isStringList =
    Array.isArray(declared) &&
    firstArrayHole(declared) === undefined &&
    declared.every(item => typeof item === 'string');
  if (!isStringList) {
    collector.add(name, 'invalidEnumConfig', 'enum 必须是字符串数组');
    return null;
  }
  const values = declared as readonly string[];
  const duplicates = [...new Set(values.filter((item, index) => values.indexOf(item) !== index))];
  if (duplicates.length > 0) {
    collector.add(name, 'duplicateEnum', `enum 存在重复值 ${JSON.stringify(duplicates)}`);
    return null;
  }
  return values;
};

/** 校验 `options` 声明本身，返回是否可继续判定键越界。 */
const validateOptionsDeclaration = (collector: ViolationCollector, name: string, declared: unknown): boolean => {
  if (!isPlainRecord(declared)) {
    collector.add(name, 'invalidOptionsConfig', 'options 必须是普通对象');
    return false;
  }
  const bad = Object.entries(declared).find(([, display]) => {
    if (!isPlainRecord(display)) return true;
    if (Object.keys(display).some(key => !OPTION_DISPLAY_KEYS.includes(key))) return true;
    if ('label' in display && typeof display['label'] !== 'string') return true;
    if ('color' in display && typeof display['color'] !== 'string') return true;
    return 'disabled' in display && typeof display['disabled'] !== 'boolean';
  });
  if (bad) {
    collector.add(name, 'invalidOptionsConfig', `options["${bad[0]}"] 展示项非法`);
    return false;
  }
  return true;
};

/** 判定该属性是否必须声明非空 `enum`。 */
const requiresEnum = (property: Record<string, unknown>): boolean => {
  if (property['type'] === PropertyType.enum) return true;
  if (property['type'] !== PropertyType.stringArray) return false;
  const format = property['format'];
  const multiSelect = isPlainRecord(format) && format['kind'] === 'multiSelect';
  return multiSelect || 'options' in property;
};

/**
 * 校验 `enum` / `options` 的载体合法性。
 *
 * @returns 是否继续判定 enum 族内容。非载体类型一律 `false`：带了这两个键的已记违规，
 * 没带的本来就无内容可判——两种情况都不该再往下走。
 *
 * @remarks
 * 类型层只有 `EnumProperty` 与 `StringArrayProperty` 声明这两个键。绕过 TypeScript 后
 * 一个 `number` 属性带上 `enum` 会一路进到描述器，`validateFieldValue()` 还会拿数字去比枚举成员。
 */
const continueAfterEnumCarrier = (
  collector: ViolationCollector,
  property: Record<string, unknown>,
  name: string
): boolean => {
  if (ENUM_CARRIER_TYPES.includes(String(property['type']))) return true;
  const carriers = ENUM_CARRIER_TYPES.join(' | ');
  if ('enum' in property) {
    collector.add(name, 'invalidEnumConfig', `enum 只能声明在 ${carriers} 属性上`);
  }
  if ('options' in property) {
    collector.add(name, 'invalidOptionsConfig', `options 只能声明在 ${carriers} 属性上`);
  }
  return false;
};

/** 校验 `enum` 与 `options` 族规则，与 format 族相互独立。 */
const validateEnumAndOptions = (collector: ViolationCollector, property: Record<string, unknown>): void => {
  const name = String(property['name']);
  if (!continueAfterEnumCarrier(collector, property, name)) return;

  const hasEnum = 'enum' in property;
  const values = hasEnum ? validateEnumDeclaration(collector, name, property['enum']) : null;

  if (requiresEnum(property) && (!hasEnum || (values !== null && values.length === 0))) {
    collector.add(name, 'missingEnum', '必须声明非空 enum');
  }

  if (!('options' in property)) return;
  if (!validateOptionsDeclaration(collector, name, property['options'])) return;
  if (values === null) return;

  const outside = Object.keys(property['options'] as Record<string, unknown>).filter(key => !values.includes(key));
  if (outside.length > 0) {
    collector.add(name, 'enumOptionsMismatch', `options 的键 ${JSON.stringify(outside)} 不在 enum 内`);
  }
};

/** `Object.prototype` 上的原型访问器键。 */
const PROTOTYPE_ACCESSOR_KEY = '__proto__';

/**
 * 字段名与物理列名不能是 `__proto__`。
 *
 * @remarks
 * 写入链路每一层（创建 / 更新归一化、适配器的值转换、实体实例）都按对象键读写字段：
 * 按键赋值会命中原型 setter，字符串值被静默丢弃（INSERT 少一列、UPDATE 报空补丁），对象值改写原型。
 */
const validateReservedName = (collector: ViolationCollector, name: string, raw: Record<string, unknown>): void => {
  if (name !== PROTOTYPE_ACCESSOR_KEY && raw['columnName'] !== PROTOTYPE_ACCESSOR_KEY) return;
  collector.add(
    name,
    'reservedName',
    `'${PROTOTYPE_ACCESSOR_KEY}' 不能用作字段名或物理列名：它是对象的原型访问器，按键写入会被吞掉或改写原型`
  );
};

/** 校验单个属性/计算属性。 */
const validateProperty = (collector: ViolationCollector, property: EntityPropertyMetadata): void => {
  const raw = property as unknown as Record<string, unknown>;
  const name = String(raw['name']);
  validateReservedName(collector, name, raw);
  if ('format' in raw) {
    const violation = detectFormatViolation(raw['format'], String(raw['type']));
    if (violation) collector.add(name, violation.rule, violation.message);
  }
  validateEnumAndOptions(collector, raw);
};

/** 校验单个关系。 */
const validateRelation = (collector: ViolationCollector, relation: EntityRelationMetadata): void => {
  const raw = relation as unknown as Record<string, unknown>;
  const name = String(raw['name']);
  validateReservedName(collector, name, raw);
  if ('format' in raw) {
    const violation = detectFormatViolation(raw['format'], undefined);
    if (violation) collector.add(name, violation.rule, violation.message);
  }
  if ('readonly' in raw) {
    collector.add(name, 'readonlyOnRelation', '关系不接受 readonly 声明，DTO 恒输出 readonly: true');
  }
};

/**
 * 判定 QueryCache 生效时库级 `sync` 上缺了哪一侧的适配器。
 *
 * @remarks
 * `RxDB.init()` 只从 `rxdb.config.sync` 取适配器名喂给 `#local_adapter_sub` / `#remote_adapter_sub`，
 * 实体装饰器上的 `sync.remote.adapter` 一个字都不读。缺哪一侧，对应的 `xxxAdapter$` 就停在初值 `''`
 * 被 `filter(Boolean)` 吞掉，而 `Repository` 组主仓储流用的是 `combineLatest` —— 一条输入流不发射，
 * 整条流就不发射：`find()` 既不产出结果也不报错，页面停在加载态。
 */
const missingQueryCacheAdapterSides = (databaseSync: SyncOptions | undefined): readonly string[] =>
  [databaseSync?.local?.adapter ? null : 'local', databaseSync?.remote?.adapter ? null : 'remote'].filter(
    (side): side is string => side !== null
  );

/**
 * 校验生效的同步策略与仓储类型、库级适配器注册的组合。
 *
 * @param collector - 违规收集器
 * @param metadata - 实体元数据
 * @param resolver - 实体同步配置解析器；按它给出的**生效**配置校验
 * @param isSyncTypeUnsupported - 仓储级限制查询；省略即「核心不认识任何仓储限制」
 *
 * @remarks
 * 两条判定都只看元数据与数据库级配置，不需要适配器实例，因此同归配置期（US-020 D12）。
 *
 * `unsupportedRepositorySyncType`：由仓储自己声明，核心只负责把声明翻成违规条目 ——
 * 「哪种仓储撑不住哪种同步策略」是仓储实现的知识，核心没有判据。见
 * {@link SyncTypeRestrictionLookup}。
 *
 * `missingQueryCacheAdapter`：见 {@link missingQueryCacheAdapterSides}。两条规则判的是两件事
 * （适配器在不在、仓储撑不撑得住这种策略），同一实体上可以同时成立，各报一条。
 */
const validateSyncStrategy = (
  collector: ViolationCollector,
  metadata: EntityMetadata,
  resolver: EntitySyncResolver,
  isSyncTypeUnsupported: SyncTypeRestrictionLookup | undefined
): void => {
  const sync = resolver.resolve(metadata);
  if (!sync) return;

  validateRepositorySyncSupport(collector, metadata, sync.type, isSyncTypeUnsupported);
  if (sync.type !== SyncType.QueryCache) return;

  // 适配器只从库级 sync 注册，实例覆盖与实体声明一样不参与注册
  const missing = missingQueryCacheAdapterSides(resolver.databaseSync);
  if (missing.length > 0) {
    const sides = missing.join(' 与 ');
    const streams = missing.map(side => `${side}Adapter$`).join(' / ');
    collector.add(
      'sync',
      'missingQueryCacheAdapter',
      `SyncType.QueryCache 生效，但库级 sync 未注册 ${sides} 适配器。` +
        `RxDB.init() 只读 rxdb.config.sync 来注册适配器，实体级 sync 上的 adapter 名不参与注册；` +
        `缺这一侧时 ${streams} 一次都不发射，该实体的查询会永远挂起——不产出、不报错、也不超时。` +
        `请在库级 sync 上补齐 ${sides}。`
    );
  }
};

/**
 * 查询某个仓储撑不撑得住某种同步策略。
 *
 * 返回**不支持的理由**（会原样拼进违规消息），支持时返回 `undefined`。
 *
 * @remarks
 * 这是核心唯一一处「同步策略与仓储的兼容性」入口，也是它故意不知道的那部分知识：
 * 哪种仓储在哪种策略下会坏、怎么坏、改用什么，只有仓储实现清楚。核心拿着这个查询
 * 把声明翻成注册期违规，仅此而已 —— 换言之，插件注册的仓储与核心内置的仓储在这条
 * 规则上走同一条路，核心不需要认识任何具体仓储名。
 *
 * 实现方是 {@link IRepositoryConfig.unsupportedSyncTypes}，由 `EntityManager.init()`
 * 从仓储注册表里现取。
 *
 * @param repository - 实体声明的仓储名（`EntityMetadata.repository`）
 * @param type - 该实体生效的同步策略
 * @returns 不支持时返回理由文本，支持时返回 `undefined`
 */
export type SyncTypeRestrictionLookup = (repository: string, type: SyncType) => string | undefined;

/** `SyncType` 的值 → 枚举键名，让违规消息里写 `SyncType.QueryCache` 而不是裸值 `querycache`。 */
const SYNC_TYPE_NAMES = new Map<SyncType, string>(
  Object.entries(SyncType).map(([key, value]) => [value as SyncType, key])
);

/** 把仓储声明的同步策略限制翻成违规条目。 */
const validateRepositorySyncSupport = (
  collector: ViolationCollector,
  metadata: EntityMetadata,
  type: SyncType,
  isSyncTypeUnsupported: SyncTypeRestrictionLookup | undefined
): void => {
  const reason = isSyncTypeUnsupported?.(metadata.repository, type);
  if (reason === undefined) return;
  const typeName = SYNC_TYPE_NAMES.get(type) ?? type;
  collector.add(
    'sync',
    'unsupportedRepositorySyncType',
    `${metadata.repository} 不支持 SyncType.${typeName}：${reason}`
  );
};

/**
 * 不支持的权限值各自的原因
 *
 * @remarks
 * 这两个值都是「看起来该有」的：只报「非法」会让声明者以为是拼写问题，换个写法再试。
 */
const UNSUPPORTED_PERMISSION_REASONS: ReadonlyMap<unknown, string> = new Map([
  ['none', "'none'（谁都不许写）不受支持：真正的不可变要靠 SQL 触发器兜底，门面一层挡不住同步、迁移与适配器直写"],
  [
    'user',
    "'user'（只许用户、不许系统）不受支持：系统写入走的是门面之下的适配器与执行器，这一层无从分辨某次写入是不是用户的意思"
  ]
]);

/**
 * 查询某个仓储撑不撑得住规则形式的写权限（US-029）。
 *
 * 返回**不支持的理由**（会原样拼进违规消息），支持时返回 `undefined`。
 *
 * @remarks
 * 与 {@link SyncTypeRestrictionLookup} 同一个理由由仓储声明：「哪种仓储的写绕开了门面写入口」是仓储实现的知识，
 * 核心不认识任何具体仓储名。实现方是 {@link IRepositoryConfig.unsupportedPermissionRules}。
 *
 * @param repository - 实体声明的仓储名（`EntityMetadata.repository`）
 * @returns 不支持时返回理由文本，支持时返回 `undefined`
 */
export type PermissionRuleRestrictionLookup = (repository: string) => string | undefined;

/**
 * 元数据校验要核对的实例配置（US-039）：只用到库级作用域
 *
 * @remarks
 * 传实例的 `rxdb.config` 即可；`access` 缺省表示实例没给库级作用域键。
 */
export interface EntityMetadataValidationInstance {
  /** 实例的 `RxDBOptions.access` */
  readonly access?: { readonly scope: string } | undefined;
}

/** 判定规则形式能不能落在这个实体上要用到的上下文 */
interface PermissionRuleContext {
  readonly metadata: EntityMetadata;
  /** 实体生效的同步配置；不知道（没传库级配置、实体也没声明）时为 `undefined` */
  readonly sync: SyncOptions | undefined;
  readonly isPermissionRuleUnsupported: PermissionRuleRestrictionLookup | undefined;
}

/** 规则形式 `{ requires }` 自身的形状违规；合法为 `null` */
const ruleShapeIssue = (rule: Record<string, unknown>): string | null => {
  const unknownKeys = Object.keys(rule).filter(key => key !== 'requires');
  if (unknownKeys.length > 0) return `规则不接受键 ${unknownKeys.join('、')}：只有 requires`;
  const { requires } = rule;
  if (typeof requires === 'string' && requires.length > 0) return null;
  return `规则的 requires 必须是非空字符串（权限名），实际为 ${String(JSON.stringify(requires))}`;
};

/**
 * 规则形式落不到这个实体上的原因；能落为 `null`
 *
 * @remarks
 * 前像要在本地主适配器的事务里读：remote-only 的写直接打远端，QueryCache 的写逐条 remote-then-local，
 * 两者都没有那个事务。生效配置未知（只校验装饰器声明）时不判主端，留给 `RxDB.init()` 按生效配置再判。
 */
const ruleTargetIssue = ({ metadata, sync, isPermissionRuleUnsupported }: PermissionRuleContext): string | null => {
  if (metadata.access === undefined) return '规则形式要求实体声明 access.scope：没有作用域就无从按行判定';
  const reason = isPermissionRuleUnsupported?.(metadata.repository);
  if (reason !== undefined) return `${metadata.repository} 不支持规则形式的权限：${reason}`;
  if (sync === undefined) return null;
  if (sync.type === SyncType.QueryCache) {
    return '规则形式不支持 SyncType.QueryCache：QueryCache 的写逐条 remote-then-local，读不到本地事务里的持久化前像';
  }
  if (selectPrimaryAdapterKind(sync) === 'remote') {
    return '规则形式只支持本地主端：remote-only 的写直接打远端，没有读持久化前像的本地事务';
  }
  return null;
};

/** 校验一条规则形式的权限：形状在前，落点在后，同一操作只报一条 */
const validatePermissionRule = (
  collector: ViolationCollector,
  operation: string,
  rule: Record<string, unknown>,
  context: PermissionRuleContext
): void => {
  const issue = ruleShapeIssue(rule) ?? ruleTargetIssue(context);
  if (issue) collector.add(`permissions.${operation}`, 'invalidPermissions', issue);
};

/**
 * 校验写操作权限声明：普通对象、只含三个操作键、值是 `'both'` / `'system'` 或规则形式 `{ requires }`（US-029）。
 */
const validatePermissions = (collector: ViolationCollector, context: PermissionRuleContext): void => {
  const permissions: unknown = context.metadata.permissions;
  if (permissions === undefined) return;
  if (!isPlainRecord(permissions)) {
    collector.add('permissions', 'invalidPermissions', "必须是普通对象，形如 { update: 'system' }");
    return;
  }
  const operations: readonly string[] = ENTITY_OPERATIONS;
  const unknownKeys = Object.keys(permissions).filter(key => !operations.includes(key));
  if (unknownKeys.length > 0) {
    collector.add(
      'permissions',
      'invalidPermissions',
      `不接受键 ${unknownKeys.join('、')}：只有 ${ENTITY_OPERATIONS.join(' / ')} 三个写操作`
    );
  }
  for (const operation of ENTITY_OPERATIONS) {
    const value = permissions[operation];
    if (value === 'both' || value === 'system') continue;
    if (isPlainRecord(value)) {
      validatePermissionRule(collector, operation, value, context);
      continue;
    }
    const reason =
      UNSUPPORTED_PERMISSION_REASONS.get(value) ??
      `取值 ${JSON.stringify(value)} 非法：只能是 'both'、'system' 或 { requires: '<权限名>' }`;
    collector.add(`permissions.${operation}`, 'invalidPermissions', reason);
  }
};

/** 作用域属性允许的类型：作用域键是字符串 */
const SCOPE_PROPERTY_TYPES: ReadonlySet<string> = new Set([PropertyType.string, PropertyType.uuid]);

/** 一条作用域声明违规：落在哪个键上、为什么 */
interface AccessIssue {
  readonly field: string;
  readonly message: string;
}

/** `access.scope` 取库级作用域的写法（US-039） */
const DATABASE_SCOPE = 'database';

/** `access.scope` 自身的形状违规；合法为 `null` */
const scopeShapeIssue = (scope: unknown): AccessIssue | null => {
  if (scope === DATABASE_SCOPE) return null;
  if (!isPlainRecord(scope)) {
    return {
      field: 'access.scope',
      message:
        `scope 只能是 '${DATABASE_SCOPE}'（取库级作用域）或普通对象 { property, prefix }（按行的属性取），` +
        `实际为 ${JSON.stringify(scope)}`
    };
  }
  const unknownKeys = Object.keys(scope).filter(key => key !== 'property' && key !== 'prefix');
  if (unknownKeys.length > 0) {
    return {
      field: 'access.scope',
      message: `不接受键 ${unknownKeys.join('、')}：只有 property / prefix；要取库级作用域写 scope: '${DATABASE_SCOPE}'`
    };
  }
  if (typeof scope['property'] !== 'string' || scope['property'].length === 0) {
    return {
      field: 'access.scope.property',
      message: `property 必须是非空字符串，实际为 ${JSON.stringify(scope['property'])}`
    };
  }
  if (scope['prefix'] !== undefined && typeof scope['prefix'] !== 'string') {
    return { field: 'access.scope.prefix', message: `prefix 必须是字符串，实际为 ${JSON.stringify(scope['prefix'])}` };
  }
  return null;
};

/** `access` 的形状违规；合法为 `null` */
const accessShapeIssue = (access: unknown): AccessIssue | null => {
  if (!isPlainRecord(access)) {
    return { field: 'access', message: "必须是普通对象，形如 { scope: { property: 'tenantId', prefix: 'tenant:' } }" };
  }
  const unknownKeys = Object.keys(access).filter(key => key !== 'scope');
  if (unknownKeys.length > 0) return { field: 'access', message: `不接受键 ${unknownKeys.join('、')}：只有 scope` };
  if (access['scope'] === undefined)
    return { field: 'access.scope', message: "缺 scope，形如 { property: 'tenantId' }" };
  return scopeShapeIssue(access['scope']);
};

/**
 * 作用域属性的违规；合法为 `null`
 *
 * @remarks
 * 作用域键要能从落库的行里原样读回来比对：计算属性不落库，外键列由关系生成、不归作用域声明管，
 * 可空的行没有作用域可判，密文与授权快照里的作用域键对不上。
 */
const scopePropertyIssue = (metadata: EntityMetadata, name: string): string | null => {
  if (metadata.computedPropertyMap.has(name)) return `${name} 是计算属性：作用域要从落库的行里读`;
  if (metadata.isForeignKey(name)) return `${name} 是关系生成的外键列，不是普通属性`;
  const property = metadata.propertyMap.get(name);
  if (!property) return `属性 ${name} 不存在（含继承）`;
  if (!SCOPE_PROPERTY_TYPES.has(property.type)) {
    return `属性 ${name} 是 ${String(property.type)}：作用域属性只能是 string 或 uuid`;
  }
  if (property.nullable) return `属性 ${name} 可空（nullable）：没有作用域的行无从判定`;
  if ((property as { encrypted?: boolean }).encrypted === true) {
    return `属性 ${name} 加密（encrypted）：密文对不上授权快照里的作用域键`;
  }
  return null;
};

/**
 * 库级作用域落不到这个实例上的原因；能落为 `null`（US-039）
 *
 * @remarks
 * 不按实例校验（只校验装饰器声明）时不判：作用域键属于打开库的那个实例，不在实体元数据里。
 */
const databaseScopeIssue = (instance: EntityMetadataValidationInstance | undefined): string | null => {
  if (instance === undefined) return null;
  const scope = instance.access?.scope;
  if (typeof scope === 'string' && scope.length > 0) return null;
  return (
    `实体取库级作用域（scope: '${DATABASE_SCOPE}'），实例却没给作用域键：` +
    `打开库时在 RxDBOptions.access.scope 里给出，如 'team:<teamId>'`
  );
};

/** 校验行所属作用域的声明（US-029、US-039）：形状在前，属性或实例的作用域键在后 */
const validateAccess = (
  collector: ViolationCollector,
  metadata: EntityMetadata,
  instance: EntityMetadataValidationInstance | undefined
): void => {
  const access: unknown = metadata.access;
  if (access === undefined) return;
  const issue = accessShapeIssue(access);
  if (issue) {
    collector.add(issue.field, 'invalidAccess', issue.message);
    return;
  }
  const scope = (access as { scope: { property: string } | typeof DATABASE_SCOPE }).scope;
  const scopeIssue =
    scope === DATABASE_SCOPE ? databaseScopeIssue(instance) : scopePropertyIssue(metadata, scope.property);
  if (scopeIssue) {
    collector.add(scope === DATABASE_SCOPE ? 'access.scope' : 'access.scope.property', 'invalidAccess', scopeIssue);
  }
};

/** 手动排序键所在的字段名；固定，不可配置 */
const MANUAL_ORDER_FIELD = 'sortOrder';

/** `sortOrder` 字段声明上逐条可判的违规：全部收齐，不在第一条就停 */
const manualOrderFieldIssues = (property: EntityPropertyMetadata): readonly string[] => {
  const issues: string[] = [];
  if (property.type !== PropertyType.string) issues.push(`必须是 string，实际为 ${String(property.type)}`);
  if (property.readonly) issues.push('不能是 readonly：重排要改写它');
  if (property.nullable) issues.push('不能 nullable：NULL 不是合法排序键，建表须为 NOT NULL');
  if (property.encrypted) issues.push('不能 encrypted：密文不能排序与区间比较');
  return issues;
};

/** 不能作分组字段的列类型：取值不是可比较的标量 */
const UNGROUPABLE_PROPERTY_TYPES: ReadonlySet<string> = new Set([
  PropertyType.json,
  PropertyType.keyValue,
  PropertyType.stringArray,
  PropertyType.numberArray,
  PropertyType.binary
]);

/**
 * 声明形状：`true` 或只含 `groupBy`（字段名字符串数组）的普通对象
 *
 * @returns 分组字段；形状不对时为违规消息
 */
const manualOrderGroupBy = (declared: unknown): readonly string[] | string => {
  if (declared === true) return [];
  if (!isPlainRecord(declared)) return `必须是 true 或 { groupBy: [...] }，实际为 ${JSON.stringify(declared)}`;
  const unknownKeys = Object.keys(declared).filter(key => key !== 'groupBy');
  if (unknownKeys.length > 0) return `不接受键 ${unknownKeys.join('、')}：只有 groupBy`;
  const { groupBy } = declared;
  // `every` 跳过空位：不先判空位，后面逐字段校验会从空位读出 undefined 而抛 TypeError，不再是聚合违规
  const isFieldList =
    Array.isArray(groupBy) &&
    firstArrayHole(groupBy) === undefined &&
    groupBy.every(field => typeof field === 'string');
  if (!isFieldList) return `groupBy 必须是字段名字符串数组，实际为 ${JSON.stringify(groupBy)}`;
  return groupBy;
};

/** 关系名本身不是列：多对一关系指给它的外键列，其他关系没有可分组的列 */
const relationGroupIssue = (metadata: EntityMetadata, field: string): string => {
  const foreignKey = [...metadata.foreignKeyRelationMap].find(([, relation]) => relation.name === field)?.[0];
  return foreignKey ? `是关系名，请改用外键列 ${foreignKey}` : '是关系名：只有多对一关系的外键列能作分组字段';
};

/** 单个分组字段的违规；合法为 `null` */
const groupFieldIssue = (metadata: EntityMetadata, field: string): string | null => {
  if (field === 'id') return '不能是主键：每组只会有一行';
  if (field === MANUAL_ORDER_FIELD) return '不能是 sortOrder 自身';
  if (field.includes('.')) return '不能是关系路径：分组字段必须是实体自身的列';
  if (metadata.computedPropertyMap.has(field)) return '不能是计算字段：分组取值要落库';
  if (metadata.relationMap.has(field)) return relationGroupIssue(metadata, field);
  if (metadata.isForeignKey(field)) return null;
  const property = metadata.propertyMap.get(field);
  if (!property) return '字段不存在';
  if (property.readonly) return '不能是 readonly：跨组移动要改写它';
  if (property.encrypted) return '不能是 encrypted 列：密文不能按组过滤与排序';
  if (UNGROUPABLE_PROPERTY_TYPES.has(property.type)) return `不能是 ${String(property.type)} 列：只支持标量列`;
  return null;
};

/** 分组字段逐个校验，违规报在 `manualOrder.groupBy.<字段>` 上 */
const validateGroupFields = (collector: ViolationCollector, metadata: EntityMetadata, groupBy: readonly string[]) => {
  const seen = new Set<string>();
  for (const field of groupBy) {
    const issue = seen.has(field) ? '重复声明' : groupFieldIssue(metadata, field);
    seen.add(field);
    if (issue) collector.add(`manualOrder.groupBy.${field}`, 'invalidManualOrder', issue);
  }
};

/** `sortOrder` 是可写、非空、非计算的 string 字段 */
const validateSortOrderField = (collector: ViolationCollector, metadata: EntityMetadata): void => {
  if (metadata.computedPropertyMap.has(MANUAL_ORDER_FIELD)) {
    collector.add(MANUAL_ORDER_FIELD, 'invalidManualOrder', '不能是计算字段：排序键要落库');
    return;
  }
  const property = metadata.propertyMap.get(MANUAL_ORDER_FIELD);
  if (!property) {
    collector.add(MANUAL_ORDER_FIELD, 'invalidManualOrder', '启用 manualOrder 的实体缺少 sortOrder 字段声明');
    return;
  }
  // 收集器按 (field, rule) 去重，同字段多处违规并进一条消息
  const issues = manualOrderFieldIssues(property);
  if (issues.length > 0) collector.add(MANUAL_ORDER_FIELD, 'invalidManualOrder', issues.join('；'));
};

/**
 * 校验手动排序声明：形状为 `true` / `{ groupBy }`，分组字段是自身可写标量列，`sortOrder` 合法。
 *
 * @remarks
 * 只在启用时看字段：未声明但恰好有可空 `sortOrder` 的实体（如树实体）不受影响（US-028 AC#10）。
 */
const validateManualOrder = (collector: ViolationCollector, metadata: EntityMetadata): void => {
  const declared: unknown = metadata.manualOrder;
  if (declared === undefined || declared === false) return;
  const groupBy = manualOrderGroupBy(declared);
  if (typeof groupBy === 'string') {
    collector.add('manualOrder', 'invalidManualOrder', groupBy);
    return;
  }
  validateGroupFields(collector, metadata, groupBy);
  validateSortOrderField(collector, metadata);
};

/** 稳定排序：namespace → entity → field → rule。 */
const compareViolations = (a: EntityMetadataValidationError, b: EntityMetadataValidationError): number =>
  a.namespace.localeCompare(b.namespace) ||
  a.entity.localeCompare(b.entity) ||
  a.field.localeCompare(b.field) ||
  a.rule.localeCompare(b.rule);

/**
 * 校验 CHECK 声明（US-030 AC#9 / AC#15）。
 *
 * @remarks
 * 判定全部委托给 {@link compileCheckConstraint}：它能编译过去就说明操作符在白名单内、
 * 字段是实体自身标量列、字面量与列类型匹配且不超值域、约束名合法且不超 63 字节。
 * 编译抛出的原因原样进违规消息——「转不动就拒绝」的拒绝理由就是校验结论。
 */
const validateChecks = (collector: ViolationCollector, metadata: EntityMetadata): void => {
  metadata.checkMap.forEach(check => {
    try {
      compileCheckConstraint(metadata, check);
    } catch (error) {
      collector.add(check.name, 'invalidCheck', error instanceof Error ? error.message : String(error));
    }
  });
};

/**
 * 校验条件唯一索引的 `where`（US-030 阶段 B，AC#9 / AC#15）。
 *
 * @remarks
 * 与 {@link validateChecks} 同口径：判定委托给 {@link compileConditionalUniqueIndex}，
 * 编译抛出的原因原样进违规消息（没有 `unique`、列不存在、where 不在单行白名单内、名字非法）。
 */
const validateIndexWheres = (collector: ViolationCollector, metadata: EntityMetadata): void => {
  conditionalUniqueIndexesOf(metadata)
    .filter(index => !isAdvancedIndex(metadata, index))
    .forEach(index => {
      try {
        compileConditionalUniqueIndex(metadata, index);
      } catch (error) {
        collector.add(index.name, 'invalidIndexWhere', error instanceof Error ? error.message : String(error));
      }
    });
};

/**
 * 校验区间排他声明（US-030 阶段 C，AC#15）。
 *
 * @remarks
 * 与 {@link validateChecks} 同口径：判定委托给 {@link compileExclusionConstraint}。
 */
const validateExclusions = (collector: ViolationCollector, metadata: EntityMetadata): void => {
  metadata.exclusionMap.forEach(exclusion => {
    try {
      compileExclusionConstraint(metadata, exclusion);
    } catch (error) {
      collector.add(exclusion.name, 'invalidExclusion', error instanceof Error ? error.message : String(error));
    }
  });
};

const validateGeneratedColumns = (collector: ViolationCollector, metadata: EntityMetadata): void => {
  if (!(metadata.generatedColumnMap instanceof Map)) {
    collector.add('generatedColumnMap', 'invalidGeneratedColumn', '生成列元数据尚未规范化：缺少必备 Map');
    return;
  }
  metadata.generatedColumnMap.forEach((column, field) => {
    try {
      if (field.startsWith('$generatedColumns:')) throw new Error('generatedColumns 必须是生成列声明数组');
      if (field.startsWith('generatedColumns[') && isPlainRecord(column) && typeof column['name'] === 'string') {
        throw new Error(`同一层生成列名称重复：${column['name']}`);
      }
      compileGeneratedColumn(metadata, column, 'postgres');
    } catch (error) {
      const name = field.startsWith('$generatedColumns:') ? 'generatedColumns' : field;
      collector.add(name, 'invalidGeneratedColumn', error instanceof Error ? error.message : String(error));
    }
  });
};

const validateAdvancedIndexes = (collector: ViolationCollector, metadata: EntityMetadata): void => {
  advancedIndexesOf(metadata).forEach(index => {
    try {
      const dialect = index.dialects?.length === 1 && index.dialects[0] === 'sqlite' ? 'sqlite' : 'postgres';
      compileAdvancedIndex(metadata, index, dialect);
    } catch (error) {
      collector.add(index.name, 'invalidAdvancedIndex', error instanceof Error ? error.message : String(error));
    }
  });
};

/**
 * 校验单个实体的元数据声明，返回按 `namespace/entity/field/rule` 排序的全部违规。
 *
 * @remarks
 * 纯函数：不抛异常、不修改入参、不访问全局状态。畸形输入（`format: null`、非数组 `enum` 等）
 * 一律转成违规条目而不是运行时崩溃。跨实体聚合与抛错由 `EntityManager.init()` 负责。
 *
 * @param metadata - `transitionMetadata()` 产出的实体元数据
 * @param databaseSync - 数据库级 `rxdb.config.sync`；实体没写 `sync` 时由它生效。
 *   也可以传实例的解析器 `rxdb.entitySync`，此时连同实例覆盖一起按生效配置校验。
 *   省略即只看实体自己的声明
 * @param isSyncTypeUnsupported - 仓储级同步策略限制查询，见 {@link SyncTypeRestrictionLookup}。
 *   省略即核心不认识任何仓储限制
 * @param isPermissionRuleUnsupported - 仓储级规则形式限制查询，见 {@link PermissionRuleRestrictionLookup}。
 *   省略即核心不认识任何仓储限制
 * @param instance - 实例配置里与校验相关的部分（`access`，US-039）；给了就核对取库级作用域的实体有没有作用域键，
 *   省略即只看实体自己的声明
 * @returns 排序后的违规列表；无违规时为空数组
 *
 * @example
 * ```typescript
 * const errors = validateEntityMetadata(getEntityMetadata(User));
 * if (errors.length > 0) throw new RxDBError(errors.map(e => e.message).join('\n'));
 * ```
 */
export function validateEntityMetadata(
  metadata: EntityMetadata,
  databaseSync?: SyncOptions | EntitySyncResolver,
  isSyncTypeUnsupported?: SyncTypeRestrictionLookup,
  isPermissionRuleUnsupported?: PermissionRuleRestrictionLookup,
  instance?: EntityMetadataValidationInstance
): readonly EntityMetadataValidationError[] {
  const collector = new ViolationCollector(metadata.namespace, metadata.name);
  const resolver = toEntitySyncResolver(databaseSync);
  metadata.propertyMap.forEach(property => validateProperty(collector, property));
  metadata.computedPropertyMap.forEach(property => validateProperty(collector, property));
  metadata.relationMap.forEach(relation => validateRelation(collector, relation));
  validateSyncStrategy(collector, metadata, resolver, isSyncTypeUnsupported);
  validateAccess(collector, metadata, instance);
  validatePermissions(collector, { metadata, sync: resolver.resolve(metadata), isPermissionRuleUnsupported });
  validateManualOrder(collector, metadata);
  validateChecks(collector, metadata);
  validateGeneratedColumns(collector, metadata);
  if (metadata.generatedColumnMap instanceof Map) {
    validateIndexWheres(collector, metadata);
    validateAdvancedIndexes(collector, metadata);
  }
  validateExclusions(collector, metadata);
  return collector.drain().sort(compareViolations);
}

/**
 * 把跨实体聚合后的违规渲染成单条异常消息。
 *
 * @param errors - 已聚合的违规列表
 */
export function formatMetadataViolations(errors: readonly EntityMetadataValidationError[]): string {
  const lines = errors.map(
    error => `  ${error.namespace}.${error.entity}.${error.field} [${error.rule}] ${error.message}`
  );
  return [`实体元数据校验失败（${errors.length} 项）：`, ...lines].join('\n');
}

/**
 * 跨实体聚合校验，并把全部违规排序后一次性返回。
 *
 * @param metadataList - 待校验的实体元数据集合
 * @param databaseSync - 数据库级 `rxdb.config.sync`，或实例解析器 `rxdb.entitySync`（含实例覆盖）
 * @param isSyncTypeUnsupported - 仓储级同步策略限制查询，见 {@link SyncTypeRestrictionLookup}
 * @param isPermissionRuleUnsupported - 仓储级规则形式限制查询，见 {@link PermissionRuleRestrictionLookup}
 * @param instance - 实例配置里与校验相关的部分，见 {@link validateEntityMetadata}
 */
export function validateEntityMetadataSet(
  metadataList: readonly EntityMetadata[],
  databaseSync?: SyncOptions | EntitySyncResolver,
  isSyncTypeUnsupported?: SyncTypeRestrictionLookup,
  isPermissionRuleUnsupported?: PermissionRuleRestrictionLookup,
  instance?: EntityMetadataValidationInstance
): readonly EntityMetadataValidationError[] {
  return metadataList
    .flatMap(metadata =>
      validateEntityMetadata(metadata, databaseSync, isSyncTypeUnsupported, isPermissionRuleUnsupported, instance)
    )
    .sort(compareViolations);
}
