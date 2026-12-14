/**
 * 订单库的实体（ADMIN-US-284、ADMIN-US-287，契约 C14「订单：服务端优先」）：订单与订单项是服务端表 `public.admin_orders` /
 * `public.admin_order_items` 的只读副本（经平台的日志同步拉取，按工作台分区），订单操作是只在本机的实体，装成员记下、还没推送的操作。
 *
 * @remarks
 * 实体名与命名空间就是服务端同步登记里的 `public` / `AdminOrder` / `AdminOrderItem`（迁移 `202612130284_orders.sql`），表名同服务端的表。
 * 订单项只以 `orderId` 记所属订单、不声明关联：订单与订单项各自拉取，服务端删订单时级联删除订单项并各记一条日志（平台 US-224），
 * 本机不需要外键也不会留下孤儿。这里给出的是原类：订单库每次打开都经 `cloneEntityClasses()` 克隆一份（同一个实体类不能注册到两个
 * RxDB 实例），克隆体取库级作用域、写权限由 {@link orderDatabaseOptions} 给定。
 */
import { Entity, EntityBase, PropertyType } from '@aiao/rxdb';

/** 订单的状态（ADMIN-US-287）：待处理、已确认、已完成、已取消。 */
export type OrderStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';

/** 订单的来源：成员在管理端建的，或用户在用户端下的。 */
export type OrderSource = 'member' | 'customer';

/** 订单（服务端表 `public.admin_orders` 的只读副本）。 */
@Entity({
  name: 'AdminOrder',
  namespace: 'public',
  tableName: 'admin_orders',
  displayName: '订单',
  properties: [
    { name: 'teamId', type: PropertyType.string, required: true },
    { name: 'appId', type: PropertyType.string, required: true },
    { name: 'number', type: PropertyType.string, required: true },
    { name: 'amount', type: PropertyType.number, required: true },
    { name: 'revision', type: PropertyType.integer, required: true },
    { name: 'status', type: PropertyType.string, required: true },
    { name: 'note', type: PropertyType.string, nullable: true },
    { name: 'source', type: PropertyType.string, required: true },
    { name: 'customerId', type: PropertyType.string, nullable: true },
    { name: 'customerEmail', type: PropertyType.string, nullable: true },
    { name: 'placedAt', type: PropertyType.date, required: true }
  ]
})
export class AdminOrder extends EntityBase {
  declare teamId: string;
  declare appId: string;
  declare number: string;
  declare amount: number;
  declare revision: number;
  declare status: OrderStatus;
  declare note: string | null;
  declare source: OrderSource;
  declare customerId: string | null;
  /** 下单人的脱敏邮箱（用户订单才有） */
  declare customerEmail: string | null;
  declare placedAt: Date;
}

/** 订单项（服务端表 `public.admin_order_items` 的只读副本）：品名与单价是下单时的快照。 */
@Entity({
  name: 'AdminOrderItem',
  namespace: 'public',
  tableName: 'admin_order_items',
  displayName: '订单项',
  properties: [
    { name: 'teamId', type: PropertyType.string, required: true },
    { name: 'appId', type: PropertyType.string, required: true },
    { name: 'orderId', type: PropertyType.string, required: true },
    { name: 'name', type: PropertyType.string, required: true },
    { name: 'unitPrice', type: PropertyType.number, required: true },
    { name: 'quantity', type: PropertyType.integer, required: true }
  ]
})
export class AdminOrderItem extends EntityBase {
  declare teamId: string;
  declare appId: string;
  declare orderId: string;
  declare name: string;
  declare unitPrice: number;
  declare quantity: number;
}

/**
 * 订单操作（只在本机）：成员记下、还没推送或推送之后等着拉取替代的操作。一行一个操作，带幂等键、发起人与在本机的顺序；
 * `payload` 是操作的内容（JSON 文本），`state` 见 `order-book.ts` 的 `OrderOperationState`。
 */
@Entity({
  name: 'AdminOrderOperation',
  namespace: 'orders',
  tableName: 'admin_order_operation',
  displayName: '订单操作',
  properties: [
    { name: 'key', type: PropertyType.string, required: true },
    { name: 'initiator', type: PropertyType.string, required: true },
    { name: 'seq', type: PropertyType.integer, required: true },
    { name: 'type', type: PropertyType.string, required: true },
    { name: 'orderId', type: PropertyType.string, required: true },
    { name: 'payload', type: PropertyType.string, required: true },
    { name: 'state', type: PropertyType.string, required: true },
    { name: 'reason', type: PropertyType.string, nullable: true },
    { name: 'message', type: PropertyType.string, nullable: true },
    { name: 'revision', type: PropertyType.integer, nullable: true },
    { name: 'recordedAt', type: PropertyType.date, required: true }
  ]
})
export class AdminOrderOperation extends EntityBase {
  declare key: string;
  declare initiator: string;
  declare seq: number;
  declare type: string;
  declare orderId: string;
  declare payload: string;
  declare state: string;
  declare reason: string | null;
  declare message: string | null;
  declare revision: number | null;
  declare recordedAt: Date;
}

/** 订单库注册的实体（原类）：订单、订单项与订单操作。 */
export const ORDER_ENTITIES = [AdminOrder, AdminOrderItem, AdminOrderOperation] as const;
