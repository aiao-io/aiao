import { getPath, type DrawerRow, type ResolvedControl } from '@aiao/rxdb-admin';
import { Button } from '@ui-sdk/react/button';
import {
  ColorPicker,
  ColorPickerArea,
  ColorPickerAreaThumb,
  ColorPickerInput,
  ColorPickerSlider,
  ColorPickerSliderThumb,
  ColorPickerSwatch
} from '@ui-sdk/react/color-picker';
import { Input } from '@ui-sdk/react/input';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { Select, SelectContent, SelectItem, SelectList, SelectTrigger } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useState, type ReactElement, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useAdminShell, useAdminText } from '../context.js';
import { SWITCH_CLASS, SWITCH_THUMB_CLASS } from '../menu-styles.js';
import { ShortcutList } from './shortcut-list.js';
import { ThemeGrid } from './theme-grid.js';
import { WidgetList } from './widget-list.js';

type Option = { value: string; label: string };

function NumberControl({
  row,
  control
}: {
  row: DrawerRow;
  control: Extract<ResolvedControl, { kind: 'number' }>;
}): ReactElement {
  const shell = useAdminShell();
  const value = row.value as number | null;
  const [draft, setDraft] = useState(value === null ? '' : String(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value === null ? '' : String(value));
  }

  const commit = (): void => {
    if (draft.trim() === '') {
      if (control.nullable) row.set(null);
      else setDraft(String(value));
      return;
    }
    const parsed = Number(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(value === null ? '' : String(value));
      return;
    }
    row.set(parsed);
    // 值被清洗（越界夹取）后可能与当前值相同，行的值不变就不会触发草稿同步：回读存储里的最终值
    const stored = getPath(shell.preferences.value, row.path) as number | null;
    setDraft(stored === null ? '' : String(stored));
  };

  return (
    <span className='flex items-center gap-1'>
      <Input
        id={`prefs-${row.id}`}
        type='number'
        className='input input-sm w-28'
        min={control.min}
        max={control.max}
        step={control.step}
        value={draft}
        disabled={!row.enabled}
        data-testid={`pref-${row.path}`}
        onChange={event => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event: ReactKeyboardEvent<HTMLInputElement>) => event.key === 'Enter' && commit()}
      />
      {control.unit && <span className='text-xs opacity-60'>{control.unit}</span>}
    </span>
  );
}

function TextControl({ row, placeholder }: { row: DrawerRow; placeholder: string | undefined }): ReactElement {
  const value = String(row.value ?? '');
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  return (
    <Input
      id={`prefs-${row.id}`}
      type='text'
      className='input input-sm w-56'
      value={draft}
      placeholder={placeholder}
      disabled={!row.enabled}
      data-testid={`pref-${row.path}`}
      onChange={event => setDraft(event.target.value)}
      onBlur={() => draft !== value && row.set(draft)}
      onKeyDown={event => event.key === 'Enter' && row.set(draft)}
    />
  );
}

/** 主色没设置时取色面板起步的颜色（外壳默认主色）。 */
const DEFAULT_COLOR = '#167bff';

/** 取色面板里滑块与色块的拖动圆点。 */
const COLOR_THUMB_CLASS =
  'absolute size-4 rounded-full border-2 border-white shadow [background:var(--color-picker-color)] [translate:-50%_-50%]';

function ColorControl({ row, presets }: { row: DrawerRow; presets: readonly string[] }): ReactElement {
  const t = useAdminText();
  const value = String(row.value ?? '');
  return (
    <span className='flex flex-wrap items-center gap-2' role='group' aria-label={row.label}>
      {presets.map(color => (
        <Button
          key={color}
          type='button'
          className='admin-color-dot'
          style={{ backgroundColor: color }}
          aria-label={color}
          aria-pressed={value.toLowerCase() === color}
          data-testid='pref-color-preset'
          onClick={() => row.set(color)}
        />
      ))}
      <ColorPicker
        className='flex items-center gap-1'
        format='hex'
        value={value || DEFAULT_COLOR}
        aria-label={row.label}
        onValueCommit={next => row.set(next)}
      >
        <Popover>
          <PopoverTrigger aria-label={t('prefs.color.open')} className='btn btn-square btn-xs border-base-300 p-0.5'>
            <ColorPickerSwatch className='rounded-field size-full [background:var(--color-picker-color)]' />
          </PopoverTrigger>
          <PopoverContent className='bg-base-100 rounded-box border-base-300 z-50 flex w-56 flex-col gap-3 border p-3 shadow-xl'>
            <ColorPickerArea className='rounded-field relative h-36 w-full [background:var(--color-area-background)]'>
              <ColorPickerAreaThumb className={COLOR_THUMB_CLASS} />
            </ColorPickerArea>
            <ColorPickerSlider
              channel='hue'
              className='relative h-3 w-full rounded-full [background:linear-gradient(to_right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)]'
            >
              <ColorPickerSliderThumb className={`${COLOR_THUMB_CLASS} top-1/2`} />
            </ColorPickerSlider>
          </PopoverContent>
        </Popover>
        <ColorPickerInput
          aria-label={row.label}
          className='input input-xs w-24 font-mono'
          data-testid='pref-color-input'
        />
      </ColorPicker>
      {value !== '' && (
        <Button
          type='button'
          className='btn btn-ghost btn-xs'
          data-testid='pref-color-reset'
          onClick={() => row.set('')}
        >
          {t('prefs.reset')}
        </Button>
      )}
    </span>
  );
}

function CardsControl({ row, options, preview }: { row: DrawerRow; options: Option[]; preview: string }): ReactElement {
  return (
    <div className='admin-cards' role='group' aria-label={row.label}>
      {options.map(option => (
        <Button
          key={option.value}
          type='button'
          className='admin-card'
          aria-pressed={row.value === option.value}
          aria-disabled={!row.enabled}
          data-testid={`pref-${row.path}-${option.value}`}
          onClick={() => row.enabled && row.set(option.value)}
        >
          <span className='admin-preview' data-kind={preview} data-value={option.value} aria-hidden='true'>
            <i />
            <i />
            <i />
          </span>
          {option.label}
        </Button>
      ))}
    </div>
  );
}

/**
 * 按控件种类渲染一行设置的输入部分。
 * @param props - 设置行。
 * @returns 控件元素。
 */
export function RowControl({ row }: { row: DrawerRow }): ReactElement {
  const { control } = row;
  switch (control.kind) {
    case 'switch':
      return (
        <Switch
          id={`prefs-${row.id}`}
          className={SWITCH_CLASS}
          checked={row.value === true}
          disabled={!row.enabled}
          data-testid={`pref-${row.path}`}
          onCheckedChange={checked => row.set(checked)}
        >
          <SwitchThumb className={SWITCH_THUMB_CLASS} />
        </Switch>
      );
    case 'select':
      return (
        <Select value={String(row.value ?? '')} disabled={!row.enabled} onValueChange={next => row.set(next ?? '')}>
          <SelectTrigger
            id={`prefs-${row.id}`}
            className='select select-sm w-56 justify-between text-start'
            data-testid={`pref-${row.path}`}
          >
            <span className='truncate'>
              {control.options.find(option => option.value === String(row.value ?? ''))?.label}
            </span>
          </SelectTrigger>
          <SelectContent
            alignItemWithTrigger={false}
            className='bg-base-100 rounded-box border-base-300 z-50 min-w-(--anchor-width) border shadow-xl'
          >
            <SelectList className='max-h-60 overflow-y-auto p-1'>
              {control.options.map(option => (
                <SelectItem
                  key={option.value}
                  value={option.value}
                  label={option.label}
                  className='data-[highlighted]:bg-base-200 cursor-pointer rounded px-3 py-1 text-sm data-[selected]:font-semibold'
                >
                  {option.label}
                </SelectItem>
              ))}
            </SelectList>
          </SelectContent>
        </Select>
      );
    case 'segmented':
      return (
        <span className='join' role='group' aria-label={row.label}>
          {control.options.map(option => (
            <Button
              key={option.value}
              type='button'
              className={row.value === option.value ? 'btn btn-xs join-item btn-primary' : 'btn btn-xs join-item'}
              aria-pressed={row.value === option.value}
              disabled={!row.enabled}
              data-testid={`pref-${row.path}-${option.value || 'default'}`}
              onClick={() => row.set(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </span>
      );
    case 'cards':
      return <CardsControl row={row} options={control.options} preview={control.preview} />;
    case 'number':
      return <NumberControl row={row} control={control} />;
    case 'text':
      return <TextControl row={row} placeholder={control.placeholder} />;
    case 'color':
      return <ColorControl row={row} presets={control.presets} />;
    case 'themes':
      return <ThemeGrid row={row} />;
    case 'widgets':
      return <WidgetList />;
    case 'shortcuts':
      return <ShortcutList />;
  }
}

/** 需要独占一行（控件在标题下方）的控件种类。 */
export const STACKED_KINDS: ReadonlySet<ResolvedControl['kind']> = new Set([
  'cards',
  'themes',
  'widgets',
  'shortcuts',
  'color'
]);
