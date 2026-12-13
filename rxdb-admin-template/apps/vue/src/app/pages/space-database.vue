<script setup lang="ts">
/**
 * 工作台布局里实体页的出口（ADMIN-US-238）：在自己这一层 `provideRxDB` 工作台库，出口里的实体壳与列表页读写的都是工作台库
 * （V1 验证过的做法：以库实例为键的包裹组件）。有编辑权但还没打开分支时，出口整体停用并提示先新建或打开分支。
 */
import type { RxDB } from '@aiao/rxdb';
import { useI18n } from '@aiao/rxdb-i18n-vue';
import { provideRxDB } from '@aiao/rxdb-vue';
import { RouterView } from 'vue-router';
const props = defineProps<{ database: RxDB; blocked: boolean }>();
provideRxDB(props.database);
const { t } = useI18n();
</script>
<template>
  <div
    class="flex min-h-0 flex-1 flex-col"
    data-testid="space-entities"
    ><p
      v-if="props.blocked"
      class="alert alert-warning alert-soft mx-4 mt-2 text-sm"
      role="status"
      data-testid="space-entity-blocked"
      >{{ t('space.entityBlocked') }}</p
    ><div
      class="flex min-h-0 flex-1 flex-col"
      :inert="props.blocked || undefined"
      ><RouterView /></div
  ></div>
</template>
