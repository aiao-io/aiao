/**
 * 修复包的存储（ADMIN-US-236）：本机副本修复的进度与要写回的修改存在团队库之外，按 身份 × 工作台 一份；修复的任何一步中断之后，
 * 下次进入工作台据它续做或撤回。
 *
 * @remarks
 * 浏览器里是协作包自己的 IndexedDB 库 {@link repairDatabaseName}：库名与团队库（`<库名>.sqlite.db`）不同，移除团队库副本
 * （`dropStorage()`）删不到它；修改清单可能超过 4 MiB，不放 `localStorage`。运行时没有 IndexedDB 时不给存储（修复入口停用并写明原因），
 * 不退回别的存储。ADMIN-US-229 超限分批的导出件可以复用这个存储（同一个库，另开对象仓库）。
 */
import type { RepairPackage } from './local-copy-repair.js';

/** 修复包所属的 身份 × 工作台 × 应用。 */
export interface RepairScope {
  readonly userId: string;
  readonly teamId: string;
  readonly appId: string;
}

/** 修复包的存取：每个作用域至多一份，写入在兑现之前已落盘。 */
export interface RepairStore {
  /** 读这个作用域的修复包；没有时为 undefined */
  get(scope: RepairScope): Promise<RepairPackage | undefined>;
  /** 存（覆盖）这个作用域的修复包；兑现时已落盘 */
  put(scope: RepairScope, value: RepairPackage): Promise<void>;
  /** 删掉这个作用域的修复包；没有时什么都不做 */
  delete(scope: RepairScope): Promise<void>;
}

/** 修复包所在的 IndexedDB 库名。 */
export const repairDatabaseName = 'admin-collaboration-repair';
/** 库里存修复包的对象仓库。 */
const packageStore = 'packages';

/**
 * 修复包的键：身份、工作台、应用三项的 JSON 数组。
 *
 * @param scope - 身份 × 工作台 × 应用
 * @returns 键
 */
export const repairKey = (scope: RepairScope): string => JSON.stringify([scope.userId, scope.teamId, scope.appId]);

/**
 * 内存里的修复包存储（单测与没有持久存储的场合）：存进与读出的都是结构化克隆的副本，与 IndexedDB 的语义相同。
 *
 * @returns 存储
 */
export function memoryRepairStore(): RepairStore {
  const packages = new Map<string, RepairPackage>();
  return {
    get: async scope => {
      const found = packages.get(repairKey(scope));
      return found && structuredClone(found);
    },
    put: async (scope, value) => void packages.set(repairKey(scope), structuredClone(value)),
    delete: async scope => void packages.delete(repairKey(scope))
  };
}

/**
 * 浏览器里的修复包存储：IndexedDB 库 {@link repairDatabaseName}。每次存取开一次库、用完即关（修复很少发生，不长期占着连接）；
 * 写入以 `strict` 持久性提交并等事务完成，兑现时已落盘——修复的下一步（放弃主干镜像上的修改、移除副本）在这之后才执行。
 *
 * @param factory - IndexedDB 工厂（浏览器里是 `globalThis.indexedDB`）
 * @returns 存储；运行时没有 IndexedDB 时为 null
 */
export function indexedDbRepairStore(factory: IDBFactory | undefined = globalThis.indexedDB): RepairStore | null {
  if (!factory) return null;
  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const database = await opened(factory);
    try {
      const transaction = database.transaction(packageStore, mode, { durability: 'strict' });
      const [result] = await Promise.all([
        settled(work(transaction.objectStore(packageStore))),
        completed(transaction)
      ]);
      return result;
    } finally {
      database.close();
    }
  };
  return {
    get: async scope => (await run('readonly', store => store.get(repairKey(scope)))) as RepairPackage | undefined,
    put: async (scope, value) => void (await run('readwrite', store => store.put(value, repairKey(scope)))),
    delete: async scope => void (await run('readwrite', store => store.delete(repairKey(scope))))
  };
}

/** 打开修复包的库：第一次打开时建对象仓库（键在库外给出）。 */
function opened(factory: IDBFactory): Promise<IDBDatabase> {
  const request = factory.open(repairDatabaseName, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(packageStore);
  return settled(request);
}

/** 一个 IndexedDB 请求的结果。 */
function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** 等一个事务完成（写入已落盘）；中止或出错时以它的错误拒绝。 */
function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
