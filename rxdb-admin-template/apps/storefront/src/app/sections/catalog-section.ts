import { useI18n } from '@aiao/rxdb-i18n-angular';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Storefront } from '../storefront';

/** 商品区的状态（ADMIN-US-283）：载入中、首次打开需要联网、出错、空、筛选无结果、列表。 */
export type CatalogState = 'loading' | 'first-open-offline' | 'error' | 'empty' | 'no-match' | 'list';

/**
 * 商品区（ADMIN-US-283 AC#1～AC#7）：公开商品的名称、分类、售价，按名称筛选；载入中、空、出错三种状态，
 * 从没同步过又连不上时写明首次打开需要联网，不显示半截数据。没有任何同步入口。进了还在提交中的订单的商品，
 * 「加入购物车」在提交前停用（ADMIN-US-286 AC#15：购物车里那一行提交前不能改）。
 */
@Component({
  selector: 'app-catalog-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card bg-base-100 border-base-300 border" aria-labelledby="catalog-title" data-testid="catalog">
      <div class="card-body gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="card-title" id="catalog-title">{{ t('catalog.title') }}</h2>
          <input
            class="input input-sm w-56"
            [attr.aria-label]="t('catalog.filter')"
            [placeholder]="t('catalog.filter')"
            [value]="query()"
            (input)="onFilter($event)"
            data-testid="catalog-filter"
            type="search"
          />
        </div>
        @switch (state()) {
          @case ('loading') {
            <p class="text-base-content/70 flex items-center gap-2" data-testid="catalog-loading" role="status">
              <span class="loading loading-spinner loading-sm" aria-hidden="true"></span>{{ t('catalog.loading') }}
            </p>
          }
          @case ('first-open-offline') {
            <p class="alert alert-info" data-testid="catalog-first-open" role="status">
              {{ t('catalog.firstOpenOffline') }}
            </p>
          }
          @case ('error') {
            <p class="alert alert-error" data-testid="catalog-error" role="alert">{{ t('error.config') }}</p>
          }
          @case ('empty') {
            <p class="text-base-content/70" data-testid="catalog-empty">{{ t('catalog.empty') }}</p>
          }
          @case ('no-match') {
            <p class="text-base-content/70" data-testid="catalog-no-match">
              {{ t('catalog.noMatch', { query: query().trim() }) }}
            </p>
          }
          @case ('list') {
            <div class="overflow-x-auto">
              <table class="table" data-testid="catalog-table">
                <thead>
                  <tr>
                    <th scope="col">{{ t('catalog.name') }}</th>
                    <th scope="col">{{ t('catalog.category') }}</th>
                    <th class="text-right" scope="col">{{ t('catalog.price') }}</th>
                    <th scope="col">
                      <span class="sr-only">{{ t('catalog.add') }}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  @for (product of visible(); track product.id) {
                    <tr [attr.data-product-id]="product.id" data-testid="catalog-row">
                      <td data-testid="catalog-name">{{ product.name }}</td>
                      <td data-testid="catalog-category">{{ product.category }}</td>
                      <td class="text-right tabular-nums" data-testid="catalog-price">{{ money(product.price) }}</td>
                      <td class="text-right">
                        <button
                          class="btn btn-primary btn-sm"
                          [attr.aria-label]="t('catalog.addNamed', { name: product.name })"
                          [disabled]="store.phase() !== 'ready' || inCheckout().has(product.id)"
                          (click)="add(product.id)"
                          data-testid="add-to-cart"
                          type="button"
                        >
                          {{ t('catalog.add') }}
                        </button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        }
      </div>
    </section>
  `
})
export class CatalogSection {
  private readonly i18n = useI18n();
  protected readonly store = inject(Storefront);
  readonly t = this.i18n.t;
  /** 按名称筛选的关键字。 */
  readonly query = signal('');
  /** 进了还在提交中的订单的商品。 */
  readonly inCheckout = this.store.checkoutProducts;
  /** 筛选之后的公开商品。 */
  readonly visible = computed(() => {
    const query = this.query().trim().toLocaleLowerCase();
    const products = this.store.products();
    return query ? products.filter(product => product.name.toLocaleLowerCase().includes(query)) : products;
  });
  /** 回访时本机首个结果到达之前只展示标题和筛选框。 */
  readonly state = computed<CatalogState | null>(() => {
    const phase = this.store.phase();
    if (phase === 'misconfigured') return 'error';
    if (phase === 'first-open-offline') return 'first-open-offline';
    if (this.store.catalogSyncedAt() === null) {
      if (phase === 'starting') return 'loading';
      const sync = this.store.sync();
      return sync.offline || sync.unreachable ? 'first-open-offline' : 'loading';
    }
    if (!this.store.catalogReady()) return null;
    if (!this.store.products().length) return 'empty';
    return this.visible().length ? 'list' : 'no-match';
  });

  /** 售价：两位小数。 */
  money(value: number): string {
    return this.i18n.formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /** 筛选框的输入。 */
  onFilter(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  /** 加入购物车：没登录时打开登录框并写明要先登录，登录之后自动加入（ADMIN-US-285 AC#1）。 */
  async add(productId: string): Promise<void> {
    const result = await this.store.addToCart(productId);
    if (result === 'sign-in') this.store.loginPrompt.set('add-to-cart');
  }
}
