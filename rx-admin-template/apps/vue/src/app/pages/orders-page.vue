<script setup lang="ts">
/** 独立订单库的本机投影使用工作台标准实体列表。 */
import type { EntityListDataSource } from '@aiao/rx-model';
import { EntityList } from '@aiao/rx-model-vue';
import { mountOrderPage } from '@aiao/rx-admin-template-orders';
import { createPageSlot, defaultSyncWorkbench } from '@aiao/rx-collaboration';
import { authSession } from '@aiao/rx-collaboration/auth';
import { onMounted, onUnmounted, shallowRef, useTemplateRef, watchEffect } from 'vue';
import { createOrderDatabase } from '../rx/order-database';
import { workbenchShell } from '../shell/workbench-shell';

const toolbar = createPageSlot();
const toolbarHost = useTemplateRef<HTMLElement>('toolbarHost');
watchEffect(onCleanup => {
  if (toolbarHost.value) onCleanup(toolbar.attach(toolbarHost.value));
});
const source = shallowRef<EntityListDataSource | null>(null);
const host = useTemplateRef<HTMLDivElement>('host');
let dispose: (() => void) | undefined;
onMounted(() => {
  if (!host.value) return;
  dispose = mountOrderPage(host.value, {
    createOrderDatabase,
    toolbar,
    onSource: data => {
      source.value = data;
    },
    workbench: defaultSyncWorkbench(),
    session: authSession(),
    translate: (key, values) => workbenchShell.i18n.t(key, values),
    subscribeLanguage: listener => {
      const sub = workbenchShell.i18n.changes$.subscribe(listener);
      return () => sub.unsubscribe();
    }
  });
});
onUnmounted(() => dispose?.());
</script>

<template>
  <section
    class="page-host grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)] overflow-hidden"
    data-testid="orders-page"
  >
    <div
      ref="host"
      class="contents"
      data-testid="orders-host"
    />
    <div
      v-if="source"
      class="col-start-1 row-start-2 min-h-0 min-w-0"
      data-testid="orders-grid"
      ><EntityList
        namespace="public"
        name="AdminOrder"
        :data-source="source"
        ><template #toolbarStart
          ><span
            ref="toolbarHost"
            class="contents"
        /></template> </EntityList
    ></div>
  </section>
</template>
