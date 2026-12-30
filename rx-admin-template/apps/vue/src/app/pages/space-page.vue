<script setup lang="ts">
/**
 * 工作台布局（ADMIN-US-237，D-25 改写）：站点根下的工作台路由共用一个宿主挂协作界面，分区与变更请求来自地址（经协作包的
 * 路由桥）；段不在路由清单里或页面尚未交付时替换成第一段。挂载即进入部署里唯一的工作台。
 *
 * 实体页（ADMIN-US-238）：协作界面只渲染上方的上下文区，下面的路由出口在 `space-database.vue` 里，它提供工作台库，
 * 实体壳与列表页读写工作台库（本机工作台库已下线，ADMIN-US-267）。
 */
import { workbenchPageSettings } from '../shell/workbench-page-settings';
import { workbenchShell } from '../shell/workbench-shell';

import type { AiaoRx } from '@aiao/rx';
import {
  bindWorkbenchRecordSource,
  defaultSyncWorkbench,
  mountCollaboration,
  offlineShellFor,
  SpaceRouteBridge,
  type WorkbenchEntityVisibility
} from '@aiao/rx-collaboration';
import { authSession, legacyWorkbenchPath, spaceRouteOf } from '@aiao/rx-collaboration/auth';
import { computed, onMounted, onUnmounted, shallowRef, useTemplateRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { loginUrl } from '../shell/auth-gate';
import SpaceAccessGate from '../shell/space-access-gate.vue';
import { SPACE_PAGES } from '../space-pages';
import { collaborationLabels } from '../entities/collaboration-labels';
import { WORKBENCH_NAMESPACES } from '../entities/entity-registry';
import { SPACE_ACCESS, WORKBENCH_SCHEMA_VERSION } from '../entities/workbench-entities';
import { createTeamDatabase } from '../rx/team-database';
import SpaceDatabase from './space-database.vue';

const ENTITY_VISIBILITY: WorkbenchEntityVisibility = { namespaces: WORKBENCH_NAMESPACES, access: SPACE_ACCESS };

const host = useTemplateRef<HTMLDivElement>('host');
const route = useRoute();
const router = useRouter();
// 路由桥收到的地址带上查询：历史页的位置写在查询里（ADMIN-US-258），只换查询也要重绘
const bridge = new SpaceRouteBridge(
  route.fullPath,
  (path, replace) => {
    void (replace ? router.replace(path) : router.push(path));
  },
  SPACE_PAGES
);
// 旧地址（/s、/local、/collaboration）由路由表重定向，落定后的地址才是工作台路径；中途的旧地址不能喂给桥——spaceRouteOf 认不出
// 旧地址，兜底把地址换成第一段 /entities，会抢在路由表重定向之前改掉地址（受邀链接 /collaboration#join=… 会落到实体页而不是概览）
watch(
  () => route.fullPath,
  address => {
    if (legacyWorkbenchPath(address.split('#')[0]) !== null) return;
    bridge.follow(address);
  },
  { immediate: true }
);
const workbench = defaultSyncWorkbench();
const database = shallowRef<AiaoRx | undefined>(workbench.spaceDatabase);
const blocked = shallowRef(false);
const follow = () => {
  database.value = workbench.spaceDatabase;
  // 写数据查功能权限表（ADMIN-US-242）：有写权限但还没打开分支时出口停用
  blocked.value = workbench.access.feature('write').state === 'available' && !workbench.branchOpen;
};
const unsubscribe = workbench.subscribe(follow);
// 记录来源（ADMIN-US-247）的登记推迟到本轮补丁结束：页签「刷新」用键控宿主重挂页面，Vue 先挂新树、后卸旧树，
// 新旧页面在新页面接线时短暂共存。setup 里立刻登记会撞上旧页面还没注销的同标识来源（面板对重复标识抛错），新页面的接线被
// 这条错误打断——旧页面随后卸载，内容区只剩空壳（e2e「右键菜单刷新」里搜索输入消失）。补丁结束后旧页面已经卸载，
// 此时登记不会再撞。React 端经 useEffect 天然在提交之后登记，时序与此对齐。
let unbindRecordSource: (() => void) | undefined;
let unmounted = false;
onMounted(() => {
  queueMicrotask(() => {
    if (unmounted) return;
    unbindRecordSource = bindWorkbenchRecordSource(workbench, ENTITY_VISIBILITY, workbenchShell, path => {
      void router.push(path);
    });
  });
});
/** 库实例的页面键：重新打开工作台库之后，实体页整体重建（ADMIN-US-237）。 */
const keys = new WeakMap<AiaoRx, number>();
let nextKey = 0;
const keyOf = (value: AiaoRx) => {
  let key = keys.get(value);
  if (key === undefined) {
    key = ++nextKey;
    keys.set(value, key);
  }
  return key;
};
// 实体页与登记进工作台的自定义页面（ADMIN-US-242 AC#6）都渲染在工作台库的出口里
const entities = computed(() => ['entities', 'page'].includes(spaceRouteOf(route.path, SPACE_PAGES).location.section));
// 停在主干镜像上只停用实体页：自定义页面（如订单页，订单库与分支无关，ADMIN-US-287）不随分支停用
const customPage = computed(() => spaceRouteOf(route.path, SPACE_PAGES).location.section === 'page');
let dispose: (() => void) | undefined;
onMounted(() => {
  if (host.value)
    dispose = mountCollaboration(host.value, {
      session: authSession(),
      signIn: () => workbenchShell.navigate(loginUrl(window.location.pathname)),
      translate: (key, values) => workbenchShell.i18n.t(key, values),
      subscribeLanguage: listener => {
        const sub = workbenchShell.i18n.changes$.subscribe(listener);
        return () => sub.unsubscribe();
      },
      labels: collaborationLabels,
      createTeamDatabase,
      // 应用内置的数据模式编号（ADMIN-US-246 步骤二）：与工作台登记的编号比对
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      route: bridge,
      entityVisibility: ENTITY_VISIBILITY,
      // 离线外壳另外应答登记进工作台的页面（订单页），离线时直接打开也能冷启动
      offlineShell: offlineShellFor(SPACE_PAGES),
      // 「我的修改」页按外壳的移动端判定把左列表右详情改为上下切换（ADMIN-US-231）
      mobile: workbenchShell.isMobile,
      // 概览与搜索页的宿主设置（ADMIN-US-247、ADMIN-US-267）：搜索每页条数偏好（概览按 2026-12-11 拍板已不含快捷操作）
      pageSettings: workbenchPageSettings(),
      // 首次载入完成后预取工作台路由的懒加载页面（与路由表的工作台子树同一组导入），联网时没打开过的页面离线也打得开（ADMIN-US-239）；
      // 账号菜单「此设备上的数据」按需加载的工作台库模块（与 account-menu 同一组导入）一并预取，离线时照样能移除副本
      // （ADMIN-US-234 AC#6）；/local/… 等旧地址的重定向写在路由表里、随入口加载，离线同样落到工作台（ADMIN-US-267 AC#3）
      prefetch: () =>
        Promise.all([
          import('./entity-shell.vue'),
          import('./entity-list-page.vue'),
          ...SPACE_PAGES.map(page => page.load()),
          import('../rx/team-database')
        ])
    });
  follow();
});
onUnmounted(() => {
  unmounted = true;
  unsubscribe();
  unbindRecordSource?.();
  dispose?.();
});
</script>
<template>
  <!-- 路由的门（ADMIN-US-242）：包住协作界面与实体页出口；不放行时内容区是无权访问页，地址不变 -->
  <div
    class="flex min-h-0 flex-1 flex-col"
    data-testid="space-page"
    ><SpaceAccessGate :ready="!!database"
      ><div ref="host"></div
      ><SpaceDatabase
        v-if="entities && database"
        :key="keyOf(database)"
        :database="database"
        :blocked="blocked && !customPage" /></SpaceAccessGate
  ></div>
</template>
