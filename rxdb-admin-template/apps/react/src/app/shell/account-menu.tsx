import { mountAccount } from '@rxdb-admin-template/collaboration/auth';
import { useEffect, useRef } from 'react';
import { appConfig } from '../app-config';
import { workbenchShell } from './workbench-shell';

/** 当前账号与设备数据入口，优先显示在侧栏。 */
export function AccountMenu({ sidebar = false }: { readonly sidebar?: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!host.current) return;
    return mountAccount(host.current, {
      translate: (key, values) => workbenchShell.i18n.t(key, values),
      subscribeLanguage: listener => {
        const sub = workbenchShell.i18n.changes$.subscribe(listener);
        return () => sub.unsubscribe();
      },
      navigate: url => workbenchShell.navigate(url),
      placement: sidebar ? 'sidebar' : 'header',
      currentUrl: () => `${window.location.pathname}${window.location.search}${window.location.hash}`,
      // 长期未推送提醒的阈值天数（ADMIN-US-234 AC#8）
      staleDays: appConfig.staleUnpushedDays,
      // 「此设备上的数据」（ADMIN-US-234）：工作台库的移除入口按需加载，不进首屏
      deviceData: {
        teamDatabase: () => import('../rxdb/team-database').then(module => module.createTeamDatabase),
        // 订单库（ADMIN-US-284 AC#12）：移除工作台副本时一起移除，同样按需加载
        orderDatabase: () => import('../rxdb/order-database').then(module => module.createOrderDatabase)
      }
    });
  }, [sidebar]);
  return <span ref={host} className={sidebar ? 'workbench-account-trigger' : undefined} />;
}
