import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  viewChild
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { mountSpaceGate, type SpaceGateView } from '@rxdb-admin-template/collaboration';
import { spaceRouteGate, workbenchPath } from '@rxdb-admin-template/collaboration/auth';
import { filter, map } from 'rxjs';
import { SPACE_ACCESS } from '../entities/workbench-entities';
import { SPACE_PAGES } from '../space-pages';
import { useSpaceAccess } from './sync-workbench';
import { workbenchShell } from './workbench-shell';

/** 路由地址里的路径部分（不带查询与片段）。 */
const pathOf = (url: string) => new URL(url, 'https://app.invalid').pathname;

/**
 * 路由的门（ADMIN-US-242）：包住工作台路由的内容，按路由清单里该项的功能键与所需权限的声明、经 `useSpaceAccess()` 订阅判定
 * （`spaceRouteGate()`）。不满足时内容区显示无权访问页、地址不变；授权未知时在内容上方常驻一句说明。直达、刷新、从页签进入与角色中途
 * 变化走同一段代码。与 React、Vue 的同名组件同一个判定与同一份说明（都在协作包里）；门只决定呈现，不拦读取。
 */
@Component({
  selector: 'app-space-access-gate',
  host: {
    class: 'flex min-h-0 flex-1 flex-col',
    'data-testid': 'space-access-gate',
    '[attr.data-feature]': 'gate().feature',
    '[attr.data-open]': 'gate().open'
  },
  template: `<div class="contents" #slot></div>
    <div [class]="gate().open ? 'flex min-h-0 flex-1 flex-col' : 'hidden'"><ng-content /></div>`
})
export class SpaceAccessGate {
  private readonly slot = viewChild.required<ElementRef<HTMLDivElement>>('slot');
  private readonly router = inject(Router);
  private readonly access = useSpaceAccess();
  private readonly path = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(event => pathOf(event.urlAfterRedirects))
    ),
    { initialValue: pathOf(this.router.url) }
  );
  /** 工作台本机库已打开（`workbench.spaceDatabase`）；没打开时不下结论，由协作界面显示进入中、载入失败或「还不是成员」 */
  readonly ready = input.required<boolean>();
  /** 门此刻的判定。 */
  readonly gate = computed(() =>
    spaceRouteGate(
      this.path(),
      {
        status: this.access.status(),
        permissions: this.access.permissions(),
        role: this.access.role(),
        ready: this.ready()
      },
      SPACE_ACCESS,
      SPACE_PAGES
    )
  );
  constructor() {
    let view: SpaceGateView | undefined;
    effect(() => {
      const gate = this.gate();
      view?.update(gate);
    });
    afterNextRender(() => {
      view = mountSpaceGate(this.slot().nativeElement, {
        gate: this.gate(),
        home: () => void this.router.navigateByUrl(workbenchPath()),
        translate: (key, values) => workbenchShell.i18n.t(key, values),
        subscribeLanguage: listener => {
          const subscription = workbenchShell.i18n.changes$.subscribe(listener);
          return () => subscription.unsubscribe();
        }
      });
    });
    inject(DestroyRef).onDestroy(() => view?.dispose());
  }
}
