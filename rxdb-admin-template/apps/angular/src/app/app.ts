import { AdminLayoutComponent, AdminPageDirective, injectAdminStore } from '@aiao/rxdb-admin-angular';
import { useI18n } from '@aiao/rxdb-i18n-angular';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
  RouterOutlet
} from '@angular/router';
import {
  LucideArrowLeft as ArrowLeft,
  LucideDatabase as Database,
  LucideDynamicIcon,
  LucideSettings as Settings
} from '@lucide/angular';
import {
  authSession,
  closeSpaceTabs,
  followSessionAccount,
  locationGrants,
  shellLocation
} from '@rxdb-admin-template/collaboration/auth';
import { filter, map } from 'rxjs';
import { AccountMenu } from './shell/account-menu';
import { loginUrl } from './shell/auth-gate';
import { PushableBadge } from './shell/pushable-badge';
import { SyncSlot } from './shell/sync-slot';
import { buildSpaceMenu, pushableBadgeOf } from './shell/workbench-menu';
import {
  bindWorkbenchNavigator,
  isHeaderWidgetKey,
  SHOW_ACCOUNT_KEY,
  SHOW_MENU_TOGGLE_KEY,
  SHOW_SETTINGS_KEY,
  workbenchShell
} from './shell/workbench-shell';

/**
 * 根组件：外壳布局（菜单、当前地址、导航状态交给后台布局，路由出口作为内容区），登录页在外壳之外单独渲染。
 *
 * @remarks
 * 本机工作台库已下线（ADMIN-US-267）：外壳根上不再创建、打开或注入本机库，侧栏只有工作台的菜单，命令面板的数据记录来源由工作台布局
 * 登记（ADMIN-US-247），换号判定与本页持有的账号比对（`followSessionAccount()`），不再读本机库的身份。
 */
@Component({
  selector: 'app-root',
  imports: [
    AdminLayoutComponent,
    AdminPageDirective,
    RouterOutlet,
    LucideDynamicIcon,
    NgTemplateOutlet,
    AccountMenu,
    SyncSlot,
    PushableBadge
  ],
  template: `@if (loginPage()) {
      <router-outlet />
    } @else {
      <!-- 侧栏设置子菜单（ADMIN-US-237）：打开时侧栏只显示设置组子项，顶部是返回主菜单的按钮 -->
      <ng-template #back>
        <button
          class="workbench-sidebar-action btn btn-ghost btn-sm"
          [attr.aria-label]="t('shell.backToMenu')"
          [attr.title]="t('shell.backToMenu')"
          (click)="settingsOpen.set(false)"
          data-testid="workbench-settings-back"
          type="button"
        >
          <svg [lucideIcon]="ArrowLeft" [size]="16" aria-hidden="true"></svg>
          <span class="admin-menu-label">{{ t('shell.backToMenu') }}</span>
        </button>
      </ng-template>
      <ng-template #settingsAction>
        @if (!settingsOpen() && showSettings() && hasSettings()) {
          <button
            class="workbench-sidebar-action btn btn-ghost btn-sm"
            [attr.aria-label]="t('shell.settings')"
            [attr.title]="t('shell.settings')"
            (click)="settingsOpen.set(true)"
            data-testid="workbench-settings"
            type="button"
          >
            <svg [lucideIcon]="Settings" [size]="16" aria-hidden="true"></svg>
            <span class="admin-menu-label">{{ t('shell.settings') }}</span>
          </button>
        }
      </ng-template>
      <ng-template #sidebarEnd>
        <div class="workbench-sidebar-account">
          @if (showAccount()) {
            <app-account-menu [sidebar]="true" />
          }
          <ng-container [ngTemplateOutlet]="settingsAction" />
        </div>
      </ng-template>
      <rxdb-admin-layout
        [headerWidget]="headerWidget"
        [menu]="menu()"
        [menuExtra]="menuExtra"
        [menuToggle]="showMenuToggle()"
        [navigating]="navigating()"
        [navigationMenu]="navigationMenu()"
        [sidebarEnd]="sidebarEnd"
        [sidebarStart]="settingsOpen() ? back : undefined"
        [url]="layoutUrl()"
      >
        <svg [lucideIcon]="Database" [size]="16" aria-hidden="true" brandIcon></svg>
        <ng-template #menuExtra let-node>
          <!-- 工作台菜单（ADMIN-US-231）：「我的修改」入口与实体组各实体上的未推送条数；「用量与配额」入口上的接近上限标记（ADMIN-US-248） -->
          @if (pushableBadgeOf(node.id); as badge) {
            <app-pushable-badge [entity]="badge.entity" [usage]="badge.usage" />
          }
        </ng-template>
        <!--
          顶栏的同步组、在线成员与通知铃铛（ADMIN-US-265）是外壳登记的部件：位置与顺序由偏好「顶栏部件」决定，都不可隐藏；
          槽位按位置信号只在工作台的页面上挂
        -->
        <ng-template #headerWidget let-key>
          @if (isHeaderWidgetKey(key)) {
            <app-sync-slot [part]="key" />
          }
        </ng-template>
        <!-- 布局没有侧栏时，顶栏承载设置导航与账号菜单 -->
        <ng-container headerEnd>
          @if (!showSidebar()) {
            @if (settingsOpen()) {
              <ng-container [ngTemplateOutlet]="back" />
            }
            <ng-container [ngTemplateOutlet]="settingsAction" />
            @if (showAccount()) {
              <app-account-menu />
            }
          }
        </ng-container>
        <!-- 底部状态栏（ADMIN-US-249 候选阶段 D）：左侧分支芯片，右侧状态标识与上次检查时间 -->
        <app-sync-slot part="branch" statusBarStart />
        <app-sync-slot part="status" statusBarEnd />
        <!-- 加载兜底：路由懒加载期间用与 React 相同的加载占位代替路由出口 -->
        @if (navigating()) {
          <div
            class="flex h-full items-center justify-center"
            [attr.aria-label]="t('app.loading')"
            data-testid="loading-fallback"
          >
            <span class="loading loading-spinner loading-lg"></span>
          </div>
        } @else {
          <router-outlet *rxdbAdminPage />
        }
      </rxdb-admin-layout>
    }`
})
export class App {
  private readonly router = inject(Router);
  private readonly i18n = useI18n();
  /** 顶栏按钮随偏好「显示账号菜单 / 设置按钮 / 切换导航」挂卸（2026-12-10 拍板：顶栏按钮都能在偏好里配置）。 */
  private readonly prefs = injectAdminStore(workbenchShell.preferences);
  /** 外壳的位置信号（ADMIN-US-227）：侧栏的工作台菜单按它里面的权限决定成员页等（ADMIN-US-237）。 */
  private readonly here = signal(shellLocation.value);
  private readonly layout = injectAdminStore(workbenchShell.layout);
  readonly Database = Database;
  readonly ArrowLeft = ArrowLeft;
  readonly Settings = Settings;
  readonly t = this.i18n.t;
  readonly pushableBadgeOf = pushableBadgeOf;
  readonly isHeaderWidgetKey = isHeaderWidgetKey;
  /** 侧栏设置子菜单是否展开（ADMIN-US-237）：打开时侧栏只显示设置组子项，顶部是返回按钮。 */
  readonly settingsOpen = signal(false);
  /** 侧栏是否显示：收起时返回按钮、设置按钮与账号菜单移到顶栏。 */
  readonly showSidebar = computed(() => this.layout().showSidebar);
  readonly showAccount = computed(() => this.prefs().extension[SHOW_ACCOUNT_KEY] !== false);
  readonly showSettings = computed(() => this.prefs().extension[SHOW_SETTINGS_KEY] !== false);
  readonly showMenuToggle = computed(() => this.prefs().extension[SHOW_MENU_TOGGLE_KEY] !== false);
  /** 当前地址信号。初值直接取浏览器地址（`Router.url` 在初始导航完成前是 `/`）：登录页与外壳分支从第一次渲染就选对，不先渲染再切换。 */
  readonly url = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(event => event.urlAfterRedirects)
    ),
    { initialValue: `${window.location.pathname}${window.location.search}${window.location.hash}` }
  );
  /** 侧栏（ADMIN-US-237）：工作台的菜单按位置信号里的授权快照查功能权限表（ADMIN-US-242），命令面板读同一份菜单。 */
  readonly menu = computed(() => buildSpaceMenu(locationGrants(this.here()), this.i18n.t));
  /** 设置组的子项；打开设置子菜单时侧栏只显示它们。 */
  readonly settings = computed(() => this.menu().find(node => node.id === 'space-settings')?.children ?? []);
  /** 设置组还在过滤后的菜单里：没有成员管理权或授权还没取到时整组不出现，设置按钮跟着不渲染（点开只会是一个空面板）。 */
  readonly hasSettings = computed(() => this.menu().some(node => node.id === 'space-settings'));
  /** 可见导航树：设置子菜单打开时是设置组子项，否则过滤掉设置与搜索组；完整菜单仍用于页签标题与命令面板。 */
  readonly navigationMenu = computed(() =>
    this.settingsOpen() ?
      this.settings()
    : this.menu().filter(node => node.id !== 'space-settings' && node.id !== 'space-search')
  );
  /**
   * 交给外壳页签栏的地址：不含片段。页签栏把地址存进本机存储，邀请链接的片段（`#join=…`）里是明文令牌，
   * 不能留在那里（ADMIN-US-245）。
   */
  readonly layoutUrl = computed(() => this.url().split('#')[0]);
  /** 登录页在后台外壳之外单独渲染。 */
  readonly loginPage = computed(() => this.url().startsWith('/login'));
  readonly navigating = toSignal(
    this.router.events.pipe(
      filter(
        event =>
          event instanceof NavigationStart ||
          event instanceof NavigationEnd ||
          event instanceof NavigationCancel ||
          event instanceof NavigationError
      ),
      map(event => event instanceof NavigationStart)
    ),
    { initialValue: false }
  );
  constructor() {
    bindWorkbenchNavigator(url => void this.router.navigateByUrl(url));
    // 退出账号或会话失效：带着当前地址回到登录页。会话换成了另一个账号（别的页面登录了别人）：本页的工作台副本还是原账号的，
    // 重新载入，换到那个账号自己的副本（ADMIN-US-222 AC#4）。登录页自己会在登录之后整页跳转，这里不插手
    const onLoginPage = () => this.router.url.startsWith('/login');
    const stopFollow = followSessionAccount(authSession(), {
      closeTabs: () => closeSpaceTabs(workbenchShell.tabs),
      signedOut: () => {
        if (onLoginPage()) return;
        void this.router.navigateByUrl(
          loginUrl(`${window.location.pathname}${window.location.search}${window.location.hash}`)
        );
      },
      switched: () => {
        if (!onLoginPage()) window.location.reload();
      }
    });
    inject(DestroyRef).onDestroy(stopFollow);
    const unsubscribeHere = shellLocation.subscribe(() => this.here.set(shellLocation.value));
    inject(DestroyRef).onDestroy(unsubscribeHere);
  }
}
