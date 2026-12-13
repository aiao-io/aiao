<script setup lang="ts">
/**
 * 带步进按钮的数字输入（内部控件，表单与查询构造器共用；React `NumberField`、Angular `rxdb-number-field` 同构）。
 *
 * 基于 ui-sdk NumberInput：键盘上下键、步进按钮按步长加减，按当前语言格式化显示。NumberInput 提交时总把值
 * 吸附到步长格上（缺省 1），没有显式步长时撤销这一次吸附（`isNumberStepSnap`），小数按输入的精度保留。
 */
import { isNumberStepSnap } from '@aiao/rxdb-model';
import { Minus, Plus } from '@lucide/vue';
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement
} from '@ui-sdk/vue/number-input';
import { ref, watch } from 'vue';
import { useModelI18n } from '../i18n';

const props = withDefaults(
  defineProps<{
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
  }>(),
  {
    min: undefined,
    max: undefined,
    step: undefined,
    placeholder: undefined,
    size: 'md',
    invalid: false,
    errorId: undefined,
    disabled: false
  }
);
const emit = defineEmits<{ valueChange: [value: number | null] }>();
const { t, locale } = useModelI18n();

// 最近一次接受的值：输入后立刻提交时父组件回传的 value 可能还没刷新，吸附判定以它为准
const typed = ref<number | null>(props.value);
watch(
  () => props.value,
  value => {
    typed.value = value;
  }
);

const onValueChange = (next: number | null, details: { reason: string; cancel: () => void }): void => {
  if (props.step === undefined && details.reason === 'input-commit' && isNumberStepSnap(next, typed.value)) {
    details.cancel();
    return;
  }
  typed.value = next;
  emit('valueChange', next);
};
</script>

<template>
  <NumberInput
    :value="value"
    :min="min"
    :max="max"
    :step="step"
    :locale="locale"
    :disabled="disabled"
    @value-change="onValueChange"
  >
    <NumberInputGroup
      class="input flex min-w-0 items-center gap-0.5 px-1"
      :class="{ 'input-sm': size === 'sm', 'input-error': invalid }"
    >
      <NumberInputDecrement
        class="btn btn-ghost btn-xs btn-square"
        :aria-label="t('form.number.decrease')"
      >
        <Minus
          aria-hidden="true"
          :size="14"
        />
      </NumberInputDecrement>
      <NumberInputControl
        class="min-w-0 grow text-center"
        :aria-label="label"
        :aria-invalid="invalid || errorId ? true : undefined"
        :aria-describedby="errorId"
        :placeholder="placeholder"
      />
      <NumberInputIncrement
        class="btn btn-ghost btn-xs btn-square"
        :aria-label="t('form.number.increase')"
      >
        <Plus
          aria-hidden="true"
          :size="14"
        />
      </NumberInputIncrement>
    </NumberInputGroup>
  </NumberInput>
</template>
