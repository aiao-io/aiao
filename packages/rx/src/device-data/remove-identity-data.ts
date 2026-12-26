/**
 * @fileoverview 从此设备移除此账户数据（US-042）：按身份移除本机的全部库。
 *
 * @remarks
 * 顺序固定，任何一步拦下都一个库也不删：
 *
 * 1. **核对**：每个库的实例都声明了这个身份、都没连着、本地适配器都删得掉（`canDropStorage()`）；
 * 2. **待推送内容**：逐库打开数一遍（本机没有这个库的跳过，不为数一遍建出空库），有待推送内容且没带确认时
 *    返回 `pending` 并列出这些库；
 * 3. **释放**：经广播请各上下文放开这些库，在等待上限内拿到每个库「开着」登记的独占锁。有上下文拒绝、或到时
 *    还有上下文开着，返回 `blocked` 并说明是哪个库；
 * 4. **删除**：拿着全部独占锁逐库 `dropStorage()`，删完才放锁。
 *
 * 平台不自动清理（epic-015 决策 2）：身份锁定、没有待推送内容都不触发移除，何时调用由应用决定。
 */

import { firstValueFrom } from 'rxjs';
import type { AiaoRx } from '../AiaoRx.js';
import { AiaoRxError } from '../AiaoRxError.js';
import type { RuleGroup } from '../repository/query.interface.js';
import type { LocalAiaoRxAdapter } from '../rx-adapter.js';
import { countAiaoRxChangeRecords } from '../sync-contract/change-records.js';
import {
  buildOfflineWriteRepositoryRules,
  buildPushableRepositoryRules
} from '../sync-contract/pushable-repository-rules.js';
import { AiaoRxBranch } from '../system/branch.js';
import { AiaoRxChange } from '../system/change.js';
import { assertAiaoRxIdentity, type AiaoRxIdentity } from '../system/identity-binding.js';
import { AiaoRxSync } from '../system/sync.js';
import {
  hasStoragePresenceApis,
  isStorageReleaseRefusal,
  storagePresenceLockName,
  storageReleaseChannelName,
  type StorageReleaseRequestMessage
} from './storage-presence.js';

/** 等各上下文放开连接的默认上限（毫秒） */
const DEFAULT_RELEASE_TIMEOUT_MS = 3000;

/** {@link removeAiaoRxIdentityData} 的选项 */
export interface AiaoRxIdentityDataRemovalOptions {
  /** 要移除的身份 */
  readonly identity: AiaoRxIdentity;
  /**
   * 这个身份在此设备上的全部库：每个库一个**未连接**的实例，库名、`identity` 与本地适配器都已配好
   *
   * @remarks
   * 按身份的库名由应用管理（`getAiaoRxIdentityDatabaseName()`），平台不枚举站点存储。
   * 实例要能在本页另开一份：与本页开着的实例共用实体类时，用 `cloneEntityClasses()` 建。
   */
  readonly databases: readonly AiaoRx[];
  /** 已经向用户确认过丢弃待推送内容：不再数、直接移除 */
  readonly discardPending?: boolean;
  /**
   * 使用方协议特有的待推送内容（例如未上传的提交、未提交的工作树条目），在库连着时调用
   *
   * @remarks
   * 平台只数它知道的：变更日志里还没推上去的记录（口径同待推数，同一事务算一条），各分支都算。
   */
  readonly countPending?: (rx: AiaoRx) => Promise<number>;
  /** 等各上下文放开连接的上限（毫秒），默认 3000 */
  readonly releaseTimeout?: number;
}

/** 有待推送内容的库 */
export interface AiaoRxPendingDatabase {
  /** `rx.config.dbName` */
  readonly dbName: string;
  /** 待推送的记录数：平台数的变更日志记录加上 `countPending` 报的 */
  readonly pending: number;
}

/**
 * {@link removeAiaoRxIdentityData} 的结果
 *
 * - `removed`：全部库的存储都删掉了
 * - `pending`：有库带着待推送内容，一个都没删；向用户确认后带 `discardPending: true` 再调用
 * - `blocked`：有上下文拒绝放开、或到时还开着 `database` 这个库，一个都没删
 */
export type AiaoRxIdentityDataRemoval =
  | { readonly status: 'removed'; readonly databases: readonly string[] }
  | { readonly status: 'pending'; readonly databases: readonly AiaoRxPendingDatabase[] }
  | { readonly status: 'blocked'; readonly database: string; readonly reason: 'refused' | 'timeout' };

interface RemovalTarget {
  readonly rx: AiaoRx;
  readonly adapter: LocalAiaoRxAdapter;
  readonly localName: string;
}

const sameIdentity = (a: AiaoRxIdentity | undefined, b: AiaoRxIdentity): boolean =>
  a !== undefined && a.scope === b.scope && a.subject === b.subject;

/**
 * 从此设备移除一个身份的全部本机库。
 *
 * @remarks
 * 移除之后，被断开的实例可以直接再连接：自动生成的客户端编号会换新，从空库重新同步。
 * 应用自己指定了 `clientId` 的，要先换一个没用过的值，见 `AiaoRxContext.clientId`。
 *
 * @param options - 身份、它的全部库与确认
 * @returns 移除了、有待推送内容没删、或被别的上下文拦下没删
 * @throws {@link AiaoRxError} 某个实例没声明这个身份（别的身份的库不动）、还连着、本地适配器删不掉存储，
 *   库名重复，或环境里没有协调各上下文所需的 Web Locks / `BroadcastChannel`；这些都在删任何一个库之前抛
 * @throws 删除途中本地适配器的错误原样抛出：此时已拿着全部独占锁，失败的是存储本身
 *
 * @example
 * ```ts
 * const databases = spaces.map(space => createSpaceDatabase(getAiaoRxIdentityDatabaseName(space, identity), identity));
 * let result = await removeAiaoRxIdentityData({ identity, databases });
 * if (result.status === 'pending' && (await confirmDiscard(result.databases))) {
 *   result = await removeAiaoRxIdentityData({ identity, databases, discardPending: true });
 * }
 * ```
 */
export async function removeAiaoRxIdentityData(
  options: AiaoRxIdentityDataRemovalOptions
): Promise<AiaoRxIdentityDataRemoval> {
  assertAiaoRxIdentity(options.identity);
  const targets = await resolveTargets(options);
  if (!options.discardPending) {
    const pending = await findPending(targets, options.countPending);
    if (pending.length > 0) return { status: 'pending', databases: pending };
  }
  const coordinated = targets.filter(target => target.rx.config.multiInstance !== false);
  const held = await acquireAll(coordinated, options.releaseTimeout ?? DEFAULT_RELEASE_TIMEOUT_MS);
  if ('blocked' in held) return held.blocked;
  try {
    for (const target of targets) await target.adapter.dropStorage?.();
  } finally {
    held.release();
  }
  return { status: 'removed', databases: targets.map(target => target.rx.config.dbName) };
}

/** 第 1 步：核对每个实例，取出本地适配器。 */
async function resolveTargets(options: AiaoRxIdentityDataRemovalOptions): Promise<RemovalTarget[]> {
  const names = new Set(options.databases.map(rx => rx.config.dbName));
  if (names.size !== options.databases.length) {
    throw new AiaoRxError('removeAiaoRxIdentityData: the same database is listed more than once');
  }
  const targets: RemovalTarget[] = [];
  for (const rx of options.databases) targets.push(await resolveTarget(rx, options.identity));
  if (targets.some(target => target.rx.config.multiInstance !== false) && !hasStoragePresenceApis()) {
    throw new AiaoRxError(
      'removeAiaoRxIdentityData needs Web Locks and BroadcastChannel to make other contexts release the databases'
    );
  }
  return targets;
}

async function resolveTarget(rx: AiaoRx, identity: AiaoRxIdentity): Promise<RemovalTarget> {
  const { dbName } = rx.config;
  if (!sameIdentity(rx.config.identity, identity)) {
    throw new AiaoRxError(`removeAiaoRxIdentityData: database "${dbName}" is not declared for this identity`);
  }
  if (await firstValueFrom(rx.connected$)) {
    throw new AiaoRxError(`removeAiaoRxIdentityData: pass an unconnected instance for database "${dbName}"`);
  }
  const localName = rx.config.sync.local?.adapter;
  if (localName === undefined) {
    throw new AiaoRxError(`removeAiaoRxIdentityData: database "${dbName}" has no local adapter`);
  }
  const adapter = (await rx.getAdapter(localName)) as LocalAiaoRxAdapter;
  if (typeof adapter.dropStorage !== 'function' || adapter.canDropStorage?.() === false) {
    throw new AiaoRxError(`removeAiaoRxIdentityData: the local adapter of "${dbName}" cannot drop its storage`);
  }
  return { rx, adapter, localName };
}

/** 第 2 步：逐库数待推送内容；本机没有的库不打开。 */
async function findPending(
  targets: readonly RemovalTarget[],
  countPending: AiaoRxIdentityDataRemovalOptions['countPending']
): Promise<AiaoRxPendingDatabase[]> {
  const pending: AiaoRxPendingDatabase[] = [];
  for (const target of targets) {
    if ((await target.adapter.inspectStorage?.()) === 'missing') continue;
    const count = await countOpened(target, countPending);
    if (count > 0) pending.push({ dbName: target.rx.config.dbName, pending: count });
  }
  return pending;
}

async function countOpened(
  target: RemovalTarget,
  countPending: AiaoRxIdentityDataRemovalOptions['countPending']
): Promise<number> {
  await target.rx.connect(target.localName);
  try {
    return (await countPendingChanges(target.rx)) + ((await countPending?.(target.rx)) ?? 0);
  } finally {
    await target.rx.disconnectAll();
  }
}

/**
 * 变更日志里还没推上去的记录数，各分支都算。
 *
 * @remarks
 * 每条分支上的条件与待推数同一口径（`@aiao/rx-plugin-history` 的 `pushableCount$`）：没撤销、没拿到过推送回执、
 * 落在有推送资格的仓库里且在推送水位线之后；离线可写、没有变更日志端点的仓库（QueryCache）等着重放，也算。
 */
async function countPendingChanges(rx: AiaoRx): Promise<number> {
  const rulesOf = (repoSyncs: AiaoRxSync[]): RuleGroup<AiaoRxChange>['rules'] => [
    ...buildPushableRepositoryRules(rx.config.entities, rx.entitySync, repoSyncs),
    ...buildOfflineWriteRepositoryRules(rx.config.entities, rx.entitySync, repoSyncs)
  ];
  if (rulesOf([]).length === 0) return 0;
  const all = { combinator: 'and' as const, rules: [] };
  const branches = await firstValueFrom(rx.entityManager.getRepository(AiaoRxBranch).find({ where: all }));
  const changes = rx.entityManager.getRepository(AiaoRxChange);
  let total = 0;
  for (const branch of branches) {
    const repoSyncs = await firstValueFrom(
      rx.entityManager.getRepository(AiaoRxSync).find({
        where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branch.id }] }
      })
    );
    const rules = rulesOf(repoSyncs);
    if (rules.length === 0) continue;
    total += await countAiaoRxChangeRecords(options => firstValueFrom(changes.count(options)), {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: branch.id },
        { field: 'revertChangeId', operator: '=', value: null },
        { field: 'remoteId', operator: '=', value: null },
        { field: 'rejectedAt', operator: '=', value: null },
        { combinator: 'or', rules }
      ]
    });
  }
  return total;
}

type Acquired = { readonly release: () => void } | { readonly blocked: AiaoRxIdentityDataRemoval };

/**
 * 第 3 步：请各上下文放开这些库，拿到每个库的独占锁。
 *
 * @remarks
 * 先把请求全发出去再逐个等锁，等待上限是整次共用的。有上下文回了拒绝就立刻停下，不等到超时。
 */
async function acquireAll(targets: readonly RemovalTarget[], timeout: number): Promise<Acquired> {
  const requestId = crypto.randomUUID();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort('timeout'), timeout);
  let refused: string | undefined;
  const channels = targets.map(target => {
    const dbName = target.rx.config.dbName;
    const channel = new BroadcastChannel(storageReleaseChannelName(dbName));
    channel.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (!isStorageReleaseRefusal(event.data) || event.data.requestId !== requestId) return;
      refused ??= dbName;
      abort.abort('refused');
    });
    channel.postMessage({ type: 'release', requestId } satisfies StorageReleaseRequestMessage);
    return channel;
  });
  const releases: (() => void)[] = [];
  const releaseAll = () => releases.forEach(release => release());
  try {
    for (const target of targets) {
      const release = await lockExclusive(storagePresenceLockName(target.rx.config.dbName), abort.signal);
      if (release) {
        releases.push(release);
        continue;
      }
      releaseAll();
      const database = refused ?? target.rx.config.dbName;
      return { blocked: { status: 'blocked', database, reason: refused ? 'refused' : 'timeout' } };
    }
    return { release: releaseAll };
  } finally {
    clearTimeout(timer);
    channels.forEach(channel => channel.close());
  }
}

/** 拿一把独占锁并一直拿着；被中止（超时或有上下文拒绝）时交回 `undefined`，别的错误照常抛出。 */
const lockExclusive = (name: string, signal: AbortSignal): Promise<(() => void) | undefined> =>
  new Promise((resolve, reject) => {
    navigator.locks
      .request(name, { mode: 'exclusive', signal }, () => new Promise<void>(release => resolve(release)))
      .catch((error: unknown) => (signal.aborted ? resolve(undefined) : reject(error)));
  });
