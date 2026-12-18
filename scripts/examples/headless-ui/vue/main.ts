/**
 * Vue 最小示例（US-403 AC#18）：只经公开入口消费 headless 能力，普通 CSS，没有 Tailwind / daisyUI。
 *
 * 表单录入、查询筛选、列表与详情编辑的状态和动作来自 `@aiao/rx-model-vue/headless`，
 * 联动规则来自 `@aiao/rx-model/headless`；DOM、控件与外观都是示例自己的（渲染函数，不需要 SFC 编译）。
 */
import { useEntityDetail, useEntityForm, useEntityList, useQueryBuilder } from '@aiao/rx-model-vue/headless';
import {
  defaultQueryRule,
  isRuleGroup,
  queryRuleFieldChange,
  queryRuleOperatorChange,
  type EntityFormController,
  type EntityFormFieldSnapshot,
  type QueryBuilderRule
} from '@aiao/rx-model/headless';
import {
  createApp,
  defineComponent,
  h,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  shallowRef,
  watch,
  type PropType,
  type VNode
} from 'vue';
import '../shared/app.css';
import {
  articleFields,
  articleSource,
  blankArticle,
  queryFields,
  queryOperators,
  toQueryValue,
  type Article
} from '../shared/articles';

const targetValue = (event: Event): string => (event.target as HTMLInputElement | HTMLSelectElement).value;

/** 控件回显用户键入的原始文本；控制器发出 reset / cancelled 时清空。 */
function useRawInputs(controller: EntityFormController) {
  const raw = ref<Record<string, string>>({});
  const stop = controller.subscribe((_snapshot, event) => {
    if (event.type === 'reset' || event.type === 'cancelled') raw.value = {};
  });
  onUnmounted(stop);
  return {
    raw,
    input(field: string, value: string): void {
      raw.value = { ...raw.value, [field]: value };
      controller.setField(field, value);
    }
  };
}

function fieldRow(
  prefix: string,
  state: EntityFormFieldSnapshot,
  raw: Record<string, string>,
  showErrors: boolean,
  onInput: (field: string, value: string) => void
): VNode {
  const { field, displayName, required } = state.config;
  const id = `${prefix}-${field}`;
  const error = state.error !== undefined && (showErrors || field in raw) ? state.error.message : undefined;
  return h('div', { class: 'ex-field', key: field }, [
    h('label', { for: id }, displayName),
    h('input', {
      id,
      value: raw[field] ?? state.displayValue,
      disabled: state.readonly,
      'aria-required': required ? 'true' : undefined,
      'aria-invalid': error ? 'true' : undefined,
      'aria-describedby': error ? `${id}-error` : undefined,
      onInput: (event: Event) => onInput(field, targetValue(event))
    }),
    error ? h('p', { class: 'ex-error', id: `${id}-error`, 'data-testid': `${prefix}-error-${field}` }, error) : null
  ]);
}

const ArticleForm = defineComponent({
  props: {
    onCreate: { type: Function as PropType<(data: Record<string, unknown>) => Promise<unknown>>, required: true }
  },
  setup(props) {
    const { controller, snapshot } = useEntityForm({ fields: articleFields, data: blankArticle, mode: 'create' });
    const inputs = useRawInputs(controller);
    const attempted = ref(false);

    const submit = async (event: Event): Promise<void> => {
      event.preventDefault();
      const result = controller.submit();
      if (!result.valid) {
        attempted.value = true;
        const first = result.result.errors[0];
        if (first) document.getElementById(`form-${first.field}`)?.focus();
        return;
      }
      await props.onCreate(result.data);
      attempted.value = false;
      controller.cancel();
    };

    return () =>
      h('section', { class: 'ex-section', 'data-testid': 'form', 'aria-labelledby': 'form-heading' }, [
        h('h2', { id: 'form-heading' }, '新建文章'),
        h('form', { novalidate: true, onSubmit: (event: Event) => void submit(event) }, [
          ...snapshot.value.fieldStates.map(state =>
            fieldRow('form', state, inputs.raw.value, attempted.value, inputs.input)
          ),
          h('div', { class: 'ex-actions' }, [h('button', { type: 'submit' }, '提交')])
        ])
      ]);
  }
});

const QueryPanel = defineComponent({
  props: {
    onApply: { type: Function as PropType<(query: unknown) => void>, required: true }
  },
  setup(props) {
    const { controller, snapshot } = useQueryBuilder({ fields: queryFields });

    const ruleRow = (rule: QueryBuilderRule): VNode =>
      h('div', { class: 'ex-rule', 'data-testid': 'rule', key: rule.id }, [
        h(
          'select',
          {
            'aria-label': '字段',
            value: rule.field,
            onChange: (event: Event) =>
              controller.updateRule(rule.id, queryRuleFieldChange(queryFields, targetValue(event)))
          },
          queryFields.map(field => h('option', { key: field.name, value: field.name }, field.displayName))
        ),
        h(
          'select',
          {
            'aria-label': '操作符',
            value: rule.operator,
            onChange: (event: Event) => controller.updateRule(rule.id, queryRuleOperatorChange(targetValue(event)))
          },
          queryOperators.map(operator => h('option', { key: operator, value: operator }, operator))
        ),
        h('input', {
          'aria-label': '值',
          value: String(rule.value ?? ''),
          onInput: (event: Event) =>
            controller.updateRule(rule.id, { value: toQueryValue(rule.field, targetValue(event)) })
        }),
        h('button', { type: 'button', onClick: () => controller.remove(rule.id) }, '删除条件')
      ]);

    return () => {
      const root = snapshot.value.state.rootGroup;
      return h('section', { class: 'ex-section', 'data-testid': 'query', 'aria-labelledby': 'query-heading' }, [
        h('h2', { id: 'query-heading' }, '筛选'),
        ...root.rules.map(item => (isRuleGroup(item) ? null : ruleRow(item))),
        h('div', { class: 'ex-actions' }, [
          h(
            'button',
            { type: 'button', onClick: () => controller.addRule(root.id, defaultQueryRule(queryFields[0]!)) },
            '添加条件'
          ),
          h(
            'button',
            {
              type: 'button',
              disabled: !snapshot.value.valid,
              onClick: () => props.onApply(controller.toAiaoRxQuery())
            },
            '应用筛选'
          )
        ]),
        h('output', { 'data-testid': 'query-output' }, JSON.stringify(snapshot.value.query))
      ]);
    };
  }
});

const DetailDialog = defineComponent({
  props: {
    article: { type: Object as PropType<Article>, required: true },
    onSave: {
      type: Function as PropType<(id: string, changes: Record<string, unknown>) => Promise<unknown>>,
      required: true
    },
    onClose: { type: Function as PropType<() => void>, required: true }
  },
  setup(props) {
    const dialog = ref<HTMLDialogElement | null>(null);
    const { controller, snapshot } = useEntityDetail({ fields: articleFields, mode: 'edit', entity: props.article });
    const inputs = useRawInputs(controller.form);
    onMounted(() => dialog.value?.showModal());

    const save = async (event: Event): Promise<void> => {
      event.preventDefault();
      const result = await controller.save(async ({ changes }) => {
        await props.onSave(props.article.id, changes);
      });
      if (result.valid) props.onClose();
    };

    return () =>
      h(
        'dialog',
        {
          ref: dialog,
          class: 'ex-dialog',
          'aria-labelledby': 'detail-heading',
          'data-testid': 'detail',
          onCancel: (event: Event) => {
            event.preventDefault();
            props.onClose();
          }
        },
        [
          h('form', { novalidate: true, onSubmit: (event: Event) => void save(event) }, [
            h('h2', { id: 'detail-heading' }, '编辑文章'),
            ...snapshot.value.form.fieldStates.map(state =>
              fieldRow('detail', state, inputs.raw.value, true, inputs.input)
            ),
            h('div', { class: 'ex-actions' }, [
              h('button', { type: 'submit', disabled: snapshot.value.saving }, '保存'),
              h('button', { type: 'button', onClick: () => props.onClose() }, '取消')
            ])
          ])
        ]
      );
  }
});

const App = defineComponent({
  setup() {
    const filter = shallowRef<unknown>(undefined);
    const { controller: list, snapshot } = useEntityList<Article>(reactive({ ...articleSource, query: filter }));
    const editing = shallowRef<Article | null>(null);
    watch(
      () => JSON.stringify([snapshot.value.query, snapshot.value.sorts, snapshot.value.page]),
      () => void list.refresh(),
      { immediate: true }
    );

    return () =>
      h('main', { class: 'ex-page', 'data-testid': 'app' }, [
        h('h1', '文章管理（Vue headless 示例）'),
        h(ArticleForm, { onCreate: (data: Record<string, unknown>) => list.create(data) }),
        h(QueryPanel, {
          onApply: (query: unknown) => {
            filter.value = query;
          }
        }),
        h('section', { class: 'ex-section', 'data-testid': 'list', 'aria-labelledby': 'list-heading' }, [
          h('h2', { id: 'list-heading' }, `文章（${snapshot.value.total ?? snapshot.value.records.length}）`),
          h('table', { class: 'ex-table' }, [
            h('thead', [
              h('tr', [
                h('th', { scope: 'col' }, '标题'),
                h('th', { scope: 'col' }, '浏览量'),
                h('th', { scope: 'col' }, '操作')
              ])
            ]),
            h(
              'tbody',
              snapshot.value.records.map(record =>
                h('tr', { key: record.id, 'data-testid': 'row' }, [
                  h('td', record.title),
                  h('td', String(record.views)),
                  h('td', [
                    h(
                      'button',
                      {
                        type: 'button',
                        onClick: () => {
                          editing.value = record;
                        }
                      },
                      `编辑 ${record.title}`
                    )
                  ])
                ])
              )
            )
          ])
        ]),
        editing.value ?
          h(DetailDialog, {
            key: editing.value.id,
            article: editing.value,
            onSave: (id: string, changes: Record<string, unknown>) => list.update(id, changes),
            onClose: () => {
              editing.value = null;
            }
          })
        : null
      ]);
  }
});

createApp(App).mount('#app');
