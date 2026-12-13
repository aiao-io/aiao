<script setup lang="ts">
/**
 * 工作台实体页的空态（ADMIN-US-240 AC#2）：只在只读成员（缺编辑权）时渲染，该实体一条记录都没有时在列表上方写明还没有记录、
 * 有编辑权的成员可以添加（「从本机数据导入…」随 D-28 移除）。编辑者的空态由列表内置引导承担。
 * 页面按只读门控挂载，授权未知时不渲染（组件里再防一层）；换实体时由页面重建（计数随实体建立）。判定见 `spaceEmptyState()`。
 */
import type { EntityType } from '@aiao/rxdb';
import { useI18n } from '@aiao/rxdb-i18n-vue';
import { useCount } from '@aiao/rxdb-vue';
import { locationGrants, spaceEmptyState, type ShellLocation } from '@rxdb-admin-template/collaboration/auth';
import { computed } from 'vue';

const props = defineProps<{
  /** 当前实体 */
  entity: EntityType;
  /** 外壳的位置信号（工作台） */
  here: ShellLocation;
}>();
const { t } = useI18n();
// 不带条件的计数：因筛选而没有结果时不算空
const count = useCount(props.entity, { where: { combinator: 'and', rules: [] } });
/** 空态的内容；不是只读成员、授权还没取到、还没数完或有记录时为 null。 */
const empty = computed(() => {
  // 授权还没取到时不下结论：功能权限表会把「写数据」判为不可用，不能当成只读成员展示
  if (locationGrants(props.here).status !== 'known') return null;
  const state = spaceEmptyState(props.here, count.hasValue ? count.value : null);
  return state && !state.canAdd ? state : null;
});
</script>
<template>
  <div
    v-if="empty"
    class="alert alert-soft mx-4 mt-2 flex flex-wrap items-center text-sm"
    role="status"
    data-testid="space-empty-state"
    ><span class="font-medium">{{ t('space.emptyTitle') }}</span
    ><span>{{ t('space.emptyReadonly') }}</span></div
  >
</template>
