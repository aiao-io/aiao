/**
 * 首屏用的轻量入口（`@aiao/rx-admin-template-orders/entry`）：订单页的登记、订单与商品的词条，以及把订单库登记成应用自己的本机数据。
 * 订单页与订单库的代码在包的主入口，由页面按需加载。
 */
import { registerAppLocalData, registerMessages } from '@aiao/rx-collaboration/auth';
import { orderEnglish } from './messages.js';
import { clearOrderCopy, orderCopies } from './order-copy.js';
import type { OrderDatabaseFactory } from './order-database.js';
import { ORDER_PAGE } from './order-page-entry.js';

export { orderEnglish, orderEnMessages, orderZhMessages } from './messages.js';
export { ORDER_PAGE } from './order-page-entry.js';

/**
 * 把订单库登记进协作界面（ADMIN-US-284 AC#11、AC#12）：「此设备上的数据」列出它并随工作台副本一起移除，未推送的订单操作写进退出账号与
 * 退出工作台的确认框。订单与商品的词条一并登记，协作界面里商品的标签与合并被拒的说明才有译文。三端应用在挂载账号菜单的模块里调用一次。
 *
 * @param database - 应用的订单库工厂（按需加载，不进首屏）
 * @returns 取消登记
 */
export function registerOrders(database: () => Promise<OrderDatabaseFactory>): () => void {
  registerMessages(orderEnglish);
  return registerAppLocalData({
    key: 'orders',
    page: `/${ORDER_PAGE.segment}`,
    texts: {
      name: '订单库',
      unpushed: '未推送的订单操作 {v0} 个',
      removed: '订单库一起移除：将永久丢失 {v0} 个未推送的订单操作',
      removedAll: '订单库：将永久丢失 {v0} 个未推送的订单操作',
      signOut: '订单：{v0} 个未推送的订单操作',
      leave:
        '此设备有 {v0} 个未推送的订单操作：退出后订单库与工作台副本一起锁定、保留在此设备，不会推送；重新加入并联网验证之后才能继续推送'
    },
    copies: orderCopies,
    clear: clearOrderCopy,
    database
  });
}
