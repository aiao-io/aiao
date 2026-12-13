/**
 * @fileoverview 实体表单的写入冲突区（US-547）：按字段并排给出原值、当前值与我的修改，逐项选定。
 *
 * 判定与文案在 `@aiao/rxdb-model` 的 `EntityWriteGuard.view()`，这里只渲染；结构、文案与 testid 与 Angular / Vue 一致。
 *
 * @module entity-detail
 */
import type { EntityWriteConflictChoice, EntityWriteConflictView } from '@aiao/rxdb-model';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { useEffect, useId, useRef, type CSSProperties, type JSX } from 'react';

/** {@link EntityWriteConflict} 的 props。 */
export interface EntityWriteConflictProps {
  /** 冲突区的呈现 */
  view: EntityWriteConflictView;
  /** 选定一个字段 */
  onChoose: (field: string, choice: EntityWriteConflictChoice) => void;
}

/**
 * 写入冲突区：出现时焦点移到第一个待选字段；每个字段是一组带显示名的单选。
 */
export function EntityWriteConflict({ view, onChoose }: EntityWriteConflictProps): JSX.Element {
  const id = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const { firstPendingField } = view;

  // 只在冲突区刚出现（或换了一轮冲突）时移焦点：选定一项之后不该把焦点拽走
  const focusedRef = useRef<string | null>(null);
  useEffect(() => {
    const key = view.fields.map(field => `${field.field}:${field.current}`).join('|');
    if (focusedRef.current === key || !firstPendingField) return;
    focusedRef.current = key;
    sectionRef.current?.querySelector<HTMLElement>(`[data-field="${firstPendingField}"] [role="radio"]`)?.focus();
  }, [view.fields, firstPendingField]);

  return (
    <section
      ref={sectionRef}
      aria-labelledby={`${id}-title`}
      className='border-base-300 flex shrink-0 flex-col gap-3 border-t px-4 py-3 text-sm'
      data-testid='entity-detail-conflict'
    >
      <p className='bg-warning text-warning-content rounded-field px-2 py-1 font-medium' id={`${id}-title`}>
        {view.title}
      </p>
      {view.fields.map(field => (
        <fieldset
          key={field.field}
          className='fieldset border-base-300 rounded-box border p-3'
          data-field={field.field}
          data-testid='entity-detail-conflict-field'
        >
          <legend className='fieldset-legend'>{field.displayName}</legend>
          <dl className='grid grid-cols-[auto_1fr] gap-x-3 gap-y-1'>
            <dt>{view.labels.original}</dt>
            <dd data-testid='entity-detail-conflict-original'>{field.original}</dd>
            <dt>{view.labels.current}</dt>
            <dd data-testid='entity-detail-conflict-current'>{field.current}</dd>
            <dt>{view.labels.mine}</dt>
            <dd data-testid='entity-detail-conflict-mine'>{field.mine}</dd>
          </dl>
          <RadioGroup
            className='flex flex-wrap gap-4'
            value={field.choice ?? null}
            onValueChange={value => {
              if (value !== null) onChoose(field.field, value);
            }}
          >
            <label className='label cursor-pointer gap-2'>
              <Radio
                className='radio radio-sm'
                data-testid='entity-detail-conflict-keep-current'
                style={{ '--size': '1.25rem' } as CSSProperties}
                value='current'
              >
                <RadioIndicator />
              </Radio>
              {view.labels.keepCurrent}
            </label>
            <label className='label cursor-pointer gap-2'>
              <Radio
                className='radio radio-sm'
                data-testid='entity-detail-conflict-use-mine'
                style={{ '--size': '1.25rem' } as CSSProperties}
                value='mine'
              >
                <RadioIndicator />
              </Radio>
              {view.labels.useMine}
            </label>
          </RadioGroup>
        </fieldset>
      ))}
      {view.pendingMessage && (
        <p data-testid='entity-detail-conflict-pending' role='status'>
          {view.pendingMessage}
        </p>
      )}
    </section>
  );
}
