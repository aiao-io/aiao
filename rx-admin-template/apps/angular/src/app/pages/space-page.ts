import type { AiaoRx } from '@aiao/rx';
import {
  bindWorkbenchRecordSource,
  defaultSyncWorkbench,
  mountCollaboration,
  offlineShellFor,
  SpaceRouteBridge,
  type WorkbenchEntityVisibility
} from '@aiao/rx-collaboration';
import { authSession, spaceRouteOf } from '@aiao/rx-collaboration/auth';
import { afterNextRender, Component, computed, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { collaborationLabels } from '../entities/collaboration-labels';
import { WORKBENCH_NAMESPACES } from '../entities/entity-registry';
import { SPACE_ACCESS, WORKBENCH_SCHEMA_VERSION } from '../entities/workbench-entities';
import { createTeamDatabase } from '../rx/team-database';
import { loginUrl } from '../shell/auth-gate';
import { SpaceAccessGate } from '../shell/space-access-gate';
import { workbenchPageSettings } from '../shell/workbench-page-settings';
import { workbenchShell } from '../shell/workbench-shell';
import { SPACE_PAGES } from '../space-pages';
import { SpaceDatabase } from './space-database';

/** 路由地址里的路径部分（不带查询与片段）。 */
const pathOf = (url: string) => new URL(url, 'https://app.invalid').pathname;

/** 库实例的页面键：重新打开工作台库之后，实体页整体重建，不留旧库的引用（ADMIN-US-237）。 */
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

const ENTITY_VISIBILITY: WorkbenchEntityVisibility = { namespaces: WORKBENCH_NAMESPACES, access: SPACE_ACCESS };

/**
 * 工作台布局（ADMIN-US-237，D-25 改写）：站点根下的工作台路由共用一个宿主挂协作界面，分区与变更请求来自地址（经协作包的
 * 路由桥）；段不在路由清单里或页面尚未交付时替换成第一段。挂载即进入部署里唯一的工作台。
 *
 * @remarks
 * 实体页（ADMIN-US-238）：协作界面只渲染上方的上下文区，下面的路由出口在 {@link SpaceDatabase} 里，它提供工作台库，
 * 实体壳与列表页读写工作台库（本机工作台库已下线，ADMIN-US-267）。
 */
@Component({
  selector: 'app-space-page',
  host: { style: 'display: contents' },
  imports: [SpaceAccessGate, SpaceDatabase],
  // 路由的门（ADMIN-US-242）：包住协作界面与实体页出口；不放行时内容区是无权访问页，地址不变
  template: `<div class="flex min-h-0 flex-1 flex-col" data-testid="space-page">
    <app-space-access-gate [ready]="databases().length > 0">
      <div #host></div>
      @if (entities()) {
        @for (database of databases(); track keyOf(database)) {
          <app-space-database [blocked]="blocked() && !customPage()" [database]="database" />
        }
      }
    </app-space-access-gate>
  </div>`
})
export default class SpacePage {
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private readonly router = inject(Router);
  private readonly path = signal(pathOf(this.router.url));
  private readonly workbench = defaultSyncWorkbench();
  private readonly database = signal(this.workbench.spaceDatabase);
  readonly blocked = signal(false);
  readonly keyOf = keyOf;
  /** 当前地址是不是实体页或登记进工作台的自定义页面（ADMIN-US-242 AC#6）：都渲染在工作台库的出口里。 */
  readonly entities = computed(() => {
    const section = spaceRouteOf(this.path(), SPACE_PAGES).location.section;
    return section === 'entities' || section === 'page';
  });
  /** 当前地址是不是登记进工作台的自定义页面：停在主干镜像上只停用实体页，自定义页面（如订单页，ADMIN-US-287）不随分支停用。 */
  readonly customPage = computed(() => spaceRouteOf(this.path(), SPACE_PAGES).location.section === 'page');
  /** 0 或 1 个库：按库实例重建出口。 */
  readonly databases = computed(() => {
    const database = this.database();
    return database ? [database] : [];
  });
  constructor() {
    const destroy = inject(DestroyRef);
    // 路由桥收到的地址带上查询：历史页的位置写在查询里（ADMIN-US-258），只换查询也要重绘
    const bridge = new SpaceRouteBridge(
      this.router.url,
      (path, replace) => {
        void this.router.navigateByUrl(path, { replaceUrl: replace });
      },
      SPACE_PAGES
    );
    const sub = this.router.events.pipe(filter(event => event instanceof NavigationEnd)).subscribe(event => {
      this.path.set(pathOf(event.urlAfterRedirects));
      bridge.follow(event.urlAfterRedirects);
    });
    destroy.onDestroy(() => sub.unsubscribe());
    bridge.follow(this.router.url);
    const follow = () => {
      this.database.set(this.workbench.spaceDatabase);
      // 写数据查功能权限表（ADMIN-US-242）：有写权限但还没打开分支时出口停用
      this.blocked.set(this.workbench.access.feature('write').state === 'available' && !this.workbench.branchOpen);
    };
    destroy.onDestroy(this.workbench.subscribe(follow));
    afterNextRender(() => {
      const dispose = mountCollaboration(this.host().nativeElement, {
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
        // （ADMIN-US-234 AC#6）；旧地址的重定向页一并预取，离线打开 /local/… 等旧地址同样落到工作台（ADMIN-US-267 AC#3）。
        // Angular 的构建为每个 import() 的目标单独产出入口分包，模块已随别的分包载入也要再取这一个
        prefetch: () =>
          Promise.all([
            import('./entity-shell'),
            import('./entity-list-page'),
            ...SPACE_PAGES.map(page => page.load()),
            import('../rx/team-database'),
            import('./legacy-redirect')
          ])
      });
      follow();
      destroy.onDestroy(dispose);
      destroy.onDestroy(
        bindWorkbenchRecordSource(this.workbench, ENTITY_VISIBILITY, workbenchShell, path => {
          void this.router.navigateByUrl(path);
        })
      );
    });
  }
}
