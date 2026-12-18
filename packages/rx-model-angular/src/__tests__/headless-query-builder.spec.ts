/**
 * 自定义展示消费查询构建器（US-403 AC#7 / AC#8，与 React / Vue 同名用例对拍）。
 *
 * 根布局、分组、规则行与字段 / 操作符 / 值控件都是这里自己的模板和原生控件，不渲染默认组件。
 * 状态与动作来自 `injectQueryBuilder`；新增规则、换字段、换操作符与上移落点用核心的联动函数，
 * 与默认构建器同一套规则；校验错误按 `ruleId` 显示在出错的那一行。
 */
import {
  defaultQueryRule,
  isRuleGroup,
  queryRuleFieldChange,
  queryRuleOperatorChange,
  resolveQueryDrop,
  type FieldMetadata,
  type QueryBuilderRule,
  type QueryBuilderRuleGroup
} from '@aiao/rx-model/headless';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, provideZonelessChangeDetection } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { injectQueryBuilder } from '../headless/bindings';

const fields: FieldMetadata[] = [
  { name: 'title', displayName: '标题', type: 'string' },
  { name: 'views', displayName: '浏览量', type: 'number' }
];

/** 数值字段把能解析的文本转成数字，其余原样交给校验。 */
function toValue(field: string, text: string): unknown {
  const numeric = fields.find(item => item.name === field)?.type === 'number';
  return numeric && text.trim() !== '' && !Number.isNaN(Number(text)) ? Number(text) : text;
}

const targetValue = (event: Event): string => (event.target as HTMLInputElement | HTMLSelectElement).value;

@Component({
  standalone: true,
  imports: [NgTemplateOutlet],
  template: `
    <section>
      <ng-container *ngTemplateOutlet="groupTpl; context: { $implicit: root(), index: 0 }" />
      <output [attr.data-valid]="snapshot().valid">{{ queryJson() }}</output>
    </section>

    <ng-template #toolsTpl let-index="index" let-item let-parent="parent">
      <button [disabled]="index === 0" (click)="moveUp(parent, index)" data-up type="button">上移</button>
      <button (click)="controller.remove(item.id)" data-remove type="button">删除</button>
    </ng-template>

    <ng-template #groupTpl let-group let-index="index" let-parent="parent">
      <fieldset [attr.data-group]="group.id">
        <select [value]="group.combinator" (change)="setCombinator(group.id, $event)" data-combinator>
          <option value="and">且</option>
          <option value="or">或</option>
        </select>
        <button (click)="addRule(group.id)" data-add-rule type="button">加规则</button>
        <button (click)="controller.addGroup(group.id)" data-add-group type="button">加分组</button>
        @if (parent) {
          <ng-container *ngTemplateOutlet="toolsTpl; context: { $implicit: group, parent, index }" />
        }
        @for (child of group.rules; track child.id; let childIndex = $index) {
          @if (isGroup(child)) {
            <ng-container
              *ngTemplateOutlet="groupTpl; context: { $implicit: child, parent: group, index: childIndex }"
            />
          } @else {
            <div [attr.data-rule]="child.id">
              <select [value]="child.field" (change)="changeField(child.id, $event)" data-field>
                @for (field of fields; track field.name) {
                  <option [value]="field.name">{{ field.displayName }}</option>
                }
              </select>
              <select [value]="child.operator" (change)="changeOperator(child.id, $event)" data-operator>
                @for (operator of operators; track operator) {
                  <option [value]="operator">{{ operator }}</option>
                }
              </select>
              <input [value]="child.value ?? ''" (input)="changeValue(child, $event)" data-value />
              <ng-container
                *ngTemplateOutlet="toolsTpl; context: { $implicit: child, parent: group, index: childIndex }"
              />
              @if (errorText(child.id); as text) {
                <p data-error>{{ text }}</p>
              }
            </div>
          }
        }
      </fieldset>
    </ng-template>
  `
})
class CustomQueryBuilderComponent {
  readonly fields = fields;
  readonly operators = ['=', '>', 'contains'];
  readonly binding = injectQueryBuilder({ fields });
  readonly controller = this.binding.controller;
  readonly snapshot = this.binding.snapshot;
  readonly root = computed(() => this.snapshot().state.rootGroup);
  readonly queryJson = computed(() => JSON.stringify(this.snapshot().query));

  isGroup(item: QueryBuilderRule | QueryBuilderRuleGroup): item is QueryBuilderRuleGroup {
    return isRuleGroup(item);
  }

  errorText(ruleId: string): string {
    const errors = this.snapshot().validation.errors ?? [];
    return errors
      .filter(error => error.ruleId === ruleId)
      .map(error => error.message)
      .join('；');
  }

  addRule(groupId: string): void {
    this.controller.addRule(groupId, defaultQueryRule(fields[0]!));
  }

  setCombinator(groupId: string, event: Event): void {
    this.controller.updateGroupCombinator(groupId, targetValue(event) as 'and' | 'or');
  }

  changeField(ruleId: string, event: Event): void {
    this.controller.updateRule(ruleId, queryRuleFieldChange(fields, targetValue(event)));
  }

  changeOperator(ruleId: string, event: Event): void {
    this.controller.updateRule(ruleId, queryRuleOperatorChange(targetValue(event)));
  }

  changeValue(rule: QueryBuilderRule, event: Event): void {
    this.controller.updateRule(rule.id, { value: toValue(rule.field, targetValue(event)) });
  }

  /** 上移：放到前一个兄弟项之前，落点按默认构建器的拖放规则换算。 */
  moveUp(parent: QueryBuilderRuleGroup, index: number): void {
    const item = parent.rules[index];
    const previous = parent.rules[index - 1];
    if (!item || !previous) return;
    const to = resolveQueryDrop(this.root(), item.id, previous.id, 'before');
    if (to) this.controller.moveItem(item.id, to.groupId, to.index);
  }
}

/** 对原生控件写值并派发事件，再走一轮变更检测。 */
function act(fixture: ComponentFixture<unknown>, element: Element, value?: string): void {
  if (value === undefined) {
    (element as HTMLElement).click();
  } else {
    (element as HTMLInputElement | HTMLSelectElement).value = value;
    element.dispatchEvent(new Event(element.tagName === 'INPUT' ? 'input' : 'change'));
  }
  fixture.detectChanges();
}

describe('自定义展示消费查询构建器（US-403 AC#7 / AC#8）', () => {
  it('自有 DOM 完成分组与规则的增删改、嵌套与上移，错误显示在出错的规则行', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(CustomQueryBuilderComponent);
    fixture.detectChanges();
    const container: HTMLElement = fixture.nativeElement;
    const q = (selector: string): Element => container.querySelector(selector)!;
    const rows = (): Element[] => [...container.querySelectorAll('[data-rule]')];
    const group = (): Element => q('fieldset fieldset');
    const nested = (): Element => group().querySelector('[data-rule]')!;
    const output = (): unknown => JSON.parse(q('output').textContent!);

    act(fixture, q('[data-add-rule]'));
    act(fixture, rows()[0]!.querySelector('[data-value]')!, '甲');
    act(fixture, q('[data-add-group]'));
    act(fixture, group().querySelector('[data-add-rule]')!);
    act(fixture, nested().querySelector('[data-field]')!, 'views');
    act(fixture, nested().querySelector('[data-operator]')!, '>');
    act(fixture, nested().querySelector('[data-value]')!, '很多');

    expect(q('output').getAttribute('data-valid')).toBe('false');
    expect(rows().map(row => row.querySelector('[data-error]') !== null)).toEqual([false, true]);

    act(fixture, nested().querySelector('[data-value]')!, '5');
    act(fixture, q('[data-combinator]'), 'or');
    act(fixture, group().querySelector(':scope > [data-up]')!);
    expect(q('output').getAttribute('data-valid')).toBe('true');
    expect(container.querySelectorAll('[data-error]')).toHaveLength(0);
    expect(output()).toEqual({
      combinator: 'or',
      rules: [
        { combinator: 'and', rules: [{ field: 'views', operator: '>', value: 5 }] },
        { field: 'title', operator: '=', value: '甲' }
      ]
    });

    act(fixture, rows()[1]!.querySelector('[data-remove]')!);
    expect(output()).toEqual({
      combinator: 'or',
      rules: [{ combinator: 'and', rules: [{ field: 'views', operator: '>', value: 5 }] }]
    });
    act(fixture, q('fieldset fieldset > [data-remove]'));
    expect(output()).toEqual({ combinator: 'or', rules: [] });
    expect(container.querySelectorAll('fieldset')).toHaveLength(1);
    fixture.destroy();
  });
});
