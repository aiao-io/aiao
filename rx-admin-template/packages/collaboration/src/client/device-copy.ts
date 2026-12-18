/**
 * 工作台在此设备上的副本（ADMIN-US-234 AC#5～AC#7）：「此设备上的数据」里那一行的汇总与占用、移除副本时删工作台的本机库，以及删库成功之后
 * 清掉协作包为这个工作台留下的全部本机存储。
 *
 * @remarks
 * 汇总只读本机记录（{@link TaskLedger}，`localStorage` 同步可读），不打开团队库：账号菜单在首屏的轻量入口里。
 * 删库走平台的按身份移除（`removeAiaoRxIdentityData()`，平台 US-042；不自写按库名删除、不枚举 IndexedDB）：用应用的团队库工厂
 * 按作用域与身份建一个未连接的实例交给它，平台让别的标签页放开这个库、拿到独占之后才调本地适配器的 `dropStorage()`；
 * 还有页面开着这个库时平台整次拒绝，这里抛错，调用方什么都不清（AC#6「不出现记录已清而数据还在的状态」）。
 * 工作台留在此设备上的协作包自有存储登记在 {@link clearWorkbenchStorage} 里：后续故事新增按 身份 × 工作台 的存储时一并登记。
 */
import { removeAiaoRxIdentityData, type AiaoRxIdentity, type LocalAiaoRxAdapter } from '@aiao/rx';

import { demand } from '../model.js';
import { noticeReadsKey } from './access-change.js';
import { ActivityLog } from './activity-log.js';
import { AttentionStore, type AttentionStorage } from './attention.js';
import { TaskLedger, type LedgerStorage, type SpaceScope } from './task-ledger.js';
import type { TeamDatabaseFactory } from './team-database.js';

/** 「此设备上的数据」里工作台副本那一行的汇总。 */
export interface WorkbenchCopy {
  readonly teamId: string;
  readonly appId: string;
  /** 工作台名（进入时记下） */
  readonly name: string;
  /** 各分支未推送记录数之和（口径同 ↑N）：移除时将永久丢失的项数 */
  readonly unpushed: number;
  /** 任一分支已锁定（退出账号、被移出）：锁定期间不展示内容，可以移除、不能导出 */
  readonly locked: boolean;
  /** 上次打开的时间；没记过时为 null */
  readonly openedAt: number | null;
}

/**
 * 当前账号在此设备上的工作台副本；没进入过工作台时为 null。别的账号的记录不读。
 *
 * @param storage - 本机记录所在的存储（浏览器里是 `localStorage`）
 * @param userId - 当前账号
 * @returns 副本的汇总
 */
export function workbenchCopy(storage: LedgerStorage, userId: string): WorkbenchCopy | null {
  const ledger = new TaskLedger(storage);
  const workbench = ledger.workbench(userId);
  if (!workbench) return null;
  const { teamId, appId, name } = workbench;
  const entries = ledger.list(userId).filter(entry => entry.context.teamId === teamId && entry.context.appId === appId);
  return {
    teamId,
    appId,
    name,
    unpushed: entries.reduce((sum, entry) => sum + entry.unpushed, 0),
    locked: entries.some(entry => entry.locked),
    openedAt: ledger.opened({ userId, teamId, appId })
  };
}

/**
 * 删掉工作台在此设备上的本机库：按作用域与身份建一个未连接的实例，交给平台的按身份移除（平台 US-042）。
 *
 * @param factory - 应用的团队库工厂
 * @param scope - 用户 × 团队 × 应用
 * @param identity - 本机库的身份（与打开时同一份）
 * @throws 本地适配器不支持删库时抛 `configuration`；还有页面开着这个库时抛 `locked`；删除失败时原样抛出平台的错误
 *
 * @remarks
 * 未推送项数已在确认框里写明、用户确认过（AC#5），所以带 `discardPending`。
 */
export async function dropWorkbenchCopy(
  factory: TeamDatabaseFactory,
  scope: SpaceScope,
  identity: AiaoRxIdentity
): Promise<void> {
  const rx = factory(scope, identity);
  const local = rx.config.sync.local?.adapter;
  demand(local, 'configuration', '工作台副本配置不正确');
  const adapter = (await rx.getAdapter(local)) as Partial<LocalAiaoRxAdapter>;
  demand(
    adapter.dropStorage !== undefined && adapter.canDropStorage?.() !== false,
    'configuration',
    '此设备的存储不支持移除工作台副本'
  );
  const result = await removeAiaoRxIdentityData({ identity, databases: [rx], discardPending: true });
  demand(result.status === 'removed', 'locked', '工作台仍在其他标签页里开着：关闭那些标签页后重试');
}

/**
 * 工作台副本在此设备上占用的字节数（平台 US-242）：按作用域与身份建一个未连接的实例，读本地适配器的 `storageUsage()`。
 *
 * @param factory - 应用的团队库工厂
 * @param scope - 用户 × 团队 × 应用
 * @param identity - 本机库的身份（与打开时同一份）
 * @returns 字节数（本机没有这个库时为 0）；本地适配器不支持按库读占用时为 `null`，不拿站点估算顶替
 * @throws 平台读存储失败时原样抛出
 *
 * @remarks
 * 不连接团队库、不建库：平台临时开一条只读连接读页面数，所以对话框不必为了列占用把工作台打开。
 */
export async function workbenchCopyUsage(
  factory: TeamDatabaseFactory,
  scope: SpaceScope,
  identity: AiaoRxIdentity
): Promise<number | null> {
  const rx = factory(scope, identity);
  const local = rx.config.sync.local?.adapter;
  demand(local, 'configuration', '工作台副本配置不正确');
  const adapter = (await rx.getAdapter(local)) as Partial<LocalAiaoRxAdapter>;
  return adapter.storageUsage ? adapter.storageUsage() : null;
}

/**
 * 清掉工作台在此设备上的协作包自有存储（删库成功之后调用）：本机记录里这个工作台的分支条目与工作台级键（{@link TaskLedger.removeWorkbench}），
 * 需要处理的落盘条目（含 ADMIN-US-232 的待确认记录）、「我的修改」页的最近活动与待补发的通知已读（ADMIN-US-233）。
 *
 * 重新载入本机副本（ADMIN-US-236 步骤 3）时传 `keepAttention`：需要处理的条目（「本机副本需要修复」留到收尾才撤）与进入记录保留，
 * 其余照清——修复包在协作包自己的 IndexedDB 库里，本来就不在这里。
 *
 * @param storage - 本机存储（浏览器里是 `localStorage`）
 * @param scope - 用户 × 团队 × 应用
 * @param options - `keepAttention`：保留需要处理的条目与进入记录
 */
export function clearWorkbenchStorage(
  storage: LedgerStorage & AttentionStorage,
  scope: SpaceScope,
  options: { readonly keepAttention?: boolean } = {}
): void {
  const ledger = new TaskLedger(storage);
  const remembered = ledger.workbench(scope.userId);
  ledger.removeWorkbench(scope);
  if (options.keepAttention && remembered) ledger.rememberWorkbench(scope.userId, remembered);
  storage.removeItem(noticeReadsKey(scope));
  const attention = options.keepAttention ? null : new AttentionStore(storage, scope).keyPrefix;
  const activity = new ActivityLog(storage, scope).key;
  const doomed: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key !== null && (key === activity || (attention !== null && key.startsWith(attention)))) doomed.push(key);
  }
  for (const key of doomed) storage.removeItem(key);
}

/** 移除工作台副本的入口（账号菜单持有团队库工厂与本机库身份，{@link registerWorkbenchDropper}）。 */
export type WorkbenchDropper = (scope: SpaceScope) => Promise<void>;

let dropper: WorkbenchDropper | undefined;

/**
 * 登记移除工作台副本的入口（账号菜单挂载时，ADMIN-US-236 重新载入本机副本用）：等所有页面关掉这个工作台的库，再用应用的团队库工厂删库
 * （同「此设备上的数据」的移除，ADMIN-US-234）。控制器没有团队库工厂，重新载入经这里删库；没有登记时重新载入停用并写明原因。
 *
 * @param drop - 删库
 * @returns 撤销登记（只撤自己登记的那一个）
 */
export function registerWorkbenchDropper(drop: WorkbenchDropper): () => void {
  dropper = drop;
  return () => {
    if (dropper === drop) dropper = undefined;
  };
}

/**
 * 当前登记的移除入口；账号菜单没有给出「此设备上的数据」时为 undefined。
 *
 * @returns 移除入口
 */
export function workbenchDropper(): WorkbenchDropper | undefined {
  return dropper;
}
