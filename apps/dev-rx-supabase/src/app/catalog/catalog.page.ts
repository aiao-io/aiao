import { AiaoRx } from '@aiao/rx';
import { CatalogItem } from '@aiao/rx-test/entities';
import { CdkPortal } from '@angular/cdk/portal';
import { ChangeDetectionStrategy, Component, computed, effect, inject, OnInit, viewChild } from '@angular/core';
import { LucideDynamicIcon, LucideServerCog as ServerCog } from '@lucide/angular';
import { DemoSession } from '../demo-session';
import { historyActions } from '../history-actions';
import { registerPageWorkbench } from '../page-workbench';
import { RemoteSyncState } from '../remote-sync-state';
import { RightPanel } from '../side-panel';
import { SyncCommands } from '../sync-commands';
import { CatalogBrowsePanel } from './catalog-browse-panel';
import { CatalogLocalWrites } from './catalog-local-writes';
import { roleLabel, tenantGrants } from './catalog-permissions';
import { CatalogRemoteState } from './catalog-remote-state';
import { CatalogServerPanel } from './catalog-server-panel';
import { CatalogSyncedPanel } from './catalog-synced-panel';
import { bucketLabel } from './catalog-view';

/**
 * 商品目录：按身份授权的同步与本机数据隔离（epic-015）。
 *
 * @remarks
 * - US-033：数据按授权分区，能读哪些区由服务端裁决，同步规则只在能读的区里挑行
 * - US-035：每个身份一个本地库，切换身份就是打开另一个库
 * - US-036：规则之外的公开数据在线浏览，不落进同步子集
 * - US-034：所在租户的商品在本机增删改，推送之前可以撤销、重做
 * - US-234：同一个租户分管理员（能改）与员工（只读），角色按租户列在「身份与权限」里；
 *   写入口按 `CatalogItem` 的作用域声明与引擎的授权快照逐行派生（US-029），员工在本机写当场被拒
 *
 * 主界面单栏，先看本机同步的数据（US-232）：「模拟服务端变更」是辅助工具，从页头的开关在右侧面板打开。
 * 宽屏上面板不挡页面，开着它也能点顶栏的「拉取」、看本机商品怎么变；窄屏是盖住页面、带遮罩的抽屉。
 * 面板内容在本页声明、经 portal 渲染到右侧槽位：它要用本页的 `CatalogRemoteState`，注入器跟着声明处走。
 * 撤销、重做与操作历史只作用于商品，推拉是整机的，都登记到顶栏（epic-016）。
 */
@Component({
  selector: 'app-catalog-page',
  imports: [CdkPortal, LucideDynamicIcon, CatalogSyncedPanel, CatalogBrowsePanel, CatalogServerPanel],
  providers: [CatalogRemoteState, CatalogLocalWrites],
  template: `
    <main class="mx-auto flex max-w-5xl flex-col gap-4 p-4">
      <header class="flex flex-wrap items-start justify-between gap-2">
        <div class="flex flex-col gap-1">
          <h1 class="text-2xl font-bold" data-testid="catalog-title">商品目录 · 按身份授权的同步</h1>
          <p class="text-base-content/70 text-sm">
            同一个后端：访客只读得到公开商品，Alice、Bob 各自还读得到所在租户的内部商品。
            用右上角切换身份，每个身份打开自己的本地库；开两个浏览器（或一个隐身窗口）可以并排对照。
          </p>
        </div>
        @if (remoteSync.$connected() && session.prepared) {
          <button
            class="btn btn-sm"
            #serverToggle
            [attr.aria-expanded]="panel.active() === 'server'"
            [class.btn-active]="panel.active() === 'server'"
            (click)="panel.toggle('server', serverToggle)"
            aria-controls="side-panel"
            data-testid="catalog-server-toggle"
            type="button"
          >
            <svg [lucideIcon]="ServerCog" size="16"></svg>
            模拟服务端变更
          </button>
        }
      </header>

      @if (!remoteSync.$connected() || !session.prepared) {
        <div class="alert alert-warning" data-testid="catalog-local-mode" role="alert">
          商品目录演示按身份授权的远端同步，需要连接 Supabase（pnpm nx dev dev-rx-supabase）。
        </div>
      } @else {
        <div class="flex min-w-0 flex-col gap-4" data-testid="catalog-display">
          <section class="card bg-base-100 shadow-sm" aria-labelledby="identity-title">
            <div class="card-body gap-2">
              <h2 class="card-title" id="identity-title">身份与权限</h2>
              <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt class="text-base-content/60">当前身份</dt>
                <dd data-testid="catalog-identity">
                  {{ session.description?.title }} · {{ session.description?.detail }}
                </dd>
                @if (session.signedIn) {
                  <dt class="text-base-content/60">用户 id</dt>
                  <dd class="min-w-0 break-all">
                    <code data-testid="catalog-user-id">{{ session.prepared.identity.subject }}</code>
                  </dd>
                }
                <dt class="text-base-content/60">本地库</dt>
                <dd>
                  <code data-testid="catalog-database">{{ session.prepared.databaseName }}</code>
                </dd>
                <dt class="text-base-content/60">租户角色</dt>
                <dd class="flex flex-wrap gap-1" data-testid="catalog-roles">
                  @for (grant of $tenantGrants(); track grant.tenantId) {
                    <span class="badge badge-outline badge-sm" data-testid="catalog-role">
                      {{ remote.tenantName(grant.tenantId) }} · {{ roleLabel(grant.permissions) }}
                    </span>
                  } @empty {
                    <span class="text-base-content/60">
                      {{ session.signedIn ? '不在任何租户里' : '访客没有成员权限' }}
                    </span>
                  }
                </dd>
                <dt class="text-base-content/60">能读的区</dt>
                <dd class="flex flex-wrap gap-1" data-testid="catalog-buckets">
                  @for (bucket of remote.$callerBuckets(); track bucket) {
                    <span class="badge badge-outline badge-sm" [title]="bucket">{{ bucketName(bucket) }}</span>
                  }
                </dd>
              </dl>
              <p class="text-base-content/60 text-xs">
                能读的区由服务端 <code>rx_caller_buckets()</code> 与 RLS 裁决，客户端改不了；同步规则只在这些区里挑行。
              </p>
              <p class="text-base-content/60 text-xs" data-testid="catalog-grants-note">
                角色来自引擎的授权快照 <code>rx.grants</code>：Supabase 适配器读服务端
                <code>rx_caller_grants()</code>，连接时与每轮同步时刷新，存进本地库，离线沿用上次的快照。
                管理员能改本租户的商品、调整成员权限，员工只能同步与浏览。
              </p>
              <p class="text-base-content/60 text-xs">
                写入口由 <code>CatalogItem</code> 的声明（一行属于 <code>tenant:&lt;tenantId&gt;</code>，增删改都要
                <code>edit</code>）与授权快照逐行判定，越权的写在本机当场被拒、不留待推修改。这只是快速失败：
                商品的写策略与远端变更历史按同一份成员权限由服务端裁决，能不能写以推送时服务端的裁决为准。
              </p>
              @if (remote.$error(); as error) {
                <div class="alert alert-error" role="alert">{{ error }}</div>
              }
            </div>
          </section>

          <app-catalog-synced-panel />
          <app-catalog-browse-panel />
        </div>

        <ng-template cdkPortal>
          <app-catalog-server-panel />
        </ng-template>
      }
    </main>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export default class CatalogPage implements OnInit {
  readonly session = inject(DemoSession);
  readonly remoteSync = inject(RemoteSyncState);
  readonly remote = inject(CatalogRemoteState);
  readonly panel = inject(RightPanel);
  readonly serverPortal = viewChild(CdkPortal);
  readonly ServerCog = ServerCog;
  readonly roleLabel = roleLabel;
  /** 当前身份所在的租户与角色（US-234） */
  readonly $tenantGrants = computed(() => tenantGrants(this.remote.$grants()));

  constructor() {
    const writes = inject(CatalogLocalWrites);
    // 撤销、重做只作用于商品，不会撤到 Todo 与订单（US-034）；访客与不在租户里的身份没有写入口，原因交给顶栏
    const history = inject(AiaoRx).versionManager.history(CatalogItem);
    registerPageWorkbench({
      title: '商品目录',
      scopeLabel: '本页：商品',
      ...historyActions(history, writes.$blockedReason),
      history,
      ...inject(SyncCommands).forPage()
    });
    // 模拟服务端变更交给右侧面板的槽位；离开本页时撤回，开着就一并关上
    effect(onCleanup => {
      const portal = this.serverPortal();
      if (!portal) return;
      onCleanup(this.panel.provide('server', { heading: '模拟服务端变更', portal }));
    });
  }

  ngOnInit(): void {
    if (this.remoteSync.$connected()) void this.remote.refresh();
  }

  bucketName(bucket: string): string {
    return bucketLabel(bucket, this.remote.$tenants());
  }
}
