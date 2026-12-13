<script setup lang="ts">
import { useI18n } from '@aiao/rxdb-i18n-vue';
import { useRxDB } from '@aiao/rxdb-vue';
import { watchEffect } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import { workbenchPath } from '@rxdb-admin-template/collaboration/auth';
import { visibleEntityEntries } from '../entities/entity-registry';
const { t } = useI18n();
const entries = visibleEntityEntries(useRxDB().config.entities);
const route = useRoute();
const router = useRouter();
watchEffect(() => {
  const first = entries[0];
  // 保留查询与片段：邀请链接的 `#join=…` 要一路带到「还不是成员」页（ADMIN-US-237 AC#6）
  if (!route.params['namespace'] && !route.params['name'] && first)
    void router.replace({
      path: `${workbenchPath('entities')}/${first.namespace}/${first.name}`,
      query: route.query,
      hash: route.hash
    });
});
</script>
<template>
  <div
    class="page-host"
    data-testid="entity-shell"
    ><div
      v-if="entries.length === 0"
      role="alert"
      >{{ t('entity.none') }}</div
    ><RouterView
  /></div>
</template>
