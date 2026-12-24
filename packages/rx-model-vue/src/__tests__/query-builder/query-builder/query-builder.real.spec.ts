import { PropertyType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { provideI18n } from '@aiao/rx-i18n-vue';
import {
  modelEnMessages,
  modelMessages,
  type FieldMetadata,
  type SchemaInfo,
  type ValidationResult
} from '@aiao/rx-model';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import QueryBuilder from '../../../query-builder/query-builder/QueryBuilder.vue';
import type { AiaoRxQueryOutput } from '../../../query-builder/query-builder/query-builder-types';

/**
 * QueryBuilder —— **真实加载组件源码 + 真实 QueryBuilderService**（对齐 Angular 侧）。
 *
 * 与旧版「把逻辑内联复制一份来测」的做法不同，
 * 这里 import 真实组件、渲染、断言真实的 service ↔ ref ↔ emit 链路。
 */

const FIELDS: FieldMetadata[] = [
  { name: 'title', type: PropertyType.string, displayName: '标题' },
  { name: 'views', type: PropertyType.number, displayName: '浏览量' },
  { name: 'published', type: PropertyType.boolean, displayName: '已发布' }
];

type QueryBuilderVM = InstanceType<typeof QueryBuilder> & {
  hasRules: boolean;
  rootGroup: { id: string; combinator: 'and' | 'or'; rules: unknown[] } | undefined;
  fieldsComputed: FieldMetadata[];
  validationErrors: unknown[];
  addFirstRule(): void;
  clearAll(): void;
  onAddRule(event: { parentId: string; rule: Record<string, unknown> }): void;
  onAddGroup(parentId: string): void;
  onRemoveItem(id: string): void;
  onUpdateRule(event: { id: string; updates: Record<string, unknown> }): void;
  onUpdateCombinator(event: { id: string; combinator: 'and' | 'or' }): void;
};

describe('QueryBuilder（真实组件）', () => {
  function render(
    inputs: Partial<{ fields: FieldMetadata[]; initialQuery: AiaoRxQueryOutput<Record<string, unknown>> }> = {}
  ) {
    const wrapper = mount(QueryBuilder, {
      props: {
        fields: inputs.fields ?? FIELDS,
        ...(inputs.initialQuery ? { initialQuery: inputs.initialQuery } : {})
      }
    });
    return { wrapper, vm: wrapper.vm as unknown as QueryBuilderVM };
  }

  let host: ReturnType<typeof render>;

  beforeEach(() => {
    host = render();
  });

  it('无规则时渲染空态与「添加第一个条件」按钮', () => {
    expect(host.vm.hasRules).toBeFalsy();
    const text = host.wrapper.element.textContent as string;
    expect(text).toContain('还没有任何查询条件');
    expect(text).toContain('添加第一个条件');
  });

  it('平铺条件：没有且 / 或切换、分组、收起与拖动，重复的条件不通过（US-551）', async () => {
    const { wrapper, vm } = render({
      initialQuery: {
        combinator: 'and',
        rules: [
          { field: 'title', operator: '=', value: 'a' },
          { field: 'title', operator: '=', value: 'b' }
        ]
      }
    });
    await nextTick();
    const buttons = () => wrapper.findAll('[data-rx-group-toolbar] button').map(button => button.text());
    expect(buttons()).toEqual(['AND', 'OR', '', '+ 条件', '+ 分组']);
    expect(wrapper.findAll('[draggable="true"]')).toHaveLength(2);
    expect(vm.validationErrors).toEqual([]);

    await wrapper.setProps({ flat: true });
    expect(buttons()).toEqual(['+ 条件']);
    expect(wrapper.findAll('[draggable="true"]')).toHaveLength(0);
    expect(vm.validationErrors).toEqual([expect.objectContaining({ rule: 'duplicate', field: 'title' })]);
  });

  it('fields 优先于 schema', () => {
    const wrapper = mount(QueryBuilder, {
      props: {
        fields: FIELDS,
        schema: { entityName: 'x', fields: [{ name: 'other', type: 'string', displayName: '其他' }] }
      }
    });

    expect((wrapper.vm as unknown as QueryBuilderVM).fieldsComputed.map(f => f.name)).toEqual([
      'title',
      'views',
      'published'
    ]);
  });

  it('未传 fields 时回退到 schema.fields', () => {
    const wrapper = mount(QueryBuilder, {
      props: {
        schema: { entityName: 'x', fields: [{ name: 'fromSchema', type: 'string', displayName: '来自Schema' }] }
      }
    });

    expect((wrapper.vm as unknown as QueryBuilderVM).fieldsComputed.map(f => f.name)).toEqual(['fromSchema']);
  });

  it('addFirstRule 用首个字段建规则，hasRules 转真并渲染规则区', async () => {
    host.vm.addFirstRule();
    await host.wrapper.vm.$nextTick();

    expect(host.vm.hasRules).toBe(true);
    expect(host.vm.rootGroup?.rules.length).toBe(1);
    expect(host.wrapper.element.textContent).not.toContain('还没有任何查询条件');
  });

  it('规则变化时 emit AiaoRX 查询结构', async () => {
    host.vm.addFirstRule();
    await host.wrapper.vm.$nextTick();

    // emit 由 watch 驱动，必须先 nextTick 才能拿到最新一次
    const last = host.wrapper.emitted('queryChange')?.at(-1)?.[0] as AiaoRxQueryOutput<Record<string, unknown>>;
    expect(last?.combinator).toBe('and');
    expect(last?.rules.length).toBe(1);
    expect(last?.rules[0]).toMatchObject({ field: 'title', operator: '=' });
  });

  it('boolean 字段的首规则默认值为 false，关系字段用 exists 操作符', async () => {
    const boolFirst = render({ fields: [FIELDS[2], FIELDS[0]] });
    boolFirst.vm.addFirstRule();
    await boolFirst.wrapper.vm.$nextTick();
    const boolQuery = boolFirst.wrapper.emitted('queryChange')?.at(-1)?.[0] as AiaoRxQueryOutput<
      Record<string, unknown>
    >;
    expect(boolQuery?.rules[0]).toMatchObject({ field: 'published', value: false });

    const relationFirst = render({
      fields: [{ name: 'author', type: 'string', isRelation: true } as FieldMetadata]
    });
    relationFirst.vm.addFirstRule();
    await relationFirst.wrapper.vm.$nextTick();
    const relQuery = relationFirst.wrapper.emitted('queryChange')?.at(-1)?.[0] as AiaoRxQueryOutput<
      Record<string, unknown>
    >;
    expect(relQuery?.rules[0]).toMatchObject({ operator: 'exists' });
  });

  it('fields 为空时 addFirstRule 是 no-op', () => {
    const empty = render({ fields: [] });
    empty.vm.addFirstRule();

    expect(empty.vm.hasRules).toBeFalsy();
  });

  it('clearAll 清空全部规则', async () => {
    host.vm.addFirstRule();
    host.vm.onAddRule({
      parentId: host.vm.rootGroup!.id,
      rule: { field: 'views', operator: '=', value: 1 }
    });
    expect(host.vm.rootGroup?.rules.length).toBe(2);

    host.vm.clearAll();
    await host.wrapper.vm.$nextTick();
    expect(host.vm.hasRules).toBeFalsy();
  });

  it('Escape 不清空条件，也不拦截（交给外层弹层关闭）', async () => {
    const dom = mount(QueryBuilder, { attachTo: document.body, props: { fields: FIELDS } });
    dom.vm.addFirstRule();
    await nextTick();
    const builder = dom.element as HTMLElement;
    const picker = builder.querySelector('.rx-query-rule [data-rx-query-picker]') as HTMLElement;
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    picker.dispatchEvent(event);
    await nextTick();
    expect(event.defaultPrevented).toBe(false);
    expect(builder.querySelectorAll('.rx-query-rule')).toHaveLength(1);
    dom.unmount();
  });

  it('标题栏（标题、条件数、清空）在滚动区之外，固定在顶部', async () => {
    host.vm.addFirstRule();
    await nextTick();
    host.wrapper
      .findAll('button')
      .find(button => button.text().includes('+ 条件'))!
      .element.click();
    await nextTick();
    const header = host.wrapper.element.querySelector('[data-rx-query-header]') as HTMLElement;
    const scroll = host.wrapper.element.querySelector('[data-rx-query-scroll]') as HTMLElement;
    expect(header.textContent).toContain('查询条件');
    expect(header.querySelector('[data-rx-rule-count]')?.textContent?.trim()).toBe('2');
    expect(header.querySelector('[aria-label="清空所有查询条件"]')).toBeTruthy();
    expect(scroll.contains(header)).toBe(false);
    expect(scroll.classList.contains('overflow-y-auto')).toBe(true);
    expect(scroll.querySelectorAll('.rx-query-rule')).toHaveLength(2);
  });

  it('根分组的工具栏（且 / 或、+ 条件、+ 分组）在滚动区里吸顶', async () => {
    host.vm.addFirstRule();
    await nextTick();
    const rootToolbar = host.wrapper.element.querySelector('[data-rx-group-toolbar]') as HTMLElement;
    expect(rootToolbar.textContent).toContain('+ 条件');
    expect(rootToolbar.classList.contains('sticky')).toBe(true);
    expect(rootToolbar.classList.contains('top-0')).toBe(true);
  });

  it('新增条件后聚焦它的字段选择器', async () => {
    const dom = mount(QueryBuilder, { attachTo: document.body, props: { fields: FIELDS } });
    dom.vm.addFirstRule();
    await nextTick();
    dom
      .findAll('button')
      .find(button => button.text().includes('+ 条件'))!
      .element.click();
    await nextTick();
    const newest = dom.findAll('.rx-query-rule').at(-1)!.element;
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(newest.querySelector('[data-rx-query-picker]'));
    });
    dom.unmount();
  });

  it('onAddGroup 建子组，onRemoveItem 删掉它', () => {
    host.vm.addFirstRule();
    const rootId = host.vm.rootGroup!.id;
    host.vm.onAddGroup(rootId);
    expect(host.vm.rootGroup?.rules.length).toBe(2);

    const added = host.vm.rootGroup!.rules.at(-1) as { id: string };
    host.vm.onRemoveItem(added.id);
    expect(host.vm.rootGroup?.rules.length).toBe(1);
  });

  it('onUpdateRule 改字段与操作符后反映到 emit 的查询里', async () => {
    host.vm.addFirstRule();
    const ruleId = (host.vm.rootGroup!.rules[0] as { id: string }).id;

    host.vm.onUpdateRule({ id: ruleId, updates: { field: 'views', operator: '>', value: 10 } });
    await host.wrapper.vm.$nextTick();

    const last = host.wrapper.emitted('queryChange')?.at(-1)?.[0] as AiaoRxQueryOutput<Record<string, unknown>>;
    expect(last?.rules[0]).toMatchObject({ field: 'views', operator: '>', value: 10 });
  });

  it('onUpdateCombinator 把根组切换为 or', async () => {
    host.vm.addFirstRule();
    host.vm.onUpdateCombinator({ id: host.vm.rootGroup!.id, combinator: 'or' });
    await host.wrapper.vm.$nextTick();

    expect(host.vm.rootGroup?.combinator).toBe('or');
    const last = host.wrapper.emitted('queryChange')?.at(-1)?.[0] as AiaoRxQueryOutput<Record<string, unknown>>;
    expect(last?.combinator).toBe('or');
  });

  it('initialQuery 载入既有条件', () => {
    const { vm } = render({
      initialQuery: {
        combinator: 'and',
        rules: [{ field: 'title', operator: '=', value: 'hello' }]
      } as AiaoRxQueryOutput<Record<string, unknown>>
    });

    expect(vm.hasRules).toBe(true);
    expect(vm.rootGroup?.rules.length).toBe(1);
  });

  it('宿主换了 initialQuery 引用：载入新查询并只对外发一次，同一引用再设置不覆盖用户编辑', async () => {
    const titleQuery = (value: string) =>
      ({ combinator: 'and', rules: [{ field: 'title', operator: '=', value }] }) as AiaoRxQueryOutput<
        Record<string, unknown>
      >;
    const replaced = titleQuery('replaced');
    const { wrapper, vm } = render({ initialQuery: titleQuery('hello') });
    const emitted = () => (wrapper.emitted('queryChange') ?? []).map(args => args[0] as AiaoRxQueryOutput<object>);
    const before = emitted().length;

    await wrapper.setProps({ initialQuery: replaced });

    expect(vm.rootGroup?.rules[0]).toMatchObject({ value: 'replaced' });
    expect(
      emitted()
        .slice(before)
        .map(query => query.rules)
    ).toEqual([replaced.rules]);

    const ruleId = (vm.rootGroup!.rules[0] as { id: string }).id;
    vm.onUpdateRule({ id: ruleId, updates: { value: 'edited' } });
    await wrapper.setProps({ initialQuery: replaced });
    expect(vm.rootGroup?.rules[0]).toMatchObject({ value: 'edited' });
  });

  it('销毁组件销毁服务后不再抛错', () => {
    host.vm.addFirstRule();
    expect(() => host.wrapper.unmount()).not.toThrow();
  });

  describe('挂载时 queryChange / validationChange 各发一次（与 Angular / React 同口径）', () => {
    it('未传 initialQuery：发空查询与合法的校验结果', async () => {
      const { wrapper } = render();
      await nextTick();

      expect(wrapper.emitted('queryChange')).toEqual([[{ combinator: 'and', rules: [] }]]);
      expect(wrapper.emitted('validationChange')).toEqual([[{ valid: true }]]);
    });

    it('传入 initialQuery：发载入后的查询与它按字段校验的结果，不先发空查询', async () => {
      const initial = {
        combinator: 'or',
        rules: [
          { field: 'title', operator: '=', value: 'hello' },
          { field: 'missing', operator: '=', value: 'x' }
        ]
      } as AiaoRxQueryOutput<Record<string, unknown>>;
      const { wrapper } = render({ initialQuery: initial });
      await nextTick();

      expect(wrapper.emitted('queryChange')).toEqual([[initial]]);
      expect(wrapper.emitted('validationChange')).toEqual([
        [{ valid: false, errors: [expect.objectContaining({ field: 'missing', rule: 'fieldExists' })] }]
      ]);
    });
  });

  describe('字段集合变化（含清空）同步给服务', () => {
    const TITLE_OK = {
      combinator: 'and',
      rules: [{ field: 'title', operator: '=', value: 'ok' }]
    } as AiaoRxQueryOutput<Record<string, unknown>>;
    const SCHEMA: SchemaInfo = { entityName: 'Post', fields: [FIELDS[0]] };

    function renderWith(props: { fields?: FieldMetadata[]; schema?: SchemaInfo }) {
      const wrapper = mount(QueryBuilder, { props: { ...props, initialQuery: TITLE_OK } });
      const vm = wrapper.vm as unknown as QueryBuilderVM;
      const validations = (): ValidationResult[] =>
        (wrapper.emitted('validationChange') ?? []).map(args => args[0] as ValidationResult);
      const queryCount = (): number => (wrapper.emitted('queryChange') ?? []).length;
      return { wrapper, vm, validations, queryCount };
    }

    /** 最近一次 validationChange 是否报了 title 的 fieldExists（界面错误列表同步）。 */
    const titleMissing = (host: ReturnType<typeof renderWith>): boolean =>
      host.validations().at(-1)?.valid === false &&
      host.vm.validationErrors.some(error => {
        const { field, rule } = error as { field: string; rule: string };
        return field === 'title' && rule === 'fieldExists';
      });

    it('fields 由非空切空：既有规则立即失效且后续改规则仍按空字段集校验，恢复后转回合法；全程不多发查询', async () => {
      const host = renderWith({ fields: [FIELDS[0]] });
      await nextTick();
      expect(host.vm.validationErrors).toEqual([]);
      const queryCount = host.queryCount();

      await host.wrapper.setProps({ fields: [] });

      expect(host.vm.fieldsComputed).toEqual([]);
      expect(titleMissing(host)).toBe(true);
      expect(host.queryCount()).toBe(queryCount);

      const ruleId = (host.vm.rootGroup!.rules[0] as { id: string }).id;
      host.vm.onUpdateRule({ id: ruleId, updates: { value: 'changed' } });
      await nextTick();
      expect(titleMissing(host)).toBe(true);
      const afterEdit = host.queryCount();

      await host.wrapper.setProps({ fields: [FIELDS[0]] });

      expect(host.validations().at(-1)?.valid).toBe(true);
      expect(host.vm.validationErrors).toEqual([]);
      expect(host.queryCount()).toBe(afterEdit);
    });

    it('schema 由有值切 undefined（未传 fields）：同样立即失效，恢复后转回合法', async () => {
      const host = renderWith({ schema: SCHEMA });
      await nextTick();
      expect(host.vm.validationErrors).toEqual([]);
      const queryCount = host.queryCount();

      await host.wrapper.setProps({ schema: undefined });

      expect(titleMissing(host)).toBe(true);

      await host.wrapper.setProps({ schema: SCHEMA });

      expect(host.validations().at(-1)?.valid).toBe(true);
      expect(host.queryCount()).toBe(queryCount);
    });
  });
});

describe('QueryBuilder 的校验文案跟随应用语言（与 headless 控制器同一机制）', () => {
  it('切换语言后已显示的校验文案换成新语言，查询输出不变', async () => {
    const runtime = new I18n({
      locale: 'zh-Hans',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const validations: ValidationResult[] = [];
    const queries: unknown[] = [];
    const Host = defineComponent({
      setup() {
        provideI18n(runtime);
        return () =>
          h(QueryBuilder, {
            fields: FIELDS,
            initialQuery: { combinator: 'and', rules: [{ field: 'title', operator: 'contains', value: '' }] },
            onValidationChange: (result: ValidationResult) => validations.push(result),
            onQueryChange: (query: unknown) => queries.push(query)
          });
      }
    });
    const wrapper = mount(Host);
    await nextTick();
    const message = (): string => validations.at(-1)?.errors?.[0]?.message ?? '';
    expect(message()).toContain('需要提供一个值');
    const queryCount = queries.length;

    await runtime.setLocale('en');
    await nextTick();
    expect(message()).toContain('requires a value');
    expect(queries).toHaveLength(queryCount);
    wrapper.unmount();
    runtime.destroy();
  });
});
