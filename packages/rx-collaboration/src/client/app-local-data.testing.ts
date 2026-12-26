/** 单测用的一份应用数据：「库存」，每个「身份 × 工作台」一条记录，写法与真实应用相同（键里带账号）。 */
import { registerAppLocalData, type AppLocalCopy, type AppLocalData } from './app-local-data.js';
import type { LedgerStorage, SpaceScope } from './task-ledger.js';

const prefix = 'test-stock:';
const keyOf = (scope: SpaceScope) => `${prefix}${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;

/** 记下未推送的操作数。 */
export function recordStock(storage: LedgerStorage, scope: SpaceScope, unpushed: number): void {
  storage.setItem(keyOf(scope), String(unpushed));
}

/** 读一个账号的记录。 */
export function stockCopies(storage: LedgerStorage, userId: string): AppLocalCopy[] {
  return Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => !!key?.startsWith(prefix))
    .flatMap(key => {
      const [owner, teamId, appId] = JSON.parse(key.slice(prefix.length)) as [string, string, string];
      return owner === userId ? [{ teamId, appId, unpushed: Number(storage.getItem(key)) }] : [];
    });
}

const unused: AppLocalData['database'] = async () => {
  throw new Error('test stock: this case does not remove data, pass a database factory');
};

/** 登记「库存」；`database` 是它的库工厂，用例不移除数据时可以不给。返回取消登记。 */
export const registerStock = (database = unused): (() => void) =>
  registerAppLocalData({
    key: 'stock',
    page: '/stock',
    texts: {
      name: '库存库',
      unpushed: '未推送的盘点 {v0} 条',
      removed: '库存库一起移除：丢失 {v0} 条盘点',
      removedAll: '库存库：丢失 {v0} 条盘点',
      signOut: '库存：{v0} 条未推送的盘点',
      leave: '此设备有 {v0} 条未推送的盘点'
    },
    copies: stockCopies,
    clear: (storage, scope) => storage.removeItem(keyOf(scope)),
    database
  });
