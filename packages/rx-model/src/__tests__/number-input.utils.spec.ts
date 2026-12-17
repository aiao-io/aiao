/**
 * 数字输入的步长吸附判定（US-548 阶段 D）。
 *
 * ui-sdk NumberInput 提交时总把值吸附到步长格上（缺省步长 1），没有 `step="any"`；
 * 字段没有显式步长时，三端在提交那一次撤销吸附，保留输入的精度。
 */
import { describe, expect, it } from 'vitest';
import { isNumberStepSnap } from '../number-input.utils.js';

describe('isNumberStepSnap', () => {
  it('提交值与输入值相差不到一个步长时是吸附', () => {
    expect(isNumberStepSnap(5, 4.5)).toBe(true);
    expect(isNumberStepSnap(-3, -3.25)).toBe(true);
    expect(isNumberStepSnap(4.57, 4.567, 0.01)).toBe(true);
  });

  it('值没变不是吸附', () => {
    expect(isNumberStepSnap(4, 4)).toBe(false);
  });

  it('超出上下限的钳制相差不止一个步长，不是吸附', () => {
    expect(isNumberStepSnap(100, 150)).toBe(false);
    expect(isNumberStepSnap(0, -7)).toBe(false);
  });

  it('任一端为空不是吸附', () => {
    expect(isNumberStepSnap(null, 4.5)).toBe(false);
    expect(isNumberStepSnap(5, null)).toBe(false);
  });
});
