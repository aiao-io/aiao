<script lang="ts">
import { registerOrders } from '@aiao/rx-admin-template-orders/entry';

// 订单库（ADMIN-US-284 AC#12）：列进「此设备上的数据」与退出确认，移除工作台副本时一起移除；工厂按需加载，不进首屏。
// 写在这里是要随模块加载只登记一次，与另两端相同：<script setup> 里的语句到挂载才执行，偏好里关掉账号菜单就一直没有登记
registerOrders(() => import('../rx/order-database').then(module => module.createOrderDatabase));
</script>
<script setup lang="ts">
/** 外壳顶栏右侧的全局账号菜单（只显示头像，D-26）：邮箱与登录状态、「此设备上的数据」（ADMIN-US-234）与退出账号；本机工作台库已下线，没有本机数据的入口（ADMIN-US-267）。 */
import { mountAccount } from '@aiao/rx-collaboration/auth';
import { onMounted, onUnmounted, useTemplateRef, watch } from 'vue';
import { appConfig } from '../app-config';
import { workbenchShell } from './workbench-shell';

/** 是否挂在侧栏：账号菜单的弹出位置随之切换（侧栏账号块弹出在上方，顶栏头像弹出在下方）。 */
const props = withDefaults(defineProps<{ readonly sidebar?: boolean }>(), { sidebar: false });

const host = useTemplateRef<HTMLSpanElement>('host');
let dispose: (() => void) | undefined;
const mount = (): void => {
  if (host.value)
    dispose = mountAccount(host.value, {
      translate: (key, values) => workbenchShell.i18n.t(key, values),
      subscribeLanguage: listener => {
        const sub = workbenchShell.i18n.changes$.subscribe(listener);
        return () => sub.unsubscribe();
      },
      navigate: url => workbenchShell.navigate(url),
      placement: props.sidebar ? 'sidebar' : 'header',
      currentUrl: () => `${window.location.pathname}${window.location.search}${window.location.hash}`,
      // 长期未推送提醒的阈值天数（ADMIN-US-234 AC#8）
      staleDays: appConfig.staleUnpushedDays,
      // 「此设备上的数据」（ADMIN-US-234）：工作台库的移除入口按需加载，不进首屏
      deviceData: {
        teamDatabase: () => import('../rx/team-database').then(module => module.createTeamDatabase)
      }
    });
};
onMounted(mount);
// 挂载位置变化（换插槽）时重新挂载，弹出位置跟着走
watch(
  () => props.sidebar,
  () => {
    dispose?.();
    mount();
  }
);
onUnmounted(() => dispose?.());
</script>
<template>
  <span
    ref="host"
    :class="sidebar ? 'workbench-account-trigger' : undefined"
  ></span>
</template>
