/**
 * React 最小示例（US-403 AC#18）：只经公开入口消费 headless 能力，普通 CSS，没有 Tailwind / daisyUI。
 *
 * 表单录入、查询筛选、列表与详情编辑的状态和动作来自 `@aiao/rx-model-react/headless`，
 * 联动规则来自 `@aiao/rx-model/headless`；DOM、控件与外观都是示例自己的。
 */
import { useEntityDetail, useEntityForm, useEntityList, useQueryBuilder } from '@aiao/rx-model-react/headless';
import {
  defaultQueryRule,
  isRuleGroup,
  queryRuleFieldChange,
  queryRuleOperatorChange,
  type EntityFormController,
  type EntityFormFieldSnapshot,
  type QueryBuilderRule
} from '@aiao/rx-model/headless';
import { StrictMode, useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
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

/** 控件回显用户键入的原始文本；控制器发出 reset / cancelled 时清空。 */
function useRawInputs(controller: EntityFormController) {
  const [raw, setRaw] = useState<Record<string, string>>({});
  useEffect(
    () =>
      controller.subscribe((_snapshot, event) => {
        if (event.type === 'reset' || event.type === 'cancelled') setRaw({});
      }),
    [controller]
  );
  return {
    raw,
    input(field: string, value: string): void {
      setRaw(previous => ({ ...previous, [field]: value }));
      controller.setField(field, value);
    }
  };
}

function FieldRow(props: {
  prefix: string;
  state: EntityFormFieldSnapshot;
  raw: Record<string, string>;
  showErrors: boolean;
  onInput(field: string, value: string): void;
}): React.JSX.Element {
  const { prefix, state, raw, showErrors, onInput } = props;
  const { field, displayName, required } = state.config;
  const id = `${prefix}-${field}`;
  const error = state.error !== undefined && (showErrors || field in raw) ? state.error.message : undefined;
  return (
    <div className='ex-field'>
      <label htmlFor={id}>{displayName}</label>
      <input
        id={id}
        value={raw[field] ?? state.displayValue}
        disabled={state.readonly}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={event => onInput(field, event.target.value)}
      />
      {error && (
        <p className='ex-error' id={`${id}-error`} data-testid={`${prefix}-error-${field}`}>
          {error}
        </p>
      )}
    </div>
  );
}

function ArticleForm({ onCreate }: { onCreate(data: Record<string, unknown>): Promise<unknown> }): React.JSX.Element {
  const { controller, snapshot } = useEntityForm({ fields: articleFields, data: blankArticle, mode: 'create' });
  const inputs = useRawInputs(controller);
  const [attempted, setAttempted] = useState(false);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const result = controller.submit();
    if (!result.valid) {
      setAttempted(true);
      const first = result.result.errors[0];
      if (first) document.getElementById(`form-${first.field}`)?.focus();
      return;
    }
    await onCreate(result.data);
    setAttempted(false);
    controller.cancel();
  };

  return (
    <section className='ex-section' data-testid='form' aria-labelledby='form-heading'>
      <h2 id='form-heading'>新建文章</h2>
      <form noValidate onSubmit={event => void submit(event)}>
        {snapshot.fieldStates.map(state => (
          <FieldRow
            key={state.config.field}
            prefix='form'
            state={state}
            raw={inputs.raw}
            showErrors={attempted}
            onInput={inputs.input}
          />
        ))}
        <div className='ex-actions'>
          <button type='submit'>提交</button>
        </div>
      </form>
    </section>
  );
}

function RuleRow({
  rule,
  onChange,
  onRemove
}: {
  rule: QueryBuilderRule;
  onChange(updates: Partial<Omit<QueryBuilderRule, 'id'>>): void;
  onRemove(): void;
}): React.JSX.Element {
  return (
    <div className='ex-rule' data-testid='rule'>
      <select
        aria-label='字段'
        value={rule.field}
        onChange={event => onChange(queryRuleFieldChange(queryFields, event.target.value))}
      >
        {queryFields.map(field => (
          <option key={field.name} value={field.name}>
            {field.displayName}
          </option>
        ))}
      </select>
      <select
        aria-label='操作符'
        value={rule.operator}
        onChange={event => onChange(queryRuleOperatorChange(event.target.value))}
      >
        {queryOperators.map(operator => (
          <option key={operator} value={operator}>
            {operator}
          </option>
        ))}
      </select>
      <input
        aria-label='值'
        value={String(rule.value ?? '')}
        onChange={event => onChange({ value: toQueryValue(rule.field, event.target.value) })}
      />
      <button type='button' onClick={onRemove}>
        删除条件
      </button>
    </div>
  );
}

function QueryPanel({ onApply }: { onApply(query: unknown): void }): React.JSX.Element {
  const { controller, snapshot } = useQueryBuilder({ fields: queryFields });
  const root = snapshot.state.rootGroup;
  return (
    <section className='ex-section' data-testid='query' aria-labelledby='query-heading'>
      <h2 id='query-heading'>筛选</h2>
      {root.rules.map(item =>
        isRuleGroup(item) ? null : (
          <RuleRow
            key={item.id}
            rule={item}
            onChange={updates => controller.updateRule(item.id, updates)}
            onRemove={() => controller.remove(item.id)}
          />
        )
      )}
      <div className='ex-actions'>
        <button type='button' onClick={() => controller.addRule(root.id, defaultQueryRule(queryFields[0]!))}>
          添加条件
        </button>
        <button type='button' disabled={!snapshot.valid} onClick={() => onApply(controller.toAiaoRxQuery())}>
          应用筛选
        </button>
      </div>
      <output data-testid='query-output'>{JSON.stringify(snapshot.query)}</output>
    </section>
  );
}

function DetailDialog({
  article,
  onSave,
  onClose
}: {
  article: Article;
  onSave(id: string, changes: Record<string, unknown>): Promise<unknown>;
  onClose(): void;
}): React.JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { controller, snapshot } = useEntityDetail({ fields: articleFields, mode: 'edit', entity: article });
  const inputs = useRawInputs(controller.form);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const result = await controller.save(async ({ changes }) => {
      await onSave(article.id, changes);
    });
    if (result.valid) onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className='ex-dialog'
      aria-labelledby='detail-heading'
      data-testid='detail'
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
    >
      <form noValidate onSubmit={event => void save(event)}>
        <h2 id='detail-heading'>编辑文章</h2>
        {snapshot.form.fieldStates.map(state => (
          <FieldRow
            key={state.config.field}
            prefix='detail'
            state={state}
            raw={inputs.raw}
            showErrors
            onInput={inputs.input}
          />
        ))}
        <div className='ex-actions'>
          <button type='submit' disabled={snapshot.saving}>
            保存
          </button>
          <button type='button' onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </dialog>
  );
}

function App(): React.JSX.Element {
  const [query, setQuery] = useState<unknown>(undefined);
  const { controller: list, snapshot } = useEntityList<Article>({ ...articleSource, query });
  const [editing, setEditing] = useState<Article | null>(null);
  const requestKey = JSON.stringify([snapshot.query, snapshot.sorts, snapshot.page]);

  useEffect(() => {
    void list.refresh();
  }, [list, requestKey]);

  return (
    <main className='ex-page' data-testid='app'>
      <h1>文章管理（React headless 示例）</h1>
      <ArticleForm onCreate={data => list.create(data)} />
      <QueryPanel onApply={setQuery} />
      <section className='ex-section' data-testid='list' aria-labelledby='list-heading'>
        <h2 id='list-heading'>文章（{snapshot.total ?? snapshot.records.length}）</h2>
        <table className='ex-table'>
          <thead>
            <tr>
              <th scope='col'>标题</th>
              <th scope='col'>浏览量</th>
              <th scope='col'>操作</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.records.map(record => (
              <tr key={record.id} data-testid='row'>
                <td>{record.title}</td>
                <td>{record.views}</td>
                <td>
                  <button type='button' onClick={() => setEditing(record)}>
                    编辑 {record.title}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {editing && (
        <DetailDialog
          article={editing}
          onSave={(id, changes) => list.update(id, changes)}
          onClose={() => setEditing(null)}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
