/**
 * @fileoverview 详情的错误摘要（US-105）：列出待修改的问题与加载失败的原因，点一条定位到对应控件。
 *
 * 有哪些问题、摘要要不要出现由 `@aiao/rx-model` 的详情控制器决定，这里只渲染；结构、文案与 testid 与 Angular / Vue 一致。
 *
 * @module entity-detail
 */
import type { FormIssue } from '@aiao/rx-model';
import { useId, useImperativeHandle, useRef, useState, type JSX, type Ref } from 'react';
import { useModelI18n } from '../i18n.js';

/** 详情在提交失败、渲染完成之后对摘要做的动作，两者只做其一。 */
export interface EntityIssueSummaryHandle {
  /** 聚焦摘要，读屏随焦点读出它。 */
  focus: () => void;
  /** 不动焦点，由常驻的状态区播报摘要内容；摘要没有出现时不播报。 */
  announce: () => void;
}

/** {@link EntityIssueSummary} 的 props。 */
export interface EntityIssueSummaryProps {
  ref?: Ref<EntityIssueSummaryHandle>;
  /** 详情快照的问题清单。 */
  issues: readonly FormIssue[];
  /** 是否显示问题清单。 */
  summaryVisible: boolean;
  /** 加载失败的原因，没有时为 `null`。 */
  loadError: string | null;
  /** 点了一条能定位的问题。 */
  onFocusIssue: (field: string) => void;
}

/** 错误摘要：能定位的问题是按钮，表单级问题与加载失败是文字。 */
export function EntityIssueSummary({
  ref,
  issues,
  summaryVisible,
  loadError,
  onFocusIssue
}: EntityIssueSummaryProps): JSX.Element {
  const { t } = useModelI18n();
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  /** 播报过的清单：清单一变就不再是它，同样的失败再来一次才会重新读出 */
  const [announced, setAnnounced] = useState<readonly FormIssue[] | null>(null);
  useImperativeHandle(ref, () => ({ focus: () => panelRef.current?.focus(), announce: () => setAnnounced(issues) }), [
    issues
  ]);

  const shown = summaryVisible ? issues : [];
  const count = shown.filter(({ fields }) => fields.length > 0).length;
  const title = count > 0 ? t('detail.issues.title', { count }) : '';
  const spoken = announced === issues ? [title, ...shown.map(({ message }) => message)] : [];
  return (
    <>
      {(shown.length > 0 || loadError !== null) && (
        <div
          ref={panelRef}
          aria-describedby={title ? `${id}-items` : undefined}
          aria-labelledby={title ? `${id}-title` : `${id}-items`}
          className='border-base-300 text-error flex shrink-0 flex-col gap-1 border-b px-4 py-3 text-sm'
          data-testid='entity-detail-errors'
          role='group'
          tabIndex={-1}
        >
          {title && (
            <p className='font-medium' id={`${id}-title`}>
              {title}
            </p>
          )}
          <ul className='flex flex-col gap-1' id={`${id}-items`}>
            {shown.map(({ key, fields: [field], message }) => (
              <li key={key}>
                {field === undefined ?
                  message
                : <button className='link text-start' onClick={() => onFocusIssue(field)} type='button'>
                    {message}
                  </button>
                }
              </li>
            ))}
            {loadError !== null && <li>{loadError}</li>}
          </ul>
        </div>
      )}
      <div className='sr-only' data-testid='entity-detail-status' role='status'>
        {[...spoken, loadError].filter(Boolean).join(' ')}
      </div>
    </>
  );
}
