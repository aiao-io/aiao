<script setup lang="ts">
import { carriesInvitation, mountLogin, redirectTarget } from '@rxdb-admin-template/collaboration/auth';
import { onMounted, onUnmounted, useTemplateRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import { returnTo } from '../shell/auth-gate';
import { workbenchShell } from '../shell/workbench-shell';

const host = useTemplateRef<HTMLDivElement>('host');
const route = useRoute();
let dispose: (() => void) | undefined;
let stop: (() => void) | undefined;
// redirect 参数变化时释放旧实例、按新目标重建挂载（照 React 的 useEffect [target]，login-page.tsx）
const mount = (): void => {
  const redirect = route.query['redirect'];
  const target = redirectTarget(typeof redirect === 'string' ? redirect : null);
  dispose?.();
  if (host.value)
    dispose = mountLogin(host.value, {
      translate: (key, values) => workbenchShell.i18n.t(key, values),
      subscribeLanguage: listener => {
        const sub = workbenchShell.i18n.changes$.subscribe(listener);
        return () => sub.unsubscribe();
      },
      // 整页载入目标地址：页面按新账号的身份重新启动，打开它自己的本机库（ADMIN-US-222）；邀请片段（`#join=…`）在登录页自己的地址片段里，
      // 接回目标地址，回到落地卡片（ADMIN-US-245）
      signedIn: () => window.location.replace(window.location.origin + returnTo(target, window.location.hash)),
      invited: carriesInvitation(window.location.href),
      brand: () => workbenchShell.i18n.t('app.brandTitle')
    });
};
onMounted(() => {
  mount();
  stop = watch(() => route.query['redirect'], mount);
});
onUnmounted(() => {
  stop?.();
  dispose?.();
});
</script>
<template>
  <div
    ref="host"
    class="h-full"
  ></div>
</template>
