<script setup lang="ts">
/**
 * 工作台页面代码取不到时的说明页（ADMIN-US-237 AC#5）：离线时写明首次进入需要联网，联网时是载入失败并给出重试。
 * 只经 `orUnreachable()`（`./workbench-unreachable.ts`）出现，与 React、Angular 的同名组件对称。
 */
import { mountWorkbenchUnreachable } from '@rxdb-admin-template/collaboration/auth';
import { onMounted, onUnmounted, useTemplateRef } from 'vue';
import { workbenchShell } from './workbench-shell';

const host = useTemplateRef<HTMLDivElement>('host');
let dispose: (() => void) | undefined;
onMounted(() => {
  if (host.value)
    dispose = mountWorkbenchUnreachable(host.value, {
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
  <div
    ref="host"
    class="page-host"
  ></div>
</template>
