import type { AiaoRx } from '@aiao/rx';
import {
  bindWorkbenchRecordSource,
  defaultSyncWorkbench,
  mountCollaboration,
  offlineShellFor,
  SpaceRouteBridge,
  type WorkbenchEntityVisibility
} from '@aiao/rx-collaboration';
import { authSession, canLeaveSpace, spaceRouteOf } from '@aiao/rx-collaboration/auth';
import { useI18n } from '@aiao/rx-i18n-react';
import { AiaoRxProvider } from '@aiao/rx-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Outlet, useBlocker, useLocation, useNavigate } from 'react-router-dom';
import { appConfig } from '../app-config';
import { collaborationLabels } from '../entities/collaboration-labels';
import { SPACE_ACCESS, WORKBENCH_SCHEMA_VERSION } from '../entities/workbench-entities';
import { createTeamDatabase } from '../rx/team-database';
import { loginUrl } from '../shell/auth-gate';
import { SpaceAccessGate } from '../shell/space-access-gate';
import { workbenchPageSettings } from '../shell/workbench-page-settings';
import { workbenchShell } from '../shell/workbench-shell';
import { SPACE_PAGES } from '../space-pages';

/** 库实例的页面键：重新打开工作台库之后，实体页整体卸载再挂上，不留旧库的引用（ADMIN-US-237）。 */
const databaseKeys = new WeakMap<AiaoRx, number>();
let nextDatabaseKey = 0;
function keyOf(database: AiaoRx): number {
  let key = databaseKeys.get(database);
  if (key === undefined) {
    key = ++nextDatabaseKey;
    databaseKeys.set(database, key);
  }
  return key;
}

/** 概览、搜索与命令面板里实体的可见范围（ADMIN-US-247）：与侧栏同一口径（命名空间与所需权限的声明）。 */
const ENTITY_VISIBILITY: WorkbenchEntityVisibility = { namespaces: appConfig.visibleNamespaces, access: SPACE_ACCESS };

/**
 * 工作台布局（ADMIN-US-237，D-25 改写）：站点根下的工作台路由共用一个宿主挂协作界面，分区与变更请求来自地址（经协作包的
 * 路由桥）；段不在路由清单里或页面尚未交付时替换成第一段。挂载即进入部署里唯一的工作台。
 *
 * @remarks
 * 实体页（ADMIN-US-238）：协作界面只渲染上方的上下文区，下面的路由出口包在工作台库的 `AiaoRxProvider` 里，
 * 实体壳与列表页读写工作台库（本机工作台库已下线，ADMIN-US-267）。有编辑权但还没打开分支时（停在主干镜像上），出口整体停用并提示先新建或打开分支。
 */
export default function SpacePage() {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  // 路由桥只用绝对地址导航，挂载时取一次 navigate 即可；地址带上查询：历史页的位置写在查询里（ADMIN-US-258），只换查询也要重绘
  const [bridge] = useState(
    () =>
      new SpaceRouteBridge(
        location.pathname + location.search,
        (path, replace) => void navigate(path, { replace }),
        SPACE_PAGES
      )
  );
  const [workbench] = useState(() => defaultSyncWorkbench());
  // 订阅按工作台实例固定（与 `shell/sync-workbench.ts` 同写法）：每次渲染新建函数会让 `useSyncExternalStore` 退订再重订
  const subscribe = useCallback((listener: () => void) => workbench.subscribe(listener), [workbench]);
  const database = useSyncExternalStore(subscribe, () => workbench.spaceDatabase);
  // 写数据查功能权限表（ADMIN-US-242）：有写权限但还没打开分支时出口停用
  const blocked = useSyncExternalStore(
    subscribe,
    () => workbench.access.feature('write').state === 'available' && !workbench.branchOpen
  );
  useEffect(() => bridge.follow(location.pathname + location.search), [bridge, location.pathname, location.search]);
  useEffect(
    () => bindWorkbenchRecordSource(workbench, ENTITY_VISIBILITY, workbenchShell, path => void navigate(path)),
    [navigate, workbench]
  );
  // 离开工作台之前（例如后退）与工作台里换页：编辑界面还有未保存的输入就拦下，留在原地（ADMIN-US-237 AC#8）
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      currentLocation.pathname !== nextLocation.pathname && !canLeaveSpace(nextLocation.pathname)
  );
  useEffect(() => {
    if (blocker.state === 'blocked') blocker.reset();
  }, [blocker]);
  useEffect(() => {
    if (!host.current) return;
    return mountCollaboration(host.current, {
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
      // 概览与搜索页的宿主设置（ADMIN-US-247、ADMIN-US-267）：搜索每页条数偏好（概览按 2026-12-11 拍板已不含快捷操作）
      pageSettings: workbenchPageSettings(),
      // 「我的修改」页按外壳的移动端判定把左列表右详情改为上下切换（ADMIN-US-231）
      mobile: workbenchShell.isMobile,
      // 首次载入完成后预取工作台路由的懒加载页面（与路由表的工作台子树同一组导入），联网时没打开过的页面离线也打得开（ADMIN-US-239）；
      // 账号菜单「此设备上的数据」按需加载的工作台库模块（与 account-menu 同一组导入）一并预取，离线时照样能移除副本
      // （ADMIN-US-234 AC#6）；旧地址的重定向页一并预取，离线打开 /local/… 等旧地址同样落到工作台（ADMIN-US-267 AC#3）
      prefetch: () =>
        Promise.all([
          import('./entity-shell'),
          import('./entity-list-page'),
          ...SPACE_PAGES.map(page => page.load()),
          import('../rx/team-database'),
          import('./legacy-redirect')
        ])
    });
  }, [bridge]);
  // 实体页与登记进工作台的自定义页面（ADMIN-US-242 AC#6）都渲染在工作台库的出口里
  const section = spaceRouteOf(location.pathname, SPACE_PAGES).location.section;
  const entities = (section === 'entities' || section === 'page') && !!database;
  // 停在主干镜像上只停用实体页：自定义页面（如订单页，订单库与分支无关，ADMIN-US-287）不随分支停用
  const inert = blocked && section === 'entities';
  return (
    <div className='flex min-h-0 flex-1 flex-col' data-testid='space-page'>
      {/* 路由的门（ADMIN-US-242）：包住协作界面与实体页出口；不放行时内容区是无权访问页，地址不变 */}
      <SpaceAccessGate ready={!!database}>
        <div ref={host} />
        {entities && (
          <div className='flex min-h-0 flex-1 flex-col' data-testid='space-entities'>
            {inert && (
              <p
                className='alert alert-warning alert-soft mx-4 mt-2 text-sm'
                role='status'
                data-testid='space-entity-blocked'
              >
                {t('space.entityBlocked')}
              </p>
            )}
            <div className='flex min-h-0 flex-1 flex-col' inert={inert}>
              <AiaoRxProvider key={keyOf(database)} db={database}>
                <Outlet />
              </AiaoRxProvider>
            </div>
          </div>
        )}
      </SpaceAccessGate>
    </div>
  );
}
