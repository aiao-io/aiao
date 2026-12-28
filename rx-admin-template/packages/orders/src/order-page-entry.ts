/**
 * 订单页在工作台里的登记（ADMIN-US-284、ADMIN-US-287）：三端的 `app/space-pages.ts` 把它加上各自的懒加载页面放进 `SPACE_PAGES`，
 * 所需权限在 `app.config.json` 的 `spaceAccess` 里以菜单标识声明为 `read`（ADMIN-US-242 AC#6 的做法）。
 *
 * @remarks
 * 菜单名经应用的词条表翻译：取协作词条的键（`collaboration.订单`），中英文两种界面语言都有译文。
 */
import { type WorkbenchPageEntry } from '@aiao/rx-collaboration/auth';

/** 协作词条表里一条中文原文对应的应用消息键。 */
const collaborationKey = (text: string): string => `collaboration.${text}`;

/** 订单页：站点根下的 `/orders`，侧栏「商品管理」组的 `space-orders`。 */
export const ORDER_PAGE: WorkbenchPageEntry = {
  segment: 'orders',
  menu: { key: 'space-orders', label: collaborationKey('订单'), group: 'catalog' }
};
