/**
 * FormDateField —— 表单的日期 / 时间 / 日期时间控件（US-548 阶段 C）。
 *
 * 纯日期是 ui-sdk DatePicker，纯时间是 TimeInput，日期时间两者并排；值按 `@aiao/rxdb-model`
 * 的日期值约定读写（`readDateFieldParts` / `writeDateFieldParts`），组件里不另写转换。
 */
import { act, fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FormDateField } from '../../entity-form/form-date-field';

function dateInput(container: HTMLElement): HTMLInputElement {
  return container.querySelector<HTMLInputElement>('[data-slot=date-picker-input]')!;
}

function segment(container: HTMLElement, type: string): HTMLInputElement {
  return container.querySelector<HTMLInputElement>(`[data-slot=time-input-segment][data-type=${type}]`)!;
}

function commitText(input: HTMLInputElement, text: string): void {
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

describe('FormDateField', () => {
  it('纯日期渲染日期输入框与日历按钮，不再用原生日期框', () => {
    const { container } = render(
      <FormDateField display='date' label='生日' value='2026-12-10T00:00:00.000Z' onChange={vi.fn()} />
    );
    expect(dateInput(container).value).toBe('2026/12/10');
    expect(dateInput(container).getAttribute('aria-label')).toBe('生日');
    expect(container.querySelector('[data-slot=date-picker-trigger]')?.getAttribute('aria-label')).toBe('打开日历');
    expect(container.querySelector('[data-slot=time-input]')).toBeNull();
    expect(container.querySelector('input[type=date], input[type=time], input[type=datetime-local]')).toBeNull();
  });

  it('纯日期输入后按 Enter 写入所选日历日的 UTC 零点', () => {
    const onChange = vi.fn();
    const { container } = render(<FormDateField display='date' label='生日' value={null} onChange={onChange} />);
    commitText(dateInput(container), '2026-12-11');
    expect(onChange).toHaveBeenLastCalledWith('2026-12-11T00:00:00.000Z');
  });

  it('在日历里点一天写入那一天', async () => {
    const onChange = vi.fn();
    const { container } = render(
      <FormDateField display='date' label='生日' value='2026-12-10T00:00:00.000Z' onChange={onChange} />
    );
    await act(async () => {
      fireEvent.click(container.querySelector('[data-slot=date-picker-trigger]')!);
    });
    expect(document.querySelector('[data-slot=calendar-previous]')?.getAttribute('aria-label')).toBe('上个月');
    expect(document.querySelector('[data-slot=calendar-next]')?.getAttribute('aria-label')).toBe('下个月');
    await act(async () => {
      fireEvent.click(document.querySelector('[data-slot=calendar-day][data-value="2026-12-20"]')!);
    });
    expect(onChange).toHaveBeenLastCalledWith('2026-12-20T00:00:00.000Z');
  });

  it('清空日期写入 null', () => {
    const onChange = vi.fn();
    const { container } = render(
      <FormDateField display='date' label='生日' value='2026-12-10T00:00:00.000Z' onChange={onChange} />
    );
    commitText(dateInput(container), '');
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('纯时间渲染 24 小时制的分段输入，步进后保留原值的本地日期', () => {
    const onChange = vi.fn();
    const value = new Date(2026, 0, 2, 9, 30).toISOString();
    const { container } = render(<FormDateField display='time' label='提醒' value={value} onChange={onChange} />);
    expect(container.querySelector('[data-slot=date-picker]')).toBeNull();
    expect(segment(container, 'dayPeriod')).toBeNull();
    expect(segment(container, 'hour').value).toBe('09');
    fireEvent.keyDown(segment(container, 'minute'), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(new Date(2026, 0, 2, 9, 31).toISOString());
  });

  it('日期时间并排渲染，改日期保留时刻', () => {
    const onChange = vi.fn();
    const value = new Date(2026, 11, 10, 9, 30).toISOString();
    const { container } = render(<FormDateField display='datetime' label='截止' value={value} onChange={onChange} />);
    expect(dateInput(container).value).toBe('2026/12/10');
    expect(segment(container, 'minute').value).toBe('30');
    commitText(dateInput(container), '2026-12-11');
    expect(onChange).toHaveBeenLastCalledWith(new Date(2026, 11, 11, 9, 30).toISOString());
  });

  it('外部值变化时回显新值', () => {
    const { container, rerender } = render(
      <FormDateField display='date' label='生日' value='2026-12-10T00:00:00.000Z' onChange={vi.fn()} />
    );
    rerender(<FormDateField display='date' label='生日' value='2027-01-05T00:00:00.000Z' onChange={vi.fn()} />);
    expect(dateInput(container).value).toBe('2027/01/05');
  });

  it('带错误时日期输入框挂上 aria-invalid 与 aria-describedby', () => {
    const { container } = render(
      <FormDateField display='date' label='生日' value={null} errorId='err-1' onChange={vi.fn()} />
    );
    expect(dateInput(container).getAttribute('aria-invalid')).toBe('true');
    expect(dateInput(container).getAttribute('aria-describedby')).toBe('err-1');
  });
});
