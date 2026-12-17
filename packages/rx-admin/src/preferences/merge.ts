import { DEFAULT_WIDGET_ORDER, PINNED_WIDGETS } from './defaults.js';
import type { AdminPreferences, DeepPartial, WidgetKey } from './types.js';

type UnknownRecord = Record<string, unknown>;

/** 叶子取值约束，由偏好 schema 派生。 */
export type PreferenceConstraint =
  | { readonly kind: 'enum'; readonly values: readonly string[]; readonly nullable?: boolean }
  | {
      readonly kind: 'number';
      readonly min?: number;
      readonly max?: number;
      readonly nullable?: boolean;
    }
  | {
      readonly kind: 'pattern';
      readonly pattern: RegExp;
      readonly normalize?: (value: string) => string | undefined;
    };

/** 路径（点分隔）到约束的映射。 */
export type PreferenceConstraints = Readonly<Record<string, PreferenceConstraint>>;

/** 开放记录的路径：键由应用注册，不按默认树逐键清洗。 */
const OPEN_RECORD_PATH = 'extension';

/**
 * 判断是否为普通对象。
 * @param value - 任意值。
 * @returns 是普通对象（非 null、非数组）。
 */
export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 深合并补丁：对象递归，数组与叶子整体替换，`undefined` 忽略，`null` 是有效值。
 * @param current - 当前值。
 * @param patch - 补丁。
 * @returns 新值，不修改入参。
 */
export function applyPatch<T>(current: T, patch: unknown): T {
  if (patch === undefined) return current;
  if (Array.isArray(patch)) return [...patch] as T;
  if (!isRecord(patch)) return patch as T;
  const base: UnknownRecord = isRecord(current) ? current : {};
  const out: UnknownRecord = { ...base };
  for (const [key, value] of Object.entries(patch)) out[key] = applyPatch(base[key], value);
  return out as T;
}

const sameArray = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((item, index) => Object.is(item, b[index]));

const diffNode = (current: unknown, base: unknown): unknown => {
  if (Array.isArray(base) && Array.isArray(current)) return sameArray(current, base) ? undefined : [...current];
  if (isRecord(base) && isRecord(current)) {
    const out: UnknownRecord = {};
    for (const key of new Set([...Object.keys(current), ...Object.keys(base)])) {
      const delta = diffNode(current[key], base[key]);
      if (delta !== undefined) out[key] = delta;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  if (current === undefined) return undefined;
  return Object.is(current, base) ? undefined : current;
};

/**
 * 计算相对基线的结构化差异。
 * @param current - 当前偏好。
 * @param base - 基线偏好。
 * @returns 差异；无差异返回 `null`。
 */
export function diffPreferences(
  current: AdminPreferences,
  base: AdminPreferences
): DeepPartial<AdminPreferences> | null {
  const delta = diffNode(current, base);
  return (delta as DeepPartial<AdminPreferences> | undefined) ?? null;
}

const clamp = (value: number, min: number | undefined, max: number | undefined): number =>
  Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value));

const applyConstraint = (raw: unknown, base: unknown, constraint: PreferenceConstraint): unknown => {
  if (constraint.kind === 'pattern') {
    if (typeof raw !== 'string') return base;
    const normalized = constraint.normalize ? constraint.normalize(raw) : raw;
    return normalized !== undefined && constraint.pattern.test(normalized) ? normalized : base;
  }
  if (raw === null) return constraint.nullable ? null : base;
  if (constraint.kind === 'enum') {
    return typeof raw === 'string' && constraint.values.includes(raw) ? raw : base;
  }
  return typeof raw === 'number' && Number.isFinite(raw) ? clamp(raw, constraint.min, constraint.max) : base;
};

const uniqueStrings = (raw: unknown): string[] | undefined =>
  Array.isArray(raw) && raw.every(item => typeof item === 'string') ? [...new Set(raw as string[])] : undefined;

/** 清洗上下文：叶子约束，以及顶栏部件的合法键、默认完整顺序与不可隐藏集合。 */
interface SanitizeContext {
  readonly constraints: PreferenceConstraints;
  readonly widgets: ReadonlySet<string>;
  readonly widgetOrder: readonly string[];
  readonly pinned: ReadonlySet<string>;
}

const sanitizeWidgetOrder = (raw: unknown, base: readonly unknown[], context: SanitizeContext): WidgetKey[] => {
  const given = (uniqueStrings(raw) ?? (base as string[])).filter(key => context.widgets.has(key));
  const missing = context.widgetOrder.filter(key => !given.includes(key));
  return [...given, ...missing];
};

const sanitizeHiddenWidgets = (raw: unknown, base: readonly unknown[], context: SanitizeContext): WidgetKey[] => {
  const given = uniqueStrings(raw) ?? (base as string[]);
  return given.filter(key => context.widgets.has(key) && !context.pinned.has(key));
};

const sanitizeArray = (raw: unknown, base: readonly unknown[], path: string, context: SanitizeContext): unknown[] => {
  if (path === 'widget.order') return sanitizeWidgetOrder(raw, base, context);
  if (path === 'widget.hidden') return sanitizeHiddenWidgets(raw, base, context);
  return uniqueStrings(raw) ?? [...base];
};

const sanitizeLeaf = (raw: unknown, base: unknown, constraint: PreferenceConstraint | undefined): unknown => {
  if (constraint) return applyConstraint(raw, base, constraint);
  if (typeof base === 'number') return typeof raw === 'number' && Number.isFinite(raw) ? raw : base;
  return typeof raw === typeof base ? raw : base;
};

const sanitizeNode = (raw: unknown, base: unknown, path: string, context: SanitizeContext): unknown => {
  if (path === OPEN_RECORD_PATH) return isRecord(raw) ? { ...raw } : { ...(base as UnknownRecord) };
  if (Array.isArray(base)) return sanitizeArray(raw, base, path, context);
  if (!isRecord(base)) return sanitizeLeaf(raw, base, context.constraints[path]);
  const source = isRecord(raw) ? raw : {};
  const out: UnknownRecord = {};
  for (const key of Object.keys(base)) {
    out[key] = sanitizeNode(source[key], base[key], path === '' ? key : `${path}.${key}`, context);
  }
  return out;
};

/**
 * 旧版本的偏好形状升级：「启用切换动画」开关（`transition.enable`）已并入动画名——关闭等于选了「无动画」（`none`）。
 * 只在旧值明确是 `false` 时改写，已保存、导入或补丁里的旧值因此保持原来的可见行为；旧键本身随后被清洗丢弃。
 * @param raw - 待清洗的输入。
 * @returns 升级后的输入；没有旧形状时原样返回。
 */
const upgradeLegacyShape = (raw: unknown): unknown => {
  if (!isRecord(raw) || !isRecord(raw['transition']) || raw['transition']['enable'] !== false) return raw;
  return { ...raw, transition: { ...raw['transition'], name: 'none' } };
};

/**
 * 按默认树的形状清洗任意输入：丢弃未知键，类型不符或越界的叶子回到默认值，
 * 数值按约束夹取，部件顺序补全为完整排列。永不抛错。旧版本的形状先升级再清洗（见 `upgradeLegacyShape`）。
 * @param raw - 待清洗的输入（来自存储、导入或补丁合并结果）。
 * @param defaults - 默认树，决定形状与回退值；其部件顺序里的自定义部件视为已登记。
 * @param constraints - 叶子约束。
 * @param pinnedWidgets - 不可隐藏的部件，缺省只有设置入口。
 * @returns 完整合法的偏好树。
 */
export function sanitizePreferences(
  raw: unknown,
  defaults: AdminPreferences,
  constraints: PreferenceConstraints = {},
  pinnedWidgets: readonly string[] = PINNED_WIDGETS
): AdminPreferences {
  const widgetOrder = [...new Set<string>([...DEFAULT_WIDGET_ORDER, ...defaults.widget.order])];
  const context: SanitizeContext = {
    constraints,
    widgets: new Set(widgetOrder),
    widgetOrder,
    pinned: new Set(pinnedWidgets)
  };
  return sanitizeNode(upgradeLegacyShape(raw), defaults, '', context) as AdminPreferences;
}

/**
 * 读取点分路径的值。
 * @param tree - 偏好树。
 * @param path - 点分路径。
 * @returns 值；路径不存在返回 `undefined`。
 */
export function getPath(tree: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), tree);
}

/**
 * 把点分路径的值转成补丁对象。
 * @param path - 点分路径。
 * @param value - 值。
 * @returns 可交给 {@link applyPatch} 的补丁。
 */
export function pathToPatch(path: string, value: unknown): UnknownRecord {
  return path
    .split('.')
    .reverse()
    .reduce<unknown>((inner, key) => ({ [key]: inner }), value) as UnknownRecord;
}
