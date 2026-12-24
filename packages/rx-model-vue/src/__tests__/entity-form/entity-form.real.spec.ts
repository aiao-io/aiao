import { I18n } from '@aiao/rx-i18n';
import { provideI18n } from '@aiao/rx-i18n-vue';
import {
  createEntityFormController,
  modelEnMessages,
  modelMessages,
  type EntityFormData,
  type FormFieldChangeEvent,
  type FormFieldConfig,
  type FormFieldValidationError,
  type FormValidationResult,
  type RelatedEntityItem
} from '@aiao/rx-model';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick, ref, shallowRef } from 'vue';
import EntityForm from '../../entity-form/EntityForm.vue';

/**
 * EntityForm —— **真实组件源码**（对齐 Angular 侧）。
 *
 * 覆盖 12 类字段渲染、view 模式只读展示、fieldChanged / formSubmitted /
 * formCancelled / validationErrors 四条输出链路；解析与校验全部走
 * `@aiao/rx-model` 的真实 `parseEntityFieldValue` / `validateForm`。
 * 不复制任何组件逻辑到 spec 内。
 */

async function selectOptions(field: HTMLElement): Promise<HTMLElement[]> {
  field.querySelector<HTMLButtonElement>('[role=combobox]')!.click();
  await nextTick();
  const trigger = field.querySelector('[role=combobox]')!;
  const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  return [...(list?.querySelectorAll<HTMLElement>('[role=option]') ?? [])];
}

enableAutoUnmount(afterEach);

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

/** 暴露给测试的内部访问器类型（defineExpose 的面）。 */
type EntityFormVM = InstanceType<typeof EntityForm> & {
  formData: EntityFormData;
  initialData: EntityFormData;
  isReadonly: boolean;
  onFieldChange(field: FormFieldConfig, rawValue: unknown): void;
  onSubmit(): void;
  onCancel(): void;
  isFieldReadonly(field: FormFieldConfig): boolean;
  isWideField(field: FormFieldConfig): boolean;
  isTextareaFormat(field: FormFieldConfig): boolean;
  numericBounds(field: FormFieldConfig): { min?: number; max?: number; step?: number };
  numericUnitLabel(field: FormFieldConfig): string;
  enumOptionLabel(field: FormFieldConfig, value: string): string;
  enumOptionDisabled(field: FormFieldConfig, value: string): boolean;
  textInputType(field: FormFieldConfig): string;
  colorValue(field: FormFieldConfig): string;
  binaryToHex(value: unknown): string;
  multiSelected(field: FormFieldConfig, value: string): boolean;
  onMultiSelectChange(field: FormFieldConfig, value: string, checked: boolean): void;
};

describe('EntityForm（真实组件）', () => {
  function render(
    inputs: Partial<{
      fields: FormFieldConfig[];
      data: EntityFormData;
      mode: 'view' | 'edit' | 'create';
      showActions: boolean;
    }> = {}
  ) {
    const wrapper = mount(EntityForm, {
      attachTo: document.body,
      props: {
        fields: inputs.fields ?? FIELDS,
        data: inputs.data ?? DATA,
        mode: inputs.mode ?? 'edit',
        ...(inputs.showActions !== undefined ? { showActions: inputs.showActions } : {})
      }
    });
    const vm = wrapper.vm as unknown as EntityFormVM;
    return {
      wrapper,
      vm,
      // Vue emit 记录是 [payload][] 形态，这里取每条的 payload
      fieldChanged: () => (wrapper.emitted('fieldChanged') ?? []).map(e => e[0] as FormFieldChangeEvent),
      formSubmitted: () => (wrapper.emitted('formSubmitted') ?? []).map(e => e[0] as EntityFormData),
      formCancelled: () => (wrapper.emitted('formCancelled') ?? []).map(() => null),
      validationErrors: () => (wrapper.emitted('validationErrors') ?? []).map(e => e[0] as FormValidationResult)
    };
  }

  /** 按显示名定位字段的 fieldset。 */
  function fieldset(wrapper: { element: HTMLElement }, displayName: string): HTMLElement {
    const legends = [...wrapper.element.querySelectorAll('legend')] as HTMLElement[];
    // 必填字段的图例带「 *」后缀（US-104 之后的三端必填标记）
    const legend = legends.find(
      l => l.textContent?.trim() === displayName || l.textContent?.trim() === `${displayName} *`
    );
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement as HTMLElement;
  }

  it('隐藏字段不渲染，其余字段按序渲染', () => {
    const { wrapper } = render();
    const legends = [...wrapper.element.querySelectorAll('legend')].map(l => l.textContent?.trim());

    expect(legends).toHaveLength(FIELDS.length - 1);
    expect(legends).not.toContain('隐藏字段');
    expect(legends[0]).toBe('名称 *');
  });

  it('12 类字段渲染对应控件', () => {
    const { wrapper } = render();

    expect(fieldset(wrapper, '名称').querySelector('input[type=text]')).toBeTruthy();
    expect(fieldset(wrapper, '启用').querySelector('[role=switch]')).toBeTruthy();
    expect(fieldset(wrapper, '状态').querySelector('[role=combobox]')).toBeTruthy();
    expect(
      fieldset(wrapper, '截止时间').querySelector('[data-rx-date-display=datetime] [data-slot=date-picker-input]')
    ).toBeTruthy();
    expect(fieldset(wrapper, '截止时间').querySelector('[data-slot=time-input]')).toBeTruthy();
    expect(fieldset(wrapper, '分数').querySelector('[data-slot=number-input]')).toBeTruthy();
    expect(fieldset(wrapper, '数量').querySelector('[data-slot=number-input]')).toBeTruthy();
    expect(fieldset(wrapper, '标签').querySelector('input[type=text]')).toBeTruthy();
    expect(fieldset(wrapper, '权重').querySelector('input[type=text]')).toBeTruthy();
    expect(fieldset(wrapper, '元数据').querySelector('textarea')).toBeTruthy();
    expect(fieldset(wrapper, '属性').querySelector('textarea')).toBeTruthy();
    expect(fieldset(wrapper, '负责人').querySelector('[role=combobox]')).toBeTruthy();
    expect(fieldset(wrapper, '头像').querySelector('[role=combobox]')).toBeTruthy();
    expect(fieldset(wrapper, '备注').querySelector('input[type=text]')).toBeTruthy();
  });

  it('enum 渲染全部枚举值，nullable 时带 (空) 选项', async () => {
    const { wrapper } = render();
    const options = (await selectOptions(fieldset(wrapper, '状态'))).map(o => o.textContent?.trim());

    expect(options).toEqual(['(空)', 'new', 'doing', 'done']);
  });

  it('关系字段经 relatedEntityProvider 渲染选项', async () => {
    const { wrapper } = render();
    await wrapper.setProps({
      relatedEntityProvider: (entityName: string) =>
        entityName === 'User' ?
          [
            { id: 'u-1', displayName: '张三' },
            { id: 'u-2', displayName: '李四' }
          ]
        : [{ id: 'a-1', displayName: 'logo.png' }]
    });

    const ownerOptions = (await selectOptions(fieldset(wrapper, '负责人'))).map(o => o.textContent?.trim());
    expect(ownerOptions).toEqual(['(空)', '张三', '李四']);

    const avatarOptions = (await selectOptions(fieldset(wrapper, '头像'))).map(o => o.textContent?.trim());
    expect(avatarOptions).toEqual(['(空)', 'logo.png']);
  });

  it('两种单选关联在空候选时提示创建，有候选后移除提示', async () => {
    const { wrapper } = render({ mode: 'create' });
    await wrapper.setProps({ relatedEntityProvider: () => [] });

    const hints = () => wrapper.findAll('[data-testid="relation-empty-hint"]').map(hint => hint.text());
    expect(hints()).toEqual(['暂无「负责人」可选，请先创建对应记录', '暂无「头像」可选，请先创建对应记录']);

    await wrapper.setProps({
      relatedEntityProvider: () => [{ id: 'record-1', displayName: '可选记录' }]
    });
    expect(hints()).toEqual([]);
  });

  it('view 模式全部只读：渲染展示值而非输入控件', () => {
    const { wrapper } = render({ mode: 'view' });

    expect(wrapper.element.querySelector('input')).toBeNull();
    expect(wrapper.element.querySelector('[role=combobox]')).toBeNull();
    expect(wrapper.element.querySelector('textarea')).toBeNull();
    expect(wrapper.element.querySelectorAll('.input-ghost').length).toBe(FIELDS.length - 1);
  });

  it('view 模式按 formatEntityFieldValue 格式化展示：数组/布尔/JSON/关系显示名', async () => {
    const { wrapper } = render({ mode: 'view' });
    await wrapper.setProps({
      relatedEntityProvider: (entityName: string) => (entityName === 'User' ? [{ id: 'u-1', displayName: '张三' }] : [])
    });

    const ghost = (name: string): string =>
      fieldset(wrapper, name).querySelector('.input-ghost')?.textContent?.trim() ?? '';

    expect(ghost('标签')).toBe('a, b');
    expect(ghost('启用')).toBe('true');
    expect(ghost('元数据')).toBe('{"theme":"dark"}');
    expect(ghost('负责人')).toBe('张三');
    // 未命中的关系值回退到格式化后的原始值（avatar 为 null → 空串）
    expect(ghost('头像')).toBe('');
  });

  it('edit 模式下 readonly 字段也只读展示', () => {
    const fields = [{ field: 'locked', displayName: '锁定', type: 'string', readonly: true }] as FormFieldConfig[];
    const { wrapper } = render({ fields, data: { locked: 'no-touch' } });

    expect(fieldset(wrapper, '锁定').querySelector('.input-ghost')).toBeTruthy();
    expect(fieldset(wrapper, '锁定').textContent).toContain('no-touch');
  });

  it('checkbox 变更走 fieldChanged，携带解析值与旧值', async () => {
    const { wrapper, fieldChanged } = render();
    const toggle = fieldset(wrapper, '启用').querySelector('[role="switch"]') as HTMLButtonElement;

    toggle.click();
    await wrapper.vm.$nextTick();

    expect(fieldChanged()).toEqual([{ field: 'active', type: 'boolean', value: false, previousValue: true }]);
    expect((wrapper.vm as unknown as EntityFormVM).formData['active']).toBe(false);
  });

  it('普通文本未失焦时无关重绘保留输入，字段事件与提交使用新值', async () => {
    const { wrapper, vm, fieldChanged, formSubmitted } = render({ data: { ...DATA, name: '' }, mode: 'create' });
    const input = fieldset(wrapper, '名称').querySelector('input[type=text]') as HTMLInputElement;
    input.value = 'e2e-invoice';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wrapper.vm.$nextTick();
    await wrapper.setProps({ showActions: false });

    expect(input.value).toBe('e2e-invoice');
    expect(fieldChanged()).toContainEqual({ field: 'name', type: 'string', value: 'e2e-invoice', previousValue: '' });
    vm.onSubmit();
    expect(formSubmitted().at(-1)).toMatchObject({ name: 'e2e-invoice' });
  });

  it('number 输入解析为数字，stringArray 按逗号拆分', () => {
    const { vm, fieldChanged } = render();

    vm.onFieldChange(
      FIELDS.find(f => f.field === 'score')!,
      '4.5'
    );
    vm.onFieldChange(
      FIELDS.find(f => f.field === 'tags')!,
      'x, y , z'
    );

    expect(fieldChanged()?.at(-2)).toMatchObject({ field: 'score', type: 'number', value: 4.5 });
    expect(fieldChanged()?.at(-1)).toMatchObject({ field: 'tags', type: 'stringArray', value: ['x', 'y', 'z'] });
    expect(vm.formData['tags']).toEqual(['x', 'y', 'z']);
  });

  it('枚举变更写入解析后的字符串', async () => {
    const { wrapper, vm } = render();
    const options = await selectOptions(fieldset(wrapper, '状态'));
    const done = options.find(option => option.textContent?.trim() === 'done')!;
    done.click();
    await nextTick();
    expect(vm.formData['status']).toBe('done');
  });

  it('必填缺失时 onSubmit 阻止提交并输出 validationErrors', () => {
    const { vm, formSubmitted, validationErrors } = render({ data: { ...DATA, name: '' } });

    vm.onSubmit();

    expect(formSubmitted()).toEqual([]);
    expect(validationErrors()).toHaveLength(1);
    expect(validationErrors()?.[0].valid).toBe(false);
    expect(validationErrors()?.[0].errors[0]).toMatchObject({ field: 'name' });
  });

  it('校验通过时 onSubmit 输出当前表单数据', () => {
    const { vm, formSubmitted } = render();

    vm.onFieldChange(FIELDS[0], 'Bob');
    vm.onSubmit();

    expect(formSubmitted()).toHaveLength(1);
    expect(formSubmitted()?.[0]['name']).toBe('Bob');
  });

  it('onCancel 重置为初始数据并输出 formCancelled', () => {
    const { vm, formCancelled } = render();

    vm.onFieldChange(FIELDS[0], 'Changed');
    expect(vm.formData['name']).toBe('Changed');

    vm.onCancel();

    expect(vm.formData['name']).toBe('Alice');
    expect(formCancelled()).toHaveLength(1);
  });

  it('showActions=false 不渲染保存/取消按钮，showActions 默认渲染', () => {
    expect(render().wrapper.element.textContent).toContain('保存');
    expect(render({ showActions: false }).wrapper.element.textContent).not.toContain('保存');
  });

  it('create 模式与 edit 一致渲染可编辑控件', () => {
    const { wrapper } = render({ mode: 'create' });

    expect(fieldset(wrapper, '名称').querySelector('input[type=text]')).toBeTruthy();
  });

  it('解析抛错时输出 validationErrors 且不更新表单数据', () => {
    const { vm, fieldChanged, validationErrors } = render();
    const evilValue = {
      toString: () => {
        throw new Error('无法转换的值');
      }
    };

    vm.onFieldChange(
      FIELDS.find(f => f.field === 'tags')!,
      evilValue
    );

    expect(fieldChanged()).toEqual([]);
    expect(validationErrors()).toHaveLength(1);
    expect(validationErrors()?.[0].valid).toBe(false);
    // parseEntityFieldValueStrict 契约：displayName 前缀 + 结构化失败原因
    expect(validationErrors()?.[0].errors[0]).toMatchObject({ field: 'tags', message: '标签 无法转换的值' });
    expect(vm.formData['tags']).toEqual(['a', 'b']);
  });

  it('解析失败的输入留在控件里，提交被挡住', () => {
    const { vm, formSubmitted, validationErrors } = render();

    vm.onFieldChange(
      FIELDS.find(f => f.field === 'count')!,
      '不是整数'
    );
    vm.onSubmit();

    expect(validationErrors()).toHaveLength(2);
    expect(formSubmitted()).toEqual([]);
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
  function render(
    inputs: Partial<{ fields: FormFieldConfig[]; data: EntityFormData; mode: 'view' | 'edit' | 'create' }> = {}
  ) {
    const wrapper = mount(EntityForm, {
      attachTo: document.body,
      props: {
        fields: inputs.fields ?? FORMAT_FIELDS,
        data: inputs.data ?? FORMAT_DATA,
        mode: inputs.mode ?? 'edit'
      }
    });
    const vm = wrapper.vm as unknown as EntityFormVM;
    return {
      wrapper,
      vm,
      fieldChanged: () => (wrapper.emitted('fieldChanged') ?? []).map(e => e[0] as FormFieldChangeEvent),
      validationErrors: () => (wrapper.emitted('validationErrors') ?? []).map(e => e[0] as FormValidationResult)
    };
  }

  function fieldset(wrapper: { element: HTMLElement }, displayName: string): HTMLElement {
    const legends = [...wrapper.element.querySelectorAll('legend')] as HTMLElement[];
    // 必填字段的图例带「 *」后缀（US-104 之后的三端必填标记）
    const legend = legends.find(
      l => l.textContent?.trim() === displayName || l.textContent?.trim() === `${displayName} *`
    );
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement as HTMLElement;
  }

  it('bigint 渲染数字输入模式文本框', () => {
    const { wrapper } = render();
    const input = fieldset(wrapper, '大整数').querySelector('input') as HTMLInputElement;
    expect(input.type).toBe('text');
    expect(input.inputMode).toBe('numeric');
    expect(input.value).toBe('42');
  });

  it('binary 渲染 hex 文本域并回显字节', () => {
    const { wrapper } = render();
    const textarea = fieldset(wrapper, '字节序列').querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('dead');
  });

  it('color 渲染 ColorPicker：色块按钮与颜色文本框，不再用原生取色器', () => {
    const { wrapper } = render();
    const fs = fieldset(wrapper, '颜色');
    expect(fs.querySelector('[data-slot=color-picker]')).toBeTruthy();
    expect(fs.querySelector<HTMLInputElement>('[data-slot=color-picker-input]')?.value).toBe('#22c55e');
    expect(fs.querySelector('[data-slot=popover-trigger]')?.getAttribute('aria-label')).toBe('打开取色器');
    expect(fs.querySelector('input[type=color], input[type=number]')).toBeNull();
  });

  it('url / email 渲染对应原生输入类型', () => {
    const { wrapper } = render();
    expect(fieldset(wrapper, '主页').querySelector('input[type=url]')).toBeTruthy();
    expect(fieldset(wrapper, '邮箱').querySelector('input[type=email]')).toBeTruthy();
  });

  it('multilineText 渲染多行文本域', () => {
    const { wrapper } = render();
    expect(fieldset(wrapper, '正文').querySelector('textarea')).toBeTruthy();
  });

  it('rating 数字输入遵守 min / max / step', async () => {
    const { wrapper, fieldChanged } = render();
    const input = fieldset(wrapper, '评分').querySelector<HTMLInputElement>('[data-slot=number-input-control]')!;
    expect(input.value).toBe('3.5');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    await nextTick();
    expect(fieldChanged().at(-1)).toMatchObject({ field: 'rating', value: 4 });
    input.value = '9';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await nextTick();
    expect(fieldChanged().at(-1)).toMatchObject({ field: 'rating', value: 5 });
  });

  it('颜色回显补全 # 前缀；输入任意 CSS 颜色提交为 #rrggbb', async () => {
    const { wrapper, fieldChanged } = render({ data: { ...FORMAT_DATA, accent: '22c55e' } });
    const input = fieldset(wrapper, '颜色').querySelector<HTMLInputElement>('[data-slot=color-picker-input]')!;
    expect(input.value).toBe('#22c55e');
    input.value = 'red';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await nextTick();
    expect(fieldChanged().at(-1)).toMatchObject({ field: 'accent', value: '#ff0000' });
  });

  it('currency 与 duration 数字输入带单位标注', () => {
    const { wrapper } = render();
    expect(fieldset(wrapper, '价格').textContent).toContain('CNY');
    expect(fieldset(wrapper, '时长').textContent).toContain('s');
  });

  it('dateTime display=date 渲染日期选择器，不再用原生日期框', () => {
    const { wrapper } = render();
    expect(
      fieldset(wrapper, '生日').querySelector('[data-rx-date-display=date] [data-slot=date-picker-input]')
    ).toBeTruthy();
    expect(fieldset(wrapper, '生日').querySelector('[data-slot=time-input]')).toBeNull();
    expect(wrapper.element.querySelector('input[type=date], input[type=time], input[type=datetime-local]')).toBeNull();
  });

  it('dateTime display=date 输入日期后 fieldChanged 为所选日历日的 UTC 零点', async () => {
    const { wrapper, fieldChanged } = render();
    const input = fieldset(wrapper, '生日').querySelector<HTMLInputElement>('[data-slot=date-picker-input]')!;
    input.value = '2026-12-10';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await nextTick();
    expect(fieldChanged().at(-1)?.field).toBe('birthday');
    expect(fieldChanged().at(-1)?.value).toBe('2026-12-10T00:00:00.000Z');
  });

  it('stringArray + enum 渲染复选组并回显选中项', () => {
    const { wrapper } = render();
    const checkboxes = [...fieldset(wrapper, '多选').querySelectorAll('[role="checkbox"]')] as HTMLButtonElement[];
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0].getAttribute('aria-checked')).toBe('true');
    expect(checkboxes[1].getAttribute('aria-checked')).toBe('false');
    expect(fieldset(wrapper, '多选').textContent).toContain('甲');
    expect(fieldset(wrapper, '多选').textContent).toContain('乙');
  });

  it('复选组切换按数组输出 fieldChanged', async () => {
    const { wrapper, fieldChanged } = render();
    const checkbox = fieldset(wrapper, '多选').querySelectorAll('[role="checkbox"]')[1] as HTMLButtonElement;
    checkbox.click();
    await wrapper.vm.$nextTick();

    expect(fieldChanged()).toHaveLength(1);
    expect(fieldChanged()?.[0].field).toBe('labels');
    expect(fieldChanged()?.[0].value).toEqual(['a', 'b']);
  });

  it('enum options 渲染 label 且 disabled 选项不可选', async () => {
    const { wrapper } = render();
    const options = await selectOptions(fieldset(wrapper, '状态二'));
    expect(options.map(o => o.textContent?.trim())).toEqual(['叉', '勾']);
    expect(options[1].getAttribute('aria-disabled')).toBe('true');
  });

  it('dateTime display=time / datetime 渲染时间输入与日期时间并排', () => {
    const base = FORMAT_FIELDS.find(f => f.field === 'birthday')!;
    const time: FormFieldConfig = { ...base, format: { kind: 'dateTime', display: 'time' } };
    const timeForm = render({ fields: [time] });
    expect(
      fieldset(timeForm.wrapper, '生日').querySelector('[data-rx-date-display=time] [data-slot=time-input]')
    ).toBeTruthy();
    expect(fieldset(timeForm.wrapper, '生日').querySelector('[data-slot=date-picker-input]')).toBeNull();
    timeForm.wrapper.unmount();

    const datetime: FormFieldConfig = { ...base, format: { kind: 'dateTime', display: 'datetime' } };
    const datetimeForm = render({ fields: [datetime], data: { birthday: '2026-01-02T00:00:00.000Z' } });
    expect(
      fieldset(datetimeForm.wrapper, '生日').querySelector(
        '[data-rx-date-display=datetime] [data-slot=date-picker-input]'
      )
    ).toBeTruthy();
    expect(fieldset(datetimeForm.wrapper, '生日').querySelector('[data-slot=time-input]')).toBeTruthy();
  });

  it('percentage 渲染 % 单位标注，phone 字符串渲染 tel 输入', () => {
    const fields = [
      { field: 'pct', displayName: '百分比', type: 'number', format: { kind: 'percentage' } },
      { field: 'tel', displayName: '电话', type: 'string', format: { kind: 'phone' } }
    ] as FormFieldConfig[];
    const { wrapper } = render({ fields, data: { pct: 0.5, tel: '10086' } });

    expect(fieldset(wrapper, '百分比').textContent).toContain('%');
    expect(fieldset(wrapper, '电话').querySelector('input[type=tel]')).toBeTruthy();
  });

  it('colorValue 补全 # 前缀，非法值退回黑色', () => {
    const { vm } = render();
    const accent = FORMAT_FIELDS.find(f => f.field === 'accent')!;

    expect(vm.colorValue(accent)).toBe('#22c55e');

    vm.onFieldChange(accent, '22c55e');
    expect(vm.colorValue(accent)).toBe('#22c55e');

    vm.onFieldChange(accent, 'red');
    expect(vm.colorValue(accent)).toBe('#000000');
  });

  it('binaryToHex 只回显 Uint8Array，其它形态退回空串', () => {
    const { vm } = render();
    expect(vm.binaryToHex(new Uint8Array([0x0a, 0x0b]))).toBe('0a0b');
    expect(vm.binaryToHex('dead')).toBe('');
  });

  it('multiSelected 兼容逗号字符串存储形态，非数组非字符串返回 false', () => {
    const { vm } = render({ data: { ...FORMAT_DATA, labels: 'a,b' } });
    const labels = FORMAT_FIELDS.find(f => f.field === 'labels')!;

    expect(vm.multiSelected(labels, 'a')).toBe(true);
    expect(vm.multiSelected(labels, 'c')).toBe(false);

    const dur = FORMAT_FIELDS.find(f => f.field === 'dur')!;
    expect(vm.multiSelected(dur, 'a')).toBe(false);
  });

  it('onMultiSelectChange 兼容逗号字符串形态的勾选与取消', () => {
    const labels = FORMAT_FIELDS.find(f => f.field === 'labels')!;

    const checked = render({ data: { ...FORMAT_DATA, labels: 'a' } });
    checked.vm.onMultiSelectChange(labels, 'b', true);
    expect(checked.vm.formData['labels']).toEqual(['a', 'b']);

    const unchecked = render({ data: { ...FORMAT_DATA, labels: 'a,b' } });
    unchecked.vm.onMultiSelectChange(labels, 'a', false);
    expect(unchecked.vm.formData['labels']).toEqual(['b']);
  });

  it('view 模式：枚举值未命中 options 回退原值，stringArray 兼容逗号字符串与未命名选项', () => {
    const { wrapper } = render({ mode: 'view', data: { ...FORMAT_DATA, labels: 'a,c', status2: 'z' } });
    const ghost = (name: string): string =>
      fieldset(wrapper, name).querySelector('.input-ghost')?.textContent?.trim() ?? '';

    expect(ghost('多选')).toBe('甲, c');
    expect(ghost('状态二')).toBe('z');
  });

  it('view 模式按 format 展示（currency / binary / rating）', () => {
    const { wrapper } = render({ mode: 'view' });
    expect(fieldset(wrapper, '价格').textContent).toContain('9.9 CNY');
    expect(fieldset(wrapper, '字节序列').textContent).toContain('dead');
    expect(fieldset(wrapper, '评分').textContent).toContain('3.5 ★');
  });
});

describe('文本输入保留未失焦的草稿', () => {
  it.each([
    { field: 'name', displayName: '名称', type: 'string' as const },
    { field: 'note', displayName: '备注', type: 'string' as const, format: { kind: 'multilineText' as const } }
  ])('$field 输入后立即提交给控制器，字段文案与关联候选刷新保留草稿', async field => {
    const wrapper = mount(EntityForm, { props: { fields: [field], data: {}, mode: 'create' } });
    const input = wrapper.get('input,textarea');
    (input.element as HTMLInputElement).value = '未失焦的草稿';
    await input.trigger('input');
    expect(wrapper.emitted('fieldChanged')?.at(-1)?.[0]).toMatchObject({ field: field.field, value: '未失焦的草稿' });
    await wrapper.setProps({
      fields: [{ ...field, displayName: 'Translated field' }],
      relatedEntityProvider: () => []
    });
    expect((wrapper.get('input,textarea').element as HTMLInputElement).value).toBe('未失焦的草稿');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('formSubmitted')?.at(-1)?.[0]).toEqual({ [field.field]: '未失焦的草稿' });
    wrapper.unmount();
  });
});

describe('EntityForm 复用表单控制器（US-403 AC#2、#5、#6）', () => {
  const RELATION_FIELDS: FormFieldConfig[] = [
    { field: 'name', displayName: '名称', type: 'string', required: true },
    { field: 'owner', displayName: '负责人', type: 'manyToOne', relatedEntityName: 'User' }
  ];

  function fieldOf(wrapper: { element: Element }, displayName: string): HTMLElement {
    const legend = [...wrapper.element.querySelectorAll('legend')].find(
      l => l.textContent?.trim().replace(/ \*$/, '') === displayName
    );
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement as HTMLElement;
  }

  it('宿主更新 data 后丢弃本地草稿：提交输出新数据，取消回到新输入', async () => {
    const wrapper = mount(EntityForm, {
      attachTo: document.body,
      props: { fields: RELATION_FIELDS, data: { name: 'A', owner: null }, mode: 'edit' }
    });
    const nameInput = (): HTMLInputElement => fieldOf(wrapper, '名称').querySelector('input')!;
    nameInput().value = '本地草稿';
    nameInput().dispatchEvent(new Event('input'));
    await wrapper.setProps({ data: { name: '宿主', owner: null } });
    expect(nameInput().value).toBe('宿主');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('formSubmitted')).toEqual([[{ name: '宿主', owner: null }]]);

    nameInput().value = '再改';
    nameInput().dispatchEvent(new Event('input'));
    await nextTick();
    const cancel = [...wrapper.element.querySelectorAll('button')].find(
      button => button.textContent?.trim() === '取消'
    );
    cancel!.click();
    await nextTick();
    expect(nameInput().value).toBe('宿主');
    expect(wrapper.emitted('formCancelled')).toHaveLength(1);
  });

  it('provider 读取的 ref 变化后，只读展示值与下拉候选都刷新，草稿保留', async () => {
    const users = ref<RelatedEntityItem[]>([]);
    const wrapper = mount(EntityForm, {
      attachTo: document.body,
      props: {
        fields: RELATION_FIELDS,
        data: { name: 'A', owner: 'u-1' },
        mode: 'view',
        relatedEntityProvider: () => users.value
      }
    });
    const ghost = (name: string) => fieldOf(wrapper, name).querySelector('.input-ghost')?.textContent?.trim();
    expect(ghost('负责人')).toBe('u-1');
    users.value = [{ id: 'u-1', displayName: '张三' }];
    await nextTick();
    expect(ghost('负责人')).toBe('张三');

    await wrapper.setProps({ mode: 'edit' });
    const nameInput = fieldOf(wrapper, '名称').querySelector('input')!;
    nameInput.value = '草稿';
    nameInput.dispatchEvent(new Event('input'));
    users.value = [...users.value, { id: 'u-2', displayName: '李四' }];
    await nextTick();
    const options = (await selectOptions(fieldOf(wrapper, '负责人'))).map(option => option.textContent?.trim());
    expect(options).toEqual(['(空)', '张三', '李四']);
    expect(fieldOf(wrapper, '名称').querySelector('input')!.value).toBe('草稿');
  });
});

describe('EntityForm 接宿主的表单控制器（US-403 AC#14）', () => {
  const HOSTED_FIELDS: FormFieldConfig[] = [
    { field: 'name', displayName: '名称', type: 'string', required: true },
    { field: 'note', displayName: '备注', type: 'string' }
  ];

  const inputOf = (root: Element, displayName: string): HTMLInputElement => {
    const legend = [...root.querySelectorAll('legend')].find(l => l.textContent?.trim().startsWith(displayName));
    if (!legend) throw new Error(`legend not found: ${displayName}`);
    return legend.parentElement!.querySelector('input') as HTMLInputElement;
  };

  const typeInto = async (input: HTMLInputElement, value: string): Promise<void> => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await nextTick();
  };

  it('输入写进宿主的控制器，宿主改数据即回显；data 不再同步、表单不另建草稿', async () => {
    const controller = createEntityFormController({ fields: HOSTED_FIELDS, data: { name: 'Alice', note: '' } });
    const wrapper = mount(EntityForm, { props: { controller, fields: HOSTED_FIELDS, data: {}, mode: 'edit' } });
    expect(inputOf(wrapper.element, '名称').value).toBe('Alice');

    await typeInto(inputOf(wrapper.element, '名称'), 'Bob');
    expect(controller.snapshot.data['name']).toBe('Bob');
    expect(wrapper.emitted('fieldChanged')?.at(-1)?.[0]).toMatchObject({
      field: 'name',
      value: 'Bob',
      previousValue: 'Alice'
    });

    await wrapper.setProps({ data: { name: 'Ignored' } });
    expect(controller.snapshot.data['name']).toBe('Bob');

    controller.setData({ name: 'Carol', note: 'n' });
    await nextTick();
    expect(inputOf(wrapper.element, '名称').value).toBe('Carol');
    wrapper.unmount();
  });

  it('提交、取消与校验都走宿主的控制器；字段与模式照常同步进去；卸载不释放宿主的控制器', async () => {
    const controller = createEntityFormController({ fields: [], data: { name: '', note: '' } });
    const wrapper = mount(EntityForm, { props: { controller, fields: HOSTED_FIELDS, data: {}, mode: 'edit' } });
    expect(controller.snapshot.fields.map(field => field.field)).toEqual(['name', 'note']);

    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('validationErrors')).toHaveLength(1);
    expect(wrapper.emitted('formSubmitted')).toBeUndefined();

    await typeInto(inputOf(wrapper.element, '名称'), 'Dan');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('formSubmitted')?.at(-1)?.[0]).toEqual({ name: 'Dan', note: '' });

    await typeInto(inputOf(wrapper.element, '备注'), 'tmp');
    await wrapper
      .findAll('button')
      .find(button => button.text() === '取消')!
      .trigger('click');
    expect(wrapper.emitted('formCancelled')).toHaveLength(1);
    expect(controller.snapshot.data).toEqual({ name: '', note: '' });

    wrapper.unmount();
    expect(() => controller.setField('name', 'after')).not.toThrow();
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
    const fieldErrors = shallowRef(options.fieldErrors);
    const wrapper = mount(
      defineComponent({
        setup() {
          if (options.i18n) provideI18n(options.i18n);
          return () =>
            h(EntityForm, {
              fields: ERROR_FIELDS,
              data,
              mode: 'create',
              fieldErrors: fieldErrors.value,
              onFieldChanged: (event: FormFieldChangeEvent) => fieldChanged.push(event),
              onFormSubmitted: (value: EntityFormData) => formSubmitted.push(value),
              onValidationErrors: (result: FormValidationResult) => validationErrors.push(result)
            });
        }
      }),
      { attachTo: document.body }
    );
    return {
      host: wrapper.element.parentElement!,
      validationErrors,
      formSubmitted,
      fieldChanged,
      setFieldErrors: async (next: FormFieldValidationError[]) => {
        fieldErrors.value = next;
        await settle();
      }
    };
  };

  const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));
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
