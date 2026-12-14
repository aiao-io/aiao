import { useI18n } from '@aiao/rxdb-i18n-angular';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject } from '@angular/core';
import { AccountMenu } from './sections/account-menu';
import { CartSection } from './sections/cart-section';
import { CatalogSection } from './sections/catalog-section';
import { OrdersSection } from './sections/orders-section';
import { Storefront, type StorefrontNotice } from './storefront';

/** 页面顶部的状态行：在线且正常时不显示（契约 C14「用户端」）。 */
export type StatusLine =
  | { readonly kind: 'offline'; readonly time: number | null }
  | { readonly kind: 'unreachable' }
  | { readonly kind: 'none' };

/**
 * 用户端的唯一页面（ADMIN-US-283、ADMIN-US-285、ADMIN-US-286）：顶栏（品牌与账号菜单）、状态行（只在离线或连不上时出现）、
 * 提示，以及商品、购物车、我的订单三个区。页面没有推送、拉取、刷新入口，也没有未推送与待拉取的计数。
 */
@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountMenu, CatalogSection, CartSection, OrdersSection],
  template: `
    <header class="navbar bg-base-200 border-base-300 gap-2 border-b px-4">
      <h1 class="flex-1 text-xl font-semibold" data-testid="brand">{{ t('app.brandTitle') }}</h1>
      <app-account-menu />
    </header>
    <main class="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
      @switch (status().kind) {
        @case ('offline') {
          <p class="alert alert-warning" data-testid="status-offline" role="status">{{ offlineText() }}</p>
        }
        @case ('unreachable') {
          <p class="alert alert-warning" data-testid="status-unreachable" role="status">
            {{ t('status.unreachable') }}
          </p>
        }
      }
      @if (notices().length) {
        <div class="flex flex-col gap-2" data-testid="notices">
          @for (item of notices(); track item.id) {
            <div class="alert alert-error justify-between" data-testid="notice" role="alert">
              <span data-testid="notice-text">{{ t(item.notice.key, item.notice.params ?? {}) }}</span>
              <button class="btn btn-ghost btn-xs" (click)="dismiss(item)" data-testid="notice-dismiss" type="button">
                {{ t('notice.dismiss') }}
              </button>
            </div>
          }
        </div>
      }
      <div class="grid gap-4 lg:grid-cols-5">
        <div class="lg:col-span-3"><app-catalog-section /></div>
        <div class="flex flex-col gap-4 lg:col-span-2">
          <app-cart-section />
          <app-orders-section />
        </div>
      </div>
    </main>
  `
})
export class App {
  private readonly store = inject(Storefront);
  private readonly i18n = useI18n();
  readonly t = this.i18n.t;
  readonly notices = this.store.notices;
  /** 状态行：离线时写明离线与内容的时间；在线却连不上时写明会自动重试；其余时候不显示。 */
  readonly status = computed<StatusLine>(() => {
    const sync = this.store.sync();
    if (this.store.phase() !== 'ready') return { kind: 'none' };
    if (sync.offline) return { kind: 'offline', time: this.store.catalogSyncedAt() };
    return sync.unreachable ? { kind: 'unreachable' } : { kind: 'none' };
  });
  readonly offlineText = computed(() => {
    const status = this.status();
    if (status.kind !== 'offline' || status.time === null) return this.t('status.offlineNoContent');
    return this.t('status.offline', {
      time: this.i18n.formatDate(new Date(status.time), { dateStyle: 'medium', timeStyle: 'short' })
    });
  });

  constructor() {
    void this.store.start();
    inject(DestroyRef).onDestroy(() => this.store.destroy());
  }

  dismiss(item: StorefrontNotice): void {
    void this.store.dismiss(item);
  }
}
