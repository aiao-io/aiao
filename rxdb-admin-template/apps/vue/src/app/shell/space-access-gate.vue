<script setup lang="ts">
/**
 * 路由的门（ADMIN-US-242）：包住工作台路由的内容，按路由清单里该项的功能键与所需权限的声明、经 `useSpaceAccess()` 订阅判定
 * （`spaceRouteGate()`）。不满足时内容区显示无权访问页、地址不变；授权未知时在内容上方常驻一句说明。直达、刷新、从页签进入与角色中途
 * 变化走同一段代码。与 React、Angular 的同名组件同一个判定与同一份说明（都在协作包里）；门只决定呈现，不拦读取。
 */
import { mountSpaceGate, type SpaceGateView } from '@rxdb-admin-template/collaboration';
import { spaceRouteGate, workbenchPath } from '@rxdb-admin-template/collaboration/auth';
import { computed, onMounted, onUnmounted, useTemplateRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { SPACE_ACCESS } from '../entities/workbench-entities';
import { SPACE_PAGES } from '../space-pages';
import { useSpaceAccess } from './sync-workbench';
import { workbenchShell } from './workbench-shell';

const props = defineProps<{
  /** 工作台本机库已打开（`workbench.spaceDatabase`）；没打开时不下结论，由协作界面显示进入中、载入失败或「还不是成员」 */
  ready: boolean;
}>();
const route = useRoute();
const router = useRouter();
const access = useSpaceAccess();
/** 门此刻的判定。 */
const gate = computed(() =>
  spaceRouteGate(
    route.path,
    {
      status: access.status.value,
      permissions: access.permissions.value,
      role: access.role.value,
      ready: props.ready
    },
    SPACE_ACCESS,
    SPACE_PAGES
  )
);
const slot = useTemplateRef<HTMLDivElement>('slot');
let view: SpaceGateView | undefined;
onMounted(() => {
  if (!slot.value) return;
  view = mountSpaceGate(slot.value, {
    gate: gate.value,
    home: () => void router.push(workbenchPath()),
    translate: (key, values) => workbenchShell.i18n.t(key, values),
    subscribeLanguage: listener => {
      const subscription = workbenchShell.i18n.changes$.subscribe(listener);
      return () => subscription.unsubscribe();
    }
  });
});
watch(gate, next => view?.update(next));
onUnmounted(() => view?.dispose());
</script>
<template>
  <div
    class="flex min-h-0 flex-1 flex-col"
    data-testid="space-access-gate"
    :data-feature="gate.feature"
    :data-open="String(gate.open)"
    ><div
      ref="slot"
      class="contents"
    ></div
    ><div :class="gate.open ? 'flex min-h-0 flex-1 flex-col' : 'hidden'"><slot /></div
  ></div>
</template>
