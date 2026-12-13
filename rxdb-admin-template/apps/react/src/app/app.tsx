import { AdminLayout, AdminShellProvider, useAdminStore } from '@aiao/rxdb-admin-react';
import { I18nProvider, useI18n } from '@aiao/rxdb-i18n-react';
import {
  authSession,
  closeSpaceTabs,
  followSessionAccount,
  shellLocation
} from '@rxdb-admin-template/collaboration/auth';
import { ArrowLeft, Database, Settings } from 'lucide-react';
import { Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import { Outlet, useLocation, useNavigate, useNavigation } from 'react-router-dom';
import { AccountMenu } from './shell/account-menu';
import { loginUrl } from './shell/auth-gate';
import { PushableBadge } from './shell/pushable-badge';
import { SyncSlot } from './shell/sync-slot';
import { pushableBadgeOf, useSpaceMenu } from './shell/workbench-menu';
import {
  isHeaderWidgetKey,
  SHOW_ACCOUNT_KEY,
  SHOW_MENU_TOGGLE_KEY,
  SHOW_SETTINGS_KEY,
  workbenchShell
} from './shell/workbench-shell';

/** 位置信号的订阅：模块级固定引用，`useSyncExternalStore` 才不会在每次渲染之后退订再重订。 */
const subscribeShellLocation = (listener: () => void): (() => void) => shellLocation.subscribe(listener);

/**
 * 外壳布局：菜单、当前地址、导航状态交给 AdminLayout，路由出口作为内容区。
 *
 * @remarks
 * 本机工作台库已下线（ADMIN-US-267）：外壳根上不再创建、打开或注入本机库，侧栏只有工作台的菜单，命令面板的数据记录来源由工作台布局
 * 登记（ADMIN-US-247），换号判定与本页持有的账号比对（{@link followSessionAccount}），不再读本机库的身份。
 */
function AppLayout() {
  const { t } = useI18n();
  const location = useLocation();
  const navigation = useNavigation();
  const navigate = useNavigate();
  // 侧栏（ADMIN-US-237）：工作台的菜单按位置信号里的授权快照查功能权限表（ADMIN-US-242），命令面板读同一份菜单
  const here = useSyncExternalStore(subscribeShellLocation, () => shellLocation.value);
  const menu = useSpaceMenu(here);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const { showSidebar } = useAdminStore(workbenchShell.layout);
  // 顶栏按钮随偏好「显示账号菜单 / 设置按钮 / 切换导航」挂卸（2026-12-10 拍板：顶栏按钮都能在偏好里配置）
  const { extension } = useAdminStore(workbenchShell.preferences);
  const showAccount = extension[SHOW_ACCOUNT_KEY] !== false;
  const showSettings = extension[SHOW_SETTINGS_KEY] !== false;
  const showMenuToggle = extension[SHOW_MENU_TOGGLE_KEY] !== false;
  const settingsGroup = menu.find(node => node.id === 'space-settings');
  const settings = settingsGroup?.children ?? [];
  const navigationMenu =
    settingsOpen ? settings : menu.filter(node => node.id !== 'space-settings' && node.id !== 'space-search');
  const back = (
    <button
      type='button'
      className='workbench-sidebar-action btn btn-ghost btn-sm'
      aria-label={t('shell.backToMenu')}
      title={t('shell.backToMenu')}
      data-testid='workbench-settings-back'
      onClick={() => setSettingsOpen(false)}
    >
      <ArrowLeft size={16} aria-hidden='true' />
      <span className='admin-menu-label'>{t('shell.backToMenu')}</span>
    </button>
  );
  // 设置组被功能权限表过滤掉（没有成员管理权，或授权还没取到）时不渲染按钮：点开只会是一个空面板
  const settingsAction = !settingsOpen && showSettings && settingsGroup !== undefined && (
    <button
      type='button'
      className='workbench-sidebar-action btn btn-ghost btn-sm'
      aria-label={t('shell.settings')}
      title={t('shell.settings')}
      data-testid='workbench-settings'
      onClick={() => setSettingsOpen(true)}
    >
      <Settings size={16} aria-hidden='true' />
      <span className='admin-menu-label'>{t('shell.settings')}</span>
    </button>
  );

  // 退出账号或会话失效：带着当前地址回到登录页。会话换成了另一个账号（别的页面登录了别人）：本页的工作台副本还是原账号的，
  // 重新载入，换到那个账号自己的副本（ADMIN-US-222 AC#4）
  useEffect(
    () =>
      followSessionAccount(authSession(), {
        closeTabs: () => closeSpaceTabs(workbenchShell.tabs),
        signedOut: () =>
          void navigate(loginUrl(`${window.location.pathname}${window.location.search}${window.location.hash}`)),
        switched: () => window.location.reload()
      }),
    [navigate]
  );

  return (
    <AdminLayout
      menu={menu}
      navigationMenu={navigationMenu}
      menuToggle={showMenuToggle}
      sidebarStart={settingsOpen ? back : undefined}
      sidebarEnd={
        <div className='workbench-sidebar-account'>
          {showAccount && <AccountMenu sidebar />}
          {settingsAction}
        </div>
      }
      url={`${location.pathname}${location.search}`}
      navigating={navigation.state !== 'idle'}
      brandIcon={<Database size={16} />}
      // 顶栏的同步组、在线成员与通知铃铛（ADMIN-US-265）是外壳登记的部件：位置与顺序由偏好「顶栏部件」决定，都不可隐藏；
      // 槽位按位置信号只在工作台的页面上挂
      renderHeaderWidget={key => (isHeaderWidgetKey(key) ? <SyncSlot part={key} /> : null)}
      headerEnd={
        !showSidebar && (
          <>
            {settingsOpen && back}
            {settingsAction}
            {showAccount && <AccountMenu />}
          </>
        )
      }
      // 底部状态栏（ADMIN-US-249 候选阶段 D）：左侧分支芯片，右侧状态标识与上次检查时间
      statusBarStart={<SyncSlot part='branch' />}
      statusBarEnd={<SyncSlot part='status' />}
      renderMenuExtra={node => {
        // 工作台菜单（ADMIN-US-231）：「我的修改」入口与实体组各实体上的未推送条数；「用量与配额」入口上的接近上限标记（ADMIN-US-248）
        const pushable = pushableBadgeOf(node.id);
        return pushable ? <PushableBadge entity={pushable.entity} usage={pushable.usage} /> : null;
      }}
    >
      <Suspense
        fallback={
          <div
            className='flex h-full items-center justify-center'
            data-testid='loading-fallback'
            aria-label={t('app.loading')}
          >
            <span className='loading loading-spinner loading-lg'></span>
          </div>
        }
      >
        <Outlet />
      </Suspense>
    </AdminLayout>
  );
}

export default function App() {
  return (
    <I18nProvider value={workbenchShell.i18n}>
      <AdminShellProvider shell={workbenchShell}>
        <AppLayout />
      </AdminShellProvider>
    </I18nProvider>
  );
}
