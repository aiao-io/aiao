import { useI18n, useI18nRuntime } from '@aiao/rx-i18n-react';
import { useEntityForm } from '@aiao/rx-model-react/headless';
import { useAiaoRx } from '@aiao/rx-react';
import { useMemo, useState } from 'react';
import { createBlankArticle, createFields, errorMessage } from './article-model';
import { FieldRow, fieldId, useFieldInputs } from './field-controls';

/** 新建文章表单：字段、校验与提交都来自 `useEntityForm`，控件与布局是本页自己的；校验文案用应用的 i18n 运行时。 */
export function ArticleForm({
  onCreate
}: {
  onCreate(data: Record<string, unknown>): Promise<unknown>;
}): React.JSX.Element {
  const { t } = useI18n();
  const i18n = useI18nRuntime();
  const rx = useAiaoRx();
  const blank = useMemo(() => createBlankArticle(rx), [rx]);
  const { controller, snapshot } = useEntityForm({ fields: createFields, data: blank, mode: 'create', i18n });
  const inputs = useFieldInputs(controller);
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    inputs.markAttempted();
    const result = controller.submit();
    if (!result.valid) {
      const [first] = result.result.errors;
      if (first) document.getElementById(fieldId('hl-form', first.field))?.focus();
      return;
    }
    try {
      await onCreate(result.data);
      setFailure(null);
      controller.cancel();
    } catch (error) {
      setFailure(errorMessage(error));
    }
  };

  return (
    <section className='hl-section' aria-labelledby='hl-form-title' data-testid='headless-form'>
      <h2 id='hl-form-title'>{t('page.headless.newArticle')}</h2>
      <form noValidate onSubmit={event => void submit(event)} aria-labelledby='hl-form-title'>
        {snapshot.fieldStates.map(state => (
          <FieldRow key={state.config.field} idPrefix='hl-form' state={state} inputs={inputs} />
        ))}
        <div className='hl-actions'>
          <button type='submit'>{t('page.headless.submit')}</button>
          <button type='button' onClick={() => controller.cancel()}>
            {t('common.cancel')}
          </button>
        </div>
        <p role='status' data-testid='form-state'>
          {snapshot.dirty ? t('page.headless.dirtyState') : t('page.headless.cleanState')}
        </p>
        {failure && (
          <p className='hl-error' role='alert' data-testid='form-failure'>
            {failure}
          </p>
        )}
      </form>
    </section>
  );
}
