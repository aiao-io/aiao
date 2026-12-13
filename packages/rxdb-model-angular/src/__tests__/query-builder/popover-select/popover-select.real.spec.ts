import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PopoverSelectComponent } from '../../../query-builder/popover-select/popover-select.component';

const options = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta' },
  { value: 'gamma', label: 'Gamma' }
];

describe('PopoverSelectComponent（真实组件）', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] }));

  function render() {
    const fixture = TestBed.createComponent(PopoverSelectComponent);
    fixture.componentRef.setInput('options', options);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    return { fixture, trigger: root.querySelector('button')! };
  }

  it('显示当前选项、自定义占位和最小宽度', () => {
    const { fixture, trigger } = render();
    fixture.componentRef.setInput('selected', 'beta');
    fixture.componentRef.setInput('minWidth', '12rem');
    fixture.detectChanges();
    expect(trigger.textContent?.trim()).toBe('Beta');
    expect(trigger.style.minWidth).toBe('12rem');
    fixture.componentRef.setInput('selected', 'missing');
    fixture.componentRef.setInput('placeholder', '请选择操作符');
    fixture.detectChanges();
    expect(trigger.textContent?.trim()).toBe('请选择操作符');
  });

  it('搜索忽略大小写与前后空格，选择后关闭且恢复焦点', async () => {
    const { fixture, trigger } = render();
    const select = vi.fn();
    fixture.componentInstance.selectChange.subscribe(select);
    trigger.focus();
    trigger.click();
    fixture.detectChanges();
    const search = document.querySelector<HTMLInputElement>('input[role=combobox]')!;
    search.value = '  bEtA ';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    const matches = [...document.querySelectorAll<HTMLElement>('[role=option]:not([hidden])')];
    expect(matches.map(option => option.textContent?.trim())).toEqual(['Beta']);
    matches[0].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(select).toHaveBeenCalledExactlyOnceWith('beta');
    expect(document.querySelector('input[role=combobox]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
