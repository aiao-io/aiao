import { DEFAULT_WIDGET_ORDER, PINNED_WIDGETS } from '../preferences/defaults.js';
import type { BuiltinWidgetKey, WidgetKey } from '../preferences/types.js';

const WIDGET_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** 应用登记的自定义顶栏部件：参与偏好里的顺序与显隐，内容由布局的渲染入口提供。 */
export interface WidgetDefinition {
  /** 部件键，唯一，不得与内置部件重名。 */
  readonly key: string;
  /** 偏好里显示的名称翻译键，优先于 {@link WidgetDefinition.label}。 */
  readonly labelKey?: string;
  /** 偏好里显示的字面量名称，缺省取部件键。 */
  readonly label?: string;
  /** 不可隐藏：偏好里的显隐按钮禁用，已保存的隐藏记录会被忽略。 */
  readonly pinned?: boolean;
}

/** 偏好里一个顶栏部件的显示信息。 */
export interface WidgetInfo {
  /** 已翻译的名称。 */
  readonly label: string;
  /** 不可隐藏。 */
  readonly pinned: boolean;
}

/** 内置与自定义顶栏部件的汇总。 */
export interface WidgetCatalog {
  /** 默认顺序：设置入口最后，其余内置部件在前，自定义部件按登记顺序在后。 */
  readonly order: readonly WidgetKey[];
  /** 不可隐藏的部件：内置的设置入口，加上登记时标记为不可隐藏的自定义部件。 */
  readonly pinned: readonly WidgetKey[];
  /** 自定义部件的登记信息，键为部件键。 */
  readonly custom: ReadonlyMap<string, WidgetDefinition>;
}

/**
 * 判断是否为内置顶栏部件。
 * @param key - 部件键。
 * @returns 是内置部件。
 */
export function isBuiltinWidget(key: string): key is BuiltinWidgetKey {
  return (DEFAULT_WIDGET_ORDER as readonly string[]).includes(key);
}

/** 默认顺序里设置入口的位置：登记了自定义部件时也排最后。 */
const WIDGETS_BEFORE_PREFS = DEFAULT_WIDGET_ORDER.filter(key => key !== 'preferences');

/**
 * 汇总内置与应用登记的顶栏部件。
 * @param definitions - 应用登记的自定义部件。
 * @returns 默认顺序、不可隐藏集合与登记信息。
 * @throws 部件键不合法、与内置部件重名或重复登记时抛错。
 */
export function createWidgetCatalog(definitions: readonly WidgetDefinition[] = []): WidgetCatalog {
  const custom = new Map<string, WidgetDefinition>();
  for (const definition of definitions) {
    if (!WIDGET_KEY_PATTERN.test(definition.key)) throw new Error(`Invalid header widget key "${definition.key}"`);
    if (isBuiltinWidget(definition.key)) throw new Error(`Header widget "${definition.key}" is built in`);
    if (custom.has(definition.key)) throw new Error(`Duplicate header widget "${definition.key}"`);
    custom.set(definition.key, definition);
  }
  const added = [...custom.values()];
  return {
    order: [...WIDGETS_BEFORE_PREFS, ...added.map(definition => definition.key), 'preferences'],
    pinned: [...PINNED_WIDGETS, ...added.filter(definition => definition.pinned).map(definition => definition.key)],
    custom
  };
}
