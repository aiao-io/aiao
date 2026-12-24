/**
 * 已展示的校验错误归表单控制器管（US-105 T1）。
 *
 * `errors` 是全量结果，打开表单时就有值；界面只渲染 `visibleErrors`：失焦或提交失败时才揭示。
 */
import { I18n } from '@aiao/rx-i18n';
import { describe, expect, it } from 'vitest';
import {
  createEntityFormController,
  modelEnMessages,
  modelMessages,
  type EntityFormController,
  type EntityFormEvent,
  type EntityFormValidationEvent,
  type FormFieldConfig
} from '../../headless.js';

const fields: FormFieldConfig[] = [
  { field: 'count', displayName: '数量', type: 'integer' },
  { field: 'title', displayName: '标题', type: 'string', required: true },
  { field: 'code', displayName: '编码', type: 'string', required: true },
  { field: 'locked', displayName: '锁定', type: 'string', readonly: true, required: true },
  { field: 'secret', displayName: '内部备注', type: 'string', hidden: true, required: true }
];
const empty = { count: 1, title: null, code: null, locked: null, secret: null };

const visible = (form: EntityFormController): string[] => form.snapshot.visibleErrors.map(error => error.field);

const recordEvents = (form: EntityFormController): (EntityFormEvent | EntityFormValidationEvent)[] => {
  const events: (EntityFormEvent | EntityFormValidationEvent)[] = [];
  form.subscribe((_snapshot, event) => events.push(event));
  return events;
};

const typesOf = (events: readonly { readonly type: string }[]): string[] => events.map(event => event.type);

const create = (options: Partial<Parameters<typeof createEntityFormController>[0]> = {}): EntityFormController =>
  createEntityFormController({ fields, data: empty, mode: 'create', ...options });

const bilingual = (): I18n =>
  new I18n({
    defaultLocale: 'zh-Hans',
    deviceLocale: 'zh-Hans',
    catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
  });

describe('校验错误何时出现', () => {
  it('打开时 errors 有值而 visibleErrors 为空，此时切换语言仍为空', async () => {
    const i18n = bilingual();
    const form = create({ i18n });
    expect(form.snapshot.errors.map(error => error.field)).toEqual(['title', 'code']);
    expect(visible(form)).toEqual([]);

    await i18n.setLocale('en');

    expect(form.snapshot.errors[0]?.message).toBe('标题 is required');
    expect(visible(form)).toEqual([]);
    form.dispose();
    i18n.destroy();
  });

  it('失焦只揭示出错的该字段，发 visibilityChanged；重复失焦不再通知', () => {
    const form = create();
    const events = recordEvents(form);
    form.touchField('title');
    expect(form.snapshot.visibleErrors).toEqual([
      expect.objectContaining({ field: 'title', message: '标题 是必填项' })
    ]);
    form.touchField('title');
    expect(typesOf(events)).toEqual(['visibilityChanged']);
  });

  it('合法、只读、隐藏字段失焦什么也不做；查看模式同样不揭示', () => {
    const form = create();
    const events = recordEvents(form);
    for (const field of ['count', 'locked', 'secret']) form.touchField(field);
    expect(events).toEqual([]);

    const viewing = create({ mode: 'view' });
    viewing.touchField('title');
    viewing.validate();
    expect(viewing.submit().valid).toBe(false);
    expect(visible(viewing)).toEqual([]);
  });

  it('变合法即移出，再改坏要等下次失焦', () => {
    const form = create();
    form.touchField('title');
    form.setField('title', '有标题');
    expect(visible(form)).toEqual([]);
    form.setField('title', '');
    expect(form.getFieldState('title')?.error).toBeDefined();
    expect(visible(form)).toEqual([]);
    form.touchField('title');
    expect(visible(form)).toEqual(['title']);
  });

  it('仍然出错的字段继续显示，文案换成新的原因', () => {
    const form = create({ fields: [{ ...fields[0]!, required: true }], data: { count: null } });
    form.touchField('count');
    expect(form.snapshot.visibleErrors[0]?.message).toBe('数量 是必填项');
    form.setField('count', '不是数字');
    expect(form.snapshot.visibleErrors[0]?.message).toBe('数量 必须是整数');
  });

  it.each(['submit', 'validate'] as const)('%s 不通过时按表单顺序揭示全部，解析错误不排到最后', action => {
    const form = create();
    form.setField('count', '不是数字');
    expect(visible(form)).toEqual([]);
    expect(form[action]()).toMatchObject({ valid: false });
    expect(form.snapshot.errors.map(error => error.field)).toEqual(['title', 'code', 'count']);
    expect(visible(form)).toEqual(['count', 'title', 'code']);
  });
});

describe('提交被拒的事件', () => {
  it('submitRejected 只在 submit() 不通过时发出，validate() 与查看模式不发', () => {
    const form = create();
    const events = recordEvents(form);
    form.validate();
    expect(typesOf(events)).toEqual(['validationChanged']);

    events.length = 0;
    const rejected = form.submit();
    expect(typesOf(events)).toEqual(['validationChanged', 'submitRejected']);
    expect(rejected.valid ? undefined : rejected.result).toEqual(
      events[1]?.type === 'submitRejected' ? events[1].result : null
    );

    form.setField('title', 'T');
    form.setField('code', 'C');
    events.length = 0;
    expect(form.submit().valid).toBe(true);
    expect(typesOf(events)).toEqual(['validationChanged', 'submitted']);

    const viewing = create({ mode: 'view' });
    const viewEvents = recordEvents(viewing);
    viewing.submit();
    expect(viewEvents).toEqual([]);
  });
});

describe('已揭示的错误何时清空', () => {
  it.each<[string, (form: EntityFormController) => void, string]>([
    ['cancel', form => form.cancel(), 'cancelled'],
    ['setData', form => form.setData({ ...empty, count: 2 }), 'reset'],
    ['setMode', form => form.setMode('edit'), 'reset'],
    ['resetVisibility', form => form.resetVisibility(), 'visibilityChanged']
  ])('%s 清空并通知订阅者', (_name, act, type) => {
    const form = create();
    form.submit();
    expect(visible(form)).toEqual(['title', 'code']);
    const seen: { type: string; visible: number }[] = [];
    form.subscribe((snapshot, event) => seen.push({ type: event.type, visible: snapshot.visibleErrors.length }));
    act(form);
    expect(seen).toEqual([{ type, visible: 0 }]);
    expect(form.snapshot.errors).toHaveLength(2);
  });

  it('没有已揭示的错误时 resetVisibility 不通知', () => {
    const form = create();
    const events = recordEvents(form);
    form.resetVisibility();
    expect(events).toEqual([]);
  });

  it('setData 返回是否真的重置了：内容相同的新对象保留草稿与已揭示的错误', () => {
    const form = create();
    form.setField('code', '草稿');
    form.touchField('title');
    expect(form.setData({ ...empty })).toBe(false);
    expect(form.snapshot.data['code']).toBe('草稿');
    expect(visible(form)).toEqual(['title']);
    expect(form.setData({ ...empty, count: 9 })).toBe(true);
    expect(form.setEntity({ ...empty, count: 9 })).toBe(false);
    expect(form.setEntity({ ...empty, count: 10 })).toBe(true);
  });

  it('reset 事件写明是换数据、换字段还是换模式', () => {
    const form = create();
    const events = recordEvents(form);
    form.setData({ ...empty, count: 2 });
    form.setFields(fields.map(field => ({ ...field, displayName: `${field.displayName}*` })));
    form.setMode('edit');
    expect(events.map(event => (event.type === 'reset' ? event.reason : event.type))).toEqual([
      'data',
      'fields',
      'mode'
    ]);
  });
});

describe('没通过解析的输入', () => {
  it('一个字段解析失败不影响其他字段的错误，submit() 不通过且 rawInput 保留', () => {
    const form = create();
    form.touchField('title');
    form.setField('count', '12a');
    expect(visible(form)).toEqual(['title']);
    expect(form.getFieldState('count')).toMatchObject({ value: 1, rawInput: '12a' });
    expect(form.getFieldState('title')).not.toHaveProperty('rawInput');

    form.setField('title', 'T');
    form.setField('code', 'C');
    expect(form.submit()).toMatchObject({ valid: false, result: { errors: [{ field: 'count' }] } });
    expect(form.getFieldState('count')?.rawInput).toBe('12a');
    expect(visible(form)).toEqual(['count']);

    form.setField('count', '12');
    expect(form.getFieldState('count')).toMatchObject({ value: 12 });
    expect(form.getFieldState('count')).not.toHaveProperty('rawInput');
    expect(form.submit()).toMatchObject({ valid: true, data: { count: 12 } });
  });

  it.each(['readonly', 'hidden'] as const)('字段变成 %s 后丢弃它没通过解析的输入：用户已经改不了它', flag => {
    const form = create({ data: { ...empty, title: 'T', code: 'C' } });
    form.setField('count', '12a');
    form.setFields(fields.map(field => (field.field === 'count' ? { ...field, [flag]: true } : field)));
    expect(form.getFieldState('count')).not.toHaveProperty('rawInput');
    expect(form.submit().valid).toBe(true);
  });
});

describe('隐藏字段', () => {
  it('宿主写入的值没通过解析：返回失败、保留合法值，不留下用户改不了的错误', () => {
    const form = create({
      fields: [...fields.slice(1, 3), { ...fields[0]!, hidden: true }],
      data: { ...empty, title: 'T', code: 'C' }
    });
    expect(form.setField('count', '12a')).toMatchObject({ ok: false, result: { errors: [{ field: 'count' }] } });
    expect(form.snapshot).toMatchObject({ errors: [], data: { count: 1 } });
    expect(form.submit()).toMatchObject({ valid: true, data: { count: 1 } });
  });
});

describe('显示名与语言变化', () => {
  it('文案更新，已揭示的字段不变', async () => {
    const i18n = bilingual();
    const form = create({ i18n });
    form.touchField('title');

    form.setFields(fields.map(field => (field.field === 'title' ? { ...field, displayName: 'Title' } : field)));
    expect(form.snapshot.visibleErrors).toEqual([expect.objectContaining({ message: 'Title 是必填项' })]);

    await i18n.setLocale('en');
    expect(form.snapshot.visibleErrors).toEqual([expect.objectContaining({ message: 'Title is required' })]);
    form.dispose();
    i18n.destroy();
  });
});

describe('定位字段', () => {
  it('发 focusRequested；只读与隐藏字段不定位，未知字段抛错', () => {
    const form = create();
    const events = recordEvents(form);
    form.requestFocus('title');
    form.requestFocus('locked');
    form.requestFocus('secret');
    expect(events).toEqual([{ type: 'focusRequested', field: 'title' }]);
    expect(() => form.requestFocus('missing')).toThrow(/Unknown form field/);

    const viewing = create({ mode: 'view' });
    const viewEvents = recordEvents(viewing);
    viewing.requestFocus('title');
    expect(viewEvents).toEqual([]);
  });
});
