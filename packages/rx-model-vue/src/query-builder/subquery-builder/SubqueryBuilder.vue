<script lang="ts" setup>
const { t, runtime: modelI18n } = useModelI18n();

import { useModelI18n } from '../../i18n';

/**
 * 子查询构建器组件（对齐 Angular 侧 `SubqueryBuilderComponent`）。
 *
 * 用于 EXISTS / NOT EXISTS 操作符的嵌套查询条件：添加子条件、嵌套规则组、清空子条件。
 */
import {
  createQueryBuilderController,
  defaultQueryRule,
  type FieldMetadata,
  type QueryBuilderRuleGroup,
  type UIRule,
  type ValidationResult
} from '@aiao/rx-model';
import { Button } from '@ui-sdk/vue/button';
import { computed, onScopeDispose, shallowRef, watch } from 'vue';
import QueryGroup from '../query-group/QueryGroup.vue';
import type { UIRuleGroup } from '../query-group/query-drag-drop';

const props = withDefaults(
  defineProps<{
    /** 字段列表 */
    fields: FieldMetadata[];
    /** 初始查询 */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    initialQuery?: QueryBuilderRuleGroup<Record<string, unknown>>;
    /** 最大嵌套层级 */
    maxDepth?: number;
  }>(),
  { maxDepth: 3 }
);

const emit = defineEmits<{
  /** 查询变更（无规则时 emit undefined 而不是空 RuleGroup） */
  queryChange: [query: { combinator: 'and' | 'or'; rules: unknown[] } | undefined];
  /** 验证变更 */
  validationChange: [result: ValidationResult];
}>();

// 查询状态与动作来自 headless 的 QueryBuilderController（与自定义展示同一个控制器）
const controller = createQueryBuilderController<Record<string, unknown>>({
  i18n: modelI18n,
  config: { maxNestingLevel: props.maxDepth }
});

// 订阅不回放当前状态：先取创建时的快照，之后只跟随状态与校验事件
const start = controller.snapshot;
const rootGroup = shallowRef<UIRuleGroup | undefined>(start.state.rootGroup as UIRuleGroup);
const validation = shallowRef<ValidationResult | undefined>(start.validation);
const unsubscribe = controller.subscribe((snapshot, event) => {
  if (event.type === 'stateChanged') rootGroup.value = snapshot.state.rootGroup as UIRuleGroup;
  else if (event.type === 'validationChanged') validation.value = snapshot.validation;
});

/** initialQuery 是否已应用（只应用一次） */
let initialQueryApplied = false;

// 监听字段变化并同步到控制器：空列表同样同步，字段被撤下后既有子规则立即按「字段不存在」校验
watch(
  () => props.fields,
  fields => controller.setFields(fields),
  { immediate: true }
);

// 监听初始查询并加载（只应用一次，避免用户修改后被重置）
watch(
  () => props.initialQuery,
  initial => {
    if (!initialQueryApplied) {
      if (initial) {
        initialQueryApplied = true;
        controller.fromAiaoRxQuery(initial);
      }
    }
  },
  { immediate: true }
);

// 监听查询变化并发出事件：挂载时先发一次当前查询（已载入的 initialQuery，没有规则则为 undefined），与 Angular 同口径
watch(
  rootGroup,
  group => {
    if (group) {
      const query = controller.toAiaoRxQuery();
      if (!query.rules || query.rules.length === 0) {
        emit('queryChange', undefined);
      } else {
        emit('queryChange', query);
      }
    }
  },
  { immediate: true }
);

// 监听验证变化并发出事件：挂载时同样先发一次当前校验结果
watch(
  validation,
  v => {
    if (v) {
      emit('validationChange', v);
    }
  },
  { immediate: true }
);

// 同步 maxDepth 到控制器
watch(
  () => props.maxDepth,
  depth => {
    controller.setMaxNestingLevel(depth);
  },
  { immediate: true }
);

onScopeDispose(() => {
  unsubscribe();
  controller.dispose();
});

/** 是否有规则 */
const hasRules = computed(() => {
  const group = rootGroup.value;
  return !!group && group.rules.length > 0;
});

/** 添加第一条规则（起始操作符与值见 `defaultQueryRule`） */
const handleAddFirstRule = (): void => {
  const firstField = props.fields[0];
  if (firstField) controller.addRule(undefined, defaultQueryRule(firstField));
};

/** 清空所有规则 */
const handleClear = (): void => {
  controller.clear();
};

/** 添加规则到指定组 */
const onAddRule = (event: { parentId: string; rule: Omit<UIRule, 'id'> }): void => {
  controller.addRule(event.parentId, event.rule);
};

/** 添加子组到指定组 */
const onAddGroup = (parentId: string): void => {
  controller.addGroup(parentId);
};

/** 删除规则或组 */
const onRemoveItem = (id: string): void => {
  controller.remove(id);
};

/** 更新规则 */
const onUpdateRule = (event: { id: string; updates: Partial<UIRule> }): void => {
  controller.updateRule(event.id, event.updates);
};

/** 更新组合器 */
const onUpdateCombinator = (event: { id: string; combinator: 'and' | 'or' }): void => {
  controller.updateGroupCombinator(event.id, event.combinator);
};

defineExpose({
  rootGroup,
  hasRules,
  handleAddFirstRule,
  handleClear,
  onAddRule,
  onAddGroup,
  onRemoveItem,
  onUpdateRule,
  onUpdateCombinator
});
</script>

<template>
  <div class="subquery-builder border-base-300 bg-base-200/50 border-l-2 p-2">
    <div
      v-if="!hasRules"
      class="text-base-content/60 flex items-center gap-2"
    >
      <Button
        class="btn btn-ghost btn-xs"
        type="button"
        @click="handleAddFirstRule"
      >
        {{ t('text.cb29450db8') }}
      </Button>
      <span class="text-xs opacity-50">{{ t('text.3d5c3c3dba') }}</span>
    </div>
    <template v-else>
      <QueryGroup
        class="rx-subquery-root-group"
        :depth="0"
        :fields="fields"
        :group="rootGroup!"
        :max-depth="maxDepth"
        @add-group="onAddGroup"
        @add-rule="onAddRule"
        @remove-item="onRemoveItem"
        @update-combinator="onUpdateCombinator"
        @update-rule="onUpdateRule"
      />
      <div class="mt-2 flex justify-end">
        <Button
          class="btn btn-ghost btn-xs text-error"
          type="button"
          @click="handleClear"
        >
          {{ t('text.1ef3de06b3') }}
        </Button>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* 等价 Angular 侧 `rx-query-group ::ng-deep > .rx-query-group { border: 0; padding: 0 }`：
   只去掉子查询根组的边框与内边距，不波及其内部嵌套组。 */
.subquery-builder :deep(.rx-subquery-root-group) {
  border: 0;
  padding: 0;
}

/* 子条件已被外层缩进挤占宽度：每条子规则保持单行（字段 / 操作符 / 值 / 删除），
   选择器与输入框允许收缩并截断，而不是换行成多排。 */
.subquery-builder :deep(.rx-query-rule-row) {
  flex-wrap: nowrap;
}

.subquery-builder :deep(.rx-query-rule-row > *) {
  min-width: 0;
}

.subquery-builder :deep(.rx-query-rule-row [data-rx-query-picker]),
.subquery-builder :deep(.rx-query-rule-row .input),
.subquery-builder :deep(.rx-query-rule-row .select) {
  min-width: 5rem !important;
}
</style>
