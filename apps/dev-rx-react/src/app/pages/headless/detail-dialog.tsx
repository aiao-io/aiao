import { useI18n, useI18nRuntime } from '@aiao/rx-i18n-react';
import { useEntityDetail } from '@aiao/rx-model-react/headless';
import type { EntityDetailControllerOptions } from '@aiao/rx-model/headless';
import { useAiaoRx } from '@aiao/rx-react';
import { useEffect, useMemo, useRef } from 'react';
import {
  buildEditFields,
  createBlankArticle,
  createFields,
  detailTabs,
  errorMessage,
  type DetailData,
  type DetailResult,
  type DetailSaveResult
} from './article-model';
import { FieldRow, useFieldInputs } from './field-controls';

/**
 * 自有弹窗外壳 + 详情控制器：草稿、Tab、保存与取消来自 `useEntityDetail`，
 * 焦点约束与关闭后的焦点恢复交给原生 `<dialog>.showModal()`。
 */
export function DetailDialog({
  data,
  onSave,
  onClose
}: {
  data: DetailData;
  onSave(result: DetailSaveResult): Promise<void>;
  onClose(result: DetailResult): void;
}): React.JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null);
  /** 本弹窗还挂着且没被取消：页面的弹窗控制器长期存在，旧弹窗迟到的保存不能关掉随后打开的新弹窗 */
  const activeRef = useRef(false);
  const creating = data.mode === 'create';
  const { t } = useI18n();
  const i18n = useI18nRuntime();
  const rx = useAiaoRx();
  // 弹窗每次打开都是新实例：系统字段名按打开时的应用语言翻译，新建的基线来自实例化的草稿
  const options = useMemo<EntityDetailControllerOptions>(
    () =>
      data.mode === 'create' ?
        { fields: createFields, mode: 'create', tabs: detailTabs.slice(0, 1), i18n, data: createBlankArticle(rx) }
      : { fields: buildEditFields(i18n), mode: 'edit', tabs: detailTabs, i18n, entity: data.record },
    [data, i18n, rx]
  );
  const { controller, snapshot } = useEntityDetail(options);
  const inputs = useFieldInputs(controller.form);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // 弹窗随组件卸载，浏览器不会替我们把焦点还给打开它的元素：自己记下并在关闭时恢复
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    activeRef.current = true;
    dialog.showModal();
    return () => {
      activeRef.current = false;
      dialog.close();
      opener?.focus();
    };
  }, []);

  const save = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    inputs.markAttempted();
    try {
      const result = await controller.save(onSave);
      // 与 Angular output / Vue emit 在组件销毁后不再派发同一口径
      if (result.valid && activeRef.current) onClose('saved');
    } catch {
      // 失败原因已在 snapshot.error 暴露，弹窗保持打开让用户修正
    }
  };

  const cancel = (): void => {
    activeRef.current = false;
    controller.cancel();
    onClose('cancelled');
  };

  const active = snapshot.activeTab;
  return (
    <dialog
      ref={dialogRef}
      className='hl-dialog'
      aria-labelledby='hl-dialog-title'
      data-testid='detail-dialog'
      onCancel={event => {
        event.preventDefault();
        cancel();
      }}
    >
      <form noValidate onSubmit={event => void save(event)}>
        <h2 id='hl-dialog-title'>{creating ? t('page.headless.newArticle') : t('page.headless.editArticle')}</h2>
        <div role='tablist' aria-label={t('page.headless.detailTabs')} className='hl-tabs'>
          {snapshot.tabs.map(tab => (
            <button
              key={tab.key}
              type='button'
              role='tab'
              id={`hl-tab-${tab.key}`}
              aria-selected={tab.key === active}
              aria-controls={`hl-panel-${tab.key}`}
              onClick={() => controller.selectTab(tab.key)}
            >
              {t(tab.label)}
            </button>
          ))}
        </div>
        <div role='tabpanel' id={`hl-panel-${active}`} aria-labelledby={`hl-tab-${active}`}>
          {active === 'basic' &&
            snapshot.form.fieldStates
              .filter(state => !state.readonly)
              .map(state => <FieldRow key={state.config.field} idPrefix='hl-detail' state={state} inputs={inputs} />)}
          {active === 'system' && (
            <dl className='hl-system'>
              {snapshot.form.fieldStates
                .filter(state => state.readonly)
                .map(state => (
                  <div key={state.config.field}>
                    <dt>{state.config.displayName}</dt>
                    <dd data-testid={`system-${state.config.field}`}>{state.displayValue}</dd>
                  </div>
                ))}
            </dl>
          )}
        </div>
        {snapshot.error !== null && (
          <p className='hl-error' role='alert' data-testid='detail-error'>
            {errorMessage(snapshot.error)}
          </p>
        )}
        <div className='hl-actions'>
          <button type='submit' disabled={snapshot.saving}>
            {t('page.headless.save')}
          </button>
          <button type='button' onClick={cancel}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
