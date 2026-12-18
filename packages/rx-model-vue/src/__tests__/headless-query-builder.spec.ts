/**
 * 自定义展示消费查询构建器（US-403 AC#7 / AC#8，与 Angular / React 同名用例对拍）。
 *
 * 根布局、分组、规则行与字段 / 操作符 / 值控件都是这里自己的 DOM 和原生控件，不渲染默认组件。
 * 状态与动作来自 `useQueryBuilder`；新增规则、换字段、换操作符与上移落点用核心的联动函数，
 * 与默认构建器同一套规则；校验错误按 `ruleId` 显示在出错的那一行。
 */
import {
  defaultQueryRule,
  isRuleGroup,
  queryRuleFieldChange,
  queryRuleOperatorChange,
  resolveQueryDrop,
  type FieldMetadata,
  type QueryBuilderController,
  type QueryBuilderRule,
  type QueryBuilderRuleGroup,
  type ValidationError
} from '@aiao/rx-model/headless';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { defineComponent, h, type VNode } from 'vue';
import { useQueryBuilder } from '../headless';

const fields: FieldMetadata[] = [
  { name: 'title', displayName: '标题', type: 'string' },
  { name: 'views', displayName: '浏览量', type: 'number' }
];
const operators = ['=', '>', 'contains'];

/** 数值字段把能解析的文本转成数字，其余原样交给校验。 */
function toValue(field: string, text: string): unknown {
  const numeric = fields.find(item => item.name === field)?.type === 'number';
  return numeric && text.trim() !== '' && !Number.isNaN(Number(text)) ? Number(text) : text;
}

interface View {
  readonly controller: QueryBuilderController;
  readonly root: QueryBuilderRuleGroup;
  readonly errors: readonly ValidationError[];
}

/** 上移：放到前一个兄弟项之前，落点按默认构建器的拖放规则换算。 */
function moveUp(view: View, parent: QueryBuilderRuleGroup, index: number): void {
  const item = parent.rules[index];
  const previous = parent.rules[index - 1];
  if (!item || !previous) return;
  const to = resolveQueryDrop(view.root, item.id, previous.id, 'before');
  if (to) view.controller.moveItem(item.id, to.groupId, to.index);
}

const targetValue = (event: Event): string => (event.target as HTMLInputElement | HTMLSelectElement).value;

function ruleControls(rule: QueryBuilderRule, view: View): VNode[] {
  const { controller, errors } = view;
  const messages = errors.filter(error => error.ruleId === rule.id).map(error => error.message);
  return [
    h(
      'select',
      {
        'data-field': '',
        value: rule.field,
        onChange: (event: Event) => controller.updateRule(rule.id, queryRuleFieldChange(fields, targetValue(event)))
      },
      fields.map(field => h('option', { key: field.name, value: field.name }, field.displayName))
    ),
    h(
      'select',
      {
        'data-operator': '',
        value: rule.operator,
        onChange: (event: Event) => controller.updateRule(rule.id, queryRuleOperatorChange(targetValue(event)))
      },
      operators.map(operator => h('option', { key: operator, value: operator }, operator))
    ),
    h('input', {
      'data-value': '',
      value: String(rule.value ?? ''),
      onInput: (event: Event) => controller.updateRule(rule.id, { value: toValue(rule.field, targetValue(event)) })
    }),
    ...(messages.length > 0 ? [h('p', { 'data-error': '' }, messages.join('；'))] : [])
  ];
}

function renderItem(
  item: QueryBuilderRule | QueryBuilderRuleGroup,
  parent: QueryBuilderRuleGroup | undefined,
  index: number,
  view: View
): VNode {
  const { controller } = view;
  const tools =
    parent ?
      [
        h(
          'button',
          { type: 'button', 'data-up': '', disabled: index === 0, onClick: () => moveUp(view, parent, index) },
          '上移'
        ),
        h('button', { type: 'button', 'data-remove': '', onClick: () => controller.remove(item.id) }, '删除')
      ]
    : [];
  if (!isRuleGroup(item))
    return h('div', { key: item.id, 'data-rule': item.id }, [...ruleControls(item, view), ...tools]);
  return h('fieldset', { key: item.id, 'data-group': item.id }, [
    h(
      'select',
      {
        'data-combinator': '',
        value: item.combinator,
        onChange: (event: Event) => controller.updateGroupCombinator(item.id, targetValue(event) as 'and' | 'or')
      },
      [h('option', { value: 'and' }, '且'), h('option', { value: 'or' }, '或')]
    ),
    h(
      'button',
      { type: 'button', 'data-add-rule': '', onClick: () => controller.addRule(item.id, defaultQueryRule(fields[0]!)) },
      '加规则'
    ),
    h('button', { type: 'button', 'data-add-group': '', onClick: () => controller.addGroup(item.id) }, '加分组'),
    ...tools,
    ...item.rules.map((child, childIndex) => renderItem(child, item, childIndex, view))
  ]);
}

const CustomQueryBuilder = defineComponent({
  setup() {
    const { controller, snapshot } = useQueryBuilder({ fields });
    return () => {
      const current = snapshot.value;
      const root = current.state.rootGroup;
      return h('section', [
        renderItem(root, undefined, 0, { controller, root, errors: current.validation.errors ?? [] }),
        h('output', { 'data-valid': String(current.valid) }, JSON.stringify(current.query))
      ]);
    };
  }
});

describe('自定义展示消费查询构建器（US-403 AC#7 / AC#8）', () => {
  it('自有 DOM 完成分组与规则的增删改、嵌套与上移，错误显示在出错的规则行', async () => {
    const wrapper = mount(CustomQueryBuilder);
    const rows = () => wrapper.findAll('[data-rule]');
    const group = () => wrapper.find('fieldset fieldset');
    const nested = () => group().find('[data-rule]');
    const output = (): unknown => JSON.parse(wrapper.find('output').text());

    await wrapper.find('[data-add-rule]').trigger('click');
    await rows()[0]!.find('[data-value]').setValue('甲');
    await wrapper.find('[data-add-group]').trigger('click');
    await group().find('[data-add-rule]').trigger('click');
    await nested().find('[data-field]').setValue('views');
    await nested().find('[data-operator]').setValue('>');
    await nested().find('[data-value]').setValue('很多');

    expect(wrapper.find('output').attributes('data-valid')).toBe('false');
    expect(rows().map(row => row.find('[data-error]').exists())).toEqual([false, true]);

    await nested().find('[data-value]').setValue('5');
    await wrapper.find('[data-combinator]').setValue('or');
    await group().find(':scope > [data-up]').trigger('click');
    expect(wrapper.find('output').attributes('data-valid')).toBe('true');
    expect(wrapper.findAll('[data-error]')).toHaveLength(0);
    expect(output()).toEqual({
      combinator: 'or',
      rules: [
        { combinator: 'and', rules: [{ field: 'views', operator: '>', value: 5 }] },
        { field: 'title', operator: '=', value: '甲' }
      ]
    });

    await rows()[1]!.find('[data-remove]').trigger('click');
    expect(output()).toEqual({
      combinator: 'or',
      rules: [{ combinator: 'and', rules: [{ field: 'views', operator: '>', value: 5 }] }]
    });
    await wrapper.find('fieldset fieldset > [data-remove]').trigger('click');
    expect(output()).toEqual({ combinator: 'or', rules: [] });
    expect(wrapper.findAll('fieldset')).toHaveLength(1);
    wrapper.unmount();
  });
});
