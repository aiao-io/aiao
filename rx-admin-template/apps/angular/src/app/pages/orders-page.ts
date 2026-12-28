import { mountOrderPage } from '@aiao/rx-admin-template-orders';
import { createPageSlot, defaultSyncWorkbench } from '@aiao/rx-collaboration';
import { authSession } from '@aiao/rx-collaboration/auth';
import type { EntityListDataSource } from '@aiao/rx-model';
import { EntityListComponent } from '@aiao/rx-model-angular';
import { afterNextRender, Component, DestroyRef, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { createOrderDatabase } from '../rx/order-database';
import { workbenchShell } from '../shell/workbench-shell';

/** 独立订单库的本机投影使用工作台标准实体列表。 */
@Component({
  selector: 'app-orders-page',
  imports: [EntityListComponent],
  template: `<section
    class="page-host grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)] overflow-hidden"
    data-testid="orders-page"
  >
    <div class="contents" #host data-testid="orders-host"></div>
    @if (source(); as data) {
      <div class="col-start-1 row-start-2 min-h-0 min-w-0" data-testid="orders-grid">
        <rx-entity-list [dataSource]="data" name="AdminOrder" namespace="public">
          <span class="contents" #toolbarHost toolbarStart></span>
        </rx-entity-list>
      </div>
    }
  </section>`,
  host: { class: 'flex min-h-0 flex-1 flex-col' }
})
export default class OrdersPage {
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private readonly toolbarHost = viewChild<ElementRef<HTMLElement>>('toolbarHost');
  protected readonly source = signal<EntityListDataSource | null>(null);

  constructor() {
    const destroy = inject(DestroyRef);
    const toolbar = createPageSlot();
    effect(onCleanup => {
      const host = this.toolbarHost();
      if (host) onCleanup(toolbar.attach(host.nativeElement));
    });
    afterNextRender(() => {
      const dispose = mountOrderPage(this.host().nativeElement, {
        createOrderDatabase,
        toolbar,
        onSource: data => this.source.set(data),
        workbench: defaultSyncWorkbench(),
        session: authSession(),
        translate: (key, values) => workbenchShell.i18n.t(key, values),
        subscribeLanguage: listener => {
          const sub = workbenchShell.i18n.changes$.subscribe(listener);
          return () => sub.unsubscribe();
        }
      });
      destroy.onDestroy(dispose);
    });
  }
}
