<script setup lang="ts">
/**
 * 实体列表页：路由参数命名的实体经 rx-model 的 `EntityList` 渲染，未注册或不可见的实体给出失败态。
 *
 * 页面读写工作台库（ADMIN-US-238；本机工作台库已下线，ADMIN-US-267）：未保存状态报给协作界面（拦下推送、切换与离开空间，离开页面前提示），
 * 根元素带 `data-unsaved-input`；授权已知且没有编辑权时，列表上方常驻一句只读说明。
 * 地址的 `filter` 参数原样作为初始筛选（用户可以清除）；`records` 参数是暂存的记录清单的键，只列出清单里的记录、写明并给出「显示全部」，
 * 清单已失效（刷新过）时列出全部并提示。只读成员（缺编辑权）且该实体一条记录都没有时列表上方有产品空态（ADMIN-US-240），
 * 编辑者的空态由列表内置引导承担。
 */
import { useI18n } from '@aiao/rx-i18n-vue';
import { EntityList } from '@aiao/rx-model-vue';
import { useAiaoRx } from '@aiao/rx-vue';
import {
  locationGrants,
  recordFilterParam,
  recordListOf,
  recordListParam,
  reportSpaceUnsaved,
  roleLabel,
  shellLocation,
  spaceFeatureState
} from '@rx-admin-template/collaboration/auth';
import { computed, onUnmounted, ref, shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { findWorkbenchEntity } from '../entities/entity-registry';
import AssetCategoryCreate from './asset-category-create.vue';
import SpaceEmptyState from './space-empty-state.vue';
const db = useAiaoRx();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const namespace = computed(() => String(route.params['namespace'] ?? ''));
const name = computed(() => String(route.params['name'] ?? ''));
const found = computed(() => findWorkbenchEntity(db.config.entities, namespace.value, name.value));
// 未保存状态报给协作界面，只读说明按工作台的授权快照
const here = shallowRef(shellLocation.value);
const stopHere = shellLocation.subscribe(() => {
  here.value = shellLocation.value;
});
const dirty = ref(false);
/** 按名取地址的查询参数（同 URLSearchParams 的 get）。 */
const queryParam = (key: string): string | null => {
  const value = route.query[key];
  return typeof value === 'string' ? value : null;
};
/** 地址的 `filter` 参数：列表的初始筛选。 */
const initialFilter = computed(() => queryParam(recordFilterParam) ?? undefined);
/** 地址里暂存的记录清单（同一个查询读出同一份，交给列表的固定条件不随重绘变化）。 */
const records = computed(() => recordListOf({ get: queryParam }));
const fixedQuery = computed(() => (records.value.kind === 'list' ? records.value.filter : undefined));
/** 「显示全部」：去掉地址里记录清单的键，其余参数保留。 */
const showAll = () => void router.push({ query: { ...route.query, [recordListParam]: undefined } });
/**
 * 「写数据」行判为缺权限时的角色（ADMIN-US-242：查功能权限表）：常驻只读说明；授权未知时由实体列表的「还没取到授权」提示条负责。
 */
const readonly = computed(() => {
  const current = here.value;
  if (current.kind !== 'space') return null;
  const write = spaceFeatureState('write', locationGrants(current));
  return write.state !== 'available' && write.reason === 'missing-permission' ? current.role : null;
});
/** 交给实体列表的只读说明（根 US-542：外部只读由平台列表显示原因、关掉写入口），写明角色 */
const readonlyReason = computed(() =>
  readonly.value === null ?
    undefined
  : t('space.entityReadonly', { role: t(`collaboration.${roleLabel(readonly.value)}`) })
);
/** 工作台里的位置（ADMIN-US-240 的空态按它判定有没有编辑权）；不在工作台时为 null。 */
const space = computed(() => {
  const current = here.value;
  return current.kind === 'space' ? current : null;
});
const report = (value: boolean) => {
  dirty.value = value;
  reportSpaceUnsaved(value);
};
onUnmounted(() => {
  stopHere();
  // 离开这个页面：未保存的输入随页面一起作废
  reportSpaceUnsaved(false);
});
</script>
<template>
  <div
    v-if="found"
    class="page-host"
    :data-unsaved-input="dirty ? 'true' : undefined"
    ><p
      v-if="records.kind === 'list'"
      class="alert alert-info alert-soft text-base-content mx-4 mt-2 text-sm"
      role="status"
      data-testid="space-entity-record-list"
      ><span>{{ t('space.recordList', { count: records.ids.length }) }}</span
      ><button
        class="btn btn-ghost btn-xs"
        type="button"
        data-testid="space-entity-show-all"
        @click="showAll"
        >{{ t('space.showAll') }}</button
      ></p
    ><p
      v-else-if="records.kind === 'expired'"
      class="alert alert-warning alert-soft text-base-content mx-4 mt-2 text-sm"
      role="status"
      data-testid="space-entity-record-list-expired"
      >{{ t('space.recordListExpired') }}</p
    ><SpaceEmptyState
      v-if="readonly && space"
      :key="`${namespace}/${name}`"
      :entity="found"
      :here="space" /><EntityList
      :key="`${namespace}/${name}?${initialFilter ?? ''}`"
      :namespace="namespace"
      :name="name"
      :initial-filter="initialFilter"
      :fixed-query="fixedQuery"
      :read-only="readonly !== null"
      :read-only-reason="readonlyReason"
      @dirty-change="report"
    >
      <template
        v-if="namespace === 'assets' && name === 'Asset'"
        #relationFieldAction="{ field, select }"
      >
        <AssetCategoryCreate
          v-if="field.field === 'categoryId'"
          :select="select"
        />
      </template> </EntityList
  ></div>
  <div
    v-else
    class="page-host items-center justify-center gap-2 p-8"
    data-testid="entity-load-failed"
    role="alert"
    ><span class="text-error font-semibold">{{ t('entity.loadFailed') }}</span
    ><span>{{ t('entity.notFound', { namespace, name }) }}</span></div
  >
</template>
