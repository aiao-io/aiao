import { PINNED_WIDGETS } from '../preferences/defaults.js';
import type { AdminPreferences, WidgetKey } from '../preferences/types.js';

/**
 * 顶栏上可见的部件，按用户排定的顺序。
 * @param widget - 偏好里的部件配置。
 * @returns 可见部件。
 */
export function visibleWidgets(widget: AdminPreferences['widget']): WidgetKey[] {
  return widget.order.filter(key => !widget.hidden.includes(key));
}

/**
 * 在可见部件列表内重排：只移动可见项，隐藏项相对顺序不变并保持在尾部。
 * @param widget - 偏好里的部件配置。
 * @param from - 可见列表内的起始下标。
 * @param to - 可见列表内的目标下标。
 * @returns 新的完整顺序；下标越界或不变时返回原顺序副本。
 */
export function moveVisibleWidget(widget: AdminPreferences['widget'], from: number, to: number): WidgetKey[] {
  const visible = visibleWidgets(widget);
  const hidden = widget.order.filter(key => widget.hidden.includes(key));
  const inRange = (index: number): boolean => index >= 0 && index < visible.length;
  if (!inRange(from) || !inRange(to) || from === to) return [...widget.order];
  const [moved] = visible.splice(from, 1);
  visible.splice(to, 0, moved);
  return [...visible, ...hidden];
}

/**
 * 在隐藏项内重排：只移动隐藏项，可见项相对顺序不变并保持在头部。
 * @param widget - 偏好里的部件配置。
 * @param from - 隐藏列表内的起始下标。
 * @param to - 隐藏列表内的目标下标。
 * @returns 新的完整顺序；下标越界或不变时返回原顺序副本。
 */
export function moveHiddenWidget(widget: AdminPreferences['widget'], from: number, to: number): WidgetKey[] {
  const hidden = widget.order.filter(key => widget.hidden.includes(key));
  const inRange = (index: number): boolean => index >= 0 && index < hidden.length;
  if (!inRange(from) || !inRange(to) || from === to) return [...widget.order];
  const [moved] = hidden.splice(from, 1);
  hidden.splice(to, 0, moved);
  return [...visibleWidgets(widget), ...hidden];
}

/**
 * 把可见部件拖进隐藏区：从可见列表移到「已隐藏」列表的指定位置（相对隐藏项的下标），
 * 顺序重建为可见项在前、隐藏项在后。不可隐藏的部件（如设置入口）调用方要自行拦截。
 * @param widget - 偏好里的部件配置。
 * @param key - 部件键。
 * @param index - 插入到隐藏列表的下标，越界时夹取到两端。
 * @returns 新的部件配置；部件不在可见列表时返回原配置副本。
 */
export function moveWidgetToHidden(
  widget: AdminPreferences['widget'],
  key: WidgetKey,
  index: number
): AdminPreferences['widget'] {
  const visible = visibleWidgets(widget);
  if (!visible.includes(key)) return { order: [...widget.order], hidden: [...widget.hidden] };
  const hidden = widget.order.filter(item => widget.hidden.includes(item));
  const at = Math.min(Math.max(index, 0), hidden.length);
  const nextVisible = visible.filter(item => item !== key);
  const nextHidden = [...hidden.slice(0, at), key, ...hidden.slice(at)];
  return { order: [...nextVisible, ...nextHidden], hidden: nextHidden };
}

/**
 * 把隐藏部件拖回可见区：从「已隐藏」列表移到可见列表的指定位置（相对可见项的下标），
 * 顺序重建为可见项在前、隐藏项在后。
 * @param widget - 偏好里的部件配置。
 * @param key - 部件键。
 * @param index - 插入到可见列表的下标，越界时夹取到两端。
 * @returns 新的部件配置；部件不在隐藏列表时返回原配置副本。
 */
export function moveWidgetToVisible(
  widget: AdminPreferences['widget'],
  key: WidgetKey,
  index: number
): AdminPreferences['widget'] {
  if (!widget.hidden.includes(key) || !widget.order.includes(key)) {
    return { order: [...widget.order], hidden: [...widget.hidden] };
  }
  const visible = visibleWidgets(widget);
  const at = Math.min(Math.max(index, 0), visible.length);
  const nextVisible = [...visible.slice(0, at), key, ...visible.slice(at)];
  const nextHidden = widget.hidden.filter(item => item !== key);
  return { order: [...nextVisible, ...widget.order.filter(item => nextHidden.includes(item))], hidden: nextHidden };
}

/**
 * 切换部件的显隐；不可隐藏的部件（设置入口与登记时标记的自定义部件）保持显示。
 * @param hidden - 当前隐藏集合。
 * @param key - 部件键。
 * @param pinned - 不可隐藏的部件，缺省只有设置入口；有自定义部件时传 `shell.widgetCatalog.pinned`。
 * @returns 新的隐藏集合。
 */
export function toggleWidgetHidden(
  hidden: readonly WidgetKey[],
  key: WidgetKey,
  pinned: readonly WidgetKey[] = PINNED_WIDGETS
): WidgetKey[] {
  if (pinned.includes(key)) return [...hidden];
  return hidden.includes(key) ? hidden.filter(item => item !== key) : [...hidden, key];
}
