/**
 * EntityForm —— **真实组件源码**（Angular `rx-entity-form-angular.real.spec.ts` 的 React 移植）。
 *
 * 覆盖 12 类字段渲染、view 模式只读展示、fieldChanged / formSubmitted /
 * formCancelled / validationErrors 四条回调链路；解析与校验全部走
 * `@aiao/rx-model` 的真实 `parseEntityFieldValueStrict` / `validateForm`。
 * 不复制任何组件逻辑到 spec 内。
 */
import { I18n } from '@aiao/rx-i18n';
import { I18nProvider } from '@aiao/rx-i18n-react';
import {
  modelEnMessages,
  modelMessages,
  type EntityFormData,
  type FormFieldChangeEvent,
  type FormFieldConfig,
  type FormFieldValidationError,
  type FormValidationResult
} from '@aiao/rx-model';
import { act, fireEvent, render } from '@testing-library/react';
import { Activity } from 'react';
import { describe, expect, it } from 'vitest';
import { EntityForm } from '../../entity-form/entity-form';
import { hideAndReveal } from '../testing/activity';

function selectOptions(field: HTMLElement): HTMLElement[] {
  fireEvent.click(field.querySelector('[role=combobox]')!);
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

describe('EntityForm（真实组件）', () => {
  function renderForm(
    props: Partial<{
      fields: FormFieldConfig[];
      data: EntityFormData;
      mode: 'view' | 'edit' | 'create';
      showActions: boolean;
      relatedEntityProvider: (entityName: string) => Array<{ id: string; displayName: string }>;
    }> = {}
  ) {
    const fieldChanged: FormFieldChangeEvent[] = [];
    const formSubmitted: EntityFormData[] = [];
    const formCancelled: unknown[] = [];
    const validationErrors: FormValidationResult[] = [];
    const utils = render(
      <EntityForm
        fields={props.fields ?? FIELDS}
        data={props.data ?? DATA}
        mode={props.mode ?? 'edit'}
        showActions={props.showActions}
        relatedEntityProvider={props.relatedEntityProvider}
        onFieldChanged={event => fieldChanged.push(event)}
        onFormSubmitted={data => formSubmitted.push(data)}
        onFormCancelled={() => formCancelled.push(null)}
        onValidationErrors={result => validationErrors.push(result)}
      />
    );
    return { ...utils, fieldChanged, formSubmitted, formCancelled, validationErrors };
  }

  /** 按显示名定位字段的 fieldset（必填字段的图例带「 *」后缀）。 */
  function fieldset(container: HTMLElement, displayName: string): HTMLElement {
    const legends = [...container.querySelectorAll('legend')] as HTMLElement[];
    const legend = legends.find(
      l => l.textContent?.trim() === displayName || l.textContent?.trim() === `${displayName} *`
    );
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement as HTMLElement;
  }

  it('隐藏字段不渲染，其余字段按序渲染', () => {
    const { container } = renderForm();
    const legends = [...container.querySelectorAll('legend')].map(l => l.textContent?.trim());

    expect(legends).toHaveLength(FIELDS.length - 1);
    expect(legends).not.toContain('隐藏字段');
    expect(legends[0]).toBe('名称 *');
  });

  it('12 类字段渲染对应控件', () => {
    const { container } = renderForm();

    expect(fieldset(container, '名称').querySelector('input[type=text]')).toBeTruthy();
    expect(fieldset(container, '启用').querySelector('[role=switch]')).toBeTruthy();
    expect(fieldset(container, '状态').querySelector('[role=combobox]')).toBeTruthy();
    expect(
      fieldset(container, '截止时间').querySelector('[data-rx-date-display=datetime] [data-slot=date-picker-input]')
    ).toBeTruthy();
    expect(fieldset(container, '截止时间').querySelector('[data-slot=time-input]')).toBeTruthy();
    expect(fieldset(container, '分数').querySelector('[data-slot=number-input]')).toBeTruthy();
    expect(fieldset(container, '数量').querySelector('[data-slot=number-input]')).toBeTruthy();
    expect(fieldset(container, '标签').querySelector('input[type=text]')).toBeTruthy();
    expect(fieldset(container, '权重').querySelector('input[type=text]')).toBeTruthy();
    expect(fieldset(container, '元数据').querySelector('textarea')).toBeTruthy();
    expect(fieldset(container, '属性').querySelector('textarea')).toBeTruthy();
    expect(fieldset(container, '负责人').querySelector('[role=combobox]')).toBeTruthy();
    expect(fieldset(container, '头像').querySelector('[role=combobox]')).toBeTruthy();
    expect(fieldset(container, '备注').querySelector('input[type=text]')).toBeTruthy();
  });

  it('enum 渲染全部枚举值，nullable 时带 (空) 选项', () => {
    const { container } = renderForm();
    const options = selectOptions(fieldset(container, '状态')).map(o => o.textContent?.trim());

    expect(options).toEqual(['(空)', 'new', 'doing', 'done']);
  });

  it('关系字段经 relatedEntityProvider 渲染选项', () => {
    const { container, rerender } = renderForm();
    rerender(
      <EntityForm
        fields={FIELDS}
        data={DATA}
        mode='edit'
        relatedEntityProvider={(entityName: string) =>
          entityName === 'User' ?
            [
              { id: 'u-1', displayName: '张三' },
              { id: 'u-2', displayName: '李四' }
            ]
          : [{ id: 'a-1', displayName: 'logo.png' }]
        }
      />
    );

    const ownerOptions = selectOptions(fieldset(container, '负责人')).map(o => o.textContent?.trim());
    expect(ownerOptions).toEqual(['(空)', '张三', '李四']);

    const avatarOptions = selectOptions(fieldset(container, '头像')).map(o => o.textContent?.trim());
    expect(avatarOptions).toEqual(['(空)', 'logo.png']);
  });

  it('view 模式全部只读：渲染展示值而非输入控件', () => {
    const { container } = renderForm({ mode: 'view' });

    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelector('[role=combobox]')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.querySelectorAll('.input-ghost').length).toBe(FIELDS.length - 1);
  });

  it('view 模式按 formatEntityFieldValue 格式化展示：数组/布尔/JSON/关系显示名', () => {
    const { container } = renderForm({ mode: 'view' });
    const ghost = (name: string): string =>
      fieldset(container, name).querySelector('.input-ghost')?.textContent?.trim() ?? '';

    expect(ghost('标签')).toBe('a, b');
    expect(ghost('启用')).toBe('true');
    expect(ghost('元数据')).toBe('{"theme":"dark"}');
    expect(ghost('头像')).toBe('');
  });

  it('view 模式关系显示名经 provider 命中回显，未命中回退格式化值', () => {
    const { container } = renderForm({
      mode: 'view',
      relatedEntityProvider: (entityName: string) => (entityName === 'User' ? [{ id: 'u-1', displayName: '张三' }] : [])
    });
    const ghost = (name: string): string =>
      fieldset(container, name).querySelector('.input-ghost')?.textContent?.trim() ?? '';

    expect(ghost('负责人')).toBe('张三');
    // 未命中的关系值回退到格式化后的原始值（avatar 为 null → 空串）
    expect(ghost('头像')).toBe('');
  });

  it('edit 模式下 readonly 字段也只读展示', () => {
    const fields = [{ field: 'locked', displayName: '锁定', type: 'string', readonly: true }] as FormFieldConfig[];
    const { container } = renderForm({ fields, data: { locked: 'no-touch' } });

    expect(fieldset(container, '锁定').querySelector('.input-ghost')).toBeTruthy();
    expect(fieldset(container, '锁定').textContent).toContain('no-touch');
  });

  it('checkbox 变更走 fieldChanged，携带解析值与旧值', () => {
    const { container, fieldChanged } = renderForm();
    const toggle = fieldset(container, '启用').querySelector('[role=switch]') as HTMLElement;

    // ui-sdk Switch 由 button 承载点击（隐藏的 form checkbox 只参与表单）
    fireEvent.click(toggle);

    expect(fieldChanged).toEqual([{ field: 'active', type: 'boolean', value: false, previousValue: true }]);
  });

  it('number 输入解析为数字，stringArray 按逗号拆分', () => {
    const { container, fieldChanged } = renderForm();

    // React 对受控输入做值追踪：DOM 值未变化时不派发 onChange（Angular 原生监听则会），
    // 因此这里改用与初值不同的新值驱动
    fireEvent.change(fieldset(container, '分数').querySelector('input')!, { target: { value: '9.5' } });
    fireEvent.change(fieldset(container, '标签').querySelector('input')!, { target: { value: 'x, y , z' } });

    expect(fieldChanged.at(-2)).toMatchObject({ field: 'score', type: 'number', value: 9.5 });
    expect(fieldChanged.at(-1)).toMatchObject({ field: 'tags', type: 'stringArray', value: ['x', 'y', 'z'] });
  });

  it('枚举变更写入解析后的字符串', () => {
    const { container } = renderForm();
    const options = selectOptions(fieldset(container, '状态'));
    const done = options.find(option => option.textContent?.trim() === 'done')!;
    fireEvent.click(done);
    expect(fieldset(container, '状态').querySelector('[role=combobox]')?.textContent).toBe('done');
  });

  it('必填缺失时 onSubmit 阻止提交并输出 validationErrors', () => {
    const { container, formSubmitted, validationErrors } = renderForm({ data: { ...DATA, name: '' } });

    fireEvent.submit(container.querySelector('form')!);

    expect(formSubmitted).toEqual([]);
    expect(validationErrors).toHaveLength(1);
    expect(validationErrors[0].valid).toBe(false);
    expect(validationErrors[0].errors[0]).toMatchObject({ field: 'name' });
  });

  it('校验通过时 onSubmit 输出当前表单数据', () => {
    const { container, formSubmitted } = renderForm();

    fireEvent.change(fieldset(container, '名称').querySelector('input')!, { target: { value: 'Bob' } });
    fireEvent.submit(container.querySelector('form')!);

    expect(formSubmitted).toHaveLength(1);
    expect(formSubmitted[0]['name']).toBe('Bob');
  });

  it('onCancel 重置为最近一次输入数据并输出 formCancelled', () => {
    const { container, formCancelled, getByRole } = renderForm();

    fireEvent.change(fieldset(container, '名称').querySelector('input')!, { target: { value: 'Changed' } });
    expect(fieldset(container, '名称').querySelector('input')!.value).toBe('Changed');

    fireEvent.click(getByRole('button', { name: '取消' }));

    expect(fieldset(container, '名称').querySelector('input')!.value).toBe('Alice');
    expect(formCancelled).toHaveLength(1);
  });

  it('showActions=false 不渲染保存/取消按钮，showActions 默认渲染', () => {
    expect(renderForm().container.textContent).toContain('保存');
    expect(renderForm({ showActions: false }).container.textContent).not.toContain('保存');
  });

  it('create 模式与 edit 一致渲染可编辑控件', () => {
    const { container } = renderForm({ mode: 'create' });

    expect(fieldset(container, '名称').querySelector('input[type=text]')).toBeTruthy();
  });

  it('解析失败时输出 validationErrors 且不更新表单数据', () => {
    // Angular 侧经 onFieldChange 直接注入「toString 抛错」的值覆盖 catch 分支；
    // React 走 DOM 事件，输入值只能是字符串 —— 用非法 JSON 覆盖同一条
    // 「解析失败 → validationErrors + 表单数据不变」链路（parseEntityFieldValueStrict 契约）
    const { container, fieldChanged, validationErrors } = renderForm();

    fireEvent.change(fieldset(container, '元数据').querySelector('textarea')!, { target: { value: '{"bad' } });

    expect(fieldChanged).toEqual([]);
    expect(validationErrors).toHaveLength(1);
    expect(validationErrors[0].valid).toBe(false);
    // parseEntityFieldValueStrict 契约：displayName 前缀 + 结构化失败原因
    expect(validationErrors[0].errors[0]).toMatchObject({ field: 'meta', message: '元数据 JSON 格式不正确' });
    expect(fieldset(container, '元数据').querySelector('textarea')!.value).toBe('{"bad');
  });

  it('解析失败的输入留在控件里，提交被挡住', () => {
    const { container, formSubmitted, validationErrors } = renderForm();

    fireEvent.change(fieldset(container, '元数据').querySelector('textarea')!, { target: { value: '{"bad' } });
    fireEvent.submit(container.querySelector('form')!);

    expect(validationErrors).toHaveLength(2);
    expect(formSubmitted).toEqual([]);
  });

  it('Activity 隐藏跨过微任务再显示后保留草稿并可继续编辑', async () => {
    const nameInput = (container: HTMLElement): HTMLInputElement => fieldset(container, '名称').querySelector('input')!;
    const view = await hideAndReveal(
      mode => (
        <Activity mode={mode}>
          <EntityForm fields={FIELDS} data={DATA} mode='edit' />
        </Activity>
      ),
      ({ container }) => fireEvent.change(nameInput(container), { target: { value: 'Bob' } })
    );

    expect(nameInput(view.container).value).toBe('Bob');
    fireEvent.change(nameInput(view.container), { target: { value: 'Carol' } });
    expect(nameInput(view.container).value).toBe('Carol');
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

describe('EntityForm format 语义控件（真实组件）', () => {
  function renderForm(
    props: Partial<{ fields: FormFieldConfig[]; data: EntityFormData; mode: 'view' | 'edit' | 'create' }> = {}
  ) {
    const fieldChanged: FormFieldChangeEvent[] = [];
    const validationErrors: FormValidationResult[] = [];
    const utils = render(
      <EntityForm
        fields={props.fields ?? FORMAT_FIELDS}
        data={props.data ?? FORMAT_DATA}
        mode={props.mode ?? 'edit'}
        onFieldChanged={event => fieldChanged.push(event)}
        onValidationErrors={result => validationErrors.push(result)}
      />
    );
    return { ...utils, fieldChanged, validationErrors };
  }

  function fieldset(container: HTMLElement, displayName: string): HTMLElement {
    const legends = [...container.querySelectorAll('legend')] as HTMLElement[];
    const legend = legends.find(l => l.textContent?.trim() === displayName);
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement as HTMLElement;
  }

  it('bigint 渲染数字输入模式文本框', () => {
    const { container } = renderForm();
    const input = fieldset(container, '大整数').querySelector('input') as HTMLInputElement;
    expect(input.type).toBe('text');
    expect(input.inputMode).toBe('numeric');
    expect(input.value).toBe('42');
  });

  it('binary 渲染 hex 文本域并回显字节', () => {
    const { container } = renderForm();
    const textarea = fieldset(container, '字节序列').querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('dead');
  });

  it('color 渲染 ColorPicker：色块按钮与颜色文本框，不再用原生取色器', () => {
    const { container } = renderForm();
    const fs = fieldset(container, '颜色');
    expect(fs.querySelector('[data-slot=color-picker]')).toBeTruthy();
    expect(fs.querySelector<HTMLInputElement>('[data-slot=color-picker-input]')?.value).toBe('#22c55e');
    expect(fs.querySelector('[data-slot=popover-trigger]')?.getAttribute('aria-label')).toBe('打开取色器');
    expect(fs.querySelector('input[type=color], input[type=number]')).toBeNull();
  });

  it('url / email 渲染对应原生输入类型', () => {
    const { container } = renderForm();
    expect(fieldset(container, '主页').querySelector('input[type=url]')).toBeTruthy();
    expect(fieldset(container, '邮箱').querySelector('input[type=email]')).toBeTruthy();
  });

  it('multilineText 渲染多行文本域', () => {
    const { container } = renderForm();
    expect(fieldset(container, '正文').querySelector('textarea')).toBeTruthy();
  });

  it('rating 数字输入遵守 min / max / step', () => {
    const { container, fieldChanged } = renderForm();
    const input = fieldset(container, '评分').querySelector<HTMLInputElement>('[data-slot=number-input-control]')!;
    expect(input.value).toBe('3.5');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(fieldChanged.at(-1)).toMatchObject({ field: 'rating', value: 4 });
    fireEvent.change(input, { target: { value: '9' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(fieldChanged.at(-1)).toMatchObject({ field: 'rating', value: 5 });
  });

  it('currency 与 duration 数字输入带单位标注', () => {
    const { container } = renderForm();
    expect(fieldset(container, '价格').textContent).toContain('CNY');
    expect(fieldset(container, '时长').textContent).toContain('s');
  });

  it('dateTime display=date 渲染日期选择器，不再用原生日期框', () => {
    const { container } = renderForm();
    expect(
      fieldset(container, '生日').querySelector('[data-rx-date-display=date] [data-slot=date-picker-input]')
    ).toBeTruthy();
    expect(fieldset(container, '生日').querySelector('[data-slot=time-input]')).toBeNull();
    expect(container.querySelector('input[type=date], input[type=time], input[type=datetime-local]')).toBeNull();
  });

  it('dateTime display=date 输入日期后 fieldChanged 为所选日历日的 UTC 零点', () => {
    const { container, fieldChanged } = renderForm();
    const input = fieldset(container, '生日').querySelector<HTMLInputElement>('[data-slot=date-picker-input]')!;
    fireEvent.change(input, { target: { value: '2026-12-10' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(fieldChanged.at(-1)?.field).toBe('birthday');
    expect(fieldChanged.at(-1)?.value).toBe('2026-12-10T00:00:00.000Z');
  });

  it('stringArray + enum 渲染复选组并回显选中项', () => {
    const { container } = renderForm();
    const checkboxes = [...fieldset(container, '多选').querySelectorAll('[role=checkbox]')] as HTMLElement[];
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0].getAttribute('aria-checked')).toBe('true');
    expect(checkboxes[1].getAttribute('aria-checked')).toBe('false');
    expect(fieldset(container, '多选').textContent).toContain('甲');
    expect(fieldset(container, '多选').textContent).toContain('乙');
  });

  it('复选组切换按数组输出 fieldChanged', () => {
    const { container, fieldChanged } = renderForm();
    const input = fieldset(container, '多选').querySelectorAll('[role=checkbox]')[1] as HTMLElement;
    // ui-sdk Checkbox 由 button 承载点击
    fireEvent.click(input);

    expect(fieldChanged).toHaveLength(1);
    expect(fieldChanged[0].field).toBe('labels');
    expect(fieldChanged[0].value).toEqual(['a', 'b']);
  });

  it('enum options 渲染 label 且 disabled 选项不可选', () => {
    const { container } = renderForm();
    const options = selectOptions(fieldset(container, '状态二'));
    expect(options.map(o => o.textContent?.trim())).toEqual(['叉', '勾']);
    expect(options[1].getAttribute('aria-disabled')).toBe('true');
  });

  it('dateTime display=time / datetime 渲染时间输入与日期时间并排', () => {
    const base = FORMAT_FIELDS.find(f => f.field === 'birthday')!;
    const timeField: FormFieldConfig = { ...base, format: { kind: 'dateTime', display: 'time' } };
    const { container, rerender } = renderForm({ fields: [timeField] });
    expect(
      fieldset(container, '生日').querySelector('[data-rx-date-display=time] [data-slot=time-input]')
    ).toBeTruthy();
    expect(fieldset(container, '生日').querySelector('[data-slot=date-picker-input]')).toBeNull();

    const datetimeField: FormFieldConfig = { ...base, format: { kind: 'dateTime', display: 'datetime' } };
    rerender(<EntityForm fields={[datetimeField]} data={{ birthday: '2026-01-02T00:00:00.000Z' }} mode='edit' />);
    expect(
      fieldset(container, '生日').querySelector('[data-rx-date-display=datetime] [data-slot=date-picker-input]')
    ).toBeTruthy();
    expect(fieldset(container, '生日').querySelector('[data-slot=time-input]')).toBeTruthy();
  });

  it('percentage 渲染 % 单位标注，phone 字符串渲染 tel 输入', () => {
    const fields: FormFieldConfig[] = [
      { field: 'pct', displayName: '百分比', type: 'number', format: { kind: 'percentage', scale: '0..100' } },
      { field: 'tel', displayName: '电话', type: 'string', format: { kind: 'phone' } }
    ];
    const { container } = renderForm({ fields, data: { pct: 0.5, tel: '10086' } });

    expect(fieldset(container, '百分比').textContent).toContain('%');
    expect(fieldset(container, '电话').querySelector('input[type=tel]')).toBeTruthy();
  });

  it('颜色回显补全 # 前缀；输入任意 CSS 颜色提交为 #rrggbb', () => {
    const { container, fieldChanged } = renderForm({ data: { ...FORMAT_DATA, accent: '22c55e' } });
    const input = fieldset(container, '颜色').querySelector<HTMLInputElement>('[data-slot=color-picker-input]')!;
    expect(input.value).toBe('#22c55e');
    fireEvent.change(input, { target: { value: 'red' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(fieldChanged.at(-1)).toMatchObject({ field: 'accent', value: '#ff0000' });
  });

  it('multiSelected 兼容逗号字符串存储形态', () => {
    const { container } = renderForm({ data: { ...FORMAT_DATA, labels: 'a,b' } });
    const checkboxes = [...fieldset(container, '多选').querySelectorAll('[role=checkbox]')] as HTMLElement[];
    expect(checkboxes[0].getAttribute('aria-checked')).toBe('true');
    expect(checkboxes[1].getAttribute('aria-checked')).toBe('true');
  });

  it('onMultiSelectChange 兼容逗号字符串形态的勾选与取消', () => {
    const { container, fieldChanged } = renderForm({ data: { ...FORMAT_DATA, labels: 'a' } });
    const second = fieldset(container, '多选').querySelectorAll('[role=checkbox]')[1] as HTMLElement;
    fireEvent.click(second);

    expect(fieldChanged[0].value).toEqual(['a', 'b']);
  });

  it('view 模式：枚举值未命中 options 回退原值，stringArray 兼容逗号字符串与未命名选项', () => {
    const { container } = renderForm({ mode: 'view', data: { ...FORMAT_DATA, labels: 'a,c', status2: 'z' } });
    const ghost = (name: string): string =>
      fieldset(container, name).querySelector('.input-ghost')?.textContent?.trim() ?? '';

    expect(ghost('多选')).toBe('甲, c');
    expect(ghost('状态二')).toBe('z');
  });

  it('view 模式按 format 展示（currency / binary / rating）', () => {
    const { container } = renderForm({ mode: 'view' });
    expect(fieldset(container, '价格').textContent).toContain('9.9 CNY');
    expect(fieldset(container, '字节序列').textContent).toContain('dead');
    expect(fieldset(container, '评分').textContent).toContain('3.5 ★');
  });
});

describe('EntityForm 复用表单控制器（US-403 AC#2、#5、#6）', () => {
  const RELATION_FIELDS: FormFieldConfig[] = [
    { field: 'name', displayName: '名称', type: 'string', required: true },
    { field: 'owner', displayName: '负责人', type: 'manyToOne', relatedEntityName: 'User' }
  ];

  function fieldOf(container: HTMLElement, displayName: string): HTMLElement {
    const legend = [...container.querySelectorAll('legend')].find(
      l => l.textContent?.trim().replace(/ \*$/, '') === displayName
    );
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement as HTMLElement;
  }

  it('宿主更新 data 后丢弃本地草稿：提交输出新数据，取消回到新输入', () => {
    const submitted: EntityFormData[] = [];
    const cancelled: unknown[] = [];
    const props = {
      fields: RELATION_FIELDS,
      mode: 'edit' as const,
      onFormSubmitted: (data: EntityFormData) => submitted.push(data),
      onFormCancelled: () => cancelled.push(null)
    };
    const { container, rerender, getByRole } = render(<EntityForm {...props} data={{ name: 'A', owner: null }} />);
    const nameInput = (): HTMLInputElement => fieldOf(container, '名称').querySelector('input')!;

    fireEvent.change(nameInput(), { target: { value: '本地草稿' } });
    rerender(<EntityForm {...props} data={{ name: '宿主', owner: null }} />);
    expect(nameInput().value).toBe('宿主');
    fireEvent.submit(container.querySelector('form')!);
    expect(submitted).toEqual([{ name: '宿主', owner: null }]);

    fireEvent.change(nameInput(), { target: { value: '再改' } });
    fireEvent.click(getByRole('button', { name: '取消' }));
    expect(nameInput().value).toBe('宿主');
    expect(cancelled).toHaveLength(1);
  });

  it('同一次交互里连续两次写入：第二次 fieldChanged 的旧值是第一次写入的值（与 Angular / Vue 一致）', () => {
    const changes: FormFieldChangeEvent[] = [];
    const { getByRole } = render(
      <EntityForm
        fields={RELATION_FIELDS}
        data={{ name: 'A', owner: null }}
        mode='edit'
        relationFieldAction={({ select }) => (
          <button
            type='button'
            onClick={() => {
              select('u-1');
              select('u-2');
            }}
          >
            快速选择
          </button>
        )}
        onFieldChanged={event => changes.push(event)}
      />
    );
    fireEvent.click(getByRole('button', { name: '快速选择' }));
    expect(changes).toEqual([
      { field: 'owner', type: 'manyToOne', value: 'u-1', previousValue: null },
      { field: 'owner', type: 'manyToOne', value: 'u-2', previousValue: 'u-1' }
    ]);
  });

  it('关系候选与只读展示值来自控制器快照：宿主换新 provider 后刷新，草稿保留', () => {
    const base = { fields: RELATION_FIELDS, data: { name: 'A', owner: 'u-1' } };
    const { container, rerender } = render(<EntityForm {...base} mode='edit' relatedEntityProvider={() => []} />);
    fireEvent.change(fieldOf(container, '名称').querySelector('input')!, { target: { value: '草稿' } });
    expect(container.querySelector('[data-testid=relation-empty-hint]')).toBeTruthy();

    rerender(<EntityForm {...base} mode='edit' relatedEntityProvider={() => [{ id: 'u-1', displayName: '张三' }]} />);
    expect(container.querySelector('[data-testid=relation-empty-hint]')).toBeNull();
    expect(selectOptions(fieldOf(container, '负责人')).map(option => option.textContent?.trim())).toEqual([
      '(空)',
      '张三'
    ]);
    expect(fieldOf(container, '名称').querySelector('input')!.value).toBe('草稿');

    rerender(<EntityForm {...base} mode='view' relatedEntityProvider={() => [{ id: 'u-1', displayName: '李四' }]} />);
    expect(fieldOf(container, '负责人').querySelector('.input-ghost')?.textContent?.trim()).toBe('李四');
    expect(fieldOf(container, '名称').querySelector('.input-ghost')?.textContent?.trim()).toBe('草稿');
  });
});

// ── 字段错误（US-105） ─────────────────────────────────────────────────────

describe('EntityForm 字段错误（US-105）', () => {
  const ERROR_FIELDS: FormFieldConfig[] = [
    { field: 'name', displayName: '名称', type: 'string', required: true },
    { field: 'code', displayName: '编码', type: 'string', required: true },
    { field: 'tags', displayName: '标签', type: 'stringArray' },
    { field: 'meta', displayName: '元数据', type: 'json' },
    { field: 'count', displayName: '数量', type: 'integer' }
  ];

  // ── 端内装配：以下几个函数之后的用例三端逐字相同 ─────────────────────────────

  const mountForm = (data: EntityFormData, options: { fieldErrors?: FormFieldValidationError[]; i18n?: I18n } = {}) => {
    const validationErrors: FormValidationResult[] = [];
    const formSubmitted: EntityFormData[] = [];
    const fieldChanged: FormFieldChangeEvent[] = [];
    const element = (fieldErrors?: FormFieldValidationError[]) => {
      const form = (
        <EntityForm
          fields={ERROR_FIELDS}
          data={data}
          mode='create'
          fieldErrors={fieldErrors}
          onFieldChanged={event => fieldChanged.push(event)}
          onFormSubmitted={value => formSubmitted.push(value)}
          onValidationErrors={result => validationErrors.push(result)}
        />
      );
      return options.i18n ? <I18nProvider value={options.i18n}>{form}</I18nProvider> : form;
    };
    const view = render(element(options.fieldErrors));
    return {
      host: view.container,
      validationErrors,
      formSubmitted,
      fieldChanged,
      setFieldErrors: async (fieldErrors: FormFieldValidationError[]) => view.rerender(element(fieldErrors))
    };
  };

  const settle = (): Promise<void> => act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
  const switchToEnglish = (i18n: I18n): Promise<void> => act(() => i18n.setLocale('en'));

  const type = async (target: HTMLElement, value: string): Promise<void> => {
    fireEvent.change(target, { target: { value } });
    await settle();
  };

  const submit = async (host: HTMLElement): Promise<void> => {
    fireEvent.submit(host.querySelector('form')!);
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
