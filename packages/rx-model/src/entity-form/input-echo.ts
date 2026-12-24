/**
 * 文本与数字控件的回显：逐键解析时，用户正在输入的内容优先于表单里的值。
 * @module entity-form/input-echo
 */
import { structuralEqual } from '../structural-equal.js';
import type { EntityFormEvent, EntityFormFieldSnapshot, EntityFormValidationEvent } from './headless.js';

/**
 * 记住文本控件里通过了解析的原文
 *
 * @remarks
 * 数组、JSON、长整数等字段的值与用户打的字不一一对应：输入 `甲,` 得到 `['甲']`，按值格式化回显会把逗号吞掉，第二项就输不进去。
 * 一张表单用一个实例；原文只在字段的值仍是它解析出来的那个值时有效，换数据、换模式或取消后作废。
 *
 * @example
 * ```ts
 * const echo = new FormInputEcho();
 * form.subscribe((_snapshot, event) => echo.observe(event));
 * // 输入时
 * const result = form.setField(field, text);
 * if (result.ok) echo.record(field, text, result.event.value);
 * // 渲染时
 * input.value = echo.text(fieldState, value => (value as string[]).join(', '));
 * ```
 */
export class FormInputEcho {
  readonly #typed = new Map<string, { readonly text: string; readonly value: unknown }>();

  /**
   * 记下一次通过解析的输入
   *
   * @param field - 字段名
   * @param raw - 控件给出的原始输入；不是文字（如下拉、复选给出的值）时清掉旧的原文
   * @param value - 解析后的值
   */
  record(field: string, raw: unknown, value: unknown): void {
    if (typeof raw === 'string') this.#typed.set(field, { text: raw, value });
    else this.#typed.delete(field);
  }

  /** 接表单控制器的事件：开始新一轮编辑时，上一轮的原文作废 */
  observe(event: EntityFormEvent | EntityFormValidationEvent): void {
    if (event.type === 'cancelled' || (event.type === 'reset' && event.reason !== 'fields')) this.#typed.clear();
  }

  /**
   * 控件该显示的文字
   *
   * @remarks
   * 没通过解析的输入只在是文字或数字时回显：对象之类的值打不出来，转成文字既没有意义，也可能抛错。
   *
   * @param state - 字段状态
   * @param format - 没有原文可用时，把值变成文字
   * @returns 没通过解析的输入、仍然有效的原文，或按值格式化的结果
   */
  text(state: EntityFormFieldSnapshot, format: (value: unknown) => string): string {
    const { rawInput } = state;
    if (typeof rawInput === 'string' || typeof rawInput === 'number') return String(rawInput);
    const typed = this.#typed.get(state.config.field);
    return typed && structuralEqual(typed.value, state.value) ? typed.text : format(state.value);
  }

  /**
   * 数字控件该显示的数字
   *
   * @remarks
   * 没通过解析的数字（如整数字段里的 `5.2`）要照样交给控件：控件离开时把它吸附成 `5`，
   * 只有与手上的值不同才会报告变化，错误才清得掉。
   *
   * @param state - 字段状态
   * @returns 没通过解析的数字，或字段的值；都不是数字时为 `null`
   */
  number(state: EntityFormFieldSnapshot): number | null {
    if (typeof state.rawInput === 'number') return state.rawInput;
    return typeof state.value === 'number' ? state.value : null;
  }
}
