/**
 * EntityForm 接宿主的表单控制器（US-403 AC#14）：默认详情把详情控制器的 `form` 交给默认表单，草稿只有一份。
 * Angular / Vue 端同名用例。
 */
import { createEntityFormController, type FormFieldConfig } from '@aiao/rx-model';
import { act, fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EntityForm } from '../../entity-form/entity-form';

const FIELDS: FormFieldConfig[] = [
  { field: 'name', displayName: '名称', type: 'string', required: true },
  { field: 'note', displayName: '备注', type: 'string' }
];

const fieldset = (container: HTMLElement, displayName: string): HTMLElement => {
  const legend = [...container.querySelectorAll('legend')].find(l => l.textContent?.trim().startsWith(displayName));
  if (!legend) throw new Error(`legend not found: ${displayName}`);
  return legend.parentElement as HTMLElement;
};
const input = (container: HTMLElement, displayName: string): HTMLInputElement =>
  fieldset(container, displayName).querySelector('input') as HTMLInputElement;

describe('EntityForm 接宿主的表单控制器', () => {
  it('输入写进宿主的控制器，宿主改数据即回显；data 不再同步、表单不另建草稿', () => {
    const controller = createEntityFormController({ fields: FIELDS, data: { name: 'Alice', note: '' }, mode: 'edit' });
    const changed = vi.fn();
    const { container, rerender } = render(
      <EntityForm controller={controller} fields={FIELDS} data={{}} mode='edit' onFieldChanged={changed} />
    );
    expect(input(container, '名称').value).toBe('Alice');

    fireEvent.change(input(container, '名称'), { target: { value: 'Bob' } });
    expect(controller.snapshot.data['name']).toBe('Bob');
    expect(changed).toHaveBeenCalledWith(
      expect.objectContaining({ field: 'name', value: 'Bob', previousValue: 'Alice' })
    );

    rerender(<EntityForm controller={controller} fields={FIELDS} data={{ name: 'Ignored' }} mode='edit' />);
    expect(controller.snapshot.data['name']).toBe('Bob');

    act(() => controller.setData({ name: 'Carol', note: 'n' }));
    expect(input(container, '名称').value).toBe('Carol');
  });

  it('提交、取消与校验都走宿主的控制器；字段与模式照常同步进去', () => {
    const controller = createEntityFormController({ fields: [], data: { name: '', note: '' } });
    const submitted = vi.fn();
    const invalid = vi.fn();
    const cancelled = vi.fn();
    const { container } = render(
      <EntityForm
        controller={controller}
        fields={FIELDS}
        data={{}}
        mode='edit'
        onFormSubmitted={submitted}
        onValidationErrors={invalid}
        onFormCancelled={cancelled}
      />
    );
    expect(controller.snapshot.fields.map(field => field.field)).toEqual(['name', 'note']);

    fireEvent.submit(container.querySelector('form')!);
    expect(invalid).toHaveBeenCalledOnce();
    expect(submitted).not.toHaveBeenCalled();

    fireEvent.change(input(container, '名称'), { target: { value: 'Dan' } });
    fireEvent.submit(container.querySelector('form')!);
    expect(submitted).toHaveBeenCalledWith({ name: 'Dan', note: '' });

    fireEvent.change(input(container, '备注'), { target: { value: 'tmp' } });
    fireEvent.click([...container.querySelectorAll('button')].find(button => button.textContent?.trim() === '取消')!);
    expect(cancelled).toHaveBeenCalledOnce();
    expect(controller.snapshot.data).toEqual({ name: '', note: '' });
  });
});
