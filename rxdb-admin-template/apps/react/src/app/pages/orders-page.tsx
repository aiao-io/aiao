import { defaultSyncWorkbench, mountOrderPage } from '@rxdb-admin-template/collaboration';
import { authSession } from '@rxdb-admin-template/collaboration/auth';
import { useEffect, useRef } from 'react';
import { createOrderDatabase } from '../rxdb/order-database';
import { workbenchShell } from '../shell/workbench-shell';

/**
 * 订单页（ADMIN-US-284、ADMIN-US-287）：登记进工作台的自定义页面（`space-pages.ts`，段名 `orders`）。内容由协作包的
 * `mountOrderPage()` 渲染（三端同一份 DOM，文案与 testid 一致），本组件只给出宿主元素、订单库工厂、工作台与会话。
 *
 * @returns 订单页
 */
export default function OrdersPage() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    return mountOrderPage(host.current, {
      createOrderDatabase,
      workbench: defaultSyncWorkbench(),
      session: authSession(),
      translate: (key, values) => workbenchShell.i18n.t(key, values),
      subscribeLanguage: listener => {
        const sub = workbenchShell.i18n.changes$.subscribe(listener);
        return () => sub.unsubscribe();
      }
    });
  }, []);
  return <div ref={host} className='page-host min-h-0 flex-1 overflow-auto' data-testid='orders-host' />;
}
