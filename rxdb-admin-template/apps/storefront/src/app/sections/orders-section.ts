import { useI18n } from '@aiao/rxdb-i18n-angular';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { OrderView } from '../model/orders-view';
import { Storefront } from '../storefront';

/** 状态的词条。 */
const statusKeys: Readonly<Record<OrderView['status'], string>> = {
  queued: 'orders.status.queued',
  pending: 'orders.status.pending',
  confirmed: 'orders.status.confirmed',
  completed: 'orders.status.completed',
  cancelled: 'orders.status.cancelled'
};

const statusTone: Readonly<Record<OrderView['status'], string>> = {
  queued: 'badge-info',
  pending: 'badge-warning',
  confirmed: 'badge-primary',
  completed: 'badge-success',
  cancelled: 'badge-ghost'
};

/**
 * 「我的订单」区（ADMIN-US-286）：订单号、明细、合计、状态与处理备注，随商家的处理自动更新；待处理的可以取消。
 * 离线结算与取消叠在上面，标为待提交，联网后自动提交。
 */
@Component({
  selector: 'app-orders-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card bg-base-100 border-base-300 border" aria-labelledby="orders-title" data-testid="orders">
      <div class="card-body gap-3">
        <h2 class="card-title" id="orders-title">{{ t('orders.title') }}</h2>
        @if (!signedIn()) {
          <p class="text-base-content/70" data-testid="orders-signed-out">{{ t('orders.signedOut') }}</p>
        } @else if (!orders().length) {
          <p class="text-base-content/70" data-testid="orders-empty">{{ t('orders.empty') }}</p>
        } @else {
          <ul class="space-y-3">
            @for (order of orders(); track order.id) {
              <li
                class="border-base-300 rounded-box border p-3"
                [attr.data-order-id]="order.id"
                [attr.data-status]="order.status"
                data-testid="order"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="font-medium" data-testid="order-number">
                    {{ order.number ? t('orders.number', { number: order.number }) : t('orders.numberPending') }}
                  </span>
                  <span class="flex items-center gap-2">
                    @if (order.cancelQueued) {
                      <span class="badge badge-info badge-sm" data-testid="order-cancel-queued">{{
                        t('orders.cancelQueued')
                      }}</span>
                    }
                    <span class="badge badge-sm" [class]="tone(order)" data-testid="order-status">{{
                      t(statusKey(order))
                    }}</span>
                  </span>
                </div>
                <p class="text-base-content/70 text-sm">{{ t('orders.placedAt', { time: when(order.placedAt) }) }}</p>
                <ul class="my-2 text-sm">
                  @for (line of order.lines; track $index) {
                    <li data-testid="order-line">
                      {{ t('orders.line', { name: line.name, quantity: line.quantity }) }}
                    </li>
                  }
                </ul>
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="font-semibold tabular-nums" data-testid="order-amount">{{
                    t('orders.amount', { amount: money(order.amount) })
                  }}</span>
                  @if (order.canCancel) {
                    <button
                      class="btn btn-outline btn-sm"
                      (click)="cancelling.set(order)"
                      data-testid="order-cancel"
                      type="button"
                    >
                      {{ t('orders.cancel') }}
                    </button>
                  }
                </div>
                @if (order.note) {
                  <p class="mt-2 text-sm" data-testid="order-note">{{ t('orders.note', { note: order.note }) }}</p>
                }
              </li>
            }
          </ul>
        }
      </div>
    </section>
    @if (cancelling(); as order) {
      <div class="modal modal-open" role="presentation">
        <div
          class="modal-box"
          aria-labelledby="cancel-title"
          aria-modal="true"
          data-testid="cancel-dialog"
          role="dialog"
        >
          <h2 class="text-lg font-semibold" id="cancel-title">{{ t('orders.cancelTitle') }}</h2>
          <p class="my-3">{{ order.number ? t('orders.number', { number: order.number }) : '' }}</p>
          <p class="text-base-content/70 text-sm">{{ t('orders.cancelBody') }}</p>
          <div class="modal-action">
            <button class="btn" (click)="cancelling.set(null)" data-testid="cancel-keep" type="button">
              {{ t('orders.keep') }}
            </button>
            <button class="btn btn-error" (click)="cancel(order)" data-testid="cancel-confirm" type="button">
              {{ t('orders.cancelConfirm') }}
            </button>
          </div>
        </div>
      </div>
    }
  `
})
export class OrdersSection {
  private readonly store = inject(Storefront);
  private readonly i18n = useI18n();
  readonly t = this.i18n.t;
  readonly signedIn = computed(() => this.store.account() !== null);
  readonly orders = this.store.orders;
  /** 取消的确认框：要取消的订单。 */
  readonly cancelling = signal<OrderView | null>(null);

  money(value: number): string {
    return this.i18n.formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  when(value: Date): string {
    return this.i18n.formatDate(value, { dateStyle: 'medium', timeStyle: 'short' });
  }

  statusKey(order: OrderView): string {
    return statusKeys[order.status];
  }

  tone(order: OrderView): string {
    return `badge badge-sm ${statusTone[order.status]}`;
  }

  async cancel(order: OrderView): Promise<void> {
    this.cancelling.set(null);
    await this.store.cancelOrder(order.id);
  }
}
