import { ORDER_PAGE } from '@aiao/rx-admin-template-orders/entry';
import type { WorkbenchPageEntry } from '@aiao/rx-collaboration/auth';
import type { ComponentType } from 'react';

/** 登记进工作台的一个自定义页面：段名与侧栏菜单项（协作包的描述），加懒加载的页面模块。 */
export interface WorkbenchPage extends WorkbenchPageEntry {
  readonly load: () => Promise<{ default: ComponentType }>;
}

/**
 * 登记进工作台的自定义页面（ADMIN-US-242 AC#6；模板自带订单页，ADMIN-US-284）：每一项在站点根下占 `/<段名>`，侧栏按 `menu.group` 放进「商品管理」「协作」或
 * 「设置」组；路由表、侧栏、路由的门与 `app.config.json` 里 `spaceAccess` 的启动期校验都从这里取。本文件不依赖路由表与框架组件，
 * 页面以懒加载函数给出。要只对某些角色出现，在 `app.config.json` 的 `spaceAccess` 里以菜单标识为键声明所需权限（见 README）。
 *
 * @example
 * ```ts
 * export const SPACE_PAGES: readonly WorkbenchPage[] = [
 *   { segment: 'report', menu: { key: 'space-report', label: '报表', group: 'collaboration' }, load: () => import('./pages/report-page') }
 * ];
 * ```
 */
export const SPACE_PAGES: readonly WorkbenchPage[] = [
  // 订单页（ADMIN-US-284、ADMIN-US-287）：段名 `orders`、菜单标识 `space-orders`，所需权限在 `app.config.json` 声明为 read
  { ...ORDER_PAGE, load: () => import('./pages/orders-page') }
];
