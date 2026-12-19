<script lang="ts" setup>
/**
 * rx-model 实体列表页（`/entities/:namespace/:name` 子路由）。
 *
 * 可选查询参数 `fixedQuery`（`FixedQuery` 的 JSON）作为列表的固定查询，例如钉住分组排序实体的一组后
 * 才能拖拽排序（US-028 阶段 B，三端 e2e 经它进入）。
 *
 * 可选查询参数 `mode=select` 让列表进入选择模式，确认后在列表上方列出所选实体的 id
 * （US-403 AC#14，三端 e2e 经它核对勾选跨筛选保留）。
 *
 * 演示实体 `TenantNote`（声明了 `access.scope`）的列表上方出授权快照演示面板（US-029）。
 */
import { useAiaoRx } from '@aiao/rx-vue';
import { EntityList } from '@aiao/rx-model-vue';
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { parseEntityListMode } from './entity-list-mode';
import { findGrantDemoTarget } from './grant-demo';
import GrantDemoPanel from './GrantDemoPanel.vue';

/** 列表固定查询的结构（与 `EntityList` 的 `fixedQuery` 输入一致） */
type FixedQuery = { combinator: 'and' | 'or'; rules: unknown[] };

// 注入 AiaoRx 以初始化本地数据库（首次查询经适配器 ready() 自动 connect）
const rx = useAiaoRx();

/** 路由参数 :namespace / :name */
const route = useRoute();
const namespace = computed(() => String(route.params.namespace ?? ''));
const name = computed(() => String(route.params.name ?? ''));
/** 查询参数 `fixedQuery`（`FixedQuery` 的 JSON）：列表的固定查询，JSON 非法时直接抛错 */
const fixedQuery = computed(() => {
  const raw = route.query['fixedQuery'];
  return typeof raw === 'string' ? (JSON.parse(raw) as FixedQuery) : undefined;
});
/** 查询参数 `mode`：`select` 时列表进入选择模式 */
const mode = computed(() => {
  const raw = route.query['mode'];
  return parseEntityListMode(typeof raw === 'string' ? raw : undefined);
});
/** 选择模式下最近一次确认的实体 id（逗号分隔），未确认时为 `null` */
const selectionResult = ref<string | null>(null);
/** 选择模式确认：在列表上方列出所选实体的 id */
const showSelection = (entities: readonly { readonly id: string }[]): void => {
  selectionResult.value = entities.map(entity => entity.id).join(', ');
};
/** 演示实体 `TenantNote`：列表上方出授权快照演示面板 */
const grantDemo = computed(() => findGrantDemoTarget(rx.config.entities, namespace.value, name.value));
</script>

<template>
  <div class="page-host bg-base-100 flex h-full flex-col">
    <GrantDemoPanel
      v-if="grantDemo"
      :target="grantDemo"
    />
    <output
      v-if="selectionResult !== null"
      class="px-4 py-2 text-sm"
      data-testid="entity-selection-result"
      >{{ selectionResult }}</output
    >
    <EntityList
      class="min-h-0 flex-1"
      :fixed-query="fixedQuery"
      :mode="mode"
      :name="name"
      :namespace="namespace"
      @selection-confirmed="showSelection"
    />
  </div>
</template>
