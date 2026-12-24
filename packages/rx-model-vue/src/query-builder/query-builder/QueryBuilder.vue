<script lang="ts" setup>
const { t, runtime: modelI18n } = useModelI18n();

import { useModelI18n } from '../../i18n';

/**
 * Vue Query Builder 主组件（对齐 Angular 侧 `QueryBuilderComponent`）。
 *
 * 提供可视化的查询条件构建界面，支持：
 * - 传入 SchemaInfo 或 FieldMetadata[] 定义可用字段；
 * - 拖拽重排规则和分组；
 * - 嵌套分组（最大 5 层）；
 * - 实时验证；
 * - 标题栏（标题、条件数、清空）固定在顶部，只滚条件区；新增条件 / 分组后滚到它并聚焦。
 */
import {
  createQueryBuilderController,
  defaultQueryRule,
  type FieldMetadata,
  type RuleGroup,
  type SchemaInfo,
  type UIRule,
  type ValidationResult
} from '@aiao/rx-model';
import { Button } from '@ui-sdk/vue/button';
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import QueryGroup from '../query-group/QueryGroup.vue';
import { QueryDragDropHandler, type UIRuleGroup } from '../query-group/query-drag-drop';
import type { AiaoRxQueryOutput } from './query-builder-types';

const props = withDefaults(
  defineProps<{
    /** Schema 信息，包含字段定义 */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    schema?: SchemaInfo;
    /** 字段列表（直接传入，优先于 schema） */
    fields?: FieldMetadata[];
    /** 初始查询条件（可选） */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    initialQuery?: AiaoRxQueryOutput<Record<string, unknown>>;
    /** 最大嵌套层级 */
    maxDepth?: number;
    /** 内容区域最大高度（超出后滚动） */
    height?: string;
    /** 是否开启拖拽排序功能 */
    enableDrag?: boolean;
    /** 是否开启分组展开/收起功能 */
    enableCollapse?: boolean;
    /**
     * 平铺条件：只用「且」连接、不分组；载入的条件带「或」或分组、同一字段的同一操作符重复时校验不通过
     *
     * 用于服务端以具名参数接收条件的场合，保证给出的条件都表达得出来
     */
    flat?: boolean;
  }>(),
  { fields: () => [], maxDepth: 5, height: '80vh', enableDrag: true, enableCollapse: true, flat: false }
);

const emit = defineEmits<{
  /** 查询条件变更 */
  queryChange: [query: AiaoRxQueryOutput<Record<string, unknown>>];
  /** 验证状态变更 */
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

const scrollContainer = ref<HTMLElement | null>(null);

const dragDropHandler = new QueryDragDropHandler((itemId, targetGroupId, targetIndex) =>
  controller.moveItem(itemId, targetGroupId, targetIndex)
);

/** 上次应用的 initialQuery 引用，用于检测是否有新查询需要加载 */
let lastAppliedInitialQuery: unknown = undefined;

/** 计算后的字段列表（fields 优先，其次 schema.fields） */
const fieldsComputed = computed(() => {
  const directFields = props.fields;
  if (directFields && directFields.length > 0) {
    return directFields;
  }
  const schemaInfo = props.schema;
  return schemaInfo?.fields ?? [];
});

/** 验证错误列表 */
const validationErrors = computed(() => validation.value?.errors ?? []);

/** 是否有规则 */
const hasRules = computed(() => {
  const group = rootGroup.value;
  return !!group && group.rules.length > 0;
});

/** 分组里的条件数（含子分组）。 */
const countRules = (group: UIRuleGroup): number =>
  group.rules.reduce((total, item) => total + ('rules' in item ? countRules(item as UIRuleGroup) : 1), 0);

/** 条件数（含子分组里的条件），显示在标题栏。 */
const ruleCount = computed(() => (rootGroup.value ? countRules(rootGroup.value) : 0));

// 监听字段变化并同步到控制器：空列表同样同步——字段被撤下后，既有规则要立即按「字段不存在」校验，
// 不能让控制器留着界面上已经选不到的旧字段
watch(fieldsComputed, fields => controller.setFields(fields), { immediate: true });

watch(
  () => props.flat,
  flat => controller.setFlat(flat),
  { immediate: true }
);

// 监听初始查询并加载（引用变化时重新加载，用户修改不影响此 prop 故不会覆盖）
watch(
  () => props.initialQuery,
  initial => {
    if (initial !== undefined && initial !== lastAppliedInitialQuery) {
      lastAppliedInitialQuery = initial;
      controller.fromAiaoRxQuery(initial as unknown as RuleGroup<Record<string, unknown>>);
    }
  },
  { immediate: true }
);

// 监听查询变化并发出事件：挂载时先发一次当前查询（已载入的 initialQuery，没有则为空查询），与 Angular / React 同口径
watch(
  rootGroup,
  group => {
    if (group) {
      emit('queryChange', controller.toAiaoRxQuery() as AiaoRxQueryOutput<Record<string, unknown>>);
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

/** 新增的条件 / 分组：滚到可见处并聚焦它的第一个选择器（加在子分组里时不一定在底部）。 */
const revealItem = (id: string | undefined): void => {
  if (!id) return;
  setTimeout(() => {
    const item = scrollContainer.value?.querySelector<HTMLElement>(`[data-rx-query-item="${id}"]`);
    if (!item) return;
    item.scrollIntoView?.({ block: 'nearest' });
    (item.querySelector<HTMLElement>('[data-rx-query-picker]') ?? item.querySelector<HTMLElement>('button'))?.focus();
  }, 0);
};

/** 添加第一个规则（用首个字段建规则，起始操作符与值见 `defaultQueryRule`） */
const addFirstRule = (): void => {
  const firstField = fieldsComputed.value[0];
  if (firstField) revealItem(controller.addRule(undefined, defaultQueryRule(firstField)));
};

/** 清空所有规则 */
const clearAll = (): void => {
  controller.clear();
};

/** 添加规则到指定组 */
const onAddRule = (event: { parentId: string; rule: Omit<UIRule, 'id'> }): void => {
  revealItem(controller.addRule(event.parentId, event.rule));
};

/** 添加子组到指定组 */
const onAddGroup = (parentId: string): void => {
  revealItem(controller.addGroup(parentId));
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
  hasRules,
  rootGroup,
  validationErrors,
  fieldsComputed,
  dragDropHandler,
  addFirstRule,
  clearAll,
  onAddRule,
  onAddGroup,
  onRemoveItem,
  onUpdateRule,
  onUpdateCombinator
});
</script>

<template>
  <div
    class="rx-query-builder bg-base-100 flex min-h-0 flex-1 flex-col"
    :aria-label="t('text.56a9f5c541')"
    role="search"
    :style="{ 'max-height': height }"
    tabindex="0"
  >
    <!-- 标题栏不随条件滚动：标题、条件数与「清空」始终在顶部 -->
    <div
      class="mb-2 flex shrink-0 items-center justify-between gap-2"
      data-rx-query-header
    >
      <h3
        id="query-builder-title"
        class="flex items-center gap-2 text-base"
      >
        {{ t('text.648fdced03') }}
        <span
          v-if="hasRules"
          class="badge badge-ghost badge-sm"
          :aria-label="t('filter.ruleCount', { count: ruleCount })"
          data-rx-rule-count
          >{{ ruleCount }}</span
        >
      </h3>
      <div
        class="flex gap-2"
        :aria-label="t('text.7ed37bf1ef')"
        role="toolbar"
      >
        <Button
          v-if="hasRules"
          class="btn btn-ghost btn-sm"
          :aria-label="t('text.d5766fc7e7')"
          :title="t('text.aa3624ed89')"
          type="button"
          @click="clearAll"
          @keydown.enter="clearAll"
        >
          {{ t('text.1ef3de06b3') }}
        </Button>
      </div>
    </div>

    <!-- 只滚条件区 -->
    <div
      ref="scrollContainer"
      class="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      data-rx-query-scroll
    >
      <!-- 空状态提示 -->
      <div
        v-if="!hasRules"
        class="text-base-content/60 min-w-md py-8 text-center"
        aria-live="polite"
        role="status"
      >
        <div
          class="mb-2 flex justify-center"
          aria-hidden="true"
        >
          <svg
            class="size-12 opacity-40"
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            viewBox="0 0 24 24"
            xmlns="http://www.w3.org/2000/svg"
          >
            <circle
              cx="11"
              cy="11"
              r="8"
            />
            <path d="m21 21-4.3-4.3" />
          </svg>
        </div>
        <p class="mb-4"> {{ t('text.d9f64a68c4') }} </p>
        <Button
          class="btn btn-sm"
          :aria-label="t('text.25ed2ab519')"
          type="button"
          @click="addFirstRule"
        >
          {{ t('text.25ed2ab519') }}
        </Button>
      </div>

      <!-- 根规则组 -->
      <QueryGroup
        v-else
        :allow-collapse="enableCollapse && !flat"
        :depth="0"
        :drag-drop-handler="enableDrag && !flat ? dragDropHandler : undefined"
        :errors="validationErrors"
        :fields="fieldsComputed"
        :flat="flat"
        :group="rootGroup!"
        :max-depth="maxDepth"
        role="region"
        @add-group="onAddGroup"
        @add-rule="onAddRule"
        @remove-item="onRemoveItem"
        @update-combinator="onUpdateCombinator"
        @update-rule="onUpdateRule"
      />
    </div>
  </div>
</template>
