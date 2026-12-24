import { I18n } from '@aiao/rx-i18n';
import { I18N } from '@aiao/rx-i18n-angular';
import {
  createEntityFormController,
  modelEnMessages,
  modelMessages,
  type EntityFormController,
  type EntityFormData,
  type FormFieldChangeEvent,
  type FormFieldConfig,
  type FormFieldValidationError,
  type FormValidationResult,
  type RelatedEntityItem
} from '@aiao/rx-model';
import { ApplicationRef, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { EntityFormComponent } from '../../entity-form/rx-entity-form-angular';

/**
 * EntityFormComponent —— **真实组件源码**。
 *
 * 覆盖 12 类字段渲染、view 模式只读展示、fieldChanged / formSubmitted /
 * formCancelled / validationErrors 四条输出链路；解析与校验全部走
 * `@aiao/rx-model` 的真实 `parseEntityFieldValue` / `validateForm`。
 * 不复制任何组件逻辑到 spec 内。
 */

function selectOptions(fixture: { detectChanges(): void }, field: HTMLElement): HTMLElement[] {
  field.querySelector<HTMLButtonElement>('[role=combobox]')!.click();
  fixture.detectChanges();
  const trigger = field.querySelector('[role=combobox]')!;
  const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  return [...(list?.querySelectorAll<HTMLElement>('[role=option]') ?? [])];
}

const FIELDS: FormFieldConfig[] = [
  { field: 'name', displayName: '名称', type: 'string', required: true },
  { field: 'active', displayName: '启用', type: 'boolean' },
  { field: 'status', displayName: '状态', type: 'enum', enumValues: ['new', 'doing', 'done'], nullable: true },
  { field: 'due', displayName: '截止时间', type: 'date' },
  { field: 'score', displayName: '分数', type: 'number' },
  { field: 'count', displayName: '数量', type: 'integer' },
  { field: 'tags', displayName: '标签', type: 'stringArray' },
  { field: 'weights', displayName: '权重', type: 'numberArray' },
  { field: 'meta', displayName: '元数据', type: 'json' },
  { field: 'props', displayName: '属性', type: 'keyValue' },
  { field: 'owner', displayName: '负责人', type: 'manyToOne', relatedEntityName: 'User' },
  { field: 'avatar', displayName: '头像', type: 'oneToOne', relatedEntityName: 'Asset' },
  { field: 'note', displayName: '备注', type: 'string' },
  { field: 'secret', displayName: '隐藏字段', type: 'string', hidden: true }
];

const DATA: EntityFormData = {
  name: 'Alice',
  active: true,
  status: 'doing',
  due: '2025-01-02T03:04:00.000Z',
  score: 4.5,
  count: 3,
  tags: ['a', 'b'],
  weights: [1.5, 2],
  meta: { theme: 'dark' },
  props: { width: 100 },
  owner: 'u-1',
  avatar: null,
  note: 'hello'
};

describe('EntityFormComponent（真实组件）', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });

  function render(
    inputs: Partial<{
      fields: FormFieldConfig[];
      data: EntityFormData;
      mode: 'view' | 'edit' | 'create';
      showActions: boolean;
    }> = {}
  ) {
    const fixture = TestBed.createComponent(EntityFormComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('fields', inputs.fields ?? FIELDS);
    fixture.componentRef.setInput('data', inputs.data ?? DATA);
    fixture.componentRef.setInput('mode', inputs.mode ?? 'edit');
    if (inputs.showActions !== undefined) fixture.componentRef.setInput('showActions', inputs.showActions);

    const fieldChanged: FormFieldChangeEvent[] = [];
    const formSubmitted: EntityFormData[] = [];
    const formCancelled: unknown[] = [];
    const validationErrors: FormValidationResult[] = [];
    component.fieldChanged.subscribe(e => fieldChanged.push(e));
    component.formSubmitted.subscribe(e => formSubmitted.push(e));
    component.formCancelled.subscribe(() => formCancelled.push(null));
    component.validationErrors.subscribe(e => validationErrors.push(e));
    fixture.detectChanges();

    return { fixture, component, fieldChanged, formSubmitted, formCancelled, validationErrors };
  }

  /** 按显示名定位字段的 fieldset（legend 可能带必填星号与模板空白，归一化后匹配）。 */
  function fieldset(fixture: { nativeElement: HTMLElement }, displayName: string): HTMLElement {
    const legends = [...fixture.nativeElement.querySelectorAll('legend')] as HTMLElement[];
    const legend = legends.find(l => l.textContent?.replace(/\s+/g, ' ').trim().replace(/ \*$/, '') === displayName);
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement as HTMLElement;
  }

  it('隐藏字段不渲染，其余字段按序渲染', () => {
    const { fixture } = render();
    const legends = [...fixture.nativeElement.querySelectorAll('legend')].map(l =>
      l.textContent?.replace(/\s+/g, ' ').trim()
    );

    expect(legends).toHaveLength(FIELDS.length - 1);
    expect(legends).not.toContain('隐藏字段');
    expect(legends[0]).toBe('名称 *');
  });

  it('12 类字段渲染对应控件', () => {
    const { fixture } = render();

    expect(fieldset(fixture, '名称').querySelector('input[type=text]')).toBeTruthy();
    expect(fieldset(fixture, '启用').querySelector('[role=switch]')).toBeTruthy();
    expect(fieldset(fixture, '状态').querySelector('[role=combobox]')).toBeTruthy();
    expect(
      fieldset(fixture, '截止时间').querySelector('[data-rx-date-display=datetime] [data-slot=date-picker-input]')
    ).toBeTruthy();
    expect(fieldset(fixture, '截止时间').querySelector('[data-slot=time-input]')).toBeTruthy();
    expect(fieldset(fixture, '分数').querySelector('[data-slot=number-input]')).toBeTruthy();
    expect(fieldset(fixture, '数量').querySelector('[data-slot=number-input]')).toBeTruthy();
    expect(fieldset(fixture, '标签').querySelector('input[type=text]')).toBeTruthy();
    expect(fieldset(fixture, '权重').querySelector('input[type=text]')).toBeTruthy();
    expect(fieldset(fixture, '元数据').querySelector('textarea')).toBeTruthy();
    expect(fieldset(fixture, '属性').querySelector('textarea')).toBeTruthy();
    expect(fieldset(fixture, '负责人').querySelector('[role=combobox]')).toBeTruthy();
    expect(fieldset(fixture, '头像').querySelector('[role=combobox]')).toBeTruthy();
    expect(fieldset(fixture, '备注').querySelector('input[type=text]')).toBeTruthy();
  });

  it('enum 渲染全部枚举值，nullable 时带 (空) 选项', () => {
    const { fixture } = render();
    const options = selectOptions(fixture, fieldset(fixture, '状态')).map(o => o.textContent?.trim());

    expect(options).toEqual(['(空)', 'new', 'doing', 'done']);
  });

  it('关系字段经 relatedEntityProvider 渲染选项', () => {
    const { fixture } = render();
    fixture.componentRef.setInput('relatedEntityProvider', (entityName: string) =>
      entityName === 'User' ?
        [
          { id: 'u-1', displayName: '张三' },
          { id: 'u-2', displayName: '李四' }
        ]
      : [{ id: 'a-1', displayName: 'logo.png' }]
    );
    fixture.detectChanges();

    const ownerOptions = selectOptions(fixture, fieldset(fixture, '负责人')).map(o => o.textContent?.trim());
    expect(ownerOptions).toEqual(['(空)', '张三', '李四']);

    const avatarOptions = selectOptions(fixture, fieldset(fixture, '头像')).map(o => o.textContent?.trim());
    expect(avatarOptions).toEqual(['(空)', 'logo.png']);
  });

  it('必填字段 legend 带星号，非必填不带', () => {
    const { fixture } = render();

    expect(fieldset(fixture, '名称').querySelector('legend')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('名称 *');
    expect(fieldset(fixture, '备注').querySelector('legend')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('备注');
  });

  it('关联无选项时渲染创建提示（relation-empty-hint）', () => {
    const { fixture } = render();
    fixture.componentRef.setInput('relatedEntityProvider', () => []);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const hints = [...element.querySelectorAll<HTMLElement>('[data-testid="relation-empty-hint"]')].map(h =>
      h.textContent?.trim()
    );
    expect(hints).toContain('暂无「负责人」可选，请先创建对应记录');
    expect(hints).toContain('暂无「头像」可选，请先创建对应记录');
  });

  it('view 模式全部只读：渲染展示值而非输入控件', () => {
    const { fixture } = render({ mode: 'view' });

    expect(fixture.nativeElement.querySelector('input')).toBeNull();
    expect(fixture.nativeElement.querySelector('[role=combobox]')).toBeNull();
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.input-ghost').length).toBe(FIELDS.length - 1);
  });

  it('view 模式按 formatEntityFieldValue 格式化展示：数组/布尔/JSON/关系显示名', () => {
    const { fixture } = render({ mode: 'view' });
    fixture.componentRef.setInput('relatedEntityProvider', (entityName: string) =>
      entityName === 'User' ? [{ id: 'u-1', displayName: '张三' }] : []
    );
    fixture.detectChanges();

    const ghost = (name: string): string =>
      fieldset(fixture, name).querySelector('.input-ghost')?.textContent?.trim() ?? '';

    expect(ghost('标签')).toBe('a, b');
    expect(ghost('启用')).toBe('true');
    expect(ghost('元数据')).toBe('{"theme":"dark"}');
    expect(ghost('负责人')).toBe('张三');
    // 未命中的关系值回退到格式化后的原始值（avatar 为 null → 空串）
    expect(ghost('头像')).toBe('');
  });

  it('edit 模式下 readonly 字段也只读展示', () => {
    const fields = [{ field: 'locked', displayName: '锁定', type: 'string', readonly: true }] as FormFieldConfig[];
    const { fixture } = render({ fields, data: { locked: 'no-touch' } });

    expect(fieldset(fixture, '锁定').querySelector('.input-ghost')).toBeTruthy();
    expect(fieldset(fixture, '锁定').textContent).toContain('no-touch');
  });

  it('checkbox 变更走 fieldChanged，携带解析值与旧值', () => {
    const { fixture, fieldChanged } = render();
    const toggle = fieldset(fixture, '启用').querySelector('[role=switch]') as HTMLButtonElement;

    toggle.click();
    fixture.detectChanges();

    expect(fieldChanged).toEqual([{ field: 'active', type: 'boolean', value: false, previousValue: true }]);
    expect(fixture.componentInstance.formData()['active']).toBe(false);
  });

  it('number 输入解析为数字，stringArray 按逗号拆分', () => {
    const { fixture, component, fieldChanged } = render();

    component.onFieldChange(
      FIELDS.find(f => f.field === 'score')!,
      '4.5'
    );
    component.onFieldChange(
      FIELDS.find(f => f.field === 'tags')!,
      'x, y , z'
    );
    fixture.detectChanges();

    expect(fieldChanged.at(-2)).toMatchObject({ field: 'score', type: 'number', value: 4.5 });
    expect(fieldChanged.at(-1)).toMatchObject({ field: 'tags', type: 'stringArray', value: ['x', 'y', 'z'] });
    expect(component.formData()['tags']).toEqual(['x', 'y', 'z']);
  });

  it('枚举变更写入解析后的字符串', () => {
    const { fixture, component } = render();
    const options = selectOptions(fixture, fieldset(fixture, '状态'));
    const done = options.find(option => option.textContent?.trim() === 'done')!;
    done.click();
    fixture.detectChanges();
    expect(component.formData()['status']).toBe('done');
  });

  it('必填缺失时 onSubmit 阻止提交并输出 validationErrors', () => {
    const { fixture, component, formSubmitted, validationErrors } = render({ data: { ...DATA, name: '' } });

    component.onSubmit();
    fixture.detectChanges();

    expect(formSubmitted).toEqual([]);
    expect(validationErrors).toHaveLength(1);
    expect(validationErrors[0].valid).toBe(false);
    expect(validationErrors[0].errors[0]).toMatchObject({ field: 'name' });
  });

  it('校验通过时 onSubmit 输出当前表单数据', () => {
    const { component, formSubmitted } = render();

    component.onFieldChange(FIELDS[0], 'Bob');
    component.onSubmit();

    expect(formSubmitted).toHaveLength(1);
    expect(formSubmitted[0]['name']).toBe('Bob');
  });

  it('onCancel 重置为初始数据并输出 formCancelled', () => {
    const { component, formCancelled } = render();

    component.onFieldChange(FIELDS[0], 'Changed');
    expect(component.formData()['name']).toBe('Changed');

    component.onCancel();

    expect(component.formData()['name']).toBe('Alice');
    expect(formCancelled).toHaveLength(1);
  });

  it('showActions=false 不渲染保存/取消按钮，showActions 默认渲染', () => {
    expect(render().fixture.nativeElement.textContent).toContain('保存');
    expect(render({ showActions: false }).fixture.nativeElement.textContent).not.toContain('保存');
  });

  it('create 模式与 edit 一致渲染可编辑控件', () => {
    const { fixture } = render({ mode: 'create' });

    expect(fieldset(fixture, '名称').querySelector('input[type=text]')).toBeTruthy();
  });

  it('解析抛错时输出 validationErrors 且不更新表单数据', () => {
    const { component, fieldChanged, validationErrors } = render();
    const evilValue = {
      toString: () => {
        throw new Error('无法转换的值');
      }
    };

    component.onFieldChange(
      FIELDS.find(f => f.field === 'tags')!,
      evilValue
    );

    expect(fieldChanged).toEqual([]);
    expect(validationErrors).toHaveLength(1);
    expect(validationErrors[0].valid).toBe(false);
    // parseEntityFieldValueStrict 契约：displayName 前缀 + 结构化失败原因
    expect(validationErrors[0].errors[0]).toMatchObject({ field: 'tags', message: '标签 无法转换的值' });
    expect(component.formData()['tags']).toEqual(['a', 'b']);
  });

  it('解析失败的输入留在控件里，提交被挡住', () => {
    const { component, formSubmitted, validationErrors } = render();

    component.onFieldChange(
      FIELDS.find(f => f.field === 'count')!,
      '不是整数'
    );
    component.onSubmit();

    expect(validationErrors).toHaveLength(2);
    expect(formSubmitted).toEqual([]);
  });
});

// ── bigint / binary / format 语义控件 ──────────────────────────────────────

const FORMAT_FIELDS: FormFieldConfig[] = [
  { field: 'big', displayName: '大整数', type: 'bigint' },
  { field: 'blob', displayName: '字节序列', type: 'binary' },
  { field: 'accent', displayName: '颜色', type: 'string', format: { kind: 'color', colorSpace: 'hex' } },
  { field: 'homepage', displayName: '主页', type: 'string', format: { kind: 'url', schemes: ['HTTPS'] } },
  { field: 'email', displayName: '邮箱', type: 'string', format: { kind: 'email' } },
  { field: 'body', displayName: '正文', type: 'string', format: { kind: 'multilineText' } },
  { field: 'rating', displayName: '评分', type: 'number', format: { kind: 'rating', min: 1, max: 5, step: 0.5 } },
  { field: 'price', displayName: '价格', type: 'number', format: { kind: 'currency', currency: 'CNY' } },
  { field: 'dur', displayName: '时长', type: 'integer', format: { kind: 'duration', unit: 's' } },
  { field: 'birthday', displayName: '生日', type: 'date', format: { kind: 'dateTime', display: 'date' } },
  {
    field: 'labels',
    displayName: '多选',
    type: 'stringArray',
    enumValues: ['a', 'b'],
    options: { a: { label: '甲', color: '#112233' }, b: { label: '乙' } },
    format: { kind: 'multiSelect' }
  },
  {
    field: 'status2',
    displayName: '状态二',
    type: 'enum',
    enumValues: ['x', 'y'],
    options: { x: { label: '叉' }, y: { label: '勾', disabled: true } }
  }
];

const FORMAT_DATA: EntityFormData = {
  big: 42n,
  blob: new Uint8Array([0xde, 0xad]),
  accent: '#22c55e',
  homepage: 'https://example.com',
  email: 'a@example.com',
  body: 'line1\nline2',
  rating: 3.5,
  price: 9.9,
  dur: 120,
  birthday: '2026-01-02T00:00:00.000Z',
  labels: ['a'],
  status2: 'x'
};

describe('EntityFormComponent format 语义控件（真实组件）', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });

  function render(
    inputs: Partial<{ fields: FormFieldConfig[]; data: EntityFormData; mode: 'view' | 'edit' | 'create' }> = {}
  ) {
    const fixture = TestBed.createComponent(EntityFormComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('fields', inputs.fields ?? FORMAT_FIELDS);
    fixture.componentRef.setInput('data', inputs.data ?? FORMAT_DATA);
    fixture.componentRef.setInput('mode', inputs.mode ?? 'edit');

    const fieldChanged: FormFieldChangeEvent[] = [];
    const validationErrors: FormValidationResult[] = [];
    component.fieldChanged.subscribe(e => fieldChanged.push(e));
    component.validationErrors.subscribe(e => validationErrors.push(e));
    fixture.detectChanges();

    return { fixture, component, fieldChanged, validationErrors };
  }

  function fieldset(fixture: { nativeElement: HTMLElement }, displayName: string): HTMLElement {
    const legends = [...fixture.nativeElement.querySelectorAll('legend')] as HTMLElement[];
    const legend = legends.find(l => l.textContent?.replace(/\s+/g, ' ').trim().replace(/ \*$/, '') === displayName);
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement as HTMLElement;
  }

  it('bigint 渲染数字输入模式文本框', () => {
    const { fixture } = render();
    const input = fieldset(fixture, '大整数').querySelector('input') as HTMLInputElement;
    expect(input.type).toBe('text');
    expect(input.inputMode).toBe('numeric');
    expect(input.value).toBe('42');
  });

  it('binary 渲染 hex 文本域并回显字节', () => {
    const { fixture } = render();
    const textarea = fieldset(fixture, '字节序列').querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('dead');
  });

  it('color 渲染 ColorPicker：色块按钮与颜色文本框，不再用原生取色器', () => {
    const { fixture } = render();
    const fs = fieldset(fixture, '颜色');
    expect(fs.querySelector('[data-slot=color-picker]')).toBeTruthy();
    expect(fs.querySelector<HTMLInputElement>('[data-slot=color-picker-input]')?.value).toBe('#22c55e');
    expect(fs.querySelector('[data-slot=popover-trigger]')?.getAttribute('aria-label')).toBe('打开取色器');
    expect(fs.querySelector('input[type=color], input[type=number]')).toBeNull();
  });

  it('url / email 渲染对应原生输入类型', () => {
    const { fixture } = render();
    expect(fieldset(fixture, '主页').querySelector('input[type=url]')).toBeTruthy();
    expect(fieldset(fixture, '邮箱').querySelector('input[type=email]')).toBeTruthy();
  });

  it('multilineText 渲染多行文本域', () => {
    const { fixture } = render();
    expect(fieldset(fixture, '正文').querySelector('textarea')).toBeTruthy();
  });

  it('rating 数字输入遵守 min / max / step', async () => {
    const { fixture, fieldChanged } = render();
    await fixture.whenStable();
    const input = fieldset(fixture, '评分').querySelector<HTMLInputElement>('[data-slot=number-input-control]')!;
    expect(input.value).toBe('3.5');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    await fixture.whenStable();
    expect(fieldChanged.at(-1)).toMatchObject({ field: 'rating', value: 4 });
    input.value = '9';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await fixture.whenStable();
    expect(fieldChanged.at(-1)).toMatchObject({ field: 'rating', value: 5 });
  });

  it('颜色回显补全 # 前缀；输入任意 CSS 颜色提交为 #rrggbb', async () => {
    const { fixture, fieldChanged } = render({ data: { ...FORMAT_DATA, accent: '22c55e' } });
    await fixture.whenStable();
    const input = fieldset(fixture, '颜色').querySelector<HTMLInputElement>('[data-slot=color-picker-input]')!;
    expect(input.value).toBe('#22c55e');
    input.value = 'red';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await fixture.whenStable();
    expect(fieldChanged.at(-1)).toMatchObject({ field: 'accent', value: '#ff0000' });
  });

  it('currency 与 duration 数字输入带单位标注', () => {
    const { fixture } = render();
    expect(fieldset(fixture, '价格').textContent).toContain('CNY');
    expect(fieldset(fixture, '时长').textContent).toContain('s');
  });

  it('dateTime display=date 渲染日期选择器，不再用原生日期框', () => {
    const { fixture } = render();
    expect(
      fieldset(fixture, '生日').querySelector('[data-rx-date-display=date] [data-slot=date-picker-input]')
    ).toBeTruthy();
    expect(fieldset(fixture, '生日').querySelector('[data-slot=time-input]')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('input[type=date], input[type=time], input[type=datetime-local]')
    ).toBeNull();
  });

  it('dateTime display=date 输入日期后 fieldChanged 为所选日历日的 UTC 零点', async () => {
    const { fixture, fieldChanged } = render();
    const input = fieldset(fixture, '生日').querySelector<HTMLInputElement>('[data-slot=date-picker-input]')!;
    input.value = '2026-12-10';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await fixture.whenStable();
    expect(fieldChanged.at(-1)?.field).toBe('birthday');
    expect(fieldChanged.at(-1)?.value).toBe('2026-12-10T00:00:00.000Z');
  });

  it('stringArray + enum 渲染复选组并回显选中项', () => {
    const { fixture } = render();
    const checkboxes = [...fieldset(fixture, '多选').querySelectorAll('[role=checkbox]')] as HTMLButtonElement[];
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0].getAttribute('aria-checked')).toBe('true');
    expect(checkboxes[1].getAttribute('aria-checked')).toBe('false');
    expect(fieldset(fixture, '多选').textContent).toContain('甲');
    expect(fieldset(fixture, '多选').textContent).toContain('乙');
  });

  it('复选组切换按数组输出 fieldChanged', () => {
    const { fixture, fieldChanged } = render();
    const second = fieldset(fixture, '多选').querySelectorAll('[role=checkbox]')[1] as HTMLButtonElement;
    second.click();

    expect(fieldChanged).toHaveLength(1);
    expect(fieldChanged[0].field).toBe('labels');
    expect(fieldChanged[0].value).toEqual(['a', 'b']);
  });

  it('enum options 渲染 label 且 disabled 选项不可选', () => {
    const { fixture } = render();
    const options = selectOptions(fixture, fieldset(fixture, '状态二'));
    expect(options.map(o => o.textContent?.trim())).toEqual(['叉', '勾']);
    expect(options[1].getAttribute('aria-disabled')).toBe('true');
  });

  it('dateTime display=time / datetime 渲染时间输入与日期时间并排', () => {
    const base = FORMAT_FIELDS.find(f => f.field === 'birthday')!;
    const time: FormFieldConfig = { ...base, format: { kind: 'dateTime', display: 'time' } };
    const timeForm = render({ fields: [time] });
    expect(
      fieldset(timeForm.fixture, '生日').querySelector('[data-rx-date-display=time] [data-slot=time-input]')
    ).toBeTruthy();
    expect(fieldset(timeForm.fixture, '生日').querySelector('[data-slot=date-picker-input]')).toBeNull();

    const datetime: FormFieldConfig = { ...base, format: { kind: 'dateTime', display: 'datetime' } };
    const datetimeForm = render({ fields: [datetime], data: { birthday: '2026-01-02T00:00:00.000Z' } });
    expect(
      fieldset(datetimeForm.fixture, '生日').querySelector(
        '[data-rx-date-display=datetime] [data-slot=date-picker-input]'
      )
    ).toBeTruthy();
    expect(fieldset(datetimeForm.fixture, '生日').querySelector('[data-slot=time-input]')).toBeTruthy();
  });

  it('percentage 渲染 % 单位标注，phone 字符串渲染 tel 输入', () => {
    const fields: FormFieldConfig[] = [
      { field: 'pct', displayName: '百分比', type: 'number', format: { kind: 'percentage', scale: '0..1' } },
      { field: 'tel', displayName: '电话', type: 'string', format: { kind: 'phone' } }
    ];
    const { fixture } = render({ fields, data: { pct: 0.5, tel: '10086' } });

    expect(fieldset(fixture, '百分比').textContent).toContain('%');
    expect(fieldset(fixture, '电话').querySelector('input[type=tel]')).toBeTruthy();
  });

  it('colorValue 补全 # 前缀，非法值退回黑色', () => {
    const { component } = render();
    const accent = FORMAT_FIELDS.find(f => f.field === 'accent')!;

    expect(component.colorValue(accent)).toBe('#22c55e');

    component.onFieldChange(accent, '22c55e');
    expect(component.colorValue(accent)).toBe('#22c55e');

    component.onFieldChange(accent, 'red');
    expect(component.colorValue(accent)).toBe('#000000');
  });

  it('binaryToHex 只回显 Uint8Array，其它形态退回空串', () => {
    const { component } = render();
    expect(component.binaryToHex(new Uint8Array([0x0a, 0x0b]))).toBe('0a0b');
    expect(component.binaryToHex('dead')).toBe('');
  });

  it('multiSelected 兼容逗号字符串存储形态，非数组非字符串返回 false', () => {
    const { component } = render({ data: { ...FORMAT_DATA, labels: 'a,b' } });
    const labels = FORMAT_FIELDS.find(f => f.field === 'labels')!;

    expect(component.multiSelected(labels, 'a')).toBe(true);
    expect(component.multiSelected(labels, 'c')).toBe(false);

    const dur = FORMAT_FIELDS.find(f => f.field === 'dur')!;
    expect(component.multiSelected(dur, 'a')).toBe(false);
  });

  it('onMultiSelectChange 兼容逗号字符串形态的勾选与取消', () => {
    const labels = FORMAT_FIELDS.find(f => f.field === 'labels')!;

    const checked = render({ data: { ...FORMAT_DATA, labels: 'a' } });
    checked.component.onMultiSelectChange(labels, 'b', true);
    expect(checked.component.formData()['labels']).toEqual(['a', 'b']);

    const unchecked = render({ data: { ...FORMAT_DATA, labels: 'a,b' } });
    unchecked.component.onMultiSelectChange(labels, 'a', false);
    expect(unchecked.component.formData()['labels']).toEqual(['b']);
  });

  it('view 模式：枚举值未命中 options 回退原值，stringArray 兼容逗号字符串与未命名选项', () => {
    const { fixture } = render({ mode: 'view', data: { ...FORMAT_DATA, labels: 'a,c', status2: 'z' } });
    const ghost = (name: string): string =>
      fieldset(fixture, name).querySelector('.input-ghost')?.textContent?.trim() ?? '';

    expect(ghost('多选')).toBe('甲, c');
    expect(ghost('状态二')).toBe('z');
  });

  it('view 模式按 format 展示（currency / binary / rating）', () => {
    const { fixture } = render({ mode: 'view' });
    expect(fieldset(fixture, '价格').textContent).toContain('9.9 CNY');
    expect(fieldset(fixture, '字节序列').textContent).toContain('dead');
    expect(fieldset(fixture, '评分').textContent).toContain('3.5 ★');
  });
});

describe('EntityFormComponent 复用表单控制器（US-403 AC#2、#5、#6）', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });

  const RELATION_FIELDS: FormFieldConfig[] = [
    { field: 'name', displayName: '名称', type: 'string', required: true },
    { field: 'owner', displayName: '负责人', type: 'manyToOne', relatedEntityName: 'User' }
  ];

  function fieldOf(root: HTMLElement, displayName: string): HTMLElement {
    const legend = [...root.querySelectorAll('legend')].find(
      l => l.textContent?.replace(/\s+/g, ' ').trim().replace(/ \*$/, '') === displayName
    );
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement as HTMLElement;
  }

  function typeInto(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  it('宿主更新 data 后丢弃本地草稿：提交输出新数据，取消回到新输入', () => {
    const fixture = TestBed.createComponent(EntityFormComponent);
    const submitted: EntityFormData[] = [];
    const cancelled: unknown[] = [];
    fixture.componentInstance.formSubmitted.subscribe(data => submitted.push(data));
    fixture.componentInstance.formCancelled.subscribe(() => cancelled.push(null));
    fixture.componentRef.setInput('fields', RELATION_FIELDS);
    fixture.componentRef.setInput('data', { name: 'A', owner: null });
    fixture.componentRef.setInput('mode', 'edit');
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const nameInput = (): HTMLInputElement => fieldOf(root, '名称').querySelector('input')!;

    typeInto(nameInput(), '本地草稿');
    fixture.componentRef.setInput('data', { name: '宿主', owner: null });
    fixture.detectChanges();
    expect(nameInput().value).toBe('宿主');
    root.querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(submitted).toEqual([{ name: '宿主', owner: null }]);

    typeInto(nameInput(), '再改');
    fixture.detectChanges();
    [...root.querySelectorAll('button')].find(button => button.textContent?.trim() === '取消')!.click();
    fixture.detectChanges();
    expect(nameInput().value).toBe('宿主');
    expect(cancelled).toHaveLength(1);
  });

  it('provider 读取的信号变化后，只读展示值与下拉候选都刷新，草稿保留', () => {
    const users = signal<RelatedEntityItem[]>([]);
    const fixture = TestBed.createComponent(EntityFormComponent);
    fixture.componentRef.setInput('fields', RELATION_FIELDS);
    fixture.componentRef.setInput('data', { name: 'A', owner: 'u-1' });
    fixture.componentRef.setInput('mode', 'view');
    fixture.componentRef.setInput('relatedEntityProvider', () => users());
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const ghost = (name: string) => fieldOf(root, name).querySelector('.input-ghost')?.textContent?.trim();
    expect(ghost('负责人')).toBe('u-1');

    users.set([{ id: 'u-1', displayName: '张三' }]);
    fixture.detectChanges();
    expect(ghost('负责人')).toBe('张三');

    fixture.componentRef.setInput('mode', 'edit');
    fixture.detectChanges();
    typeInto(fieldOf(root, '名称').querySelector('input')!, '草稿');
    users.set([...users(), { id: 'u-2', displayName: '李四' }]);
    fixture.detectChanges();
    const options = selectOptions(fixture, fieldOf(root, '负责人')).map(option => option.textContent?.trim());
    expect(options).toEqual(['(空)', '张三', '李四']);
    expect(fieldOf(root, '名称').querySelector('input')!.value).toBe('草稿');
  });
});

describe('EntityFormComponent 接宿主的表单控制器（US-403 AC#14）', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });

  const HOSTED_FIELDS: FormFieldConfig[] = [
    { field: 'name', displayName: '名称', type: 'string', required: true },
    { field: 'note', displayName: '备注', type: 'string' }
  ];

  function inputOf(root: HTMLElement, displayName: string): HTMLInputElement {
    const legend = [...root.querySelectorAll('legend')].find(l =>
      l.textContent?.replace(/\s+/g, ' ').trim().startsWith(displayName)
    );
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement!.querySelector('input') as HTMLInputElement;
  }

  function typeInto(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  function renderHosted(controller: EntityFormController) {
    const fixture = TestBed.createComponent(EntityFormComponent);
    const events = {
      changed: [] as FormFieldChangeEvent[],
      submitted: [] as EntityFormData[],
      invalid: [] as FormValidationResult[],
      cancelled: [] as unknown[]
    };
    fixture.componentInstance.fieldChanged.subscribe(event => events.changed.push(event));
    fixture.componentInstance.formSubmitted.subscribe(data => events.submitted.push(data));
    fixture.componentInstance.validationErrors.subscribe(result => events.invalid.push(result));
    fixture.componentInstance.formCancelled.subscribe(() => events.cancelled.push(null));
    fixture.componentRef.setInput('controller', controller);
    fixture.componentRef.setInput('fields', HOSTED_FIELDS);
    fixture.componentRef.setInput('data', {});
    fixture.componentRef.setInput('mode', 'edit');
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement, events };
  }

  it('输入写进宿主的控制器，宿主改数据即回显；data 不再同步、表单不另建草稿', () => {
    const controller = createEntityFormController({ fields: HOSTED_FIELDS, data: { name: 'Alice', note: '' } });
    const { fixture, root, events } = renderHosted(controller);
    expect(inputOf(root, '名称').value).toBe('Alice');

    typeInto(inputOf(root, '名称'), 'Bob');
    expect(controller.snapshot.data['name']).toBe('Bob');
    expect(events.changed).toEqual([expect.objectContaining({ field: 'name', value: 'Bob', previousValue: 'Alice' })]);

    fixture.componentRef.setInput('data', { name: 'Ignored' });
    fixture.detectChanges();
    expect(controller.snapshot.data['name']).toBe('Bob');

    controller.setData({ name: 'Carol', note: 'n' });
    fixture.detectChanges();
    expect(inputOf(root, '名称').value).toBe('Carol');
  });

  it('提交、取消与校验都走宿主的控制器；字段与模式照常同步进去', () => {
    const controller = createEntityFormController({ fields: [], data: { name: '', note: '' } });
    const { fixture, root, events } = renderHosted(controller);
    expect(controller.snapshot.fields.map(field => field.field)).toEqual(['name', 'note']);
    expect(controller.snapshot.mode).toBe('edit');

    root.querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(events.invalid).toHaveLength(1);
    expect(events.submitted).toEqual([]);

    typeInto(inputOf(root, '名称'), 'Dan');
    root.querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(events.submitted).toEqual([{ name: 'Dan', note: '' }]);

    typeInto(inputOf(root, '备注'), 'tmp');
    fixture.detectChanges();
    [...root.querySelectorAll('button')].find(button => button.textContent?.trim() === '取消')!.click();
    expect(events.cancelled).toHaveLength(1);
    expect(controller.snapshot.data).toEqual({ name: '', note: '' });
  });
});

// ── 字段错误（US-105） ─────────────────────────────────────────────────────

describe('EntityFormComponent 字段错误（US-105）', () => {
  const ERROR_FIELDS: FormFieldConfig[] = [
    { field: 'name', displayName: '名称', type: 'string', required: true },
    { field: 'code', displayName: '编码', type: 'string', required: true },
    { field: 'tags', displayName: '标签', type: 'stringArray' },
    { field: 'meta', displayName: '元数据', type: 'json' },
    { field: 'count', displayName: '数量', type: 'integer' }
  ];

  // ── 端内装配：以下几个函数之后的用例三端逐字相同 ─────────────────────────────

  let runtime: I18n | undefined;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: I18N, useFactory: () => runtime }]
    });
  });

  const mountForm = (data: EntityFormData, options: { fieldErrors?: FormFieldValidationError[]; i18n?: I18n } = {}) => {
    runtime = options.i18n;
    const validationErrors: FormValidationResult[] = [];
    const formSubmitted: EntityFormData[] = [];
    const fieldChanged: FormFieldChangeEvent[] = [];
    const fixture = TestBed.createComponent(EntityFormComponent);
    fixture.componentInstance.fieldChanged.subscribe(event => fieldChanged.push(event));
    fixture.componentInstance.formSubmitted.subscribe(value => formSubmitted.push(value));
    fixture.componentInstance.validationErrors.subscribe(result => validationErrors.push(result));
    const inputs = { fields: ERROR_FIELDS, data, mode: 'create', fieldErrors: options.fieldErrors };
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return {
      host: fixture.nativeElement as HTMLElement,
      validationErrors,
      formSubmitted,
      fieldChanged,
      setFieldErrors: async (fieldErrors: FormFieldValidationError[]) => {
        fixture.componentRef.setInput('fieldErrors', fieldErrors);
        await settle();
      }
    };
  };

  const settle = async (): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve, 0));
    await TestBed.inject(ApplicationRef).whenStable();
  };
  const switchToEnglish = (i18n: I18n): Promise<void> => i18n.setLocale('en');

  const type = async (target: HTMLInputElement, value: string): Promise<void> => {
    target.value = value;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };

  const submit = async (host: HTMLElement): Promise<void> => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
  };

  // ── 用例 ─────────────────────────────────────────────────────────────────

  const control = (host: HTMLElement, field: string): HTMLInputElement =>
    host.querySelector<HTMLInputElement>(`[data-field="${field}"] :is(input, textarea)`)!;
  const hints = (host: HTMLElement, field: string): string[] => [
    ...[...host.querySelectorAll<HTMLElement>(`[data-field="${field}"] [role="alert"] > *`)].map(
      item => item.textContent?.trim() ?? ''
    )
  ];

  it('AC#15 不传 fieldErrors 也显示自己的校验错误，提交失败聚焦第一个出错字段', async () => {
    const { host, formSubmitted, validationErrors } = mountForm({ name: '', code: '' });
    expect(hints(host, 'name')).toEqual([]);
    await submit(host);

    expect(hints(host, 'name')).toEqual(['名称 是必填项']);
    expect(hints(host, 'code')).toEqual(['编码 是必填项']);
    expect(control(host, 'name').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(control(host, 'name'));
    expect(formSubmitted).toEqual([]);
    expect(validationErrors).toHaveLength(1);

    await type(control(host, 'name'), '甲');
    expect(hints(host, 'name')).toEqual([]);
    expect(hints(host, 'code')).toEqual(['编码 是必填项']);
  });

  it('AC#15 宿主传入的与自己校验出的合并：同一字段多条全显示，文案相同只留一条', async () => {
    const { host } = mountForm(
      { name: '', code: '01' },
      {
        fieldErrors: [
          { field: 'name', message: '名称 是必填项' },
          { field: 'name', message: '名称不能用旧编号' },
          { field: 'code', message: '编码已停用' }
        ]
      }
    );
    expect(hints(host, 'name')).toEqual(['名称 是必填项', '名称不能用旧编号']);
    await submit(host);
    expect(hints(host, 'name')).toEqual(['名称 是必填项', '名称不能用旧编号']);
    expect(hints(host, 'code')).toEqual(['编码已停用']);
  });

  it('AC#14 宿主把旧校验结果传回来，切换语言后不出现两条', async () => {
    const i18n = new I18n({
      locale: 'zh-Hans',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const { host, validationErrors, setFieldErrors } = mountForm({ name: '', code: '01' }, { i18n });
    await submit(host);
    await setFieldErrors(validationErrors[0]!.errors);
    expect(hints(host, 'name')).toEqual(['名称 是必填项']);
    await switchToEnglish(i18n);
    await settle();
    expect(hints(host, 'name')).toEqual(['名称 is required']);
    i18n.destroy();
  });

  it('文本控件逐键解析，回显用户打的原文', async () => {
    const { host, fieldChanged } = mountForm({ name: '甲', code: '01', tags: ['a'] });
    await type(control(host, 'tags'), 'a,');
    expect(control(host, 'tags').value, '逗号被吞掉就输不进第二项').toBe('a,');
    await type(control(host, 'tags'), 'a, b');
    expect(control(host, 'tags').value).toBe('a, b');
    expect(fieldChanged.at(-1)).toMatchObject({ field: 'tags', value: ['a', 'b'] });
  });

  it('没通过解析的输入留在控件里并挡住提交，改对后照常提交', async () => {
    const { host, formSubmitted } = mountForm({ name: '甲', code: '01', meta: { theme: 'dark' } });
    await type(control(host, 'meta'), '{"bad');
    expect(control(host, 'meta').value).toBe('{"bad');
    expect(hints(host, 'meta'), '还在输入时不提示').toEqual([]);
    await submit(host);
    expect(hints(host, 'meta')).toEqual(['元数据 JSON 格式不正确']);
    expect(formSubmitted).toEqual([]);
    expect(document.activeElement).toBe(control(host, 'meta'));

    await type(control(host, 'meta'), '{"ok":1}');
    expect(hints(host, 'meta')).toEqual([]);
    await submit(host);
    expect(formSubmitted).toEqual([{ name: '甲', code: '01', meta: { ok: 1 } }]);
  });

  it('整数框输入小数后离开：吸附成整数，错误清掉，照常保存', async () => {
    const { host, formSubmitted } = mountForm({ name: '甲', code: '01', count: 5 });
    control(host, 'count').focus();
    await type(control(host, 'count'), '5.2');
    expect(control(host, 'count').value, '还在输入时不改写文字').toBe('5.2');
    control(host, 'code').focus();
    await settle();
    expect(control(host, 'count').value).toBe('5');
    expect(hints(host, 'count'), '框里已经是整数，还在报错').toEqual([]);
    await submit(host);
    expect(formSubmitted).toEqual([{ name: '甲', code: '01', count: 5 }]);
  });

  it('整数框输入小数后只删掉小数部分：错误清掉，照常保存', async () => {
    const { host, formSubmitted } = mountForm({ name: '甲', code: '01', count: 5 });
    control(host, 'count').focus();
    await type(control(host, 'count'), '5.2');
    await submit(host);
    expect(hints(host, 'count')).toHaveLength(1);
    expect(formSubmitted).toEqual([]);
    await type(control(host, 'count'), '5');
    expect(hints(host, 'count')).toEqual([]);
    await submit(host);
    expect(formSubmitted).toEqual([{ name: '甲', code: '01', count: 5 }]);
  });

  it('AC#2 失焦揭示该字段的错误，但不发 validationErrors', async () => {
    const { host, validationErrors } = mountForm({ name: '', code: '' });
    control(host, 'name').focus();
    await settle();
    control(host, 'code').focus();
    await settle();
    expect(hints(host, 'name')).toEqual(['名称 是必填项']);
    expect(hints(host, 'code')).toEqual([]);
    expect(validationErrors).toEqual([]);
  });
});
