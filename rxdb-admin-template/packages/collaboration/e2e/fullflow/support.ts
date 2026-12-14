import { test as base, expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { catalogRow, label, money, orders, period, type Product } from '../storefront/support.js';
import {
  createTask,
  editor,
  enterWorkbench,
  field,
  fillField,
  mergeToMain,
  openRecord,
  pushBranch,
  t
} from '../support/index.js';
import { chooseItemByName } from '../support/ui-sdk.js';

/**
 * 管理端配用户端的全流程（ADMIN-US-286 AC#18）用例的共用步骤：项目 `fullflow-react`、`fullflow-angular`、`fullflow-vue` 的 `baseURL`
 * 是管理端那一端，`storefrontURL` 是同一个用户端（`playwright.config.ts`）。管理端一侧照商品页与订单页的用例写（ADMIN-US-282、
 * ADMIN-US-287 的三端用例），用户端一侧取用户端用例的助手（`../storefront/support.ts`）。
 */
export interface FullflowOptions {
  /** 用户端的地址：全流程项目配上的同一个用户端。 */
  readonly storefrontURL: string;
}

/** 带 `storefrontURL` 选项的 `test`：只有全流程项目设它，别的项目跑到这里直接报错（{@link openContext}）。 */
export const test = base.extend<FullflowOptions>({ storefrontURL: ['', { option: true }] });

/**
 * 一组用例共用的浏览器上下文：每个角色、每台设备一个，跨用例保留（后一步接着前一步的页面），用完关掉，
 * 剩下的在整组结束时关掉。
 */
export class Sessions {
  readonly #open = new Set<BrowserContext>();

  /**
   * 在 `url` 上开一个新的浏览器上下文（独立的会话、本机库与离线状态）。
   *
   * @param browser - 浏览器
   * @param url - 管理端某一端或用户端的地址；为空说明不是全流程项目在跑
   */
  async open(browser: Browser, url: string | undefined): Promise<Page> {
    if (!url) throw new Error('全流程用例要管理端与用户端两个地址：经 playwright.config.ts 的 fullflow-<端> 项目运行');
    const context = await browser.newContext({ baseURL: url });
    this.#open.add(context);
    return context.newPage();
  }

  /** 关掉一个页面所在的上下文（这个角色或设备之后不再用）。 */
  async close(page: Page): Promise<void> {
    const context = page.context();
    this.#open.delete(context);
    await context.close();
  }

  /** 关掉剩下的全部上下文。 */
  async closeAll(): Promise<void> {
    for (const context of [...this.#open]) {
      this.#open.delete(context);
      await context.close();
    }
  }
}

// ---------------------------------------------------------------- 管理端：商品经变更请求合并

/** 经侧栏打开商品页（实体页），等列表画出来。 */
export async function openCatalog(page: Page): Promise<void> {
  await page.locator('[data-testid="space-entity-nav-link"][href$="/entities/catalog/CatalogItem"]').click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/entities/catalog/CatalogItem');
  await expect(editor(page).locator('canvas').first()).toBeVisible();
}

/** 管理端录入的一件商品。 */
export interface ProductDraft {
  readonly name: string;
  readonly category: string;
  readonly price: number;
  readonly cost: number;
}

/** 在商品页新增一条公开商品（缺省可见范围是内部，这里改成公开）。 */
export async function addPublicProduct(page: Page, draft: ProductDraft): Promise<void> {
  await editor(page)
    .getByRole('button', { name: t('+ 新增'), exact: true })
    .click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toBeVisible();
  await fillField(page, '名称', draft.name);
  await fillField(page, '分类', draft.category);
  await fillField(page, '售价', String(draft.price));
  await fillField(page, '成本价', String(draft.cost));
  await chooseItemByName(field(page, '可见范围').getByRole('combobox'), 'public');
  await saveRecord(page);
}

/** 打开商品页里的一条商品，把售价改成 `price`。 */
export async function changePrice(page: Page, name: string, price: number): Promise<void> {
  await openRecord(page, '商品', ['name', name]);
  await fillField(page, '售价', String(price));
  await saveRecord(page);
}

/** 打开商品页里的一条商品，把可见范围改成内部（撤下）。 */
export async function makeInternal(page: Page, name: string): Promise<void> {
  await openRecord(page, '商品', ['name', name]);
  await chooseItemByName(field(page, '可见范围').getByRole('combobox'), 'internal');
  await saveRecord(page);
}

async function saveRecord(page: Page): Promise<void> {
  await page.getByRole('button', { name: t('保存'), exact: true }).click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
}

/**
 * 一次经变更请求的合并（主干保护为无需审核，管理员一键合并）：在本机主干头新建分支 `branch`，做 `edit` 里的修改，推送，合并到主干。
 *
 * @param page - 管理员的页面
 * @param branch - 分支名
 * @param edit - 分支上的修改
 */
export async function mergeChange(page: Page, branch: string, edit: () => Promise<void>): Promise<void> {
  await createTask(page, branch);
  await openCatalog(page);
  await edit();
  await pushBranch(page);
  await mergeToMain(page);
}

// ---------------------------------------------------------------- 管理端：订单页

/** 订单页里一张订单的列表行（按订单号）。 */
export const orderRow = (page: Page, number: string): Locator =>
  page.getByTestId('orders-row').filter({ has: page.getByTestId('orders-open').filter({ hasText: number }) });

/** 经侧栏「订单」进入订单页，等订单库打开。 */
export async function openOrders(page: Page): Promise<void> {
  await enterWorkbench(page);
  await page.getByTestId('space-orders').click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByTestId('orders-page')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('orders-loading')).toHaveCount(0, { timeout: 30_000 });
}

/** 点「拉取订单」，等拉取结束（入口恢复可用、没有失败说明）。 */
export async function pullOrders(page: Page): Promise<void> {
  await page.getByTestId('orders-pull').click();
  await expect(page.getByTestId('orders-pull')).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByTestId('orders-failure')).toHaveCount(0);
}

/**
 * 点「推送订单」，等未推送的操作都发出去、推送结束（入口恢复可用），交回这次推送的汇总。汇总说的是上一次推送，记下新的操作时撤下；
 * 没有新操作时上一次的汇总一直留到这次推送写上新的，所以先等未推送数归零、推送结束，再读汇总。
 */
export async function pushOrders(page: Page): Promise<{ applied: number; rejected: number; unconfirmed: number }> {
  await page.getByTestId('orders-push').click();
  await expect(page.getByTestId('orders-unpushed')).toHaveAttribute('data-count', '0', { timeout: 30_000 });
  await expect(page.getByTestId('orders-push')).toBeEnabled({ timeout: 30_000 });
  const summary = page.getByTestId('orders-summary');
  await expect(summary).toBeVisible();
  return {
    applied: Number(await summary.getAttribute('data-applied')),
    rejected: Number(await summary.getAttribute('data-rejected')),
    unconfirmed: Number(await summary.getAttribute('data-unconfirmed'))
  };
}

/** 订单详情里的一行明细：品名、单价、数量、小计（页面上的文字）。 */
export interface DetailItem {
  readonly name: string;
  readonly unitPrice: string;
  readonly quantity: string;
  readonly subtotal: string;
}

/** 订单详情里的明细（按品名排序）。 */
export async function detailItems(page: Page): Promise<DetailItem[]> {
  const items = await page.getByTestId('orders-detail-item').evaluateAll(rows =>
    rows.map(row => {
      const [name, unitPrice, quantity, subtotal] = [...row.querySelectorAll('td')].map(cell => cell.innerText.trim());
      return { name, unitPrice, quantity, subtotal };
    })
  );
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

/** 订单详情里改变状态、写备注与改删的入口：只读成员一个都没有，已取消、已完成的订单对编辑者也没有状态入口。 */
export const orderActions = [
  'orders-confirm',
  'orders-complete',
  'orders-cancel',
  'orders-note',
  'orders-note-input',
  'orders-edit',
  'orders-delete'
] as const;

// ---------------------------------------------------------------- 用户端

/**
 * 用户端商品区里出现了管理员合并进主干的一条商品（等一个定时周期之内）：一行只有名称、分类、售价与加入购物车，没有成本价；
 * 交回它在用户端的样子（标识取自页面）。
 *
 * @param page - 用户端页面（商品区已筛到本组夹具）
 * @param draft - 管理员录入的商品
 */
export async function listedProduct(page: Page, draft: ProductDraft): Promise<Product> {
  const row = page
    .getByTestId('catalog-row')
    .filter({ has: page.getByTestId('catalog-name').getByText(draft.name, { exact: true }) });
  await expect(row).toHaveCount(1, period);
  await expect(row.getByTestId('catalog-category')).toHaveText(draft.category);
  await expect(row.getByTestId('catalog-price')).toHaveText(money(draft.price));
  await expect(row.locator('td')).toHaveCount(4);
  await expect(row).not.toContainText(money(draft.cost));
  const id = await row.getAttribute('data-product-id');
  if (!id) throw new Error(`用户端的商品行没有标识：${draft.name}`);
  const product = { id, name: draft.name, category: draft.category, price: draft.price };
  await expect(catalogRow(page, product)).toHaveCount(1);
  return product;
}

/** 「我的订单」里的一张订单（按订单号）。 */
export const orderCard = (page: Page, number: string): Locator =>
  orders(page).filter({ has: page.getByTestId('order-number').getByText(label('orders.number', { number })) });

/** 「我的订单」里一张订单的明细行（「品名 × 数量」，排序之后）。 */
export async function cardLines(card: Locator): Promise<string[]> {
  return (await card.getByTestId('order-line').allInnerTexts()).map(text => text.trim()).sort();
}
