import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import PopoverSelect from '../../../query-builder/popover-select/PopoverSelect.vue';

enableAutoUnmount(afterEach);
const options = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta' },
  { value: 'gamma', label: 'Gamma' }
];

describe('PopoverSelect（真实组件）', () => {
  it('显示当前选项、自定义占位和最小宽度', async () => {
    const wrapper = mount(PopoverSelect, { props: { options, selected: 'beta', minWidth: '12rem' } });
    const trigger = wrapper.get('button');
    expect(trigger.text()).toBe('Beta');
    expect((trigger.element as HTMLButtonElement).style.minWidth).toBe('12rem');
    await wrapper.setProps({ selected: 'missing', placeholder: '请选择操作符' });
    expect(trigger.text()).toBe('请选择操作符');
  });

  it('搜索忽略大小写与前后空格，选择后关闭且恢复焦点', async () => {
    const wrapper = mount(PopoverSelect, { props: { options }, attachTo: document.body });
    const trigger = wrapper.get('button');
    (trigger.element as HTMLButtonElement).focus();
    await trigger.trigger('click');
    const search = document.querySelector<HTMLInputElement>('input[role=combobox]')!;
    search.value = '  bEtA ';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    const matches = [...document.querySelectorAll<HTMLElement>('[role=option]:not([hidden])')];
    expect(matches.map(option => option.textContent?.trim())).toEqual(['Beta']);
    matches[0].click();
    await nextTick();
    expect(wrapper.emitted('selectChange')).toEqual([['beta']]);
    expect(document.querySelector('input[role=combobox]')).toBeNull();
    expect(document.activeElement).toBe(trigger.element);
  });
});
