import { useI18n } from '@aiao/rxdb-i18n-angular';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { CartLine } from '../model/cart-view';
import { Storefront } from '../storefront';

/** 单行数量的上限：与服务端购物车的默认上限一致（`admin_private.cart_limits.max_quantity`）；服务端另行裁决。 */
const maxQuantity = 999;

/**
 * 购物车区（ADMIN-US-285、ADMIN-US-286）：加入、改数量、移除、合计与结算。名称与售价取自公开商品、随它自动更新；
 * 已下架的行标出来、不计入合计、只能移除；进了还在提交中的订单的行标出来、不计入合计、提交前不能改。没有任何同步入口与未推送标记。
 */
@Component({
  selector: 'app-cart-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card bg-base-100 border-base-300 border" aria-labelledby="cart-title" data-testid="cart">
      <div class="card-body gap-3">
        <h2 class="card-title" id="cart-title">{{ t('cart.title') }}</h2>
        @if (!signedIn()) {
          <p class="text-base-content/70" data-testid="cart-signed-out">{{ t('cart.signedOut') }}</p>
        } @else if (!summary().lines.length) {
          <p class="text-base-content/70" data-testid="cart-empty">{{ t('cart.empty') }}</p>
        } @else {
          <ul class="divide-base-300 divide-y" data-testid="cart-lines">
            @for (line of summary().lines; track line.id) {
              <li
                class="flex flex-wrap items-center gap-2 py-2"
                [attr.data-product-id]="line.productId"
                [attr.data-state]="line.state"
                data-testid="cart-line"
              >
                <div class="min-w-32 flex-1">
                  <p class="font-medium" data-testid="cart-line-name">{{ nameOf(line) }}</p>
                  <p class="text-base-content/70 text-sm">
                    @switch (line.state) {
                      @case ('unpublished') {
                        <span class="badge badge-warning badge-sm" data-testid="cart-line-unpublished">{{
                          t('cart.unpublished')
                        }}</span>
                      }
                      @case ('pending-order') {
                        <span class="badge badge-info badge-sm" data-testid="cart-line-pending">{{
                          t('cart.pendingOrder')
                        }}</span>
                      }
                      @case ('unknown') {
                        <span class="badge badge-ghost badge-sm">{{ t('cart.unknown') }}</span>
                      }
                      @default {
                        <span data-testid="cart-line-price">{{ t('cart.unitPrice') }} {{ money(line.unitPrice) }}</span>
                      }
                    }
                  </p>
                </div>
                <div class="join" [attr.aria-label]="t('cart.quantityOf', { name: nameOf(line) })" role="group">
                  <button
                    class="btn btn-sm join-item"
                    [attr.aria-label]="t('cart.decrease', { name: nameOf(line) })"
                    [disabled]="!editable(line) || line.quantity <= 1"
                    (click)="setQuantity(line, line.quantity - 1)"
                    data-testid="cart-decrease"
                    type="button"
                  >
                    −
                  </button>
                  <input
                    class="input input-sm join-item w-20 text-center tabular-nums"
                    [attr.aria-label]="t('cart.quantityOf', { name: nameOf(line) })"
                    [disabled]="!editable(line)"
                    [max]="maxQuantity"
                    [value]="line.quantity"
                    (change)="onQuantity(line, $event)"
                    data-testid="cart-quantity"
                    inputmode="numeric"
                    min="1"
                    type="number"
                  />
                  <button
                    class="btn btn-sm join-item"
                    [attr.aria-label]="t('cart.increase', { name: nameOf(line) })"
                    [disabled]="!editable(line)"
                    (click)="setQuantity(line, line.quantity + 1)"
                    data-testid="cart-increase"
                    type="button"
                  >
                    +
                  </button>
                </div>
                <span class="w-24 text-right tabular-nums" data-testid="cart-line-subtotal">
                  @if (line.subtotal !== null) {
                    {{ money(line.subtotal) }}
                  }
                </span>
                <button
                  class="btn btn-ghost btn-sm"
                  [attr.aria-label]="t('cart.removeNamed', { name: nameOf(line) })"
                  [disabled]="line.state === 'pending-order'"
                  (click)="remove(line)"
                  data-testid="cart-remove"
                  type="button"
                >
                  {{ t('cart.remove') }}
                </button>
              </li>
            }
          </ul>
          <div class="flex flex-wrap items-center justify-end gap-3">
            <span class="text-lg font-semibold">
              {{ t('cart.total') }}
              <span class="tabular-nums" data-testid="cart-total">{{ money(summary().total) }}</span>
            </span>
            <button
              class="btn btn-primary"
              [disabled]="!summary().checkout.length || store.sync().running"
              (click)="confirming.set(true)"
              data-testid="checkout"
              type="button"
            >
              {{ t('cart.checkout') }}
            </button>
          </div>
        }
        @if (signedIn() && store.cartKeyMissing() && store.sync().offline) {
          <p class="text-base-content/70 text-sm">{{ t('cart.keyMissing') }}</p>
        }
      </div>
    </section>
    @if (confirming()) {
      <div class="modal modal-open" role="presentation">
        <div
          class="modal-box"
          aria-labelledby="checkout-title"
          aria-modal="true"
          data-testid="checkout-dialog"
          role="dialog"
        >
          <h2 class="text-lg font-semibold" id="checkout-title">{{ t('checkout.title') }}</h2>
          <ul class="my-3 space-y-1">
            @for (line of summary().checkout; track line.productId) {
              <li class="flex justify-between gap-2" data-testid="checkout-line">
                <span>{{ t('orders.line', { name: line.name, quantity: line.quantity }) }}</span>
                <span class="tabular-nums">{{ money(line.unitPrice * line.quantity) }}</span>
              </li>
            }
          </ul>
          <p class="font-semibold">
            {{ t('cart.total') }} <span class="tabular-nums">{{ money(summary().total) }}</span>
          </p>
          <p class="text-base-content/70 mt-2 text-sm">
            {{ store.sync().offline ? t('checkout.offline') : t('checkout.body') }}
          </p>
          <div class="modal-action">
            <button class="btn" (click)="confirming.set(false)" data-testid="checkout-cancel" type="button">
              {{ t('common.cancel') }}
            </button>
            <button class="btn btn-primary" (click)="checkout()" data-testid="checkout-confirm" type="button">
              {{ t('checkout.confirm') }}
            </button>
          </div>
        </div>
      </div>
    }
  `
})
export class CartSection {
  private readonly i18n = useI18n();
  readonly store = inject(Storefront);
  readonly t = this.i18n.t;
  readonly maxQuantity = maxQuantity;
  /** 结算的确认框。 */
  readonly confirming = signal(false);
  readonly signedIn = computed(() => this.store.account() !== null);
  readonly summary = this.store.cart;

  /** 金额：两位小数。 */
  money(value: number | null): string {
    return value === null ? '' : this.i18n.formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /** 一行的商品名；不知道时是泛称。 */
  nameOf(line: CartLine): string {
    return line.name ?? this.t('cart.unknownName');
  }

  /** 只有当前公开、不在提交中的订单里的行能改数量。 */
  editable(line: CartLine): boolean {
    return line.state === 'available';
  }

  /** 数量框改完（失焦或回车）：1～上限之间的整数才生效，否则回到原来的数量。 */
  onQuantity(line: CartLine, event: Event): void {
    const input = event.target as HTMLInputElement;
    const quantity = Number(input.value);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxQuantity) {
      input.value = String(line.quantity);
      return;
    }
    void this.setQuantity(line, quantity);
  }

  async setQuantity(line: CartLine, quantity: number): Promise<void> {
    if (!this.editable(line)) return;
    await this.store.setQuantity(line.id, quantity);
  }

  async remove(line: CartLine): Promise<void> {
    await this.store.removeLine(line.id);
  }

  /** 确认结算：按确认框里的明细记进待提交队列（在线时立即提交）。 */
  async checkout(): Promise<void> {
    const lines = this.summary().checkout;
    this.confirming.set(false);
    await this.store.checkout(lines);
  }
}
