import { afterNextRender, Component, DestroyRef, ElementRef, inject, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { carriesInvitation, mountLogin, redirectTarget } from '@rxdb-admin-template/collaboration/auth';
import { returnTo } from '../shell/auth-gate';
import { workbenchShell } from '../shell/workbench-shell';

/**
 * 全局登录页（后台外壳之外）：登录成功后整页载入 `redirect` 参数指向的本站地址——页面按新账号的身份重新启动，
 * 打开它自己的本机库（ADMIN-US-222），不沿用登录之前建好的库。邀请链接的片段（`#join=…`）在登录页自己的地址片段里：
 * 登录页据它提示已识别邀请，登录成功后把它接回目标地址，回到落地卡片（ADMIN-US-245）。
 */
@Component({
  selector: 'app-login-page',
  template: '<div #host class="h-full"></div>',
  host: { style: 'display: contents' }
})
export default class LoginPage {
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  constructor() {
    const destroy = inject(DestroyRef);
    const route = inject(ActivatedRoute);
    // redirect 参数变化时释放旧实例、按新目标重建挂载（照 React 的 useEffect [target]，login-page.tsx）。
    // 首次挂载要等首帧渲染（宿主元素还没生成，沿用 afterNextRender）；之后的参数变化宿主已在文档里，立即重挂。
    let dispose: (() => void) | undefined;
    const mount = (): void => {
      const target = redirectTarget(route.snapshot.queryParamMap.get('redirect'));
      dispose?.();
      dispose = mountLogin(this.host().nativeElement, {
        translate: (key, values) => workbenchShell.i18n.t(key, values),
        subscribeLanguage: listener => {
          const sub = workbenchShell.i18n.changes$.subscribe(listener);
          return () => sub.unsubscribe();
        },
        signedIn: () => window.location.replace(window.location.origin + returnTo(target, window.location.hash)),
        invited: carriesInvitation(window.location.href),
        brand: () => workbenchShell.i18n.t('app.brandTitle')
      });
    };
    let mounted = false;
    afterNextRender(() => {
      mounted = true;
      mount();
      destroy.onDestroy(() => dispose?.());
    });
    // 订阅时立即发射一次当前值：首帧之前那次跳过（上面的 afterNextRender 已按当时的快照挂载）。
    // 退订要包成闭包交给 DestroyRef：裸传 `Subscriber.unsubscribe` 方法引用时 Angular 以 `this === undefined` 调用，
    // 读 `this.closed` 抛 TypeError，整棵视图的销毁中断（登录页再也渲染不出来）
    const followTarget = route.queryParamMap.subscribe(() => {
      if (mounted) mount();
    });
    destroy.onDestroy(() => followTarget.unsubscribe());
  }
}
