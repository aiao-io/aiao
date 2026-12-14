import { Entity, EntityBase, PropertyType } from '@aiao/rxdb';

/** 只许系统写：本机的创建、修改、删除在入口处被拒，副本只经拉取改变。 */
const readOnly = { create: 'system', update: 'system', delete: 'system' } as const;

/**
 * 公开商品（ADMIN-US-283）：服务端公开投影 `public.published_catalog_items` 的只读副本，经 `public` 分区同步进访客库。
 *
 * @remarks
 * 对外只有名称、分类与售价（迁移 `202612130282_public_catalog.sql`）；成本价、内部商品与工作台标识不在投影里。
 * 实体名与表名和服务端的同步登记一致（命名空间 `public`、实体 `PublishedCatalogItem`）。
 */
@Entity({
  name: 'PublishedCatalogItem',
  tableName: 'published_catalog_items',
  displayName: '公开商品',
  permissions: readOnly,
  properties: [
    { name: 'name', type: PropertyType.string, displayName: '名称' },
    { name: 'category', type: PropertyType.string, displayName: '分类' },
    { name: 'price', type: PropertyType.number, displayName: '售价' }
  ]
})
export class PublishedCatalogItem extends EntityBase {
  declare name: string;
  declare category: string;
  declare price: number;
}

/**
 * 购物车的一行（ADMIN-US-285）：一个用户的一件商品，直写在本人的个人分区 `user:<用户>`（服务端的分区列是生成列）。
 *
 * @remarks
 * 行标识由账号自己的购物车密钥与商品派生（{@link cartRowId}），两台设备各自加入同一件商品时落到同一行。
 * 写入人由推送时的身份填写，服务端的行级策略要求所属用户与写入人都是调用者；行数、单行数量与写入频率的上限由服务端按记录拒绝。
 */
@Entity({
  name: 'CartItem',
  tableName: 'storefront_cart_items',
  displayName: '购物车',
  properties: [
    { name: 'userId', type: PropertyType.uuid, displayName: '所属用户' },
    { name: 'productId', type: PropertyType.uuid, displayName: '商品' },
    { name: 'quantity', type: PropertyType.integer, displayName: '数量' }
  ]
})
export class CartItem extends EntityBase {
  declare userId: string;
  declare productId: string;
  declare quantity: number;
}

/** 订单的状态：待处理、已确认、已完成、已取消（ADMIN-US-287）。 */
export type OrderStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';

/** 订单副本里的一项明细：下单时的品名与单价。 */
export interface OrderLine {
  readonly name: string;
  readonly unitPrice: number;
  readonly quantity: number;
}

/**
 * 我的订单（ADMIN-US-286）：服务端订单副本 `public.storefront_my_orders` 的只读副本，在本人的个人分区里。
 *
 * @remarks 随下单生成、随成员的处理更新、成员删除已取消的用户订单时随之删除；客户端没有任何写入路径。
 */
@Entity({
  name: 'MyOrder',
  tableName: 'storefront_my_orders',
  displayName: '我的订单',
  permissions: readOnly,
  properties: [
    { name: 'userId', type: PropertyType.uuid, displayName: '所属用户' },
    { name: 'number', type: PropertyType.string, displayName: '订单号' },
    { name: 'amount', type: PropertyType.number, displayName: '合计' },
    {
      name: 'status',
      type: PropertyType.enum,
      enum: ['pending', 'confirmed', 'completed', 'cancelled'],
      displayName: '状态'
    },
    { name: 'note', type: PropertyType.string, displayName: '处理备注', nullable: true },
    { name: 'items', type: PropertyType.json, displayName: '明细' },
    { name: 'placedAt', type: PropertyType.date, displayName: '下单时间' }
  ]
})
export class MyOrder extends EntityBase {
  declare userId: string;
  declare number: string;
  declare amount: number;
  declare status: OrderStatus;
  declare note: string | null;
  declare items: OrderLine[];
  declare placedAt: Date;
}

/** 待提交操作的种类：结算（下单）或取消订单。 */
export type OperationKind = 'checkout' | 'cancel';

/**
 * 待提交操作的状态：`queued` 排队等提交，`sending` 正在提交，`applied` 服务端已生效（等订单副本拉到之后清掉），
 * `rejected` 服务端按规则拒绝（页面写明原因，用户知道之后清掉）。
 */
export type OperationState = 'queued' | 'sending' | 'applied' | 'rejected';

/** 结算时记下的一项明细：按页面上确认的单价提交，品名用于展示与被拒时指出是哪一件。 */
export interface CheckoutLine {
  readonly productId: string;
  readonly name: string;
  readonly unitPrice: number;
  readonly quantity: number;
}

/**
 * 待提交的下单与取消（ADMIN-US-286，D-37）：只在本机的用户库里，不同步。
 *
 * @remarks
 * 结算与取消一律先记进这里，再由自动同步按记下的顺序提交（在线时立即提交，离线时联网后提交），提交时服务端才校验。
 * 订单标识（`orderId`）由用户端生成，兼作下单的幂等键；取消另带幂等键 `key`。生效的记下服务端给的订单号（`number`），
 * 等下一次拉取把订单副本带回来之后清掉；被拒的写明原因（`reason` 是服务端的原因，`productId` 指出是哪一件），
 * 购物车里的商品随之恢复原样。
 */
@Entity({
  name: 'PendingOperation',
  namespace: 'storefront',
  tableName: 'storefront_pending_operations',
  displayName: '待提交的操作',
  properties: [
    { name: 'kind', type: PropertyType.enum, enum: ['checkout', 'cancel'], displayName: '种类' },
    {
      name: 'state',
      type: PropertyType.enum,
      enum: ['queued', 'sending', 'applied', 'rejected'],
      displayName: '状态'
    },
    { name: 'orderId', type: PropertyType.uuid, displayName: '订单' },
    { name: 'key', type: PropertyType.uuid, displayName: '幂等键' },
    { name: 'initiator', type: PropertyType.uuid, displayName: '发起人' },
    { name: 'queuedAt', type: PropertyType.number, displayName: '记下的时刻' },
    { name: 'lines', type: PropertyType.json, displayName: '明细' },
    { name: 'reason', type: PropertyType.string, displayName: '被拒的原因', nullable: true },
    { name: 'reasonText', type: PropertyType.string, displayName: '被拒的说明', nullable: true },
    { name: 'productId', type: PropertyType.string, displayName: '被拒的商品', nullable: true },
    { name: 'limit', type: PropertyType.number, displayName: '到上限时的上限值', nullable: true },
    { name: 'number', type: PropertyType.string, displayName: '订单号', nullable: true }
  ]
})
export class PendingOperation extends EntityBase {
  declare kind: OperationKind;
  declare state: OperationState;
  declare orderId: string;
  declare key: string;
  declare initiator: string;
  declare queuedAt: number;
  declare lines: CheckoutLine[];
  declare reason: string | null;
  declare reasonText: string | null;
  declare productId: string | null;
  declare limit: number | null;
  declare number: string | null;
}

/**
 * 账号自己的购物车密钥（ADMIN-US-285）：登录时经 `public.storefront_cart_key()` 取得、存进用户库（只在本机），
 * 之后离线加入购物车也能派生行标识。记录标识就是账号 id。
 */
@Entity({
  name: 'CartKey',
  namespace: 'storefront',
  tableName: 'storefront_cart_key',
  displayName: '购物车密钥',
  properties: [{ name: 'key', type: PropertyType.uuid, displayName: '密钥' }]
})
export class CartKey extends EntityBase {
  declare key: string;
}

/** 访客库登记的实体：只有公开商品。 */
export const VISITOR_ENTITIES = [PublishedCatalogItem] as const;

/** 用户库登记的实体：购物车（可写）、我的订单（只读副本）、待提交的操作与购物车密钥（只在本机）。 */
export const USER_ENTITIES = [CartItem, MyOrder, PendingOperation, CartKey] as const;
