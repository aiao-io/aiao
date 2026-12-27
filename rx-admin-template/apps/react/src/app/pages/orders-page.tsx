import { mountOrderPage } from '@aiao/rx-admin-template-orders';
import { createPageSlot, defaultSyncWorkbench } from '@aiao/rx-collaboration';
import { authSession } from '@aiao/rx-collaboration/auth';
import type { EntityListDataSource } from '@aiao/rx-model';
import { EntityList } from '@aiao/rx-model-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createOrderDatabase } from '../rx/order-database';
import { workbenchShell } from '../shell/workbench-shell';

/** 独立订单库的本机投影使用工作台标准实体列表。 */
export default function OrdersPage() {
  const [toolbar] = useState(createPageSlot);
  const attachTools = useCallback(
    (node: HTMLSpanElement | null) => (node ? toolbar.attach(node) : undefined),
    [toolbar]
  );
  const [source, setSource] = useState<EntityListDataSource | null>(null);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    return mountOrderPage(host.current, {
      createOrderDatabase,
      toolbar,
      onSource: setSource,
      workbench: defaultSyncWorkbench(),
      session: authSession(),
      translate: (key, values) => workbenchShell.i18n.t(key, values),
      subscribeLanguage: listener => {
        const sub = workbenchShell.i18n.changes$.subscribe(listener);
        return () => sub.unsubscribe();
      }
    });
  }, [toolbar]);
  return (
    <section
      className='page-host grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)] overflow-hidden'
      data-testid='orders-page'
    >
      <div ref={host} className='contents' data-testid='orders-host' />
      {source && (
        <div className='col-start-1 row-start-2 min-h-0 min-w-0' data-testid='orders-grid'>
          <EntityList
            namespace='public'
            name='AdminOrder'
            dataSource={source}
            toolbarStart={<span className='contents' ref={attachTools} />}
          />
        </div>
      )}
    </section>
  );
}
