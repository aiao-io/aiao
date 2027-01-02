/**
 * 订单页的功能权限（ADMIN-US-284、ADMIN-US-287）：每个入口要哪些权限、没有时怎样呈现，按协作包的 `appFeatureState()` 判定，规则与
 * 工作台的功能权限表相同。界面层不是安全边界：订单命令 `admin_order_command()` 在数据库里按 `rx_caller_grants()` 再判一次。
 */
import type { AppFeature } from '@aiao/rx-collaboration/page';

/** 订单页的功能。 */
export type OrderFeatureKey = 'orders-browse' | 'orders-write' | 'orders-customer-email' | 'orders-delete-cancelled';

/** 一项功能：判定所需的两样，加上入口的标识（侧栏菜单项或页面里的 testid）。 */
export interface OrderFeature extends AppFeature {
  readonly entries: readonly string[];
}

/** 订单页的功能表。 */
export const orderFeatures: Readonly<Record<OrderFeatureKey, OrderFeature>> = Object.freeze({
  // 侧栏「订单」、订单页与「拉取订单」：订单是服务端优先的实体，副本按工作台分区拉取（读要 read）
  'orders-browse': { requires: [['read']], denied: { kind: 'workbench' }, entries: ['space-orders', 'orders-pull'] },
  // 写入口与推送：新建、修改、删除成员建的订单、确认完成取消与处理备注、撤销重做只在有 edit 时出现，「推送订单」保留并停用。
  // 绕过界面的负例在 `apps/fullstack-e2e/e2e/shell/orders.spec.ts` 与 `packages/shop-server/src/server/orders.integration.spec.ts`
  'orders-write': {
    requires: [['read', 'edit']],
    denied: { kind: 'disabled', code: 'no-edit' },
    entries: ['orders-push', 'orders-form']
  },
  'orders-customer-email': {
    requires: [['read', 'manage']],
    denied: { kind: 'hidden' },
    entries: ['orders-customer-email']
  },
  // 清理已取消的用户订单（ADMIN-US-287 AC#15）：成员建的订单的删除归「写入口」一行
  'orders-delete-cancelled': {
    requires: [['read', 'edit', 'manage']],
    denied: { kind: 'hidden' },
    entries: ['orders-delete']
  }
});
