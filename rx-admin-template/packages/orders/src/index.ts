// 订单库与订单页（ADMIN-US-284、ADMIN-US-287）：三端的订单库工厂用 `orderDatabaseOptions()`，订单页组件挂 `mountOrderPage()`
export {
  OrderBook,
  overlayOrders,
  transitionTarget,
  type OrderBookState,
  type OrderPushSummary,
  type OrderView
} from './order-book.js';
export { orderCopies, unpushedOrders, type OrderCopy } from './order-copy.js';
export {
  ORDER_REMOTE_ADAPTER,
  orderDatabaseName,
  orderDatabaseOptions,
  type OrderDatabaseFactory
} from './order-database.js';
export { AdminOrder, AdminOrderItem, AdminOrderOperation, ORDER_ENTITIES, ORDER_MODEL } from './order-entities.js';
export { mountOrderPage, type OrderPageOptions, type OrderPageWorkbench } from './order-view.js';
