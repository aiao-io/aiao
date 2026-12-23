import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ValueInputComponent } from '../../../query-builder/value-input/value-input.component';

/**
 * ValueInputComponent —— **真实加载组件源码**。
 *
 * 每个 handler 都走「更新内部 signal + emit output + 调 xxxFn 回调」三件事，
 * 这里同时断言 output 与回调，覆盖 NgComponentOutlet 注入路径。
 */
describe('ValueInputComponent（真实组件）', () => {
  function render(
    inputs: Partial<{
      fieldType: string;
      operator: string;
      value: unknown;
      enumOptions: unknown[];
      errorMessage: string;
    }> = {}
  ) {
    const fixture = TestBed.createComponent(ValueInputComponent);
    fixture.componentRef.setInput('fieldType', inputs.fieldType ?? 'string');
    fixture.componentRef.setInput('operator', inputs.operator ?? '=');
    fixture.componentRef.setInput('value', inputs.value ?? '');
    if (inputs.enumOptions) fixture.componentRef.setInput('enumOptions', inputs.enumOptions);
    if (inputs.errorMessage) fixture.componentRef.setInput('errorMessage', inputs.errorMessage);

    const emitted: unknown[] = [];
    const viaCallback: unknown[] = [];
    fixture.componentInstance.valueChange.subscribe(v => emitted.push(v));
    fixture.componentRef.setInput('valueChangeFn', (v: unknown) => viaCallback.push(v));
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, emitted, viaCallback };
  }

  it('按 fieldType + operator 推导输入形态', () => {
    expect(render({ fieldType: 'string' }).component.inputType()).toBe('string');
    expect(render({ fieldType: 'number' }).component.inputType()).toBe('number');
    expect(render({ fieldType: 'boolean' }).component.inputType()).toBe('boolean');
    expect(render({ fieldType: 'number', operator: 'between' }).component.inputType()).toBe('range');
    expect(render({ fieldType: 'string', operator: 'in' }).component.inputType()).toBe('array');
    // 有枚举选项时 in → enum-array，单值 → enum
    expect(render({ fieldType: 'string', operator: 'in', enumOptions: ['a'] }).component.inputType()).toBe(
      'enum-array'
    );
    expect(render({ fieldType: 'string', enumOptions: ['a'] }).component.inputType()).toBe('enum');
    // null / notNull 不需要值输入
    expect(render({ fieldType: 'string', operator: 'null' }).component.inputType()).toBe('none');
  });

  it('onValueChange 同步 signal、emit、并调回调', () => {
    const host = render();
    host.component.onValueChange('hello');

    expect(host.component.currentValue()).toBe('hello');
    expect(host.emitted).toEqual(['hello']);
    expect(host.viaCallback).toEqual(['hello']);
  });

  it('onNumberInputChange 透传数字，清空为 null', () => {
    const host = render({ fieldType: 'number' });
    host.component.onNumberInputChange(42);
    expect(host.emitted.at(-1)).toBe(42);

    host.component.onNumberInputChange(null);
    expect(host.emitted.at(-1)).toBeNull();
    expect(host.component.currentValue()).toBeNull();
  });

  it('onUuidChange 去空白并转小写', () => {
    const host = render({ fieldType: 'uuid' });
    host.component.onUuidChange('  8B1A7C2E-0000-4000-8000-000000000000  ');

    expect(host.emitted.at(-1)).toBe('8b1a7c2e-0000-4000-8000-000000000000');
    // signal 保留用户原始输入，emit 的是规范化后的值
    expect(host.component.currentValue()).toContain('8B1A7C2E');
  });

  it('uuidError 只在 uuid 形态且格式非法时有值', () => {
    const uuidHost = render({ fieldType: 'uuid' });
    uuidHost.component.onUuidChange('not-a-uuid');
    expect(uuidHost.component.uuidError()).toContain('UUID');

    uuidHost.component.onUuidChange('8b1a7c2e-0000-4000-8000-000000000000');
    expect(uuidHost.component.uuidError()).toBe('');

    // 空值不报错（未填 ≠ 格式错）
    uuidHost.component.onUuidChange('');
    expect(uuidHost.component.uuidError()).toBe('');

    // 非 uuid 形态即使值不合法也不报
    const textHost = render({ fieldType: 'string' });
    textHost.component.onValueChange('not-a-uuid');
    expect(textHost.component.uuidError()).toBe('');
  });

  it('hasError 跟随 errorMessage', () => {
    expect(render().component.hasError()).toBe(false);
    expect(render({ errorMessage: '字段必填' }).component.hasError()).toBe(true);
  });

  it('数值范围：两端齐全才 emit 区间，缺一端 emit 空数组', () => {
    const host = render({ fieldType: 'number', operator: 'between' });

    host.component.onRangeMinChange(1);
    expect(host.emitted.at(-1)).toEqual([]);

    host.component.onRangeMaxChange(10);
    expect(host.emitted.at(-1)).toEqual([1, 10]);

    host.component.onRangeMaxChange(null);
    expect(host.emitted.at(-1)).toEqual([]);
  });

  it('日期范围：区间齐全 emit 两端，清空 emit 空数组', () => {
    const host = render({ fieldType: 'date', operator: 'between' });

    host.component.onDateRangeChange(['2026-01-01', '2026-12-31']);
    expect(host.emitted.at(-1)).toEqual(['2026-01-01', '2026-12-31']);

    host.component.onDateRangeChange(null);
    expect(host.emitted.at(-1)).toEqual([]);
  });

  it('onArrayInputChange 按逗号切分并按字段类型转换', () => {
    const stringHost = render({ fieldType: 'string', operator: 'in' });
    stringHost.component.onArrayInputChange('a, b ,c');
    expect(stringHost.emitted.at(-1)).toEqual(['a', 'b', 'c']);

    const numberHost = render({ fieldType: 'number', operator: 'in' });
    numberHost.component.onArrayInputChange('1, 2, 3');
    expect(numberHost.emitted.at(-1)).toEqual([1, 2, 3]);
  });

  it('枚举单选 emit 选中值；多选 emit 选中数组', () => {
    const host = render({ fieldType: 'string', enumOptions: ['draft', 'published'] });
    host.component.onEnumSelect('published');
    expect(host.emitted.at(-1)).toBe('published');

    host.component.onEnumArrayChange(['published']);
    expect(host.emitted.at(-1)).toEqual(['published']);
    expect(host.component.selectedEnumValues()).toEqual(['published']);
  });

  it('枚举值按显示名列出，没有显示名的照原样；交出去的仍是原值（US-551）', () => {
    const { fixture, component, emitted } = render({
      operator: 'in',
      enumOptions: ['on', 'off'],
      value: ['on', 'off']
    });
    fixture.componentRef.setInput('enumLabels', { on: '正常' });
    fixture.detectChanges();
    expect(component.enumSelectOptions()).toEqual([
      { value: 'on', label: '正常' },
      { value: 'off', label: 'off' }
    ]);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('正常, off');
    component.onEnumArrayChange(['on']);
    expect(emitted).toEqual([['on']]);
  });

  it('enumSelectOptions 把原始枚举值转成 {value,label}', () => {
    const host = render({ enumOptions: ['a', 1, true] });

    expect(host.component.enumSelectOptions()).toEqual([
      { value: 'a', label: 'a' },
      { value: '1', label: '1' },
      { value: 'true', label: 'true' }
    ]);
  });

  it('ngOnInit 按输入形态回填既有值', () => {
    const range = render({ fieldType: 'number', operator: 'between', value: [5, 9] });
    expect(range.component.rangeMin()).toBe(5);
    expect(range.component.rangeMax()).toBe(9);

    const dateRange = render({ fieldType: 'date', operator: 'between', value: ['2026-01-01', '2026-02-01'] });
    expect(dateRange.component.dateRangeStart()).toBe('2026-01-01');
    expect(dateRange.component.dateRangeEnd()).toBe('2026-02-01');

    const array = render({ fieldType: 'string', operator: 'in', value: ['x', 'y'] });
    expect(array.component.arrayInputValue()).toBe('x, y');

    const date = render({ fieldType: 'date', value: '2026-07-26' });
    expect(date.component.currentDateStr()).toBe('2026-07-26');

    // number 字段的空串归一为 null，避免把 '' 当成 0
    const emptyNumber = render({ fieldType: 'number', value: '' });
    expect(emptyNumber.component.currentValue()).toBeNull();
  });

  it('ngOnInit 边界：日期范围缺端、date/uuid 非字符串、enum-array 非数组都回退安全默认', () => {
    const sparseRange = render({ fieldType: 'date', operator: 'between', value: [undefined, undefined] });
    expect(sparseRange.component.dateRangeStart()).toBe('');
    expect(sparseRange.component.dateRangeEnd()).toBe('');

    const nullDate = render({ fieldType: 'date', value: null });
    expect(nullDate.component.currentDateStr()).toBe('');

    const numberUuid = render({ fieldType: 'uuid', value: 42 });
    expect(numberUuid.component.currentValue()).toBe('');

    const nonArrayEnum = render({ fieldType: 'string', operator: 'in', enumOptions: ['a'], value: 'a' });
    expect(nonArrayEnum.component.currentValue()).toEqual([]);
  });

  it('onDateChange 回显并 emit；清空 emit 空串', () => {
    const host = render({ fieldType: 'date' });

    host.component.onDateChange('2026-01-01');
    expect(host.component.currentDateStr()).toBe('2026-01-01');
    expect(host.emitted.at(-1)).toBe('2026-01-01');
    expect(host.viaCallback.at(-1)).toBe('2026-01-01');

    host.component.onDateChange(null);
    expect(host.emitted.at(-1)).toBe('');
    expect(host.viaCallback.at(-1)).toBe('');
  });

  it('onRangeMinChange 清空为 null 后走缺端分支', () => {
    const host = render({ fieldType: 'number', operator: 'between' });

    host.component.onRangeMinChange(null);
    expect(host.component.rangeMin()).toBeNull();
    expect(host.emitted.at(-1)).toEqual([]);
  });

  it('uuidError 对 null 当前值不报错（?? 兜底空串）', () => {
    const host = render({ fieldType: 'uuid' });

    host.component.onValueChange(null);
    expect(host.component.uuidError()).toBe('');
  });

  it('切换输入形态时重置为该形态的默认值并 emit', () => {
    const host = render({ fieldType: 'string' });
    host.component.onValueChange('leftover');
    host.emitted.length = 0;

    host.fixture.componentRef.setInput('fieldType', 'number');
    host.fixture.detectChanges();

    expect(host.component.inputType()).toBe('number');
    expect(host.emitted.length).toBeGreaterThan(0);
    expect(host.component.currentValue()).not.toBe('leftover');
  });

  it('handleWhereChange 同时 emit output 与调 whereChangeFn', () => {
    const fixture = TestBed.createComponent(ValueInputComponent);
    fixture.componentRef.setInput('fieldType', 'string');
    const emitted: unknown[] = [];
    const viaCallback: unknown[] = [];
    fixture.componentInstance.whereChange.subscribe(w => emitted.push(w));
    fixture.componentRef.setInput('whereChangeFn', (w: unknown) => viaCallback.push(w));
    fixture.detectChanges();

    const where = { combinator: 'and' as const, rules: [] };
    fixture.componentInstance.handleWhereChange(where);

    expect(emitted).toEqual([where]);
    expect(viaCallback).toEqual([where]);
  });

  it('销毁组件不抛错（子查询容器清理路径）', () => {
    const host = render();
    expect(() => host.fixture.destroy()).not.toThrow();
  });
});

describe('ValueInputComponent 控件（DOM，与 React / Vue 同断言）', () => {
  async function mountInput(props: { fieldType: string; operator?: string; value?: unknown; enumOptions?: unknown[] }) {
    const fixture = TestBed.createComponent(ValueInputComponent);
    fixture.componentRef.setInput('fieldType', props.fieldType);
    fixture.componentRef.setInput('operator', props.operator ?? '=');
    fixture.componentRef.setInput('value', props.value ?? '');
    if (props.enumOptions) fixture.componentRef.setInput('enumOptions', props.enumOptions);
    const emitted: unknown[] = [];
    fixture.componentInstance.valueChange.subscribe(v => emitted.push(v));
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, container: fixture.nativeElement as HTMLElement, emitted };
  }

  function numberInputs(container: HTMLElement): HTMLInputElement[] {
    return [...container.querySelectorAll<HTMLInputElement>('[data-slot=number-input] input:not([type=hidden])')];
  }

  function dateInputs(container: HTMLElement): HTMLInputElement[] {
    return [...container.querySelectorAll<HTMLInputElement>('[data-slot=date-picker-input]')];
  }

  async function commit(fixture: { whenStable(): Promise<unknown> }, input: HTMLInputElement, text: string) {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await fixture.whenStable();
  }

  it('各输入形态都不再渲染原生日期框、数字框与 select', async () => {
    const cases = [
      { fieldType: 'number' },
      { fieldType: 'number', operator: 'between' },
      { fieldType: 'date' },
      { fieldType: 'date', operator: 'between' },
      { fieldType: 'string', operator: 'in', enumOptions: ['a', 'b'] }
    ];
    for (const props of cases) {
      const host = await mountInput(props);
      expect(host.container.querySelector('input[type=date], input[type=number], select')).toBeNull();
      host.fixture.destroy();
    }
  });

  it('数字输入提交时保留小数精度，不吸附到整数', async () => {
    const host = await mountInput({ fieldType: 'number' });
    const [input] = numberInputs(host.container);
    await commit(host.fixture, input, '4.5');
    expect(host.emitted.at(-1)).toBe(4.5);
    expect(input.value).toBe('4.5');
    host.fixture.destroy();
  });

  it('日期范围：一个区间日历，两端齐全才 emit', async () => {
    const host = await mountInput({ fieldType: 'date', operator: 'between' });
    expect(host.container.querySelectorAll('[data-slot=date-picker]')).toHaveLength(1);
    const [start, end] = dateInputs(host.container);
    expect(start.getAttribute('aria-label')).toBe('开始日期');
    expect(end.getAttribute('aria-label')).toBe('结束日期');

    await commit(host.fixture, start, '2026-01-01');
    expect(host.emitted).toEqual([]);

    await commit(host.fixture, end, '2026-12-31');
    expect(host.emitted.at(-1)).toEqual(['2026-01-01', '2026-12-31']);
    host.fixture.destroy();
  });

  it('枚举多选经 Select 勾选 emit 数组', async () => {
    const host = await mountInput({ fieldType: 'string', operator: 'in', enumOptions: ['draft', 'published'] });
    host.container.querySelector<HTMLElement>('[data-slot=select-trigger]')!.click();
    await host.fixture.whenStable();
    const published = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      option => option.textContent?.trim() === 'published'
    )!;
    published.click();
    await host.fixture.whenStable();
    expect(host.emitted.at(-1)).toEqual(['published']);
    host.fixture.destroy();
  });

  it('初始化回显日期与区间', async () => {
    const date = await mountInput({ fieldType: 'date', value: '2026-07-26' });
    expect(dateInputs(date.container)[0].value).toBe('2026/07/26');
    date.fixture.destroy();

    const range = await mountInput({ fieldType: 'date', operator: 'between', value: ['2026-01-01', '2026-02-01'] });
    const [start, end] = dateInputs(range.container);
    expect(start.value).toBe('2026/01/01');
    expect(end.value).toBe('2026/02/01');
    range.fixture.destroy();
  });
});
