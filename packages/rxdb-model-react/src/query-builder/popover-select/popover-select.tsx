import { findOptionLabel } from '@aiao/rxdb-model';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger
} from '@ui-sdk/react/combobox';
import { Check } from 'lucide-react';
import { useState, type JSX } from 'react';
import { useModelI18n } from '../../i18n.js';

/** {@link PopoverSelect} 的选项。 */
export interface PopoverSelectOption {
  /** 选项值。 */
  value: string;
  /** 显示文本。 */
  label: string;
}

/** {@link PopoverSelect} 的 props。 */
export interface PopoverSelectProps {
  /** 可选项列表。 */
  options: ReadonlyArray<PopoverSelectOption>;
  /** 当前选中值。 */
  selected?: string;
  /** 占位文案（未选中或选中值不在选项中时显示），缺省 `'请选择'`。 */
  placeholder?: string;
  /** 触发器与弹层最小宽度，缺省 `'8rem'`。 */
  minWidth?: string;
  /** 选中回调。 */
  onSelectChange?: (value: string) => void;
}

/** 可搜索的单选弹层。 */
export function PopoverSelect({
  options,
  selected = '',
  placeholder,
  minWidth = '8rem',
  onSelectChange
}: PopoverSelectProps): JSX.Element {
  const { t } = useModelI18n();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [query, setQuery] = useState('');
  const label = findOptionLabel(options, selected, placeholder ?? t('text.da590a8fe3'));
  const searchLabel = t('text.c304ad3873');

  return (
    <Combobox
      value={selected || null}
      items={[...options]}
      query={query}
      onQueryChange={setQuery}
      onOpenChange={(open, { reason }) => {
        if (open) setQuery('');
        if (!open && (reason === 'escape-key' || reason === 'item-press')) trigger?.focus();
      }}
      onValueChange={(value, details) => {
        if (details.reason === 'item-press' && value !== null) onSelectChange?.(value);
      }}
      autoHighlight='always'
      loop
    >
      <ComboboxTrigger
        data-rxdb-query-picker
        ref={setTrigger}
        className='select select-sm w-auto max-w-full text-left'
        style={{ minWidth }}
      >
        {label}
      </ComboboxTrigger>
      <ComboboxContent
        anchor={trigger}
        className='bg-base-100 rounded-box border-base-300 border shadow-xl'
        style={{ minWidth }}
      >
        <div
          className='mb-1 p-2'
          onKeyDownCapture={event => {
            if (
              event.key !== 'Enter' ||
              options.some(option => option.label.toLowerCase().includes(query.trim().toLowerCase()))
            )
              return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <ComboboxInput
            autoFocus
            aria-label={searchLabel}
            placeholder={searchLabel}
            className='input input-sm w-full'
          />
        </div>
        <ComboboxEmpty className='px-3 py-1.5 text-sm opacity-50'>{t('text.336cba9a92')}</ComboboxEmpty>
        <ComboboxList className='max-h-60 overflow-y-auto px-2 pb-2'>
          {options.map(option => (
            <ComboboxItem
              key={option.value}
              data-rxdb-option={option.value}
              value={option.value}
              label={option.label}
              className='data-[highlighted]:bg-base-200 data-[selected]:bg-primary/15 flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-sm data-[selected]:font-semibold'
            >
              <span className='grow'>{option.label}</span>
              <ComboboxItemIndicator>
                <Check aria-hidden='true' className='text-primary size-3 shrink-0' />
              </ComboboxItemIndicator>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
