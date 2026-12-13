/**
 * FormDateFieldComponent —— 表单的日期 / 时间 / 日期时间控件（US-548 阶段 C，React / Vue 同名同断言）。
 *
 * 纯日期是 ui-sdk DatePicker，纯时间是 TimeInput，日期时间两者并排；值按 `@aiao/rxdb-model`
 * 的日期值约定读写（`readDateFieldParts` / `writeDateFieldParts`），组件里不另写转换。
 */
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FormDateFieldComponent } from '../../entity-form/form-date-field.component';

type Props = { display: 'date' | 'time' | 'datetime'; label: string; value: unknown; errorId?: string };

function render(props: Props) {
  const fixture = TestBed.createComponent(FormDateFieldComponent);
  fixture.componentRef.setInput('display', props.display);
  fixture.componentRef.setInput('label', props.label);
  fixture.componentRef.setInput('value', props.value);
  if (props.errorId !== undefined) fixture.componentRef.setInput('errorId', props.errorId);
  const changes: (string | null)[] = [];
  fixture.componentInstance.valueChange.subscribe(value => changes.push(value));
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  return { fixture, container: fixture.nativeElement as HTMLElement, changes };
}

function dateInput(container: HTMLElement): HTMLInputElement {
  return container.querySelector<HTMLInputElement>('[data-slot=date-picker-input]')!;
}

function segment(container: HTMLElement, type: string): HTMLInputElement {
  return container.querySelector<HTMLInputElement>(`[data-slot=time-input-segment][data-type=${type}]`)!;
}

async function commitText(fixture: ComponentFixture<unknown>, input: HTMLInputElement, text: string): Promise<void> {
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await fixture.whenStable();
}

describe('FormDateFieldComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });

  it('纯日期渲染日期输入框与日历按钮，不再用原生日期框', async () => {
    const { fixture, container } = render({ display: 'date', label: '生日', value: '2026-12-10T00:00:00.000Z' });
    await fixture.whenStable();
    expect(dateInput(container).value).toBe('2026/12/10');
    expect(dateInput(container).getAttribute('aria-label')).toBe('生日');
    expect(container.querySelector('[data-slot=date-picker-trigger]')?.getAttribute('aria-label')).toBe('打开日历');
    expect(container.querySelector('[data-slot=time-input]')).toBeNull();
    expect(container.querySelector('input[type=date], input[type=time], input[type=datetime-local]')).toBeNull();
  });

  it('纯日期输入后按 Enter 写入所选日历日的 UTC 零点', async () => {
    const { fixture, container, changes } = render({ display: 'date', label: '生日', value: null });
    await commitText(fixture, dateInput(container), '2026-12-11');
    expect(changes.at(-1)).toBe('2026-12-11T00:00:00.000Z');
  });

  it('在日历里点一天写入那一天', async () => {
    const { fixture, container, changes } = render({
      display: 'date',
      label: '生日',
      value: '2026-12-10T00:00:00.000Z'
    });
    container.querySelector<HTMLElement>('[data-slot=date-picker-trigger]')!.click();
    await fixture.whenStable();
    expect(document.querySelector('[data-slot=calendar-previous]')?.getAttribute('aria-label')).toBe('上个月');
    expect(document.querySelector('[data-slot=calendar-next]')?.getAttribute('aria-label')).toBe('下个月');
    document.querySelector<HTMLElement>('[data-slot=calendar-day][data-value="2026-12-20"]')!.click();
    await fixture.whenStable();
    expect(changes.at(-1)).toBe('2026-12-20T00:00:00.000Z');
  });

  it('清空日期写入 null', async () => {
    const { fixture, container, changes } = render({
      display: 'date',
      label: '生日',
      value: '2026-12-10T00:00:00.000Z'
    });
    await commitText(fixture, dateInput(container), '');
    expect(changes.at(-1)).toBeNull();
  });

  it('纯时间渲染 24 小时制的分段输入，步进后保留原值的本地日期', async () => {
    const value = new Date(2026, 0, 2, 9, 30).toISOString();
    const { fixture, container, changes } = render({ display: 'time', label: '提醒', value });
    await fixture.whenStable();
    expect(container.querySelector('[data-slot=date-picker]')).toBeNull();
    expect(segment(container, 'dayPeriod')).toBeNull();
    expect(segment(container, 'hour').value).toBe('09');
    segment(container, 'minute').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    await fixture.whenStable();
    expect(changes.at(-1)).toBe(new Date(2026, 0, 2, 9, 31).toISOString());
  });

  it('日期时间并排渲染，改日期保留时刻', async () => {
    const value = new Date(2026, 11, 10, 9, 30).toISOString();
    const { fixture, container, changes } = render({ display: 'datetime', label: '截止', value });
    await fixture.whenStable();
    expect(dateInput(container).value).toBe('2026/12/10');
    expect(segment(container, 'minute').value).toBe('30');
    await commitText(fixture, dateInput(container), '2026-12-11');
    expect(changes.at(-1)).toBe(new Date(2026, 11, 11, 9, 30).toISOString());
  });

  it('外部值变化时回显新值', async () => {
    const { fixture, container } = render({ display: 'date', label: '生日', value: '2026-12-10T00:00:00.000Z' });
    fixture.componentRef.setInput('value', '2027-01-05T00:00:00.000Z');
    await fixture.whenStable();
    expect(dateInput(container).value).toBe('2027/01/05');
  });

  it('带错误时日期输入框挂上 aria-invalid 与 aria-describedby', async () => {
    const { fixture, container } = render({ display: 'date', label: '生日', value: null, errorId: 'err-1' });
    await fixture.whenStable();
    expect(dateInput(container).getAttribute('aria-invalid')).toBe('true');
    expect(dateInput(container).getAttribute('aria-describedby')).toBe('err-1');
  });
});
