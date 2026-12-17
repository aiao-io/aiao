/**
 * @fileoverview 数字输入控件的步长吸附判定，三端数字控件共用。
 *
 * ui-sdk NumberInput 在提交（Enter 或失焦）时总把值吸附到步长格上，缺省步长为 1，没有 `step="any"`：
 * 不处理的话，小数字段输入 4.5 会被存成 5。字段没有显式步长时，三端在提交那一次用本函数判断，
 * 是吸附就撤销（`details.cancel()`），保留输入的精度；超出上下限的钳制差距不止一个步长，照常生效。
 *
 * @module number-input
 */

/**
 * 判断一次数字提交是否只是把输入值吸附到步长格上。
 *
 * @param next 提交后的值
 * @param typed 提交前输入的值（控件当前的值）
 * @param step 步长，缺省 1（ui-sdk NumberInput 的缺省步长）
 * @returns 两端都有值、不相等且相差不到一个步长时为 `true`
 */
export function isNumberStepSnap(next: number | null, typed: number | null, step = 1): boolean {
  if (next === null || typed === null || next === typed) return false;
  return Math.abs(next - typed) < step;
}
