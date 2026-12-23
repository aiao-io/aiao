import { Input } from '@ui-sdk/react/input';
import { Select, SelectContent, SelectItem, SelectList, SelectTrigger } from '@ui-sdk/react/select';
import { Switch } from '@ui-sdk/react/switch';
import { Tooltip, TooltipArrow, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip';
import { DatePickerField } from '../../controls/date-picker-field.js';
import { NumberField } from '../../controls/number-field.js';
import { useModelI18n } from '../../i18n.js';
/**
 * @fileoverview 值输入组件（Angular `ValueInputComponent` 的 React 移植）。
 *
 * 根据字段类型和操作符显示合适的输入控件：
 * - string: 文本输入框；number: 数字输入框；boolean: 切换开关；date: 日期选择器；
 * - enum: 下拉选择器；array: 逗号分隔文本；range: 范围输入；
 * - null/notNull: 无输入；exists/notExists: 子查询构建器（`SubqueryBuilder`）。
 *
 * 差异：Angular 侧动态 `import()` 装配子查询组件（懒加载 chunk），React 直接渲染
 * `SubqueryBuilder` —— 对外行为一致（存在/不存在 + 关系字段时渲染子查询构建器）。
 * Angular 侧的 `valueChange`/`whereChange` output 与 `*Fn` input 在 React 合并为
 * `onValueChange` / `onWhereChange` 回调 prop（语义等价）。
 *
 * @module query-builder/value-input
 */
import {
  cn,
  getDefaultValueForType,
  getInputType,
  parseCommaSeparatedInput,
  UUID_RE,
  type FieldMetadata,
  type QueryBuilderRuleGroup
} from '@aiao/rx-model';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type JSX } from 'react';
import { PopoverSelect } from '../popover-select/popover-select';
import { SubqueryBuilder } from '../subquery-builder/subquery-builder';

const NO_LABELS: Readonly<Record<string, string>> = {};

/** {@link ValueInput} 的 props。 */
export interface ValueInputProps {
  /** 字段类型，缺省 `'string'`。 */
  fieldType?: string;
  /** 操作符，缺省 `'='`。 */
  operator?: string;
  /** 当前值，缺省 `''`。 */
  value?: unknown;
  /** 枚举选项列表。 */
  enumOptions?: unknown[];
  /** 枚举值的显示名，键是 `String(值)`。 */
  enumLabels?: Readonly<Record<string, string>>;
  /** 关系字段的目标字段列表（exists 子查询用）。 */
  relationFields?: FieldMetadata[];
  /** exists 规则的 where 子查询。 */
  where?: QueryBuilderRuleGroup<Record<string, unknown>>;
  /** 校验错误提示（显示为 tooltip 与错误样式）。 */
  errorMessage?: string;
  /** 值变更回调。 */
  onValueChange?: (value: unknown) => void;
  /** 子查询变更回调。 */
  onWhereChange?: (where: QueryBuilderRuleGroup<Record<string, unknown>> | undefined) => void;
}

/** 按值初始化各输入形态的本地状态（Angular 侧 ngOnInit 同语义）。 */
function initialStates(
  value: unknown,
  inputType: string,
  fieldType: string
): {
  currentValue: unknown;
  rangeMin: unknown;
  rangeMax: unknown;
  arrayInputValue: string;
  currentDateStr: string;
  dateRangeStart: string;
  dateRangeEnd: string;
} {
  if (inputType === 'range' && Array.isArray(value)) {
    if (fieldType === 'date') {
      return {
        currentValue: '',
        rangeMin: null,
        rangeMax: null,
        arrayInputValue: '',
        currentDateStr: '',
        dateRangeStart: String(value[0] ?? ''),
        dateRangeEnd: String(value[1] ?? '')
      };
    }
    return {
      currentValue: '',
      rangeMin: value[0],
      rangeMax: value[1],
      arrayInputValue: '',
      currentDateStr: '',
      dateRangeStart: '',
      dateRangeEnd: ''
    };
  }
  if (inputType === 'array' && Array.isArray(value)) {
    return {
      currentValue: '',
      rangeMin: null,
      rangeMax: null,
      arrayInputValue: value.join(', '),
      currentDateStr: '',
      dateRangeStart: '',
      dateRangeEnd: ''
    };
  }
  if (inputType === 'enum-array') {
    return {
      currentValue: Array.isArray(value) ? value : [],
      rangeMin: null,
      rangeMax: null,
      arrayInputValue: '',
      currentDateStr: '',
      dateRangeStart: '',
      dateRangeEnd: ''
    };
  }
  if (inputType === 'date') {
    return {
      currentValue: '',
      rangeMin: null,
      rangeMax: null,
      arrayInputValue: '',
      currentDateStr: typeof value === 'string' ? value : '',
      dateRangeStart: '',
      dateRangeEnd: ''
    };
  }
  if (inputType === 'uuid') {
    return {
      currentValue: typeof value === 'string' ? value : '',
      rangeMin: null,
      rangeMax: null,
      arrayInputValue: '',
      currentDateStr: '',
      dateRangeStart: '',
      dateRangeEnd: ''
    };
  }
  return {
    currentValue: fieldType === 'number' && value === '' ? null : value,
    rangeMin: null,
    rangeMax: null,
    arrayInputValue: '',
    currentDateStr: '',
    dateRangeStart: '',
    dateRangeEnd: ''
  };
}

/** ui-sdk Tooltip 气泡样式：对齐 DaisyUI tooltip-top（neutral 底、圆角、小字号、居中、限宽）。 */
const TOOLTIP_CONTENT_CLASS = 'bg-neutral text-neutral-content max-w-80 rounded-field px-2 py-1 text-center text-sm';

/**
 * 错误 tooltip 外壳：以 ui-sdk Tooltip 承载错误文案（hover / 焦点内可见，原 DaisyUI data-tip 语义）。
 *
 * Tooltip 常驻渲染并以 `disabled` 控制开关——trigger 与 Tooltip 之间切换元素类型会令 React
 * 重挂输入子树（丢焦点、丢测试节点），因此无错误时也要保持同一结构。
 * `delay={0}` 对齐原 CSS tooltip 的悬停即显；`closeOnPress={false}` 对齐 `:hover`/`:focus-within`
 * 在交互期间持续显示的行为（Angular 侧同参）。
 */
function errorTooltip(message: string | undefined, trigger: JSX.Element): JSX.Element {
  return (
    <Tooltip closeOnPress={false} delay={0} disabled={!message}>
      <TooltipTrigger render={trigger} />
      <TooltipContent className={TOOLTIP_CONTENT_CLASS}>
        <TooltipArrow className='bg-neutral' />
        {message}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * 值输入组件：按字段类型 + 操作符推导输入形态。
 */
export function ValueInput({
  fieldType = 'string',
  operator = '=',
  value = '',
  enumOptions = [],
  enumLabels = NO_LABELS,
  relationFields = [],
  where,
  errorMessage = '',
  onValueChange,
  onWhereChange
}: ValueInputProps): JSX.Element {
  const { t } = useModelI18n();

  const inputType = useMemo(() => getInputType(fieldType, operator, enumOptions), [fieldType, operator, enumOptions]);

  const [currentValue, setCurrentValue] = useState<unknown>(
    () => initialStates(value, inputType, fieldType).currentValue
  );
  const [rangeMin, setRangeMin] = useState<unknown>(() => initialStates(value, inputType, fieldType).rangeMin);
  const [rangeMax, setRangeMax] = useState<unknown>(() => initialStates(value, inputType, fieldType).rangeMax);
  const [arrayInputValue, setArrayInputValue] = useState(
    () => initialStates(value, inputType, fieldType).arrayInputValue
  );
  const [currentDateStr, setCurrentDateStr] = useState(() => initialStates(value, inputType, fieldType).currentDateStr);
  const [dateRangeStart, setDateRangeStart] = useState(() => initialStates(value, inputType, fieldType).dateRangeStart);
  const [dateRangeEnd, setDateRangeEnd] = useState(() => initialStates(value, inputType, fieldType).dateRangeEnd);

  const previousInputTypeRef = useRef<string | null>(null);
  const onValueChangeRef = useRef(onValueChange);
  useEffect(() => {
    onValueChangeRef.current = onValueChange;
  }, [onValueChange]);

  // 输入形态切换 → 重置为该形态的默认值并 emit（Angular 侧 effect 同语义）
  useEffect(() => {
    const previous = previousInputTypeRef.current;
    if (previous !== null && previous !== inputType) {
      const defaultValue = getDefaultValueForType(inputType);
      setCurrentValue(defaultValue);
      onValueChangeRef.current?.(defaultValue);
    }
    previousInputTypeRef.current = inputType;
  }, [inputType]);

  const hasError = !!errorMessage;

  /** UUID 格式校验错误（基于 currentValue 派生，inputType 不是 uuid 时自动为空）。 */
  const uuidError =
    inputType !== 'uuid' ? '' : (
      (() => {
        const val = String(currentValue ?? '').trim();
        return val && !UUID_RE.test(val) ? t('text.5c1d789855') : '';
      })()
    );

  const enumSelectOptions = useMemo(
    () => enumOptions.map(option => ({ value: String(option), label: enumLabels[String(option)] ?? String(option) })),
    [enumOptions, enumLabels]
  );

  /** 通用值变更（string / boolean…）。 */
  const onValueChangeHandler = (nextValue: unknown): void => {
    setCurrentValue(nextValue);
    onValueChange?.(nextValue);
  };

  /** 数字输入变更：空为 null。 */
  const onNumberInputChange = (num: number | null): void => {
    setCurrentValue(num);
    onValueChange?.(num);
  };

  /** 枚举多选变更。 */
  const onEnumArrayChange = (selectedValues: string[]): void => {
    setCurrentValue(selectedValues);
    onValueChange?.(selectedValues);
  };

  /** 已选的枚举值（按字符串比较，与选项值同形）。 */
  const selectedEnumValues = Array.isArray(currentValue) ? currentValue.map(String) : [];

  /** 日期输入变更：清空 emit 空串。 */
  const onDateChange = (date: string | null): void => {
    setCurrentDateStr(date ?? '');
    onValueChange?.(date ?? '');
  };

  /** 日期区间变更：两端齐全才是区间，清空 emit 空数组。 */
  const onDateRangeChange = (range: readonly [string, string] | null): void => {
    setDateRangeStart(range?.[0] ?? '');
    setDateRangeEnd(range?.[1] ?? '');
    onDateRangePartChange(range?.[0] ?? '', range?.[1] ?? '');
  };

  /** 数字值（非数字归一为 null）。 */
  const asNumber = (raw: unknown): number | null => (typeof raw === 'number' ? raw : null);

  /** 日期范围变更（两端齐全才 emit 区间，缺一端 emit 空数组）。 */
  const onDateRangePartChange = (start: string, end: string): void => {
    if (start && end) onValueChange?.([start, end]);
    else onValueChange?.([]);
  };

  /** 数值范围变更（两端齐全才 emit 区间，缺一端 emit 空数组）。 */
  const onRangeChange = (min: unknown, max: unknown): void => {
    if (min != null && max != null) onValueChange?.([min, max]);
    else onValueChange?.([]);
  };

  /** 数组输入值变更（逗号分隔字符串）。 */
  const onArrayInputChange = (raw: string): void => {
    setArrayInputValue(raw);
    onValueChange?.(parseCommaSeparatedInput(raw, fieldType));
  };

  /** 子查询条件变更。 */
  const handleWhereChange = (nextWhere: QueryBuilderRuleGroup<Record<string, unknown>> | undefined): void => {
    onWhereChange?.(nextWhere);
  };

  switch (inputType) {
    case 'none':
      return <span className='text-base-content/50 px-2 text-sm italic'>{t('text.c91721bbca')}</span>;
    case 'uuid':
      return errorTooltip(
        uuidError || errorMessage,
        <div>
          <Input
            className={cn('input input-sm font-mono', (hasError || !!uuidError) && 'input-error')}
            value={String(currentValue)}
            onChange={event => {
              const raw = event.target.value;
              setCurrentValue(raw);
              const trimmed = raw.trim();
              onValueChange?.(trimmed.toLowerCase() || '');
            }}
            placeholder={t('text.e2c752399e')}
            style={{ minWidth: '16rem' }}
            type='text'
          />
        </div>
      );
    case 'subquery':
      return (
        <div className='subquery-container w-full'>
          {!relationFields || relationFields.length === 0 ?
            <span className='text-base-content/50 px-2 text-sm italic'>{t('text.b06078aff8')}</span>
          : <SubqueryBuilder
              fields={relationFields}
              initialQuery={where}
              onQueryChange={query =>
                handleWhereChange(query as QueryBuilderRuleGroup<Record<string, unknown>> | undefined)
              }
            />
          }
        </div>
      );
    case 'boolean':
      return (
        <Switch
          checked={!!currentValue}
          className='toggle toggle-sm'
          onCheckedChange={checked => onValueChangeHandler(checked)}
          style={{ '--size': '1.25rem' } as CSSProperties}
        />
      );
    case 'enum':
      return (
        <PopoverSelect
          options={enumSelectOptions}
          selected={String(currentValue ?? '')}
          onSelectChange={value => onValueChangeHandler(value)}
          minWidth='12rem'
          placeholder={t('text.aff46a5acc')}
        />
      );
    case 'enum-array':
      return errorTooltip(
        errorMessage,
        <div>
          <Select multiple value={selectedEnumValues} onValueChange={next => onEnumArrayChange(next)}>
            <SelectTrigger
              aria-label={t('text.aff46a5acc')}
              className={cn('select select-sm w-auto max-w-full min-w-48 text-start', hasError && 'select-error')}
            >
              <span className='truncate'>
                {selectedEnumValues.length ?
                  selectedEnumValues.map(selected => enumLabels[selected] ?? selected).join(', ')
                : t('text.aff46a5acc')}
              </span>
            </SelectTrigger>
            <SelectContent
              alignItemWithTrigger={false}
              className='bg-base-100 rounded-box border-base-300 z-50 border shadow-xl'
            >
              <SelectList className='max-h-60 overflow-y-auto p-1'>
                {enumSelectOptions.map(option => (
                  <SelectItem
                    key={option.value}
                    value={option.value}
                    label={option.label}
                    className='data-[highlighted]:bg-base-200 data-[selected]:bg-primary/10 cursor-pointer rounded px-3 py-1 text-sm data-[selected]:font-semibold'
                  >
                    {option.label}
                  </SelectItem>
                ))}
              </SelectList>
            </SelectContent>
          </Select>
        </div>
      );
    case 'range':
      if (fieldType === 'date') {
        return errorTooltip(
          errorMessage,
          <div className='w-72'>
            <DatePickerField
              endLabel={t('form.date.end')}
              invalid={hasError}
              label={t('form.date.start')}
              mode='range'
              size='sm'
              value={dateRangeStart && dateRangeEnd ? [dateRangeStart, dateRangeEnd] : null}
              onChange={range => onDateRangeChange(Array.isArray(range) ? [range[0], range[1]] : null)}
            />
          </div>
        );
      }
      return errorTooltip(
        errorMessage,
        <div className='flex items-center gap-2'>
          <NumberField
            className='w-32'
            invalid={hasError}
            label={t('text.b2dcdcfabb')}
            placeholder={t('text.b2dcdcfabb')}
            size='sm'
            value={asNumber(rangeMin)}
            onChange={min => {
              setRangeMin(min);
              onRangeChange(min, rangeMax);
            }}
          />
          <span className='text-base-content/50'>{t('text.65edbf9f1c')}</span>
          <NumberField
            className='w-32'
            invalid={hasError}
            label={t('text.1e7a228207')}
            placeholder={t('text.1e7a228207')}
            size='sm'
            value={asNumber(rangeMax)}
            onChange={max => {
              setRangeMax(max);
              onRangeChange(rangeMin, max);
            }}
          />
        </div>
      );
    case 'number':
      return errorTooltip(
        errorMessage,
        <div>
          <NumberField
            className='w-40'
            invalid={hasError}
            label={t('text.9bc4dfa6ca')}
            placeholder={t('text.9bc4dfa6ca')}
            size='sm'
            value={asNumber(currentValue)}
            onChange={onNumberInputChange}
          />
        </div>
      );
    case 'date':
      return errorTooltip(
        errorMessage,
        <div className='w-44'>
          <DatePickerField
            invalid={hasError}
            label={t('form.date.value')}
            size='sm'
            value={currentDateStr || null}
            onChange={date => onDateChange(typeof date === 'string' ? date : null)}
          />
        </div>
      );
    case 'array':
      return errorTooltip(
        errorMessage,
        <div>
          <Input
            className={cn('input input-sm', hasError && 'input-error')}
            value={arrayInputValue}
            onChange={event => onArrayInputChange(event.target.value)}
            placeholder={t('text.ca6668dc4c')}
            style={{ width: '100%', minWidth: '12rem' }}
            type='text'
          />
        </div>
      );
    default:
      return errorTooltip(
        errorMessage,
        <div>
          <Input
            className={cn('input input-sm', hasError && 'input-error')}
            value={String(currentValue ?? '')}
            onChange={event => onValueChangeHandler(event.target.value)}
            placeholder={t('text.26cf65c431')}
            style={{ width: '100%', minWidth: '12rem' }}
            type='text'
          />
        </div>
      );
  }
}
