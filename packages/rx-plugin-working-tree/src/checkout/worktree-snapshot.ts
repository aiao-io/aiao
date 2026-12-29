/**
 * @fileoverview 建只读快照：另开一个只读 AiaoRx 实例，把主库的业务表与增量搬进去（US-313）。
 *
 * @remarks
 * 快照实例在主库事务之外先连好（建表、初始行都在那一步），主库只开一笔事务：
 * 在同一个事务里算增量、按页读出业务表，读一页往快照库写一页。行与增量因此对应同一个时刻。
 *
 * 代价是这笔主库事务跨过全部页：建快照期间，本页对主库的其它读写在适配器队列里排在它后面，
 * 别的上下文的写按各后端的锁语义等它结束（等不到就撞忙）。读页挪出这笔事务，就得另找办法让行与增量
 * 对齐同一个时刻（AC1、AC5）；这里取一致性，并发窗口与快照大小成正比。
 *
 * 快照库的写不解密也不加密：加密列按信封原样搬，快照实例与主实例共用一个密钥环。
 */

import type {
  EntityType,
  IAiaoRxAdapter,
  LocalAiaoRxAdapter,
  MigrationType,
  SwitchVersionActions,
  TransactionExecutor,
  WorktreeSnapshotCursor,
  WorktreeSnapshotPage
} from '@aiao/rx';
import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxMigration,
  AiaoRxSync,
  cloneEntityClasses,
  columnDefaultsKey,
  getEntityMetadata,
  parseAiaoRxChangeKey,
  SyncType
} from '@aiao/rx';
import { compute_switch_branch_actions, get_branch_max_change } from '@aiao/rx-plugin-history';
import { firstValueFrom } from 'rxjs';
import { createCommitWriteContext } from '../commit/commit-context.js';
import { columnDefaultsOf, type InsertedRow } from '../working-tree/column-defaults.js';
import { createReadOnlyCaptureHook } from './read-only-capture-hook.js';
import { commitViewActions, planCommitView } from './worktree-commit-view.js';
import { worktreeEntityOf } from './worktree-entities.js';
import { WorktreeUnavailableError } from './worktree-errors.js';
import type { WorktreeOptions } from './worktree-options.js';
import { isWorktreeCommitTarget, type WorktreeTarget } from './worktree-target.js';

/** 每页读多少行：页越大事务里攒的行越多，越小来回越多。 */
const SNAPSHOT_PAGE_SIZE = 500;

/** 快照实例连上的那一刻，主库停在哪。 */
export interface WorktreeSnapshotSource {
  /** 建快照时的 active 分支 */
  readonly sourceBranchId: string;
  /** active 分支停在哪条变更上；没有自有变更时为 `null` */
  readonly sourceChangeId: number | null;
  /** 分支视图里目标分支停在哪条变更上；没有自有变更、或提交视图时为 `null` */
  readonly targetChangeId: number | null;
}

/**
 * 主库适配器读得出快照页吗。
 *
 * @param adapter - 主库适配器
 * @throws {@link WorktreeUnavailableError} `unsupported_adapter`
 */
export const assertSnapshotSource = (adapter: LocalAiaoRxAdapter): void => {
  if (typeof adapter.readWorktreeSnapshotPage === 'function') return;
  throw new WorktreeUnavailableError('unsupported_adapter', `主库的适配器 ${adapter.name} 读不出快照页`);
};

/** 快照库要的原语；`setWorkingTreeCaptureHook` 是本地适配器基类的成员，装只读钩子用。 */
const SNAPSHOT_TARGET_METHODS = [
  'importWorktreeSnapshot',
  'adoptWorktreeEncryption',
  'sealWorktreeReadOnly',
  'dropStorage',
  'canDropStorage',
  'setWorkingTreeCaptureHook'
] as const;

/**
 * 快照库的适配器写得进快照、封得住、按当前配置删得掉吗；是就收窄成本地适配器。
 *
 * @remarks
 * 「删得掉」只问配置（`canDropStorage()`），在连接之前问：建得出却删不掉的快照库关闭时抛错、之后每次回收都报错，
 * 而先删一次来试会删掉还没验明身份的库。
 */
const asSnapshotTarget = (adapter: IAiaoRxAdapter): LocalAiaoRxAdapter => {
  const missing = SNAPSHOT_TARGET_METHODS.filter(method => typeof Reflect.get(adapter, method) !== 'function');
  if (missing.length > 0) {
    throw new WorktreeUnavailableError(
      'unsupported_adapter',
      `快照库的适配器 ${adapter.name} 没有 ${missing.join(' / ')}`
    );
  }
  const target = adapter as LocalAiaoRxAdapter;
  if (!target.canDropStorage!()) {
    throw new WorktreeUnavailableError(
      'unsupported_adapter',
      `快照库的适配器 ${adapter.name} 按当前配置删不掉自己的存储，建出来的快照库关闭时回收不了`
    );
  }
  return target;
};

/**
 * 只在快照库上登记的标记迁移。
 *
 * @remarks
 * 新库上配置的迁移只写成水位、`up()` 不跑；已有的库上没登记过的迁移会跑 `up()`。
 * 快照实例真连到了主库（或任何一个已有的库）上，这里就在连接时抛错，整笔迁移事务回滚，那个库一行都不变。
 */
const snapshotMarkerMigration = (dbName: string): MigrationType => ({
  name: `worktree-snapshot:${dbName}`,
  up: async () => {
    throw new WorktreeUnavailableError(
      'adapter_mismatch',
      `快照实例 ${dbName} 连到了一个已有的库上：worktrees.adapter 要按 db.config.dbName 给每个检出位单独的存储`
    );
  },
  down: async () => undefined
});

/**
 * 造快照实例：克隆的实体类、全部本地、只读。
 *
 * @param mainAdapter - 主库适配器；快照库必须是同一种后端，并沿用它的密钥环
 * @param dbName - 快照库的逻辑库名
 * @param declared - 要克隆的实体类（主实例上的）
 * @param options - 插件的 `worktrees` 选项
 * @returns 未连接的快照实例
 */
export const createSnapshotDatabase = (
  mainAdapter: LocalAiaoRxAdapter,
  dbName: string,
  declared: readonly EntityType[],
  options: WorktreeOptions
): AiaoRx => {
  const entities = cloneEntityClasses([...declared], { log: false });
  const sync = { local: { adapter: mainAdapter.name }, type: SyncType.None } as const;
  const snapshot = new AiaoRx({
    dbName,
    entities,
    multiInstance: false,
    readOnly: true,
    sync,
    syncOverrides: entities.map(entity => ({ entity, sync })),
    migrations: [snapshotMarkerMigration(dbName)]
  });
  snapshot.adapter(mainAdapter.name, async db => {
    const adapter = await options.adapter(db);
    if (adapter.name !== mainAdapter.name) {
      throw new WorktreeUnavailableError(
        'adapter_mismatch',
        `快照库的适配器是 ${adapter.name}，主库是 ${mainAdapter.name}：存储形态的行只能在同一种后端之间搬`
      );
    }
    asSnapshotTarget(adapter).adoptWorktreeEncryption!(mainAdapter);
    return adapter;
  });
  for (const plugin of options.plugins ?? []) snapshot.use(plugin);
  return snapshot;
};

/**
 * 连上快照实例，交回它的本地适配器。
 *
 * @param snapshot - {@link createSnapshotDatabase} 造的实例
 * @returns 快照库适配器
 */
export const connectSnapshotDatabase = async (snapshot: AiaoRx): Promise<LocalAiaoRxAdapter> => {
  await snapshot.connect(snapshot.config.sync.local!.adapter);
  return firstValueFrom(snapshot.localAdapter$);
};

/**
 * 在主库的一个事务里算增量、按页读出业务表，写进快照库。
 *
 * @param executor - 主库事务的执行器
 * @param mainAdapter - 主库适配器
 * @param snapshot - 已连接的快照实例
 * @param copied - 要复制的表（主实例上的实体类）
 * @param target - 检出位的 HEAD
 * @returns 主库此刻停在哪
 * @throws {@link WorktreeUnavailableError} 主库没有当前分支（挂在可写检出位上时是那套表持有的分支不见了）；
 * 提交视图在这个事务里不可达或不兼容了
 */
export const importSnapshot = async (
  executor: TransactionExecutor,
  mainAdapter: LocalAiaoRxAdapter,
  snapshot: AiaoRx,
  copied: readonly EntityType[],
  target: WorktreeTarget
): Promise<WorktreeSnapshotSource> => {
  const changeRepository = executor.getRepository(AiaoRxChange);
  // 来源是本事务那套表持有的分支（US-314 B1.4）：下面复制的业务表经 `executor.tableRef` 读的就是那套表，
  // 按主检出位激活的分支算增量，会把另一条分支的差异叠在这套表的数据上
  const { tableSet } = executor;
  const [active] = await executor.getRepository(AiaoRxBranch).find({ where: tableSet.heldBranchWhere, limit: 1 });
  if (!active) {
    throw new WorktreeUnavailableError(
      'branch_not_found',
      tableSet.isMain ? '主库没有 active 分支' : `表集 ${tableSet.suffix} 持有的分支不见了：可写检出位可能已经关掉`
    );
  }
  const actions = onlyCopied(await deltaOf(executor, mainAdapter, active.id, target), copied);
  const columnDefaults = await columnDefaultsOf(executor, insertedRowsOf(actions, copied));
  const snapshotAdapter = await firstValueFrom(snapshot.localAdapter$);
  await snapshotAdapter.importWorktreeSnapshot!({
    tables: copied.map(EntityClass => ({
      EntityType: worktreeEntityOf(snapshot, EntityClass),
      pages: readPages(mainAdapter, executor, EntityClass)
    })),
    actions,
    columnDefaults
  });
  return {
    sourceBranchId: active.id,
    sourceChangeId: (await get_branch_max_change(changeRepository, active.id))?.id ?? null,
    targetChangeId:
      isWorktreeCommitTarget(target) ? null : (
        ((await get_branch_max_change(changeRepository, target.branchId))?.id ?? null)
      )
  };
};

/**
 * 叠在当前分支快照上的增量。
 *
 * @remarks
 * 分支视图与切分支同一口径（来源 tip → 目标 tip）；提交视图从当前数据往回推（见 `worktree-commit-view.ts`），
 * 可达路径在这个事务里重新算：登记之后 HEAD 可能又前进了。
 *
 * 起点显式给来源分支：挂在可写检出位上时它是那套表持有的分支（US-314 B1.4），不给的话历史插件按主检出位激活的那一条算。
 */
const deltaOf = async (
  executor: TransactionExecutor,
  mainAdapter: LocalAiaoRxAdapter,
  activeBranchId: string,
  target: WorktreeTarget
): Promise<SwitchVersionActions> => {
  if (isWorktreeCommitTarget(target)) {
    const { codec } = createCommitWriteContext(mainAdapter);
    return commitViewActions(executor, codec, await planCommitView(executor, codec, target.commitId));
  }
  if (target.branchId === activeBranchId) return emptyActions();
  return compute_switch_branch_actions(
    {
      branchRepository: executor.getRepository(AiaoRxBranch),
      changeRepository: executor.getRepository(AiaoRxChange),
      syncRepository: executor.getRepository(AiaoRxSync),
      findMetadata: (entity, namespace) => mainAdapter.rx.schemaManager.getEntityMetadata(entity, namespace)
    },
    target.branchId,
    activeBranchId
  );
};

/**
 * 快照库建完的哨兵：一行记在快照库自己的 `rx_migration` 里。
 *
 * @remarks
 * 「库还在不在」只能连上之后问：连一个不存在的库就是建一个空库，标记迁移在新库上只写成水位、`up()` 不跑，
 * 连接照常成功。登记行在、库却没了（删库之后删登记行失败、存储被清掉、快照库开在内存档上又放开了），
 * `attach()` 交回的就是一张张空表，还像打开成功。建快照的最后一步写下哨兵，`attach()` 连上先查它。
 *
 * 名字里不带库名：连上的是不是这个检出位的库，连接时标记迁移已经验过。
 */
const SNAPSHOT_COMPLETE_MARK = 'worktree-snapshot-complete';

/**
 * 在快照库里写下「建完了」的哨兵；在封印之前调用。
 *
 * @param snapshot - 快照实例
 * @param adapter - 快照库适配器
 */
export const markSnapshotComplete = async (snapshot: AiaoRx, adapter: LocalAiaoRxAdapter): Promise<void> => {
  const mark = snapshot.entityManager.instantiate(AiaoRxMigration);
  mark.name = SNAPSHOT_COMPLETE_MARK;
  mark.executedAt = new Date();
  // 经执行器写：快照实例是只读实例，公开写入口一律拒，导入快照的行也走同一条路
  await adapter.transaction(executor => executor.saveMany([mark]), false);
};

/**
 * 快照库里有没有「建完了」的哨兵。
 *
 * @param adapter - 已连接的快照库适配器
 * @returns 有哨兵；没有就是连接时新建出来的空库
 */
export const isSnapshotComplete = async (adapter: LocalAiaoRxAdapter): Promise<boolean> => {
  const marks = await adapter.transaction(
    executor =>
      executor.getRepository(AiaoRxMigration).find({
        where: { combinator: 'and', rules: [{ field: 'name', operator: '=', value: SNAPSHOT_COMPLETE_MARK }] },
        limit: 1
      }),
    false
  );
  return marks.length > 0;
};

/**
 * 建完之后把快照库封成只读：引擎封印，再装只读捕获钩子。
 *
 * @param adapter - 快照库适配器
 */
export const sealSnapshot = async (adapter: LocalAiaoRxAdapter): Promise<void> => {
  await adapter.sealWorktreeReadOnly!();
  adapter.setWorkingTreeCaptureHook(createReadOnlyCaptureHook());
};

async function* readPages(
  adapter: LocalAiaoRxAdapter,
  executor: TransactionExecutor,
  EntityClass: EntityType
): AsyncIterable<WorktreeSnapshotPage> {
  let after: WorktreeSnapshotCursor | null = null;
  do {
    const page = await adapter.readWorktreeSnapshotPage!(executor, EntityClass, after, SNAPSHOT_PAGE_SIZE);
    yield page;
    after = page.next;
  } while (after !== null);
}

const emptyActions = (): SwitchVersionActions => ({ deletes: new Map(), updates: new Map(), inserts: new Map() });

/**
 * 只留快照里有的实体：增量里别的表（系统表、查询缓存）在快照库里没有。
 *
 * 级联改动记齐了没有原样带过去：外键只连着业务表，去掉的那几张不会被谁带动。
 */
const onlyCopied = (actions: SwitchVersionActions, copied: readonly EntityType[]): SwitchVersionActions => {
  const identities = new Set(
    copied.map(EntityClass => {
      const { namespace, name } = getEntityMetadata(EntityClass);
      return `${namespace}:${name}`;
    })
  );
  const keep = (entries: SwitchVersionActions['inserts']): SwitchVersionActions['inserts'] =>
    new Map(
      [...entries].filter(([key]) => {
        const [namespace, name] = parseAiaoRxChangeKey(key);
        return identities.has(`${namespace}:${name}`);
      })
    );
  return {
    deletes: keep(actions.deletes),
    updates: keep(actions.updates),
    inserts: keep(actions.inserts),
    includesCascades: actions.includesCascades
  };
};

/** 增量里的新增，各自带上所属实体。 */
const insertedRowsOf = (actions: SwitchVersionActions, copied: readonly EntityType[]): InsertedRow[] => {
  const metadatas = new Map(copied.map(getEntityMetadata).map(metadata => [columnDefaultsKey(metadata), metadata]));
  return [...actions.inserts].map(([key, { patch }]) => {
    const [namespace, name] = parseAiaoRxChangeKey(key);
    return { metadata: metadatas.get(columnDefaultsKey({ namespace, name }))!, values: patch ?? {} };
  });
};
