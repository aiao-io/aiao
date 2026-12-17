/**
 * 持久存储（ADMIN-US-234 AC#10）：浏览器会在存储紧张时自动清掉非持久的站点存储，Safari 还会清理一段时间没有交互的站点；这类清除
 * 没有任何拦截时机，只能靠持久存储降低风险。内核在首次进入工作台完成载入与 ↑N 从 0 变为正数时申请，结果按账号记在本机，供「我的修改」
 * 页与「此设备上的数据」读取，不联网。
 *
 * @remarks
 * 先问 `persisted()`，未获准才 `persist()`：已获准就不再申请。持久存储按站点授予，一次获准覆盖本机数据与工作台副本。浏览器没有这个
 * 接口、或申请本身被拒绝出错时，都按未获准处理（如实写明风险），申请不挡进入与保存。
 */
import { element } from './elements.js';

/** 浏览器的持久存储接口（`navigator.storage` 的这两个方法）。 */
export type PersistenceApi = Pick<StorageManager, 'persisted' | 'persist'>;

/** 申请结果按账号一个键。 */
const persistenceKey = (userId: string) => `admin-collaboration-persistence:${userId}`;

/**
 * 申请持久存储并按账号记下结果。
 *
 * @param api - 浏览器的持久存储接口；没有时按未获准处理
 * @param storage - 记录结果的存储（浏览器里是 `localStorage`）
 * @param userId - 当前账号
 * @returns 是否已获准
 */
export async function requestPersistence(
  api: PersistenceApi | undefined,
  storage: Pick<Storage, 'setItem'>,
  userId: string
): Promise<boolean> {
  const granted = api ? await ask(api) : false;
  storage.setItem(persistenceKey(userId), String(granted));
  return granted;
}

/** 已获准就不再申请；申请被拒绝出错按未获准。 */
function ask(api: PersistenceApi): Promise<boolean> {
  return api
    .persisted()
    .then(granted => granted || api.persist())
    .then(
      granted => granted,
      () => false
    );
}

/**
 * 读本机记下的申请结果。
 *
 * @param storage - 记录结果的存储
 * @param userId - 当前账号
 * @returns 是否已获准；还没申请过时为 null
 */
export function persistenceOf(storage: Pick<Storage, 'getItem'>, userId: string): boolean | null {
  const value = storage.getItem(persistenceKey(userId));
  return value === null ? null : value === 'true';
}

/**
 * 风险说明（`storage-persistence`，带 `data-persisted`）：获准时写明此设备的数据不会被浏览器自动清理、主动清除站点数据仍会丢失；
 * 未获准时写明浏览器可能自动清理此设备的数据。
 *
 * @param persisted - 是否已获准
 * @returns 说明的那一句
 */
export function persistenceNote(persisted: boolean): HTMLElement {
  const node = element(
    'span',
    persisted ?
      '此设备的数据不会被浏览器自动清理；主动清除站点数据仍会丢失'
    : '浏览器可能在存储紧张或长期未使用时自动清理此设备的数据'
  );
  node.dataset['testid'] = 'storage-persistence';
  node.dataset['persisted'] = String(persisted);
  return node;
}
