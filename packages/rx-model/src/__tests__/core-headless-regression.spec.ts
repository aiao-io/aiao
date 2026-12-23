import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createEntityFormController, type FormFieldConfig } from '../entity-form/headless.js';
import type { QueryBuilderRule } from '../query-builder/models/query-builder-state.js';
import { createQueryBuilderController, type QueryBuilderController } from '../query-builder/services/headless.js';
import { cloneStructured, structuralEqual } from '../structural-equal.js';

const numericFields: FormFieldConfig[] = [
  { field: 'first', displayName: '第一个数', type: 'integer', required: true },
  { field: 'second', displayName: '第二个数', type: 'integer', required: true }
];

describe('headless 表单状态回归', () => {
  it('合法解析出空值时仍能读取必填字段错误', () => {
    const form = createEntityFormController({ fields: numericFields, data: { first: 1, second: 2 } });
    form.setField('first', '');
    expect(form.snapshot.valid).toBe(false);
    expect(form.snapshot.errors.map(error => error.field)).toContain('first');
  });

  it('宿主替换为非法数据后立即提供错误', () => {
    const form = createEntityFormController({ fields: numericFields, data: { first: 1, second: 2 } });
    form.setData({ first: null, second: null });
    expect(form.snapshot.valid).toBe(false);
    expect(form.snapshot.errors.map(error => error.field).sort()).toEqual(['first', 'second']);
  });

  it('取消恢复的非法初始数据仍有字段错误', () => {
    const form = createEntityFormController({ fields: numericFields, data: { first: null, second: null } });
    form.setField('first', '3');
    form.cancel();
    expect(form.snapshot.valid).toBe(false);
    expect(form.getFieldState('first')?.error?.field).toBe('first');
  });

  it('解析错误独立保留，修改其他字段和字段配置不会吞掉它', () => {
    const form = createEntityFormController({ fields: numericFields, data: { first: 1, second: 2 } });
    form.setField('first', 'not integer');
    form.setField('second', 'also not integer');
    expect(form.snapshot.errors.map(error => error.field).sort()).toEqual(['first', 'second']);
    form.setFields(numericFields.map(field => ({ ...field, helpText: '新提示' })));
    expect(form.snapshot.valid).toBe(false);
    expect(form.snapshot.errors.map(error => error.field).sort()).toEqual(['first', 'second']);
  });

  it('未修正的解析错误让校验与提交都拒绝，改其他字段不解锁，修正原字段后才提交', () => {
    const form = createEntityFormController({ fields: numericFields, data: { first: 1, second: 2 } });
    form.setField('first', 'invalid');
    expect(form.validate()).toMatchObject({ valid: false, errors: [{ field: 'first' }] });
    expect(form.submit()).toMatchObject({ valid: false, result: { errors: [{ field: 'first' }] } });
    form.setField('second', '3');
    expect(form.submit()).toMatchObject({ valid: false, result: { errors: [{ field: 'first' }] } });
    expect(form.snapshot.valid).toBe(false);
    form.setField('first', '4');
    expect(form.submit()).toEqual({ valid: true, data: { first: 4, second: 3 }, changes: { first: 4, second: 3 } });
  });

  it('取消清除解析错误；丢弃未解析的输入后按最近合法值提交', () => {
    const form = createEntityFormController({ fields: numericFields, data: { first: 1, second: 2 } });
    form.setField('first', 'invalid');
    form.cancel();
    expect(form.submit()).toMatchObject({ valid: true });
    form.setField('second', '5');
    form.setField('first', 'invalid');
    const events: string[] = [];
    form.subscribe((_snapshot, event) => events.push(event.type));
    form.discardInput('first');
    form.discardInput('first');
    expect(events).toEqual(['validationChanged']);
    expect(form.snapshot).toMatchObject({ valid: true, errors: [], data: { first: 1, second: 5 } });
    expect(form.submit()).toEqual({ valid: true, data: { first: 1, second: 5 }, changes: { second: 5 } });
  });

  it('关系 provider、枚举和多选标签可刷新，快照不会污染字段配置', () => {
    const fields: FormFieldConfig[] = [
      {
        field: 'owner',
        displayName: '负责人',
        type: 'manyToOne',
        relatedEntityName: 'Person',
        relatedNamespace: 'team'
      },
      { field: 'state', displayName: '状态', type: 'enum', options: { open: { label: '开启' } } },
      {
        field: 'flags',
        displayName: '标签',
        type: 'stringArray',
        options: { one: { label: '一' }, two: { label: '二' } }
      }
    ];
    const firstProvider = vi.fn(() => [{ id: 'owner-id', displayName: '小明' }]);
    const form = createEntityFormController({
      fields,
      data: { owner: 'owner-id', state: 'open', flags: ['one', 'two'] },
      mode: 'view',
      relatedEntityProvider: firstProvider
    });
    expect(form.getFieldState('owner')).toMatchObject({ displayValue: '小明', readonly: true });
    expect(firstProvider).toHaveBeenCalledWith('Person', 'team');
    expect(form.getFieldState('state')?.displayValue).toBe('开启');
    expect(form.getFieldState('flags')?.displayValue).toBe('一, 二');
    form.setRelatedEntityProvider(() => [{ id: 'owner-id', displayName: '小红' }]);
    expect(form.getFieldState('owner')?.displayValue).toBe('小红');
    const snapshot = form.snapshot;
    snapshot.fields[1]!.options!['open']!.label = '被污染';
    expect(form.getFieldState('state')?.displayValue).toBe('开启');
  });

  it('Date、Uint8Array 和循环数据的输入、快照互不别名', () => {
    const date = new Date('2026-10-31T00:00:00.000Z');
    const bytes = new Uint8Array([1, 2]);
    const circular: { label: string; self?: unknown } = { label: 'root' };
    circular.self = circular;
    const form = createEntityFormController({
      fields: [
        { field: 'date', displayName: '日期', type: 'date' },
        { field: 'bytes', displayName: '字节', type: 'binary' },
        { field: 'json', displayName: '结构', type: 'json' }
      ],
      data: { date, bytes, json: circular }
    });
    date.setTime(0);
    bytes[0] = 9;
    circular.label = 'source changed';
    const data = form.snapshot.data;
    expect(data.date).toEqual(new Date('2026-10-31T00:00:00.000Z'));
    expect(data.bytes).toEqual(new Uint8Array([1, 2]));
    expect((data.json as { label: string }).label).toBe('root');
    expect((data.json as { self: unknown }).self).toBe(data.json);
    (data.date as Date).setTime(1);
    (data.bytes as Uint8Array)[0] = 7;
    expect(form.snapshot.data.date).toEqual(new Date('2026-10-31T00:00:00.000Z'));
    expect(form.snapshot.data.bytes).toEqual(new Uint8Array([1, 2]));
    expect(structuralEqual(cloneStructured(form.snapshot.data), form.snapshot.data)).toBe(true);
  });

  it('Date 与字节序列按值比较，循环结构克隆后保持自己的引用', () => {
    expect(structuralEqual(new Date(1), new Date(2))).toBe(false);
    expect(structuralEqual(new Uint8Array([1]), new Uint8Array([2]))).toBe(false);
    const circular: { self?: unknown } = {};
    circular.self = circular;
    const copy = cloneStructured(circular);
    expect(copy).not.toBe(circular);
    expect(copy.self).toBe(copy);
    expect(structuralEqual(circular, copy)).toBe(true);
  });

  // `copy[key] = …` 遇到 JSON 的自有 `__proto__` 键会走继承的 setter：键丢了、副本原型还被换掉（RV-01a1bb7340ab78b793a5f7fb7afdca71）
  it('JSON 自有 __proto__ 键在克隆、快照、编辑与提交中按数据键保留', () => {
    const source = '{"__proto__":{"label":"kept"},"nested":{"__proto__":{"deep":true}},"normal":1}';
    const payload = JSON.parse(source) as Record<string, unknown>;
    const copy = cloneStructured(payload);
    expect(Object.hasOwn(copy, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
    expect(JSON.stringify(copy)).toBe(source);
    expect(structuralEqual(payload, copy)).toBe(true);

    const jsonFields: FormFieldConfig[] = [{ field: 'payload', displayName: '载荷', type: 'json' }];
    const constructed = createEntityFormController({ fields: jsonFields, data: { payload } });
    expect(JSON.stringify(constructed.snapshot.data.payload)).toBe(source);

    const form = createEntityFormController({ fields: jsonFields, data: { payload: {} } });
    form.setData({ payload });
    expect(JSON.stringify(form.snapshot.data.payload)).toBe(source);
    expect(JSON.stringify(form.snapshot.initialData.payload)).toBe(source);

    const edited = '{"__proto__":{"label":"edited"},"constructor":{"prototype":1},"normal":2}';
    expect(form.setField('payload', edited).ok).toBe(true);
    expect(JSON.stringify(form.snapshot.data.payload)).toBe(edited);
    const submitted = form.submit();
    expect(submitted.valid).toBe(true);
    if (!submitted.valid) return;
    expect(JSON.stringify(submitted.data.payload)).toBe(edited);
    expect(JSON.stringify(submitted.changes.payload)).toBe(edited);
    expect(Object.getPrototypeOf(submitted.data.payload)).toBe(Object.prototype);
  });

  // 地址栏的 `filter` 参数原样 JSON.parse 后经 fromAiaoRxQuery 进入 cloneStructured（CodeQL js/remote-property-injection）：
  // 键名由地址栏决定，克隆只能把它们落成副本的自有数据键，不能换原型、不能盖掉或污染 Object.prototype
  it('地址栏筛选 JSON 里的 __proto__、constructor、hasOwnProperty 等键在克隆里只是自有数据键', () => {
    const source =
      '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"hasOwnProperty":1,"toString":"x","rules":[]}';
    const copy = cloneStructured(JSON.parse(source) as Record<string, unknown>);
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
    expect(Object.keys(copy)).toEqual(['__proto__', 'constructor', 'hasOwnProperty', 'toString', 'rules']);
    expect(Object.getOwnPropertyDescriptor(copy, '__proto__')).toEqual({
      value: { polluted: true },
      writable: true,
      enumerable: true,
      configurable: true
    });
    expect(JSON.stringify(copy)).toBe(source);
    expect(Reflect.get({}, 'polluted')).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
    expect(typeof Object.prototype.toString).toBe('function');
  });

  // 宿主 data / setData 不经严格解析，原先只用 isNaN / isInteger 校验：±Infinity 与 2^53 被标成合法并允许提交（RV-01a1bb7b3a887ed3b58dd227d86954a9）
  it.each([
    ['amount', Infinity],
    ['amount', -Infinity],
    ['count', Infinity],
    ['count', 2 ** 53],
    ['count', -(2 ** 53)]
  ])('宿主数据 %s=%d 与 setField 输入同样被拒', (field, value) => {
    const fields: FormFieldConfig[] = [
      { field: 'amount', displayName: '金额', type: 'number' },
      { field: 'count', displayName: '数量', type: 'integer' }
    ];
    const valid = { amount: 1, count: 1 };
    const typed = createEntityFormController({ fields, data: valid });
    expect(typed.setField(field, value).ok).toBe(false);

    const constructed = createEntityFormController({ fields, data: { ...valid, [field]: value } });
    expect(constructed.snapshot.valid).toBe(false);
    expect(constructed.snapshot.errors.map(error => error.field)).toEqual([field]);
    expect(constructed.submit().valid).toBe(false);

    const replaced = createEntityFormController({ fields, data: valid });
    replaced.setData({ ...valid, [field]: value });
    expect(replaced.snapshot.valid).toBe(false);
    expect(replaced.validate().valid).toBe(false);
    expect(replaced.submit().valid).toBe(false);
  });

  it('有限数与安全整数照常通过，字符串数值的转换语义不变', () => {
    const fields: FormFieldConfig[] = [
      { field: 'amount', displayName: '金额', type: 'number' },
      { field: 'count', displayName: '数量', type: 'integer' }
    ];
    const form = createEntityFormController({
      fields,
      data: { amount: '-3.5', count: String(Number.MAX_SAFE_INTEGER) }
    });
    expect(form.snapshot.valid).toBe(true);
    form.setData({ amount: Number.MAX_VALUE, count: Number.MIN_SAFE_INTEGER });
    expect(form.snapshot.valid).toBe(true);
  });

  it('字段变更返回值和监听事件不会泄漏内部旧值', () => {
    const form = createEntityFormController({
      fields: [{ field: 'json', displayName: '结构', type: 'json' }],
      data: { json: { value: 'initial' } }
    });
    let previous: { value: string } | undefined;
    form.subscribe((_snapshot, event) => {
      if (event.type === 'fieldChanged') previous = event.event.previousValue as { value: string };
    });
    form.setField('json', { value: 'updated' });
    previous!.value = 'listener changed';
    form.cancel();
    expect(form.snapshot.data.json).toEqual({ value: 'initial' });
  });
});

describe('headless 查询构建器封装回归', () => {
  it('readonly 的公共类型和运行时都不暴露可绕过权限的 service', () => {
    const query = createQueryBuilderController({ readonly: true });
    expectTypeOf<'service' extends keyof QueryBuilderController ? true : false>().toEqualTypeOf<false>();
    expect('service' in query).toBe(false);
    expect(() => query.addRule()).toThrow(/readonly/);
    expect(() => query.clear()).toThrow(/readonly/);
    expect(() => query.fromAiaoRxQuery({ combinator: 'and', rules: [] })).toThrow(/readonly/);
  });

  it('query initialQuery 与字段元数据修改不会绕过控制器动作', () => {
    const initialQuery = {
      combinator: 'and' as const,
      rules: [{ field: 'title', operator: '=' as const, value: 'original' }]
    };
    const fields = [{ name: 'title', displayName: '标题', type: 'string' as const }];
    const query = createQueryBuilderController({ fields, initialQuery });
    initialQuery.rules[0]!.value = 'source changed';
    fields[0]!.displayName = 'source changed';
    expect((query.snapshot.state.rootGroup.rules[0] as QueryBuilderRule).value).toBe('original');
    expect(query.snapshot.fields[0]!.displayName).toBe('标题');
  });

  /** 只有一条规则的 UI 规则组；规则数组一并返回，供宿主原地清空。 */
  const ruleGroup = () => {
    const rules: QueryBuilderRule[] = [{ id: 'rule', field: 'title', operator: '=', value: 'original' }];
    return { rules, root: { id: 'root', combinator: 'and' as const, rules } };
  };

  it.each([
    [
      'initialQuery',
      () => {
        const rules = [{ field: 'title', operator: '=' as const, value: 'original' }];
        return { rules, options: { initialQuery: { combinator: 'and' as const, rules } } };
      }
    ],
    [
      'initialState',
      () => {
        const { rules, root } = ruleGroup();
        return { rules, options: { initialState: { rootGroup: root } } };
      }
    ],
    [
      'config.initialQuery',
      () => {
        const { rules, root } = ruleGroup();
        return { rules, options: { config: { initialQuery: root } } };
      }
    ]
  ])('%s 被宿主原地修改后，快照、校验与查询输出仍是原规则', (_entry, setup) => {
    const { rules, options } = setup();
    const query = createQueryBuilderController({
      readonly: true,
      fields: [{ name: 'title', displayName: '标题', type: 'string' }],
      ...options
    });
    rules.length = 0;
    expect(query.toAiaoRxQuery().rules).toHaveLength(1);
    expect(query.snapshot.query.rules).toHaveLength(1);
    expect(query.validate()).toEqual(query.snapshot.validation);
  });

  it('查询的初始数据和 add/update 值不与宿主对象共享引用', () => {
    const value = { nested: ['original'] };
    const query = createQueryBuilderController({ fields: [{ name: 'json', displayName: '结构', type: 'object' }] });
    const id = query.addRule(null, { field: 'json', operator: '=', value });
    value.nested[0] = 'source changed';
    expect((query.snapshot.state.rootGroup.rules[0] as QueryBuilderRule).value).toEqual({ nested: ['original'] });
    const next = { nested: ['next'] };
    query.updateRule(id, { value: next });
    next.nested[0] = 'next source changed';
    expect((query.snapshot.state.rootGroup.rules[0] as QueryBuilderRule).value).toEqual({ nested: ['next'] });
  });

  it('订阅事件也不能直接修改查询内部状态', () => {
    const query = createQueryBuilderController({ fields: [{ name: 'title', displayName: '标题', type: 'string' }] });
    query.subscribe((_snapshot, event) => {
      if (event.type === 'stateChanged') {
        const first = event.state.rootGroup.rules[0] as QueryBuilderRule | undefined;
        if (first) first.value = 'listener changed';
      }
    });
    query.addRule(null, { field: 'title', operator: '=', value: 'original' });
    expect((query.snapshot.state.rootGroup.rules[0] as QueryBuilderRule).value).toBe('original');
  });
});
