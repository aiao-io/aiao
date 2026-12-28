/**
 * 订单库在此设备上的记录（ADMIN-US-284 AC#11、AC#12，契约 C14「订单页自己显示未推送的操作数……退出确认与『此设备上的数据』把未推送的
 * 订单操作与订单库列进去」）：订单页每次读出订单库就把未推送（含结果待确认）的操作数写进本机记录，退出确认与「此设备上的数据」只读这条
 * 记录、不打开订单库（账号菜单在首屏的轻量入口里，同工作台副本的 `device-copy.ts`）。
 *
 * @remarks
 * 一个「身份 × 工作台」一条，键里带账号：别的账号的记录不读、不列、不删。订单库与工作台副本一起移除（{@link clearOrderCopy} 在删库成功之后
 * 调用），锁定跟随工作台副本：「此设备上的数据」里订单库那一行取工作台副本的锁定状态，订单页在移出工作台、没有查看权时关掉订单库、
 * 不展示订单（`order-view.ts`），重新加入并在线验证之后才重新打开。
 */
import { type LedgerStorage, type SpaceScope } from '@aiao/rx-collaboration/page';

/** 本机记录的键前缀。 */
const prefix = 'admin-collaboration-orders:';

/**
 * 一个「身份 × 工作台」的订单库记录的键。
 *
 * @param scope - 用户 × 团队 × 应用
 * @returns 键
 */
export const orderCopyKey = (scope: SpaceScope): string =>
  `${prefix}${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;

/** 「此设备上的数据」与退出确认里订单库的那一项。 */
export interface OrderCopy {
  readonly teamId: string;
  readonly appId: string;
  /** 未推送与结果待确认的订单操作数：移除时将永久丢失的条数 */
  readonly unpushed: number;
}

/**
 * 记下订单库的未推送操作数（订单页读出订单库时调用）。
 *
 * @param storage - 本机记录所在的存储（浏览器里是 `localStorage`）
 * @param scope - 用户 × 团队 × 应用
 * @param unpushed - 未推送与结果待确认的订单操作数
 */
export function recordOrderCopy(storage: LedgerStorage, scope: SpaceScope, unpushed: number): void {
  storage.setItem(orderCopyKey(scope), JSON.stringify({ teamId: scope.teamId, appId: scope.appId, unpushed }));
}

/**
 * 当前账号在此设备上的订单库（打开过订单页的工作台）；别的账号的不读。
 *
 * @param storage - 本机记录所在的存储
 * @param userId - 当前账号
 * @returns 订单库的记录，按团队与应用排序
 */
export function orderCopies(storage: LedgerStorage, userId: string): OrderCopy[] {
  const found: OrderCopy[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    const copy = key?.startsWith(prefix) ? parseCopy(key, storage.getItem(key), userId) : null;
    if (copy) found.push(copy);
  }
  return found.sort((a, b) => a.teamId.localeCompare(b.teamId) || a.appId.localeCompare(b.appId));
}

/** 读一条记录：键里的账号不是当前账号、或内容损坏时为 null。 */
function parseCopy(key: string, value: string | null, userId: string): OrderCopy | null {
  try {
    const [owner, teamId, appId] = JSON.parse(key.slice(prefix.length)) as [string, string, string];
    const unpushed = Number((JSON.parse(value ?? '{}') as { unpushed?: unknown }).unpushed);
    if (owner !== userId || !Number.isInteger(unpushed) || unpushed < 0) return null;
    return { teamId, appId, unpushed };
  } catch {
    return null;
  }
}

/**
 * 当前账号在此设备上未推送的订单操作总数（退出确认读它）。
 *
 * @param storage - 本机记录所在的存储
 * @param userId - 当前账号
 * @returns 条数
 */
export function unpushedOrders(storage: LedgerStorage, userId: string): number {
  return orderCopies(storage, userId).reduce((sum, copy) => sum + copy.unpushed, 0);
}

/**
 * 删掉订单库的记录（订单库删库成功之后、清当前账号的本机记录时调用）。
 *
 * @param storage - 本机记录所在的存储
 * @param scope - 用户 × 团队 × 应用
 */
export function clearOrderCopy(storage: LedgerStorage, scope: SpaceScope): void {
  storage.removeItem(orderCopyKey(scope));
}
