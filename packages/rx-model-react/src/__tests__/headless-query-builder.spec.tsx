/**
 * 自定义展示消费查询构建器（US-403 AC#7 / AC#8，与 Angular / Vue 同名用例对拍）。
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
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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

function RuleRow({ rule, view }: { rule: QueryBuilderRule; view: View }): React.JSX.Element {
  const { controller, errors } = view;
  const messages = errors.filter(error => error.ruleId === rule.id).map(error => error.message);
  return (
    <>
      <select
        data-field
        value={rule.field}
        onChange={event => controller.updateRule(rule.id, queryRuleFieldChange(fields, event.target.value))}
      >
        {fields.map(field => (
          <option key={field.name} value={field.name}>
            {field.displayName}
          </option>
        ))}
      </select>
      <select
        data-operator
        value={rule.operator}
        onChange={event => controller.updateRule(rule.id, queryRuleOperatorChange(event.target.value))}
      >
        {operators.map(operator => (
          <option key={operator} value={operator}>
            {operator}
          </option>
        ))}
      </select>
      <input
        data-value
        value={String(rule.value ?? '')}
        onChange={event => controller.updateRule(rule.id, { value: toValue(rule.field, event.target.value) })}
      />
      {messages.length > 0 && <p data-error>{messages.join('；')}</p>}
    </>
  );
}

function Item(props: {
  item: QueryBuilderRule | QueryBuilderRuleGroup;
  parent?: QueryBuilderRuleGroup;
  index: number;
  view: View;
}): React.JSX.Element {
  const { item, parent, index, view } = props;
  const { controller } = view;
  const tools = parent && (
    <>
      <button type='button' data-up disabled={index === 0} onClick={() => moveUp(view, parent, index)}>
        上移
      </button>
      <button type='button' data-remove onClick={() => controller.remove(item.id)}>
        删除
      </button>
    </>
  );
  if (!isRuleGroup(item)) {
    return (
      <div data-rule={item.id}>
        <RuleRow rule={item} view={view} />
        {tools}
      </div>
    );
  }
  return (
    <fieldset data-group={item.id}>
      <select
        data-combinator
        value={item.combinator}
        onChange={event => controller.updateGroupCombinator(item.id, event.target.value as 'and' | 'or')}
      >
        <option value='and'>且</option>
        <option value='or'>或</option>
      </select>
      <button type='button' data-add-rule onClick={() => controller.addRule(item.id, defaultQueryRule(fields[0]!))}>
        加规则
      </button>
      <button type='button' data-add-group onClick={() => controller.addGroup(item.id)}>
        加分组
      </button>
      {tools}
      {item.rules.map((child, childIndex) => (
        <Item key={child.id} item={child} parent={item} index={childIndex} view={view} />
      ))}
    </fieldset>
  );
}

function CustomQueryBuilder(): React.JSX.Element {
  const { controller, snapshot } = useQueryBuilder({ fields });
  const root = snapshot.state.rootGroup;
  return (
    <section>
      <Item item={root} index={0} view={{ controller, root, errors: snapshot.validation.errors ?? [] }} />
      <output data-valid={String(snapshot.valid)}>{JSON.stringify(snapshot.query)}</output>
    </section>
  );
}

describe('自定义展示消费查询构建器（US-403 AC#7 / AC#8）', () => {
  it('自有 DOM 完成分组与规则的增删改、嵌套与上移，错误显示在出错的规则行', () => {
    const { container } = render(<CustomQueryBuilder />);
    const q = <E extends Element>(selector: string): E => container.querySelector<E>(selector)!;
    const rows = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('[data-rule]')];
    const output = (): unknown => JSON.parse(q('output').textContent!);

    fireEvent.click(q('[data-add-rule]'));
    fireEvent.change(rows()[0]!.querySelector('[data-value]')!, { target: { value: '甲' } });
    fireEvent.click(q('[data-add-group]'));
    const group = q<HTMLElement>('fieldset fieldset');
    fireEvent.click(group.querySelector('[data-add-rule]')!);
    const nested = (): HTMLElement => group.querySelector<HTMLElement>('[data-rule]')!;
    fireEvent.change(nested().querySelector('[data-field]')!, { target: { value: 'views' } });
    fireEvent.change(nested().querySelector('[data-operator]')!, { target: { value: '>' } });
    fireEvent.change(nested().querySelector('[data-value]')!, { target: { value: '很多' } });

    expect(q('output').getAttribute('data-valid')).toBe('false');
    expect(rows().map(row => row.querySelector('[data-error]') !== null)).toEqual([false, true]);

    fireEvent.change(nested().querySelector('[data-value]')!, { target: { value: '5' } });
    fireEvent.change(q('[data-combinator]'), { target: { value: 'or' } });
    fireEvent.click(group.querySelector(':scope > [data-up]')!);
    expect(q('output').getAttribute('data-valid')).toBe('true');
    expect(container.querySelectorAll('[data-error]')).toHaveLength(0);
    expect(output()).toEqual({
      combinator: 'or',
      rules: [
        { combinator: 'and', rules: [{ field: 'views', operator: '>', value: 5 }] },
        { field: 'title', operator: '=', value: '甲' }
      ]
    });

    fireEvent.click(rows()[1]!.querySelector('[data-remove]')!);
    expect(output()).toEqual({
      combinator: 'or',
      rules: [{ combinator: 'and', rules: [{ field: 'views', operator: '>', value: 5 }] }]
    });
    fireEvent.click(q('fieldset fieldset > [data-remove]'));
    expect(output()).toEqual({ combinator: 'or', rules: [] });
    expect(container.querySelectorAll('fieldset')).toHaveLength(1);
  });
});
