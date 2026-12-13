import { Select, SelectContent, SelectItem, SelectList, SelectTrigger } from '@ui-sdk/react/select';

interface Props {
  label: string;
  placeholder: string;
  value: string;
  options: readonly { value: string; label: string; disabled?: boolean }[];
  allowEmpty?: boolean;
  disabled?: boolean;
  triggerClass?: string;
  errorId?: string;
  onChange: (value: string) => void;
}

export function FormSelect({
  label,
  placeholder,
  value,
  options,
  allowEmpty,
  disabled,
  triggerClass = 'select w-full min-w-0 flex-1 text-start',
  errorId,
  onChange
}: Props) {
  const display = options.find(option => option.value === value)?.label ?? placeholder;
  return (
    <Select value={value} onValueChange={next => onChange(next ?? '')}>
      <SelectTrigger
        data-rxdb-value={value}
        className={triggerClass}
        disabled={disabled}
        aria-describedby={errorId}
        aria-invalid={errorId ? true : undefined}
        aria-label={label}
      >
        <span className='truncate'>{display}</span>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className='bg-base-100 rounded-box border-base-300 border shadow-xl'>
        <SelectList className='max-h-60 overflow-y-auto p-1'>
          {allowEmpty && (
            <SelectItem value='' className='data-[highlighted]:bg-base-200 cursor-pointer rounded px-3 py-1 text-sm'>
              {placeholder}
            </SelectItem>
          )}
          {options.map(option => (
            <SelectItem
              key={option.value}
              value={option.value}
              label={option.label}
              disabled={option.disabled}
              className='data-[highlighted]:bg-base-200 cursor-pointer rounded px-3 py-1 text-sm data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[selected]:font-semibold'
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectList>
      </SelectContent>
    </Select>
  );
}
