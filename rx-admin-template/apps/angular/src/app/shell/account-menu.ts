import { registerOrders } from '@aiao/rx-admin-template-orders/entry';
import { mountAccount } from '@aiao/rx-collaboration/auth';
import { afterNextRender, Component, DestroyRef, ElementRef, inject, input, viewChild } from '@angular/core';
import { appConfig } from '../app-config';
import { workbenchShell } from './workbench-shell';

// 订单库（ADMIN-US-284 AC#12）：列进「此设备上的数据」与退出确认，移除工作台副本时一起移除；工厂按需加载，不进首屏
registerOrders(() => import('../rx/order-database').then(module => module.createOrderDatabase));

/**
 * 当前账号与设备数据入口：顶栏右侧与侧栏底部各挂一个（顶栏只显示头像，D-26），邮箱与登录状态、「此设备上的数据」（ADMIN-US-234）与
 * 退出账号；本机工作台库已下线，没有本机数据的入口（ADMIN-US-267）。侧栏模式显示当前账号，菜单向上展开。
 */
@Component({
  selector: 'app-account-menu',
  template: '<span #host [class.workbench-account-trigger]="sidebar()"></span>',
  host: { style: 'display: contents' }
})
export class AccountMenu {
  private readonly host = viewChild.required<ElementRef<HTMLSpanElement>>('host');
  /** 侧栏模式：挂载选项按侧栏布局，触发器带侧栏样式。 */
  readonly sidebar = input(false);
  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const dispose = mountAccount(this.host().nativeElement, {
        placement: this.sidebar() ? 'sidebar' : 'header',
        translate: (key, values) => workbenchShell.i18n.t(key, values),
        subscribeLanguage: listener => {
          const sub = workbenchShell.i18n.changes$.subscribe(listener);
          return () => sub.unsubscribe();
        },
        navigate: url => workbenchShell.navigate(url),
        currentUrl: () => `${window.location.pathname}${window.location.search}${window.location.hash}`,
        // 长期未推送提醒的阈值天数（ADMIN-US-234 AC#8）
        staleDays: appConfig.staleUnpushedDays,
        // 「此设备上的数据」（ADMIN-US-234）：工作台库的移除入口按需加载，不进首屏
        deviceData: {
          teamDatabase: () => import('../rx/team-database').then(module => module.createTeamDatabase)
        }
      });
      destroy.onDestroy(dispose);
    });
  }
}
