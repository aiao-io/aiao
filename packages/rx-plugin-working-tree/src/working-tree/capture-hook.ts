/**
 * @fileoverview 捕获运行时：四个挂载点上的写怎么变成工作树单元（T058–T061、adapter-contract.md §1）。
 *
 * @remarks
 * 安装层（`capture-interceptor.ts`）只解决「拦得住吗」，本文件解决「拦到之后算什么」。两者分开
 * 是因为前者必须能在**没有数据库**的情况下被测（它只是属性改写），而后者的每条分支都要读写真表。
 *
 * **三个挂载点的捕获数据来自两个不同的源。** 挂载点 1（`transaction`）捕获的是**变更日志增量**：
 * 事务体内发生了什么，只有 `rx_change` 知道；把水位线读在 `fun` 之前、增量读在 `fun` 之后，
 * 中间发生的一切都在同一个事务里，不会读到别人的行。挂载点 2 / 3（`mergeChanges` /
 * `switchBranch`）反过来**不能**用增量：它们带 `disableTriggers` 形参，为真时压根不写变更日志，
 * 而 FR-046 要求此时**仍然**产生 `origin='remote_sync'` 的单元。所以这两个挂载点直接从
 * {@link SwitchVersionActions} 派生——那是它们即将写下去的东西本身，与触发器开关无关。
 *
 * **原子性。** 挂载点 1 与 2 的捕获与业务写落在**同一个事务**里：前者天然如此；后者靠
 * `host.runInTransaction()` 先要到 executor，再把业务写发到该 executor 的门面上——`mergeChanges`
 * 内部用的也是 `runInTransaction`，在门面上它被映射成「复用当前事务」。挂载点 3 做不到：
 * `switch_branch()` 内部直接调 `adapter.transaction()`（还要在前后各刷一次变更管道），
 * 嵌进一个已开的事务就是等自己占着的队列槽位。所以 `switchBranch` 的捕获是**后继事务**，
 * 与业务写之间存在一个崩溃窗口——这是 adapter-contract.md §5 的一处已知偏离，仅影响
 * 登记表第 4 行（undo/redo）：第 1、3、10 行是 `projection_rewrite`，本来就不产生单元。
 */

import type {
  EntityManager,
  EntitySyncResolver,
  EntityType,
  InterceptedBulkWrite,
  MergeChangesNext,
  RawWritePrimitives,
  SwitchBranchOptions,
  SwitchVersionActions,
  SwitchVersionChange,
  SyncOptions,
  TransactionExecutor,
  TransactionFun,
  WorkingTreeCaptureHook,
  WorkingTreeCaptureMountTarget,
  WorkingTreeWriteHost,
  WorkingTreeWritePreconditionCheck,
  WriteEntrance
} from '@aiao/rx';
import {
  AiaoRxChange,
  AiaoRxError,
  getSystemEntityIdentities,
  getSystemEntityNames,
  parseAiaoRxChangeKey,
  takeDeclaredWrite,
  uuid,
  type ResolvedTrustedWrite
} from '@aiao/rx';
import type { Observable } from 'rxjs';
import { CommittedUnitIndex } from '../commit/committed-unit-index.js';
import { BranchRows } from './branch-rows.js';
import { gateBulkWrite } from './bulk-write-gate.js';
import {
  captureChanges,
  readActiveBranchToken,
  type ChangeCaptureSource,
  type WorkingTreeCaptureHost
} from './capture-runtime.js';
import { buildDatabaseVersionedDomain, type PhysicalTableNameSource } from './database-versioned-domain.js';
import { gateExternalNotify } from './external-notify-gate.js';
import { watchMergedRows, type MergedRows } from './merged-rows.js';
import { applyRawWriteJudgment } from './raw-write-judgment.js';
import type { VersionedDomain } from './versioned-domain.js';
import {
  classifyWriteEntrance,
  WorkingTreeWriteRejectedError,
  type WriteEntranceDecision,
  type WriteOperation,
  type WriteTargetClass
} from './write-entry-matrix.js';
import type { ActiveBranchToken } from './write-entry.js';
import { assertWorkingTreeWritePreconditions } from './write-preconditions.js';

/** 变更日志的类型列 → 矩阵的操作种类。 */
const OPERATION_OF_TYPE: Readonly<Record<ChangeCaptureSource['type'], WriteOperation>> = {
  INSERT: 'insert',
  UPDATE: 'update',
  DELETE: 'delete'
};

/** 构造捕获运行时所需的宿主能力。 */
export interface WorkingTreeCaptureRuntimeOptions {
  /** 造工作树单元实例用 */
  readonly entityManager: EntityManager;

  /** 版本化域：实体分类固定；可用 getter 返回包含新建影子表的原始 SQL 判定域 */
  readonly domain: VersionedDomain;

  /**
   * 系统实体的裸名集合；只有实体名的场合（挂载点 4）用它
   *
   * @remarks
   * 与 {@link systemEntityIdentities} 是同一份登记簿的两种投影，不是两份清单。裸名判定天然
   * 认不出命名空间，因此它只在 {@link domain} 不认得这个名字时才有发言权——见
   * {@link WorkingTreeCaptureRuntime.targetClassOf}。
   */
  readonly systemEntityNames: ReadonlySet<string>;

  /** 系统实体的身份集合（`namespace:name`，形如 `rx:AiaoRxBranch`）；命名空间已知时用它 */
  readonly systemEntityIdentities: ReadonlySet<string>;

  /** 单元 id 生成器；仅测试需要注入确定值 */
  readonly newUnitId?: () => string;
}

/** `rx_change` 的一行里捕获真正需要的那几列。 */
type ChangeRow = Pick<
  AiaoRxChange,
  'id' | 'type' | 'transactionId' | 'namespace' | 'entity' | 'entityId' | 'patch' | 'inversePatch' | 'branchId'
>;

/** {@link SwitchVersionActions} 的三张表各自对应的变更类型。 */
const ACTION_TYPES = [
  ['inserts', 'INSERT'],
  ['updates', 'UPDATE'],
  ['deletes', 'DELETE']
] as const satisfies readonly (readonly [keyof SwitchVersionActions, ChangeCaptureSource['type']])[];

/**
 * 事务内的 executor 能交出它那张「写落在本事务里」的适配器门面
 *
 * @remarks
 * 不在 {@link TransactionExecutor} 上声明是因为门面类型属于适配器包；核心包只需要「它有
 * `runInTransaction`」这一条，结构化地问即可。问不到就**抛**而不是退回真实适配器：退回去
 * 的那条路径会让事务内的 `mergeChanges` 去排队等自己正占着的槽位，表现为永久挂起。
 */
const executorHostOf = (executor: TransactionExecutor): WorkingTreeWriteHost => {
  const host = (executor as { adapter?: WorkingTreeWriteHost }).adapter;
  if (!host) {
    throw new AiaoRxError(
      `事务 executor ${executor.id} 没有暴露 adapter 门面：工作树捕获无法把业务写送进本事务。` +
        '适配器的 TransactionExecutor 实现必须提供 `adapter` 取值器（见 SqliteTransactionExecutor / PGliteTransactionExecutor）。'
    );
  }
  return host;
};

/** `rx_change` 当前的最大 id；空表时为 0，于是「大于水位线」对第一条也成立。 */
const readChangeWatermark = async (executor: TransactionExecutor): Promise<number> => {
  const rows = await executor.getRepository(AiaoRxChange).find({
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'id', sort: 'desc' }],
    limit: 1
  });
  return rows[0]?.id ?? 0;
};

/** 水位线之后新增的变更行，按 id 升序——捕获顺序必须与写入顺序一致，折叠才会得到同一个终态。 */
const readChangesAfter = async (executor: TransactionExecutor, watermark: number): Promise<ChangeRow[]> =>
  executor.getRepository(AiaoRxChange).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '>', value: watermark }] },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });

/** 变更日志行 → 待判定的捕获源。 */
const sourceOfChangeRow = (row: ChangeRow): ChangeCaptureSource => ({
  id: row.id,
  type: row.type as ChangeCaptureSource['type'],
  transactionId: row.transactionId ?? null,
  namespace: row.namespace,
  entity: row.entity,
  entityId: String(row.entityId),
  patch: (row.patch as Record<string, unknown> | null) ?? null,
  inversePatch: (row.inversePatch as Record<string, unknown> | null) ?? null,
  branchId: row.branchId
});

/**
 * {@link SwitchVersionActions} → 待判定的捕获源
 *
 * @param actions - 即将写下去的三张表
 * @returns 按 insert / update / delete 顺序展开的捕获源
 *
 * @remarks
 * `id` 与 `transactionId` 都是 `null`：这批写**可能**根本不产生变更日志行（`disableTriggers`），
 * 于是没有 change id 可引；硬塞一个会让「单元指回哪条变更」这个字段有时真有时假。
 *
 * 键必须走 {@link parseAiaoRxChangeKey} 拆，**不能** `split(':')`：生产侧的键一律由
 * `getAiaoRxChangeKey()` 拼（`compact-changes.ts`、`switch-branch-actions.ts`、`merge-branch.ts`），
 * 第三段是 `rxid1:<hex>` 这种自带冒号的身份键，按冒号切出来的第三片永远是字面量 `'rxid1'`。
 * 三个适配器（pglite / sqlite-core / supabase）的 switch 结果解析早就是这个口径。
 *
 * 解析交回的 `entityId` 是 `AiaoRxEntityId`（string | number | bigint），照
 * {@link sourceOfChangeRow} 的口径统一成字符串——捕获源的身份在整条链路上只有一种形状。
 */
const sourcesOfActions = (actions: SwitchVersionActions): ChangeCaptureSource[] => {
  const sources: ChangeCaptureSource[] = [];
  for (const [bucket, type] of ACTION_TYPES) {
    for (const [key, change] of actions[bucket] as Map<string, SwitchVersionChange>) {
      const [namespace, entity, entityId] = parseAiaoRxChangeKey(key);
      sources.push({
        id: null,
        type,
        transactionId: null,
        namespace,
        entity,
        entityId: String(entityId),
        patch: (change.patch as Record<string, unknown> | null) ?? null,
        inversePatch: (change.inversePatch as Record<string, unknown> | null) ?? null
      });
    }
  }
  return sources;
};

/**
 * 「这个事务是捕获自己开的」的标
 *
 * @remarks
 * 挂载点 2 / 3 要一个 executor 才写得了工作树行，而取事务的唯一正确写法是问宿主要（见
 * {@link WorkingTreeWriteHost}）。宿主是真实适配器时 `runInTransaction()` 转调
 * `this.transaction()`，而安装层把 `transaction` 改写在**实例**上——这一跳径直落回挂载点 1，
 * 于是同一批写会被按 `crud` 入口再捕获一遍：`origin` 从 `remote_sync` 翻成 `local`
 * （discard 会把一次远端同步当成用户自己的编辑退掉），`workingTreeRevision` 一次合并推两格
 * （它是提交的 CAS 依据，另一个 Tab 手里的那个当场作废）。
 *
 * 标打在**事务体函数**上而不是运行时实例上。布尔或计数抑制位是全局态，而适配器事务串行排队：
 * 两次合并之间排队的用户事务会被一并跳过——症状是「远端同步期间用户的编辑凭空不进工作树」。
 * 打在函数上则逐次生效，只有被标过的那一个回调放行，别的事务一条都不受影响。
 *
 * 标能活着走完那一跳，是因为安装层的 `transaction` 包装把 `fun` 原样转交给挂载点 1
 * （`capture-interceptor.ts`），中间没有重新包装回调。
 */
const CAPTURE_OWNED_TRANSACTION = Symbol('aiao.workingTree.captureOwnedTransaction');

/** 带标的事务体；标是模块私有的 Symbol，出不了本文件。 */
type CaptureOwnedTransactionFun = TransactionFun & { [CAPTURE_OWNED_TRANSACTION]?: true };

/** 给事务体打标；泛型原样回传，`runInTransaction()` 的返回类型推断不受影响。 */
const markCaptureOwned = <T extends TransactionFun>(fun: T): T => {
  (fun as CaptureOwnedTransactionFun)[CAPTURE_OWNED_TRANSACTION] = true;
  return fun;
};

/** 这个事务体是不是捕获自己开的。 */
const isCaptureOwned = (fun: TransactionFun): boolean =>
  (fun as CaptureOwnedTransactionFun)[CAPTURE_OWNED_TRANSACTION] === true;

/**
 * 已被受信挂载点认领过的变更行 id，按事务分格
 *
 * @remarks
 * {@link CAPTURE_OWNED_TRANSACTION} 挡的是「挂载点 2 / 3 自己开事务」那一跳；反向的嵌套它挡不住：
 * 挂载点 1 先到，事务体里才调 `executor.mergeChanges` 落到挂载点 2。`merge_branch` 的 normal 策略
 * 正是这个形状（`merge-branch.ts`：`adapter.transaction()` 包住整个循环，循环体逐条调
 * `executor.mergeChanges`）。挂载点 1 的增量读在 `fun` **之后**发生，看见的正是那批 `mergeChanges`
 * 刚写下的变更行，于是同一批写被按 `crud` 再判一遍：一次合并的 N 条变更被拆进 N+1 个单元，
 * `workingTreeRevision` 一条变更推两格——而它是提交的 CAS 依据，另一个 Tab 手里的那个当场作废。
 *
 * 记的是**变更行 id 的集合**，不是一个抬高的水位线。抬水位线等于说「这个点之前的都别捕获」，
 * 而合并之前同一个外层事务里的业务写 id 更小，会被一起抹掉——那才是真正该进工作树的东西。
 *
 * 按 executor 分格而不是运行时实例上的一个字段：适配器的事务是串行排队的，实例级的抑制位会把
 * 两次合并之间排队的用户事务一并跳过。WeakMap 的键是事务身份本身，格子随事务对象一起消失。
 *
 * 只有挂载点 1 会登记格子，所以挂载点 2 在**非嵌套**形态下一次多余的读都不发生：
 * `has()` 为假就直接走原路。
 */
const CONSUMED_CHANGE_IDS = new WeakMap<TransactionExecutor, Set<number>>();

/**
 * 把 `watermark` 之后的变更行记成「已被本挂载点认领」，供外层事务的增量读排除
 *
 * @param executor - 业务写所在的事务
 * @param watermark - 本次受信写开始前的变更水位线
 *
 * @remarks
 * 外层没登记格子（即本次调用不在挂载点 1 的事务体内）时什么都不做——连增量读都不发。
 */
const recordConsumedChanges = async (executor: TransactionExecutor, watermark: number): Promise<void> => {
  const consumed = CONSUMED_CHANGE_IDS.get(executor);
  if (!consumed) return;
  const rows = await readChangesAfter(executor, watermark);
  for (const row of rows) consumed.add(row.id);
};

/**
 * 写下一批不归当前分支工作树的变更行，并把它们记成已认领，挂载点 1 在事务末尾的增量读不再判它们（US-332）。
 *
 * @param executor - 写所在的事务
 * @param write - 写变更行的那一步；只写 `rx_change`，不写业务表
 *
 * @remarks
 * 导入到非激活分支时变更行记在目标分支名下：不认领的话，挂载点 1 把它们当成本事务里的普通写来捕获，
 * 发现记在别的分支名下而整笔拒绝。业务表一行没动，没有什么要捕获的。不在挂载点 1 的事务体内时只是照常写。
 */
export const writeUncapturedChangeRows = async (
  executor: TransactionExecutor,
  write: () => Promise<void>
): Promise<void> => {
  const watermark = CONSUMED_CHANGE_IDS.has(executor) ? await readChangeWatermark(executor) : 0;
  await write();
  await recordConsumedChanges(executor, watermark);
};

/**
 * 写入前置条件核对时读到的激活令牌，按事务分格（US-333）
 *
 * @remarks
 * 核对与捕获在同一个事务里：核对排在业务写之前读一次令牌，捕获在业务写之后要的正是同一个令牌。
 * 事务独占期间切换插不进来，两次读必然相等，第二次纯属多余——AC#12 要求令牌只读一次。
 * 键是事务身份本身，格子随事务对象一起消失；没带预期分支的写不登记，捕获照旧现读。
 */
const CHECKED_BRANCH_TOKENS = new WeakMap<TransactionExecutor, ActiveBranchToken>();

/**
 * 拆 `namespace:entity` 形式的限定名
 *
 * @param entityName - 实体名，或 `namespace:entity` 形式的显式限定名
 * @returns 拆出的实体名与命名空间；没写限定的话命名空间是 `undefined`
 *
 * @remarks
 * 与 `resolveQueryCacheTarget`（`@aiao/rx-adapter-pglite`）、`AiaoRxAdapterSupabase` 的
 * `resolveEntityScope` 同口径——包括 `separatorIndex > 0` 这个细节：以冒号开头的名字整体
 * 当裸名，那样才不会拆出一个空命名空间去跟 `'public'` 比对。
 *
 * 只有 `upsertMany()` / `deleteByIds()` 那一层需要它：这两个原语的契约里没有独立的命名空间
 * 参数，限定名是它们仅有的表达形态。其余挂载点手上都有现成的 `namespace`。
 */
const splitQualifiedEntityName = (entityName: string): { readonly name: string; readonly namespace?: string } => {
  const separatorIndex = entityName.indexOf(':');
  if (separatorIndex <= 0) return { name: entityName };
  return { name: entityName.slice(separatorIndex + 1), namespace: entityName.slice(0, separatorIndex) };
};

/** 按分区拉取的调用点，见核心包 `TRUSTED_CALLSITE_REGISTRY`；没改绑过远端时，只有它会把早就有的行当成新建再给一遍 */
const BUCKETED_PULL_FILE = 'bucketed-pull.ts';

/**
 * 捕获运行时
 *
 * @remarks
 * 一个数据库一个实例，由 `AiaoRx.connect()`（能力位已开）或 `workingTree.enable()`（刚翻开）
 * 装到本地适配器上。没启用提交能力的库上这个类一次都不会被构造。
 */
export class WorkingTreeCaptureRuntime implements WorkingTreeCaptureHook {
  readonly #host: WorkingTreeCaptureHost;
  readonly #domain: VersionedDomain;
  readonly #rawWriteDomain: () => VersionedDomain;
  readonly #systemEntityNames: ReadonlySet<string>;
  readonly #systemEntityIdentities: ReadonlySet<string>;
  readonly #newUnitId: () => string;
  readonly #committedUnits = new CommittedUnitIndex();
  #target: WorkingTreeCaptureMountTarget | undefined;

  /**
   * 本运行时认的那份版本化域
   *
   * @remarks
   * **不在核心的 {@link WorkingTreeCaptureHook} 契约上**：核心一次都不读它。摆上去等于让核心
   * 替「判定认什么」的形状背书，而那正是随捕获规则变、必须留在本包的东西。
   *
   * 暴露在类上是给本包自己与一致性套件核对「哪些表受保护」。物理表名每次向适配器现取：
   * 建立检出位和重新连接都可能增加影子表，不能沿用安装时的物理目录。
   */
  get domain(): VersionedDomain {
    return this.#rawWriteDomain();
  }

  /**
   * 由 {@link createWorkingTreeCaptureRuntime} 构造；没启用提交能力的库上一次都不会被调到。
   *
   * @param options - 全部依赖，见 {@link WorkingTreeCaptureRuntimeOptions}
   *
   * @remarks
   * 实体分类与系统表清单在这里定格，原始 SQL 门禁通过选项的 getter 跟随物理表目录。
   * 构造器**不**碰挂载目标——`#target` 由
   * {@link bindMountTarget} 在装到适配器上的那一刻才写入，因此同一个运行时可以先造出来、
   * 再决定装到哪个适配器上。
   */
  constructor(options: WorkingTreeCaptureRuntimeOptions) {
    this.#host = { entityManager: options.entityManager };
    this.#domain = options.domain;
    this.#rawWriteDomain = () => options.domain;
    this.#systemEntityNames = options.systemEntityNames;
    this.#systemEntityIdentities = options.systemEntityIdentities;
    this.#newUnitId = options.newUnitId ?? uuid;
  }

  /**
   * @inheritDoc
   *
   * @remarks
   * **只认领 `target`，不留 `raw`。** 本运行时自己发的写全部落在挂载点 1 拿到的那个事务
   * executor 上（见 {@link createWorkingTreeCapturePort}），那条路本来就在拦截层之内，
   * 不会递归回挂载点。留一份用不上的原语引用，等于给「绕过当前事务直接写库」留一个现成把手。
   */
  bindMountTarget(target: WorkingTreeCaptureMountTarget): void {
    this.#target = target;
  }

  /**
   * 挂载点 1：整事务共享一个 `unitId`
   *
   * @remarks
   * 水位线读在 `fun` 之前、增量读在 `fun` 之后，两次都用**同一个** executor：换成适配器级读取
   * 会在事务外看见一个尚未提交的区间，捕获到的行数取决于别的事务提交得多快。
   *
   * 没有意图声明时入口是 `crud` 而不是拒绝——`transaction()` 是所有业务写的正常通道，
   * 对它 fail-closed 等于把整个库变成只读。受信路径的 fail-closed 落在挂载点 2 / 3 上。
   *
   * 带 {@link CAPTURE_OWNED_TRANSACTION} 标的事务体原样放行：那是挂载点 2 / 3 为了写工作树行
   * 自己开的事务，业务写已经在那边按受信入口捕获过了。
   */
  async interceptTransaction(
    _host: WorkingTreeWriteHost,
    next: RawWritePrimitives['transaction'],
    fun: TransactionFun,
    transactionLog?: boolean
  ): Promise<unknown> {
    if (isCaptureOwned(fun)) return next(fun, transactionLog);
    const body: TransactionFun = async executor => {
      const watermark = await readChangeWatermark(executor);
      const consumed = new Set<number>();
      CONSUMED_CHANGE_IDS.set(executor, consumed);
      try {
        const value = await fun(executor);
        const declared = takeDeclaredWrite(executor);
        const rows = await readChangesAfter(executor, watermark);
        const own = rows.filter(row => !consumed.has(row.id));
        await this.#capture(executor, own.map(sourceOfChangeRow), declared?.entrance ?? 'crud');
        return value;
      } finally {
        CONSUMED_CHANGE_IDS.delete(executor);
      }
    };
    return next(body, transactionLog);
  }

  /**
   * 挂载点 2：本地 `mergeChanges`
   *
   * @remarks
   * 业务写与捕获共用 `host.runInTransaction()` 要来的那一个事务：`mergeChanges` 内部走的也是
   * `runInTransaction`，把它发到该事务 executor 的门面上，它就复用而不是新开。于是
   * 「写了业务表却没留下单元」在这个挂载点上不存在崩溃窗口。
   *
   * 本次写产生的变更行要登记进 {@link CONSUMED_CHANGE_IDS}：嵌在挂载点 1 的事务体里时
   * （`merge_branch` 的 normal 策略就是这个形状），外层的增量读否则会把同一批写再判一遍。
   * 不在嵌套形态下时格子不存在，`has()` 为假，连那次水位线读都不发。
   *
   * 条目照本地的行记，不照 `actions` 抄：旧值取写之前的，重建的行与外键连带改写的行写完再比一遍
   * （`merged-rows.ts`）。
   *
   * `localChanges` 里记在别的分支名下的，折进那条分支的工作树：推送被拒时，没停在上面的分支也退回远端，只进变更日志、
   * 不动业务表。漏掉它们，切过去之后表和 HEAD 不一样，`status()` 却报 clean，`commit()` 还会把被拒的值存进去。
   */
  async interceptMergeChanges(
    host: WorkingTreeWriteHost,
    next: MergeChangesNext,
    actions: SwitchVersionActions,
    localChanges?: Omit<AiaoRxChange, 'id'>[],
    disableTriggers?: boolean
  ): Promise<number | void> {
    return host.runInTransaction(
      markCaptureOwned(async (executor: TransactionExecutor) => {
        const declared = this.#requireDeclaration(executor, 'mergeChanges');
        const { entrance } = declared;
        const merged = await this.#watchRows(executor, sourcesOfActions(actions), declared);
        const hasLocalChanges = localChanges !== undefined && localChanges.length > 0;
        const watermark =
          hasLocalChanges || CONSUMED_CHANGE_IDS.has(executor) ? await readChangeWatermark(executor) : 0;
        const result = await next(executorHostOf(executor), actions, localChanges, disableTriggers);
        await recordConsumedChanges(executor, watermark);
        await this.#capture(executor, [...merged.sources, ...(await merged.rewritten())], entrance);
        if (hasLocalChanges) await this.#captureElsewhere(executor, watermark, entrance);
        return result;
      }),
      false
    );
  }

  /**
   * 挂载点 3：`switchBranch`
   *
   * @remarks
   * 拒绝判定在 `next()` **之前**同步完成，所以未登记的调用一行业务数据都改不了。捕获则只能在
   * `next()` 之后另开事务——`switch_branch()` 自己要开事务并在前后刷变更管道，包不进来。
   * 见本文件顶部关于 §5 偏离的说明。
   */
  async interceptSwitchBranch(
    host: WorkingTreeWriteHost,
    next: RawWritePrimitives['switchBranch'],
    options: SwitchBranchOptions
  ): Promise<void> {
    const { entrance } = this.#requireDeclaration(undefined, 'switchBranch');
    const sources = sourcesOfActions(options.actions);
    await next(options);
    await host.runInTransaction(
      markCaptureOwned((executor: TransactionExecutor) => this.#capture(executor, sources, entrance)),
      false
    );
  }

  /**
   * 挂载点 4：`upsertMany` / `deleteByIds` 的门禁
   *
   * @remarks
   * 同步转发，中间没有 `await`：门禁必须在 Observable 存在之前抛（adapter-contract.md §1.1）。
   *
   * `entityName` 按 `namespace:entity` 拆一次再判：这一层的契约里没有独立的命名空间参数，
   * 而限定名是既有写法（`resolveQueryCacheTarget` 就这么解析）。送进门禁的仍是**原样**的
   * `entityName`，拒绝信息才指得回调用方写下的那个名字。
   */
  interceptBulkWrite(
    _host: WorkingTreeWriteHost,
    next: () => Observable<void>,
    entityName: string,
    operation: InterceptedBulkWrite
  ): Observable<void> {
    const target = splitQualifiedEntityName(entityName);
    return gateBulkWrite(
      {
        entityName,
        operation,
        targetClass: this.targetClassOf(target.name, target.namespace),
        capabilityEnabled: true
      },
      next
    );
  }

  /**
   * 实体名 → 写入口语义矩阵里的目标类别
   *
   * @param entityName - 实体名（不含命名空间）
   * @param namespace - 已知时按身份精确判；省略时按裸名判
   * @returns `system` / `untracked` / `versioned` 三者之一
   *
   * @remarks
   * **先问域，域不认得才问系统表清单。** 域里只有业务实体（{@link createWorkingTreeCaptureRuntime}
   * 建域时已把系统表摘出去），所以「域认得这个名字」本身就是「它不是系统表」的证明。反过来
   * 先判系统表就是评审 #5 那个洞：接入方把实体取名 `Commit`（epic-006 恰好有一张 `rx:Commit`）
   * 之后，那张业务表的写会被整批判成 `system` 而静默绕过捕获——改动不进提交，且没有报错形态。
   *
   * 系统表清单的两种投影按手上有没有命名空间选：有就比身份（`rx:AiaoRxBranch`），没有才比裸名。
   * 两者是同一份登记簿算出来的（{@link getSystemEntityNames} / {@link getSystemEntityIdentities}），
   * 不是两份清单。不再按 `namespace === 'rx'` 一刀切：命名空间是接入方可以自己取的，
   * 恰好叫 `rx` 的业务实体没有理由整批退出版本控制。
   *
   * 与 {@link domain} 同理**不在核心契约上**：核心的 `notifyExternalUpdate()` 从前要自己问一次
   * 归类再把结果送进门禁，现在只交出实体身份、整段判定走 {@link gateExternalNotify}。
   * 于是「归哪一类」这件事在核心侧一次都不出现。
   */
  targetClassOf(entityName: string, namespace?: string): WriteTargetClass {
    if (this.#isSystemTarget(entityName, namespace)) return 'system';
    return this.#domain.classifyEntity(entityName, namespace) === 'untracked' ? 'untracked' : 'versioned';
  }

  /**
   * @inheritDoc
   *
   * @remarks
   * `capabilityEnabled` 恒为 `true`：运行时只在能力位为真时被装上，而核心的 `gateRawWrite`
   * 在能力位为假时压根不会转交到这里。再判一次就是第二份真相。
   */
  gateRawWrite<T>(sql: string, execute: () => Promise<T> | T): Promise<T> {
    return applyRawWriteJudgment(sql, { capabilityEnabled: true, domain: this.domain }, execute);
  }

  /**
   * @inheritDoc
   *
   * @remarks
   * 归类与判定都不在这里另写一份：类别问 {@link targetClassOf}，放拒问
   * {@link gateExternalNotify}——也就是写入口语义矩阵行 11 那一份。能力位恒为 `true`，
   * 理由同 {@link gateRawWrite}。
   */
  gateExternalNotify<T>(entityName: string, namespace: string | undefined, notify: () => T): T {
    return gateExternalNotify(
      { entityName, targetClass: this.targetClassOf(entityName, namespace), capabilityEnabled: true },
      notify
    );
  }

  /**
   * @inheritDoc
   *
   * @remarks
   * 判据整段在 `write-preconditions.ts`。核对预期分支时读到的令牌登记给本事务，{@link #capture} 复用它，不再二次现读。
   */
  async assertWritePreconditions(
    executor: TransactionExecutor,
    check: WorkingTreeWritePreconditionCheck
  ): Promise<void> {
    const token = await assertWorkingTreeWritePreconditions(executor, check);
    if (token) CHECKED_BRANCH_TOKENS.set(executor, token);
  }

  /**
   * 取出本次写的声明，没有声明就拒绝
   *
   * @param executor - 事务内调用时的作用域键；适配器级调用传 `undefined`
   * @param method - 出现在拒绝信息里的原语名
   * @returns 登记表解析过的声明
   * @throws {@link WorkingTreeWriteRejectedError} 两个作用域上都没有声明时
   *
   * @remarks
   * 先问 executor 再问适配器：事务内的调用（登记表 #2/#5/#6/#7/#8/#9/#11/#12/#13/#14/#15/#16/#17，全是 `mergeChanges`）
   * 把声明放在 executor 上，适配器级调用（#1/#3/#4/#10，全是 `switchBranch`）放在适配器上。
   * 反过来先问适配器的话，一次适配器级声明会被紧随其后的事务内写取走。
   * 接管路径的物化正是两者叠在一起的那一处：#10 由挂载点 3 在调 `prepare` **之前**同步取走，
   * 屏障里的每一批 #11 再由挂载点 2 各自当场取走，两张声明互不相碰。
   */
  #requireDeclaration(executor: TransactionExecutor | undefined, method: string): ResolvedTrustedWrite {
    const declared = this.#takeDeclaration(executor);
    if (declared) return declared;
    throw new WorkingTreeWriteRejectedError({
      entrance: 'raw_write',
      message:
        `${method}() 没有声明受信写意图：工作树无法判断这次批量重写该不该产生单元。` +
        '在调用点先调 declareTrustedWrite()，并把它加进 TRUSTED_CALLSITE_REGISTRY（epic-006「受信调用点登记表」）。'
    });
  }

  /** 写之前读一遍要捕获的行；没有要捕获的（投影重写也在其中）什么都不读。 */
  async #watchRows(
    executor: TransactionExecutor,
    sources: readonly ChangeCaptureSource[],
    declared: ResolvedTrustedWrite
  ): Promise<MergedRows> {
    const { entrance } = declared;
    const isCaptured = (source: ChangeCaptureSource): boolean => this.#classify(source, entrance).kind === 'capture';
    const captured = sources.filter(isCaptured);
    if (captured.length === 0) return { sources, rewritten: async () => [] };
    const { entities } = this.#host.entityManager.rx.config;
    const merged = await watchMergedRows(executor, entities, captured, await this.#branchRows(executor, declared));
    return { ...merged, sources: [...sources.filter(source => !isCaptured(source)), ...merged.sources] };
  }

  /**
   * 这条分支自己的记录；只有拉取用得到，启用提交能力之后从没切过分支的库也用不到，本地的行就是对的。
   * 令牌登记给本事务，{@link #capture} 不再读第二次。
   */
  async #branchRows(executor: TransactionExecutor, declared: ResolvedTrustedWrite): Promise<BranchRows | undefined> {
    if (declared.entrance !== 'remote_entity_apply') return undefined;
    const token = CHECKED_BRANCH_TOKENS.get(executor) ?? (await readActiveBranchToken(executor));
    CHECKED_BRANCH_TOKENS.set(executor, token);
    if (token.activationRevision === 0) return undefined;
    return new BranchRows(executor, token.branchId, this.#committedUnits, declared.file === BUCKETED_PULL_FILE);
  }

  /** 按「事务作用域优先」取用一次声明；取用即清除。 */
  #takeDeclaration(executor: TransactionExecutor | undefined): ResolvedTrustedWrite | undefined {
    const fromExecutor = executor ? takeDeclaredWrite(executor) : undefined;
    if (fromExecutor) return fromExecutor;
    return this.#target ? takeDeclaredWrite(this.#target) : undefined;
  }

  /**
   * 判定一批写，把其中要捕获的那些落成一个单元
   *
   * @param executor - 业务写所在的事务
   * @param sources - 待判定的捕获源
   * @param entrance - 本次写的入口
   * @returns 落成单元的条数
   * @throws {@link WorkingTreeWriteRejectedError} 任何一条被判成 `reject` 时
   *
   * @remarks
   * 拒绝**先于**捕获整批检查完：一半落单元一半抛错的话，工作树里会留下一个没有对应业务写的
   * 半截单元。
   *
   * 整批共享一个 `origin`，因为 origin 只由入口决定（见矩阵的 `CAPTURING_ENTRANCES`），
   * 而一次写原语只有一个入口。取第一条的 origin 不是近似，是同一个值。
   */
  async #capture(
    executor: TransactionExecutor,
    sources: readonly ChangeCaptureSource[],
    entrance: WriteEntrance
  ): Promise<number> {
    const decided = sources.map(source => ({ source, decision: this.#classify(source, entrance) }));
    const rejected = decided.find(item => item.decision.kind === 'reject');
    if (rejected) {
      throw new WorkingTreeWriteRejectedError({
        entrance,
        entityName: rejected.source.entity,
        message: `${entrance} 入口不允许写版本化业务实体 ${rejected.source.entity}：它绕开工作树捕获。`
      });
    }
    const capturing = decided.filter(item => item.decision.kind === 'capture');
    const first = capturing[0];
    if (!first || first.decision.kind !== 'capture') return 0;
    const token = CHECKED_BRANCH_TOKENS.get(executor) ?? (await readActiveBranchToken(executor));
    // 本事务的变更都该记在本实例的当前分支上（US-314 B1.4）。记在别的分支名下，说明有写落到了不属于本实例
    // 那套表的表里（比如可写检出位的表集漏登记了版本化实体）：捕获进本分支的工作树就是一笔错账，只能拒绝。
    const foreign = capturing.find(
      item => item.source.branchId !== undefined && item.source.branchId !== token.branchId
    );
    if (foreign) {
      throw new AiaoRxError(
        `变更 ${foreign.source.id} 记在分支 ${foreign.source.branchId} 名下，不是本实例的当前分支 ${token.branchId}：` +
          '这次写落到了不属于本实例那套表的表里，不能捕获进当前分支的工作树。'
      );
    }
    return captureChanges(executor, this.#host, {
      token,
      unitId: this.#newUnitId(),
      origin: first.decision.origin,
      changes: capturing.map(item => item.source),
      shouldCapture: () => true
    });
  }

  /**
   * 这次写替别的分支记下的变更，各自折进那条分支的工作树
   *
   * @param executor - 业务写所在的事务
   * @param watermark - 这次写之前变更日志的最大 id
   * @param entrance - 本次写的入口
   *
   * @remarks
   * 从日志里读回来，不拿入参：与 crud 捕获是同一个形状，单元也带得上变更的 id。
   */
  async #captureElsewhere(executor: TransactionExecutor, watermark: number, entrance: WriteEntrance): Promise<void> {
    const token = CHECKED_BRANCH_TOKENS.get(executor) ?? (await readActiveBranchToken(executor));
    const rows = await readChangesAfter(executor, watermark);
    const others = Map.groupBy(rows, ({ branchId }) => branchId);
    others.delete(token.branchId);
    for (const [branchId, changes] of others) {
      const captured = changes.map(sourceOfChangeRow).flatMap(source => {
        const decision = this.#classify(source, entrance);
        return decision.kind === 'capture' ? [{ source, origin: decision.origin }] : [];
      });
      if (captured.length === 0) continue;
      await captureChanges(executor, this.#host, {
        token,
        branchId,
        unitId: this.#newUnitId(),
        origin: captured[0].origin,
        changes: captured.map(({ source }) => source),
        shouldCapture: () => true
      });
    }
  }

  /** 系统表判定；先问域的理由见 {@link targetClassOf}。 */
  #isSystemTarget(entityName: string, namespace: string | undefined): boolean {
    if (this.#domain.hasEntity(entityName, namespace)) return false;
    if (namespace === undefined) return this.#systemEntityNames.has(entityName);
    return this.#systemEntityIdentities.has(`${namespace}:${entityName}`);
  }

  /** 单条捕获源的入口判定；三个平面的取值都从域里问，不在这里另存一份。 */
  #classify(source: ChangeCaptureSource, entrance: WriteEntrance): WriteEntranceDecision {
    const columns = source.patch ? Object.keys(source.patch) : [];
    return classifyWriteEntrance({
      entrance,
      targetClass: this.targetClassOf(source.entity, source.namespace),
      operation: OPERATION_OF_TYPE[source.type],
      columns: source.patch ? { kind: 'columns', names: columns } : { kind: 'whole_row' },
      untrackedFields: columns.filter(name => this.#domain.isUntrackedField(source.entity, name, source.namespace)),
      capabilityEnabled: true
    });
  }
}

/**
 * 按一个库的实体登记造出捕获运行时
 *
 * @param entityManager - 捕获时用来实例化工作树单元
 * @param entities - 这个库注册的全部业务实体（`rx.config.entities`）
 * @param databaseSync - 实例解析器 `rx.entitySync`（含实例覆盖）；传库级 `rx.config.sync` 时只按「实体优先、否则继承库级」解析
 * @returns 可直接交给 `adapter.setWorkingTreeCaptureHook()` 的运行时
 * @throws AiaoRxError 某个实体解析不出生效的同步配置时
 *
 * @remarks
 * 建域整段在 `database-versioned-domain.ts`（同步策略怎么解析、系统表为什么先摘出去，理由都写在那边）：导入远端提交
 * （US-319）判「这张表受不受版本控制」也走它，两边问的必须是同一份清单。物理表名每次向适配器现取——建立检出位、
 * 重新连接都可能增加影子表，所以域放在 getter 里，不在构造时定格。
 */
export const createWorkingTreeCaptureRuntime = (
  adapter: PhysicalTableNameSource,
  entityManager: EntityManager,
  entities: readonly EntityType[],
  databaseSync: SyncOptions | EntitySyncResolver
): WorkingTreeCaptureRuntime =>
  new WorkingTreeCaptureRuntime({
    entityManager,
    get domain() {
      return buildDatabaseVersionedDomain(adapter, entities, databaseSync);
    },
    systemEntityNames: getSystemEntityNames(),
    systemEntityIdentities: getSystemEntityIdentities()
  });
