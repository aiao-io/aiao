import { useRxDB } from '@aiao/rxdb-angular';
import { useI18n } from '@aiao/rxdb-i18n-angular';
import { Component, DestroyRef, inject } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { workbenchPath } from '@rxdb-admin-template/collaboration/auth';
import { filter } from 'rxjs';
import { visibleEntityEntries } from '../entities/entity-registry';

/**
 * 实体壳页（工作台的 /entities）：右侧由 `:namespace/:name` 子路由渲染实体列表，
 * 无子路由时自动重定向到首个可见实体。导航入口在外壳的左侧栏，本页只负责重定向与列表出口
 * （US-526 AC#1 / #2 的导航闭环；工作台的实体来自工作台库，ADMIN-US-238）。
 *
 * @remarks
 * 每次导航结束都要再判断一次：从实体列表回到 `/entities`（如接受邀请后回到站点根）时路由器沿用同一个壳页实例，
 * 只在构造时判断会停在没有列表的 `/entities` 上。
 */
@Component({
  selector: 'app-entity-shell',
  host: { style: 'display: contents' },
  imports: [RouterOutlet],
  template: `<div class="page-host" data-testid="entity-shell">
    @if (empty) {
      <div role="alert">{{ t('entity.none') }}</div>
    }
    <router-outlet />
  </div>`
})
export default class EntityShell {
  readonly t = useI18n().t;
  readonly entries = visibleEntityEntries(useRxDB().config.entities);
  readonly empty = this.entries.length === 0;
  constructor() {
    const router = inject(Router);
    const first = this.entries[0];
    if (!first) return;
    const redirect = () => {
      const path = router.url.split(/[?#]/, 1)[0];
      const base = workbenchPath('entities');
      // 保留查询与片段：邀请链接的 `#join=…` 要一路带到「还不是成员」页（ADMIN-US-237 AC#6）
      if (path === base)
        void router.navigate([base, first.namespace, first.name], {
          queryParamsHandling: 'preserve',
          preserveFragment: true,
          replaceUrl: true
        });
    };
    const sub = router.events.pipe(filter(event => event instanceof NavigationEnd)).subscribe(redirect);
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
    redirect();
  }
}
