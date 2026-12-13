/**
 * @fileoverview 带步进按钮的数字输入（内部控件，表单与查询构造器共用；Angular `rxdb-number-field`、
 * Vue `NumberField.vue` 同构）。
 *
 * 基于 ui-sdk NumberInput：键盘上下键、步进按钮按步长加减，按当前语言格式化显示。NumberInput 提交时总把值
 * 吸附到步长格上（缺省 1），没有显式步长时撤销这一次吸附（{@link isNumberStepSnap}），小数按输入的精度保留。
 *
 * @module controls/number-field
 */
import { cn, isNumberStepSnap } from '@aiao/rxdb-model';
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement
} from '@ui-sdk/react/number-input';
import { Minus, Plus } from 'lucide-react';
import { useLayoutEffect, useRef, type JSX } from 'react';
import { useModelI18n } from '../i18n.js';

/** {@link NumberField} 的 props。 */
export interface NumberFieldProps {
  /** 当前值，空为 `null`。 */
  value: number | null;
  /** 读屏名称。 */
  label: string;
  /** 最小值。 */
  min?: number;
  /** 最大值。 */
  max?: number;
  /** 显式步长；省略时步进 1、输入保留原精度。 */
  step?: number;
  /** 占位文字。 */
  placeholder?: string;
  /** 尺寸：`sm` 用于查询构造器，缺省 `md`。 */
  size?: 'sm' | 'md';
  /** 是否标为错误样式。 */
  invalid?: boolean;
  /** 错误提示的 id；有值时输入框标为无效并指向它。 */
  errorId?: string;
  /** 是否禁用。 */
  disabled?: boolean;
  /** 外框的额外类名（如宽度）。 */
  className?: string;
  /** 值变化。 */
  onChange: (value: number | null) => void;
}

/**
 * 带步进按钮的数字输入。
 *
 * @param props 见 {@link NumberFieldProps}
 */
export function NumberField({
  value,
  label,
  min,
  max,
  step,
  placeholder,
  size = 'md',
  invalid,
  errorId,
  disabled,
  className,
  onChange
}: NumberFieldProps): JSX.Element {
  const { t, locale } = useModelI18n();
  const small = size === 'sm';
  // 最近一次接受的值：输入后立刻提交时父组件回传的 value 可能还没刷新，吸附判定以它为准
  const typedRef = useRef(value);
  useLayoutEffect(() => {
    typedRef.current = value;
  }, [value]);
  return (
    <NumberInput
      value={value}
      min={min}
      max={max}
      step={step}
      locale={locale}
      disabled={disabled}
      onValueChange={(next, details) => {
        if (step === undefined && details.reason === 'input-commit' && isNumberStepSnap(next, typedRef.current)) {
          details.cancel();
          return;
        }
        typedRef.current = next;
        onChange(next);
      }}
    >
      <NumberInputGroup
        className={cn(
          'input flex min-w-0 items-center gap-0.5 px-1',
          small && 'input-sm',
          invalid && 'input-error',
          className
        )}
      >
        <NumberInputDecrement aria-label={t('form.number.decrease')} className='btn btn-ghost btn-xs btn-square'>
          <Minus aria-hidden='true' size={14} />
        </NumberInputDecrement>
        <NumberInputControl
          aria-describedby={errorId}
          aria-invalid={invalid || errorId ? true : undefined}
          aria-label={label}
          className='min-w-0 grow text-center'
          placeholder={placeholder}
        />
        <NumberInputIncrement aria-label={t('form.number.increase')} className='btn btn-ghost btn-xs btn-square'>
          <Plus aria-hidden='true' size={14} />
        </NumberInputIncrement>
      </NumberInputGroup>
    </NumberInput>
  );
}
