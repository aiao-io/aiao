import { describe, expect, it } from 'vitest';
import { createEntityFormController } from '../../entity-form/headless.js';
import { FormInputEcho } from '../../entity-form/input-echo.js';
import type { FormFieldConfig } from '../../entity-form/interfaces.js';

const FIELDS: FormFieldConfig[] = [
  { field: 'tags', displayName: '标签', type: 'stringArray' },
  { field: 'extra', displayName: '附加', type: 'json' },
  { field: 'count', displayName: '数量', type: 'integer' }
];

const join = (value: unknown): string => ((value as string[] | null) ?? []).join(', ');

const setup = () => {
  const form = createEntityFormController({ fields: FIELDS, data: { tags: ['甲'], extra: null } });
  const echo = new FormInputEcho();
  form.subscribe((_snapshot, event) => echo.observe(event));
  const type = (field: string, text: unknown): void => {
    const result = form.setField(field, text);
    if (result.ok) echo.record(field, text, result.event.value);
  };
  const shown = (field: string, format: (value: unknown) => string): string =>
    echo.text(form.getFieldState(field)!, format);
  return { form, type, shown };
};

describe('文本控件的回显（US-105：逐键解析）', () => {
  it('输入通过解析时显示用户打的原文，不被格式化结果抢走光标前的字符', () => {
    const { type, shown } = setup();
    expect(shown('tags', join)).toBe('甲');
    type('tags', '甲,');
    expect(shown('tags', join), '逗号被吞掉就输不进第二项').toBe('甲,');
    type('tags', '甲,乙');
    expect(shown('tags', join)).toBe('甲,乙');
    type('extra', '{ "a": 1 }');
    expect(shown('extra', JSON.stringify)).toBe('{ "a": 1 }');
  });

  it('没通过解析的输入原样显示', () => {
    const { type, shown } = setup();
    type('extra', '{');
    expect(shown('extra', JSON.stringify)).toBe('{');
  });

  it('没通过解析的不是文字时按表单的值显示，转不成文字的值也不会让渲染抛错', () => {
    const { type, shown } = setup();
    const unprintable = {
      toString: () => {
        throw new Error('转不成文字');
      }
    };
    type('tags', unprintable);
    expect(shown('tags', join)).toBe('甲');
  });

  it('值被别处改掉后按新值显示', () => {
    const { form, type, shown } = setup();
    type('tags', '甲,');
    form.setField('tags', ['丙', '丁']);
    expect(shown('tags', join)).toBe('丙, 丁');
  });

  it('取消或换数据后不再显示上一轮的原文，即使值恰好相同；只换字段配置则保留', () => {
    const { form, type, shown } = setup();
    type('tags', '甲,');
    form.setFields(FIELDS.map(field => ({ ...field, displayName: `${field.displayName}2` })));
    expect(shown('tags', join)).toBe('甲,');
    form.cancel();
    expect(shown('tags', join)).toBe('甲');
  });

  it('控件直接给出值而不是文字时，不留旧的原文', () => {
    const { type, shown } = setup();
    type('tags', '乙,');
    type('tags', ['乙']);
    expect(shown('tags', join)).toBe('乙');
  });

  it('数字控件显示没通过解析的数字，吸附回原值时才算有变化；其余显示表单的值', () => {
    const form = createEntityFormController({ fields: FIELDS, data: { count: 5 } });
    const echo = new FormInputEcho();
    const shown = () => echo.number(form.getFieldState('count')!);
    expect(shown()).toBe(5);
    form.setField('count', 5.2);
    expect(shown()).toBe(5.2);
    form.setField('count', 5);
    expect(shown()).toBe(5);
    form.setField('count', 'abc');
    expect(shown(), '不是数字的输入显示不了').toBe(5);
    form.setField('count', null);
    expect(shown()).toBeNull();
  });
});
