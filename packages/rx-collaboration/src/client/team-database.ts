import {
  cloneEntityClasses,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  ENTITY_OPERATIONS,
  getEntityAccessScope,
  getEntityMetadata,
  getEntityPermissionRule,
  getSystemEntityIdentities,
  isNetworkError,
  PropertyType,
  SyncType,
  uniqueConstraintsOf,
  type AiaoRx,
  type AiaoRxIdentity,
  type AiaoRxMutationsMap,
  type AiaoRxOptions,
  type EntityPermissionOptions,
  type EntityType
} from '@aiao/rx';
import { AiaoRxAdapterSupabase, SupabaseDataError } from '@aiao/rx-adapter-supabase';
import type { VersionManager } from '@aiao/rx-plugin-history';
import {
  aiaoRxPluginWorkingTree,
  type CommitBranchImportOptions,
  type CommitExchangeRecord,
  type CommitExportOptions,
  type CommitExportPage,
  type CommitImportOptions,
  type CommitImportResult,
  type CommitLogEntry,
  type CommitLogOptions,
  type CommitOptions,
  type CommitResult,
  type WorkingTreeBranchFromCommitOptions,
  type WorkingTreeBranchFromCommitRejection,
  type WorkingTreeBranchSummaryEntry,
  type WorkingTreeDiffEntry,
  type WorkingTreeDiffOptions,
  type WorkingTreeDiscardOptions,
  type WorkingTreeDiscardResult,
  type WorkingTreeRestoreOptions,
  type WorkingTreeRestoreResult,
  type WorkingTreeRestoreTarget,
  type WorkingTreeStatus
} from '@aiao/rx-plugin-working-tree';
import { EMPTY, firstValueFrom, type Observable } from 'rxjs';
import { CollaborationError, demand, teamAccessScope, type Permission, type Records, type Value } from '../model.js';
import { readUnavailableMessage } from '../read-source.js';
import { addedColumnsMigration } from './added-columns.js';
import { guardCopy, type NewerApp } from './copy-guard.js';
import { staleAppMessage } from './schema-gate.js';
import type { AuthSession } from './session.js';
import { shortHash } from './short-hash.js';
import { hasTestPoint, offerSaveBoundary, reachTestPoint, type CommitGraphTestDetail } from './test-points.js';

/** 团队库的作用域：用户 × 团队 × 应用。不同作用域绝不共用一个库（ADMIN-US-204 的本机隔离）。 */
export interface TeamScope {
  /** 当前登录用户的 ID（Supabase 用户 ID）；团队任务提交的作者与记录的创建者都是他。 */
  readonly userId: string;
  /** 团队 ID。 */
  readonly teamId: string;
  /** 应用 ID。 */
  readonly appId: string;
}

/**
 * 应用提供的团队库工厂（ADMIN-US-221）：按作用域返回一个**尚未初始化**（没有调用过 `init()` / `connect()`）的 AiaoRx。
 *
 * @param scope - 用户 × 团队 × 应用
 * @param identity - 本机库的身份（ADMIN-US-222）：后端标识取自全局会话，主体就是 `scope.userId`
 * @param options - 只读开关与迁移脚本（ADMIN-US-246），工厂原样交给 {@link teamDatabaseOptions}
 *
 * @remarks
 * 约定（三端应用的实现逐条相同）：配置一律用 {@link teamDatabaseOptions} 生成——
 * `new AiaoRx(teamDatabaseOptions(前缀, scope, identity, 业务实体, 本地适配器名))`，再装 history 插件、登记本地适配器。
 * 它生成的配置逐条满足：
 * - 库名用 {@link teamDatabaseName}，前缀由应用给出（例如它的本机库名），作用域的三项经散列进库名；
 * - `identity` 原样交给 `AiaoRxOptions.identity`：库记下它属于谁，换了身份就打不开（平台 US-035）；
 * - `context.userId` 是 `scope.userId`：团队任务里新建、修改记录的审计字段与提交的作者都是这个真实用户；
 * - 库级作用域是这个团队应用（`access.scope` 为 `teamAccessScope(scope)`，平台 US-039，ADMIN-US-224）；
 * - 实体是应用业务实体经 `cloneEntityClasses()` 克隆出的新类：同一个实体类不能注册到两个 AiaoRx 实例，匿名工作台已注册了原类，
 *   每次调用都要克隆一份新的（切换团队时旧库关闭、新库打开）。克隆体取库级作用域、增删改要 `edit`，原类照旧没有规则；
 * - 库级同步为 `SyncType.None`，本地适配器与匿名工作台相同（三端都是 sqlite-wasm 的 `vfs: 'idb'`），
 *   远端是授权来源 {@link TEAM_GRANTS_ADAPTER}；每个实体经 `syncOverrides` 显式只存本地（继承「None + 两端」会被判成全量同步，
 *   而导入远端提交拒绝写走通用同步的实体）：团队库的数据只经协作命令交换，远端只用来核对身份、读授权快照（平台 US-238）。
 *
 * 工厂自己要装上 `@aiao/rx-plugin-history`（切分支与从提交建分支依赖它的 `versionManager`）并登记本地适配器；全文搜索插件
 * `@aiao/rx-plugin-search` 也由工厂装（ADMIN-US-247，参数与本机库相同），`options.search` 为 false 时不装（搜索的安装失败后重开用）。
 * working-tree 插件与授权来源的适配器由协作包在连接前装上（{@link openTeamDatabase}），工厂不要装，也不要调用 `init()`：
 * 带系统贡献的插件必须在 `init()` 之前登记，而 `enable()` 是库级、不可逆的开关，因此团队库与匿名工作台分库。
 */
export type TeamDatabaseFactory = (
  scope: TeamScope,
  identity: AiaoRxIdentity,
  options?: TeamDatabaseOpenOptions
) => AiaoRx;

/**
 * 团队库的授权来源适配器名（ADMIN-US-224）：{@link teamDatabaseOptions} 把它配成实例的远端，
 * {@link openTeamDatabase} 以全局会话的 Supabase 客户端登记 `AiaoRxAdapterSupabase`。
 */
export const TEAM_GRANTS_ADAPTER = 'supabase';

/** 团队实体的写权限：增删改都要 `edit`（ADMIN-US-224），与服务端 `authorize()` 裁决上传的口径相同。 */
const teamWriteRules = {
  create: { requires: 'edit' },
  update: { requires: 'edit' },
  delete: { requires: 'edit' }
} as const satisfies EntityPermissionOptions;

/**
 * 工作台副本的打开选项（ADMIN-US-246）：原样交给 `AiaoRxOptions`。
 */
export interface TeamDatabaseOpenOptions {
  /** 先从本机打开副本与授权快照，联网授权由后续的 `refreshGrants()` 更新。 */
  readonly localFirst?: boolean;
  /**
   * 以只读实例打开（`AiaoRxOptions.readOnly`）：应用的数据模式比工作台新时用它，三端 EntityList 按 `rx.readOnly` 关掉新增、编辑与
   * 删除；导入、切分支与挂可写检出位照常（`read-only-copy.spec.ts` 核对）。工作台升级之后以可写方式重开。
   */
  readonly readOnly?: boolean;
  /**
   * 接入方自己的迁移（`AiaoRxOptions.migrations`）。给已有实体加可空字段不用写：旧副本缺的列由 {@link addedColumnsMigration} 补上
   * （ADMIN-US-292），{@link teamDatabaseOptions} 总会带上它。
   */
  readonly migrations?: AiaoRxOptions['migrations'];
  /**
   * 为 false 时工厂不装全文搜索插件（ADMIN-US-247 AC#6）：带搜索打开时搜索的安装失败，{@link openTeamDatabase} 以它不带搜索重开。
   * 不给时工厂照常装搜索。只给工厂读，{@link teamDatabaseOptions} 不读它。
   */
  readonly search?: false;
}

/**
 * 工作台副本里的全文搜索（ADMIN-US-247）：可用，或暂不可用。暂不可用时 `reason` 是搜索安装失败的原始原因（不带搜索重开之后），
 * 工厂没装搜索插件时为 null。
 */
export type TeamSearchStatus =
  { readonly state: 'ready' } | { readonly state: 'unavailable'; readonly reason: string | null };

/** 可订阅的布尔信号。 */
export class TeamSearchIndexing {
  #value = false;
  readonly #listeners = new Set<() => void>();

  /** 带搜索插件的工作台副本正在连接（搜索的安装与存量回填在连接之内完成）。 */
  get value(): boolean {
    return this.#value;
  }

  /**
   * 写入；与当前相同时不通知。
   *
   * @param next - 新值
   */
  set(next: boolean): void {
    if (next === this.#value) return;
    this.#value = next;
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * 订阅变化。
   *
   * @param listener - 变化时调用
   * @returns 取消订阅
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
}

/**
 * 正在为搜索建立索引（ADMIN-US-247 AC#6）：带搜索插件的工作台副本连接期间为 true。升级之后第一次打开时存量回填在这段里完成，
 * 搜索页与概览据此写明正在为搜索建立索引，不出现空白页。
 */
export const teamSearchIndexing = new TeamSearchIndexing();

/**
 * 团队库的 AiaoRx 配置（ADMIN-US-224）：三端应用的工厂与协作包的测试共用这一份，约定逐条见 {@link TeamDatabaseFactory}。
 *
 * @param prefix - 库名前缀，通常是应用的本机库名（见 {@link teamDatabaseName}）
 * @param scope - 用户 × 团队 × 应用
 * @param identity - 交给工厂的本机库身份，原样绑定
 * @param entities - 应用的业务实体（原类）；每次调用都克隆一份新的
 * @param localAdapter - 本地适配器名，与匿名工作台相同；要是 SQLite 系的，旧副本补列按 SQLite 的语句写（ADMIN-US-292）
 * @param options - 只读开关与接入方迁移（ADMIN-US-246），见 {@link TeamDatabaseOpenOptions}；不给时可写，只有补列那一条迁移
 * @returns 尚未构造实例的配置：`new AiaoRx(...)` 之后装 history 插件、登记本地适配器
 *
 * @example
 * ```typescript
 * const createTeamDatabase: TeamDatabaseFactory = (scope, identity) =>
 *   new AiaoRx(teamDatabaseOptions('admin-workbench', scope, identity, ENTITIES, 'sqlite-wasm'))
 *     .use(aiaoRxPluginHistory)
 *     .adapter('sqlite-wasm', db => new AiaoRxAdapterSqliteWasm(db, { vfs: 'idb' }));
 * ```
 */
export function teamDatabaseOptions(
  prefix: string,
  scope: TeamScope,
  identity: AiaoRxIdentity,
  entities: readonly EntityType[],
  localAdapter: string,
  options: TeamDatabaseOpenOptions = {}
): AiaoRxOptions {
  const local = { adapter: localAdapter };
  const clones = cloneEntityClasses([...entities], { access: { scope: 'database' }, permissions: teamWriteRules });
  return {
    dbName: teamDatabaseName(prefix, scope),
    identity,
    context: { userId: scope.userId },
    access: { scope: teamAccessScope(scope) },
    entities: clones,
    sync: { type: SyncType.None, local, remote: { adapter: TEAM_GRANTS_ADAPTER } },
    syncOverrides: clones.map(entity => ({ entity, sync: { type: SyncType.None, local } })),
    ...(options.readOnly === undefined ? {} : { readOnly: options.readOnly }),
    migrations: [...(options.migrations ?? []), addedColumnsMigration(clones)]
  };
}

/**
 * 团队库连授权来源用的会话（ADMIN-US-224）：全局登录会话（{@link AuthSession}）的 Supabase 客户端与在线状态。
 *
 * @remarks
 * 团队库以同一个客户端连 `AiaoRxAdapterSupabase`，请求带的是当前登录用户的令牌。只在身份经过联网确认时问授权来源：
 * 离线冷启动沿用的会话令牌可能已经过期，supabase-js 那时交出的是公开 key，核对出来的身份是匿名，对不上库绑定的身份。
 */
export type TeamGrantsSession = Pick<AuthSession, 'auth' | 'online'>;

/**
 * 团队库名的长度上限（UTF-8 字节数）。sqlite-wasm 的 IndexedDB 文件系统（wa-sqlite 的 `FacadeVFS`）的 `mxPathname` 是 64：
 * 打开的文件是 `<库名>@0_1.sqlite.db`（AiaoRx 给库名加 `@0_1`，适配器加 `.sqlite`，IndexedDB 存储再加 `.db`），
 * 回滚日志再加 `-journal`；日志路径超过上限时 `sqlite3_open_v2` 直接失败（浏览器实测：日志路径 62 字节可以、65 字节不行），
 * 所以库名至多 41 个字节，日志路径不超过 63 字节。限制按路径的字节数算，非 ASCII 前缀一个字符占多个字节。
 */
const teamDatabaseNameLimit = 41;
const utf8 = new TextEncoder();

/**
 * 工作台副本的存储代次：服务端的版本历史换了一套、本机副本与云端不再相通时加一。代次参与库名的散列（{@link teamDatabaseName}），
 * 换代之后同一作用域得到新库名；旧库不打开、不迁移、不删除（Admin D-11 第 4 条的做法）。第 2 代是 ADMIN-US-290 阶段 C：存储切到平台的
 * `rx_team`、预演栈从零重建（D-42 第 4 项）。应用另开的本机库（例如服务端优先的业务库，D-37）不随它换代。
 */
export const teamStorageGeneration = 2;

/**
 * 团队库的库名：`<前缀>-<作用域的 80 位散列>`（20 位十六进制）。用户、团队、应用三项按 JSON 数组参与散列（工作台副本另带存储代次
 * {@link teamStorageGeneration}），切分方式不同的组合不会混为一谈；同一作用域永远得到同一个库名，刷新、离线冷启动都打开同一个库。
 *
 * @remarks
 * 不把三项原样拼进库名：两个 UUID 加应用 ID 远超 sqlite-wasm 的路径上限（见 {@link teamDatabaseNameLimit}），
 * 而且文件系统用 `new URL(库名, 'file://')` 解析路径，带冒号的库名会被当成 URL 协议。散列不用于防伪：
 * 一台设备上只有寥寥几个作用域，80 位的意外碰撞概率可以忽略，不同作用域因此不会共库（ADMIN-US-204）。
 * 前缀太长、放不下散列（三端的前缀至多 20 个字节，按 UTF-8 计）或含冒号时抛出 `configuration`。
 * @param prefix 应用给出的前缀，通常是它的本机库名；不能含冒号。
 * @param scope 用户 × 团队 × 应用。
 * @param kind 同一作用域下应用另开的本机库（例如订单库 `orders`，ADMIN-US-284）：参与散列、不加长库名，前缀的上限与工作台副本相同；不给时是工作台副本
 */
export function teamDatabaseName(prefix: string, scope: TeamScope, kind?: string): string {
  // 工作台副本带存储代次（第 1 代只散列用户、团队与应用，已弃用），应用另开的库带它的种类、不换代
  const parts = [scope.userId, scope.teamId, scope.appId, kind ?? `generation:${teamStorageGeneration}`];
  const name = `${prefix}-${shortHash(JSON.stringify(parts))}`;
  demand(
    utf8.encode(name).length <= teamDatabaseNameLimit && !prefix.includes(':'),
    'configuration',
    '工作台副本配置不正确'
  );
  return name;
}

/** 协作读的工作树摘要：当前分支、未提交条目数、恢复会话与三个捕获位。 */
export type TreeStatus = Pick<
  WorkingTreeStatus,
  'branchId' | 'entryCount' | 'restoring' | 'conflicted' | 'activationRevision' | 'headRevision' | 'workingTreeRevision'
>;
/** 协作读的提交历史条目（子先于父）。 */
export type TreeLogEntry = Pick<
  CommitLogEntry,
  'commitId' | 'parentIds' | 'kind' | 'message' | 'authorId' | 'createdAt'
>;

/**
 * 协作用到的 working-tree 成员：平台 `db.workingTree`（`WorkingTreeManager`）的子集，入参与结果的类型取自平台，
 * 结果只声明协作读的字段，真实的门面因此可以直接赋给它，单测的桩也不必伪造用不到的字段。
 */
export interface TeamWorkingTree {
  /** 当前分支的工作树摘要。 */
  status(): Promise<TreeStatus>;
  /**
   * 当前分支工作树的全部条目。「我的修改」页的推送框可以同时拿到整棵工作树按上限提交的批数。
   */
  diff(options?: Pick<WorkingTreeDiffOptions, 'commitLimit'>): Promise<{
    /** 读的是哪条平台分支：读的那一刻库所在的分支 */
    readonly branchId: string;
    readonly entries: readonly Pick<
      WorkingTreeDiffEntry,
      'namespace' | 'entity' | 'entityId' | 'operation' | 'patch' | 'inversePatch' | 'unitId'
    >[];
    readonly commitBatchCount?: number;
  }>;
  /** 把工作树的全部条目提交成一个普通提交。 */
  commit(message: string, options: CommitOptions): Promise<CommitResult>;
  /** 工作树整体退回 HEAD，业务表逐行一起退回（US-320）。 */
  discard(options: WorkingTreeDiscardOptions): Promise<WorkingTreeDiscardResult>;
  /** 把业务表恢复成一个历史提交的数据，差异作为未提交改动（US-320）。 */
  restore(target: WorkingTreeRestoreTarget, options: WorkingTreeRestoreOptions): Promise<WorkingTreeRestoreResult>;
  /** 把服务端下发的一段提交原样导入当前分支并快进（US-319）。 */
  importCommits(commits: readonly CommitExchangeRecord[], options: CommitImportOptions): Promise<CommitImportResult>;
  /**
   * 把服务端下发的一段提交导入一条非激活分支并快进，激活分支与业务表都不动（US-332）：拉取落地往主干镜像导入时不切过去。
   * 目标分支被检出时拒绝（`branch_checked_out`），它的工作树不干净时拒绝（`dirty_working_tree`）。
   */
  importCommitsToBranch(
    branchId: string,
    commits: readonly CommitExchangeRecord[],
    options: CommitBranchImportOptions
  ): Promise<CommitImportResult>;
  /** 当前分支某个提交之后的提交（父先于子），交换记录形态；`branchId` 是读的那一刻的当前分支。 */
  exportCommits(options: CommitExportOptions): Promise<Pick<CommitExportPage, 'branchId' | 'headCommitId' | 'commits'>>;
  /** 从当前分支（给了 `sourceBranchId` 时是那条分支，US-332）历史里的一个提交建分支（不切换）。 */
  createBranchFromCommit(
    branchId: string,
    commitId: string,
    options?: WorkingTreeBranchFromCommitOptions
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: WorkingTreeBranchFromCommitRejection }>;
  /**
   * 全部本地分支各自的头、头的修订号与未提交条目数，一次读出、不切换（US-330）：读非激活的主干镜像与别的分支时用它，不切过去读
   * `status()`。领先落后不读（协作的落后数按云端与本机落地的主干版本算，见 `TaskEntry.behind`）。
   */
  branchSummary(baseBranchId: string): Promise<{
    readonly branches: readonly Pick<
      WorkingTreeBranchSummaryEntry,
      'branchId' | 'headCommitId' | 'headRevision' | 'entryCount'
    >[];
  }>;
  /** 当前分支的头与从头沿父链可达的提交历史（子先于父）。 */
  listCommits(
    options?: CommitLogOptions
  ): Promise<{ readonly headCommitId: string | null; readonly entries: readonly TreeLogEntry[] }>;
}

/**
 * 按变更写入的一项（{@link TeamDatabase.writeChanges}）：新增带这条记录的全部记录字段，修改只带要改的字段，删除不带字段。
 * 取值是记录形态：日期是 ISO 时刻文本，其余是 JSON 原生的标量。
 */
export type RecordChange =
  | {
      readonly operation: 'insert' | 'update';
      readonly entity: string;
      readonly id: string;
      readonly fields: Readonly<Record<string, Value>>;
    }
  | { readonly operation: 'delete'; readonly entity: string; readonly id: string };

/**
 * 写入时预期的分支（ADMIN-US-250，契约 C13，根 US-333）：分支与它的激活次数。带上时写入在落库的同一个事务里核对，库已不在这条分支、或
 * 经甲 → 乙 → 甲切换过（激活次数变了）时整笔拒绝、什么都不写（平台抛 `StaleActiveBranchError`）。
 */
export interface WriteExpectation {
  readonly branchId: string;
  readonly activationRevision: number;
}

/** 一次本地写入的摘要（{@link TeamDatabase.onWrite}）。 */
export interface LocalWrite {
  /** 本页写的；另一个标签页的写入经跨标签页网关转发过来时为 false */
  readonly own: boolean;
  /** 实体名 */
  readonly entity: string;
  /** 记录标识 */
  readonly id: string;
}

/** 本机库里的一条唯一约束（{@link TeamDatabase.uniqueRules}）。 */
export interface UniqueRule {
  /** 合起来不能重复的记录字段；关联写外键字段。 */
  readonly fields: readonly string[];
  /** 比较之前转成小写、没有取值的按空文本（索引的 `normalized`）；为 false 时有一个字段没有取值就不算重复。 */
  readonly normalized: boolean;
}

/**
 * 协作对团队库的全部依赖：working-tree 的提交与工作树、history 的分支、按标识读与按变更写入、本地写入的通知与授权快照。
 * 生产里由 {@link openTeamDatabase} 包装真实的 AiaoRx，单测里换成内存桩（`team.testing.ts`）。
 */
export interface TeamDatabase {
  /** 作用域。 */
  readonly scope: TeamScope;
  /** 交给应用渲染编辑界面的 AiaoRx 实例（已连接、已启用 working-tree）。 */
  readonly rx: AiaoRx;
  /** working-tree 的提交与工作树。 */
  readonly tree: TeamWorkingTree;
  /** 全文搜索可不可用（ADMIN-US-247）：搜索的安装失败后不带搜索重开时为暂不可用。 */
  readonly search: TeamSearchStatus;
  /** 当前分支 ID。 */
  currentBranch(): Promise<string>;
  /** 切到另一条分支；不要求当前分支干净（工作树属于分支，切回来时原样还在）。 */
  switchBranch(branchId: string): Promise<void>;
  /**
   * 删除一条不再使用的分支（连同它名下的提交行与工作树）：打开任务或跟随远端时新建的分支没用上（下发失败、被取消）时调用，
   * 不在团队库里留下孤儿分支。当前分支、`main` 与还有子分支的分支不能删，平台拒绝时原样抛出。
   */
  removeBranch(branchId: string): Promise<void>;
  /** 团队库里现有的全部平台分支的标识（ADMIN-US-249：本机记录指向的分支还在不在）。 */
  branchIds(): Promise<string[]>;
  /** 清撤销栈（全部分支）：推送成功之后调用（ADMIN-US-229、D-16），已推送的修改不能再从本页撤销。 */
  resetSessionState(): void;
  /**
   * 当前分支上一批记录此刻的取值（ADMIN-US-273）：按实体与记录标识读，只取给定的记录字段；日期写成 ISO 时刻文本，没有取值的
   * 字段记为 null，其余取值是实体读出的形态。不在当前分支上的记录不出现。
   */
  readRecords(entity: string, ids: readonly string[], fields: readonly string[]): Promise<Records>;
  /**
   * 本机库给这个实体建了哪些唯一约束（ADMIN-US-229 AC#7）：声明唯一的字段、一对一关联，以及几个字段合起来唯一的索引——最后一种不在
   * 数据模式清单里。带条件的索引照样列出、不带条件；高级索引（表达式、限定后端的）说不出是哪些字段，不在其中。
   */
  uniqueRules(entity: string): readonly UniqueRule[];
  /**
   * 按变更写入当前分支（ADMIN-US-229 技术笔记「重放用的写入口」，ADMIN-US-273 首个交付）：新增、按字段修改与删除在同一个事务里
   * 写完，经 AiaoRx 写入因此进入工作树。`order` 给出实体的写入顺序（被引用的实体在前，删除按相反的顺序）。有变更的实体不在
   * `order` 里时按请求不合法拒绝（`invalid`），要改或要删的记录不在当前分支上时按记录不存在拒绝（`missing`），都是一条都不写。
   * 带 `expected` 时按 {@link WriteExpectation} 在落库事务里核对预期分支，对不上整笔拒绝（ADMIN-US-250）。
   */
  writeChanges(changes: readonly RecordChange[], order: readonly string[], expected?: WriteExpectation): Promise<void>;
  /**
   * 订阅本地写入（新建、修改、删除记录）；返回取消订阅函数。监听函数收到这次写入的第一条记录与它是不是本页写的（另一个标签页的写入经
   * 跨标签页网关转发过来时 `own` 为 false），供保存即得名、首次保存的说明与事后核对（ADMIN-US-249、ADMIN-US-240、ADMIN-US-250 AC#9）。
   * 平台的工作树状态流（US-330 `status$`）只推未提交条数与按实体的分布，不带这次写的是哪条记录、是不是本页写的，所以协作订阅写入本身。
   */
  onWrite(listener: (write?: LocalWrite) => void): () => void;
  /**
   * 调用者在这个团队应用上有没有某项权限：读团队库的授权快照（ADMIN-US-224，平台 US-029）。
   * 快照随库落盘，离线重开沿用上次在线取到的那份；从没在线取到过（授权未知）时一律没有。
   */
  permits(permission: Permission): boolean;
  /** 授权快照的状态：`unknown` 是从没取到过（所有权限为否），`known` 是已取到（ADMIN-US-227 的 `useSpaceAccess()`）。 */
  grantsStatus(): 'unknown' | 'known';
  /**
   * 重读授权快照：身份经过联网确认时问一次授权来源（打开时离线、还没连上时先连上它），快照变了三端实体列表随之重算；
   * 会话离线时什么都不做，连不上授权来源时沿用上次的快照。成员权限变化的通知到达、联网补齐时由控制器调用。
   *
   * @throws `unavailable` 授权来源这次没有答上来（{@link grantsUnanswered}）：快照不动，由控制器按团队页的同一组退避重读；明确的拒绝与
   *   其余错误原样抛出
   */
  refreshGrants(): Promise<void>;
  /** 关闭团队库：断开连接、释放实例。之后不能再用。 */
  close(): Promise<void>;
}

/**
 * 打开团队库：调用应用的工厂，在连接前装上 working-tree 插件与授权来源，连接本地适配器，空库上启用提交能力（`enableIfEmpty()`），
 * 身份经过联网确认时再连上授权来源、读一次授权快照（ADMIN-US-224）。
 *
 * 身份的主体不是作用域里的用户时不调用工厂；工厂返回的库不合约定（见 {@link TeamDatabaseFactory}：已初始化、没按交给它的身份绑定、
 * `context.userId` 不是当前用户、库级作用域不是这个团队应用、库级同步不是 `SyncType.None`、远端不是授权来源、实体没有显式只存本地、
 * 没取库级作用域或增删改不要求 `edit`、没装 history 插件）、或库里已有不在任何提交里的内容（`not_empty`）时抛出 `configuration`，
 * 并关闭已打开的连接。库里绑定的是别的身份时，连接按平台 US-035 报身份不匹配，本地数据不动。
 *
 * 授权来源是 `AiaoRxAdapterSupabase`（平台 US-238 的只接身份与授权：只调 `rx_caller_grants()`，不做日志表自检、不订阅变更频道），
 * 用全局会话的同一个客户端；首次在线打开时连不上它、或授权函数这次答不上来（服务端回错误）都不挡打开，沿用库里的快照
 * （平台 US-029），快照还没有时写入口全关，下一次刷新再连。授权函数没部署这类配置错误让打开失败。
 * @param identity 本机库的身份（ADMIN-US-222），主体必须是 `scope.userId`。
 * @param session 全局会话：交出 Supabase 客户端与在线状态（见 {@link TeamGrantsSession}）。
 * @param options 只读开关与迁移脚本（ADMIN-US-246），原样交给工厂；内核按应用与工作台的数据模式比对给出只读开关。
 * @param superseded 更新的应用可写地打开过这份副本没有（ADMIN-US-292 AC#8），每次写之前现问；内核按台账判定，不给时按没有
 * @param changes 上面那个答案可能变了的时候发一次，开着的列表随即没有可撤销的；不给时只在订阅那一刻问
 */
export async function openTeamDatabase(
  factory: TeamDatabaseFactory,
  scope: TeamScope,
  identity: AiaoRxIdentity,
  session: TeamGrantsSession,
  options: TeamDatabaseOpenOptions = {},
  superseded: () => boolean = () => false,
  changes: Observable<unknown> = EMPTY
): Promise<TeamDatabase> {
  demand(identity.subject === scope.userId, 'configuration', '工作台副本配置不正确');
  const client = session.auth;
  demand(client, 'configuration', '认证未配置');
  // 另一个标签页的连接正在写（同一个工作台库两条连接，ADMIN-US-250）：连接时迁移系统表、按当前分支重建捕获触发器都要写锁，
  // 撞上就稍后整体重来；每次由工厂新建实例，撞锁的那次已在 openOnce 里关闭
  const open = (failed: string | null) =>
    retryBusy(() => openOnce(factory, scope, identity, session, client, options, { superseded, changes }, failed));
  try {
    return await open(null);
  } catch (error) {
    if (!(error instanceof SearchInstallAttempt)) throw error;
    // 搜索的安装失败（ADMIN-US-247 AC#6）：不带搜索重开，实体页、概览与推拉照常；重开也失败时抛出原来的错误
    return open(error.message).catch(() => Promise.reject(error.cause));
  }
}

/**
 * 带搜索插件的那次打开失败了：原始错误在 `cause` 里。{@link openTeamDatabase} 据此不带搜索重开一次（两次只差搜索插件）；
 * 重开也失败时抛出原始错误。
 */
class SearchInstallAttempt extends Error {
  constructor(override readonly cause: unknown) {
    super(messageOf(cause));
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * 打开一次团队库（见 {@link openTeamDatabase}）：失败时关闭已建立的连接再抛出。
 * @param searchFailed 上一次带搜索打开时搜索的安装失败的原因：给出时这次不带搜索打开；为 null 时工厂照常装搜索
 */
async function openOnce(
  factory: TeamDatabaseFactory,
  scope: TeamScope,
  identity: AiaoRxIdentity,
  session: TeamGrantsSession,
  client: NonNullable<TeamGrantsSession['auth']>,
  options: TeamDatabaseOpenOptions,
  newer: NewerApp,
  searchFailed: string | null
): Promise<TeamDatabase> {
  const search = searchFailed === null;
  const rx = factory(scope, identity, search ? options : { ...options, search: false });
  const adapter = assertTeamContract(rx, scope, identity);
  rx.use(aiaoRxPluginWorkingTree);
  rx.adapter(TEAM_GRANTS_ADAPTER, db => new AiaoRxAdapterSupabase(db, { client }));
  const remoteConnected = session.online && !options.localFirst;
  const searching = search && rx.getPlugins('search').length > 0;
  try {
    await connectLocal(rx, adapter, searching);
    // history 插件在连接纪元内挂载 versionManager；没装时读到的是 undefined（核心不做兜底）
    const versions: VersionManager | undefined = rx.versionManager;
    demand(versions, 'configuration', '工作台副本配置不正确');
    const enabled = await rx.workingTree.enableIfEmpty();
    demand(enabled.kind !== 'not_empty', 'configuration', '工作台副本配置不正确');
    const connected = remoteConnected && (await connectGrants(rx));
    const status: TeamSearchStatus = searching ? { state: 'ready' } : { state: 'unavailable', reason: searchFailed };
    // 测试注入点：浏览器用例把表单的保存停在落库边界（ADMIN-US-250 AC#8）；生产页面不动
    offerSaveBoundary(rx.entityManager);
    const assertCurrent = () => demand(!newer.superseded(), 'schema-mismatch', staleAppMessage);
    guardCopy(rx, versions, newer, assertCurrent);
    return rxTeamDatabase(rx, scope, session, connected, status, assertCurrent);
  } catch (error) {
    await rx.destroy();
    throw error;
  }
}

/**
 * 连上本地适配器。带搜索插件时搜索的安装与存量回填在连接之内完成（`AiaoRx.connect()` 等全部插件装完）：期间
 * {@link teamSearchIndexing} 为 true；连接失败包成 {@link SearchInstallAttempt}，由 {@link openTeamDatabase} 不带搜索重开。
 * 撞上另一条连接的写锁照原样抛出，交给 {@link retryBusy} 整体重来。
 */
async function connectLocal(rx: AiaoRx, adapter: string, searching: boolean): Promise<void> {
  if (!searching) {
    await rx.connect(adapter);
    return;
  }
  teamSearchIndexing.set(true);
  try {
    // 测试注入点（浏览器用例停住以观察建立索引期间的页面，或抛错以注入索引建立失败）；生产页面即刻继续
    await reachTestPoint('search-install');
    await rx.connect(adapter);
  } catch (error) {
    throw isBusy(error) ? error : new SearchInstallAttempt(error);
  } finally {
    teamSearchIndexing.set(false);
  }
}

/**
 * 连上授权来源，连接时读一次授权快照。授权函数这次答不上来（服务端回了错误，如 503：`SupabaseDataError`）时不挡打开，
 * 快照保持原样——从没取到过就是授权未知，写入口全关，实体列表写明「还没取到授权」——下一次刷新再连（ADMIN-US-238 AC#9）。
 * 没部署授权函数（`SupabaseConfigError`）与身份不匹配照常抛出。
 * @returns 是否连上了
 */
async function connectGrants(rx: AiaoRx): Promise<boolean> {
  try {
    await rx.connect(TEAM_GRANTS_ADAPTER);
    return true;
  } catch (error) {
    if (error instanceof SupabaseDataError) return false;
    throw error;
  }
}

/**
 * 授权来源这次没有答上来：网关自己回的错误（如 502）没有 PostgREST 错误码，PostgREST 连不上数据库是 `PGRST0xx`。
 * 带别的错误码的是服务端的明确答复（会话失效 `PGRST3xx`、没有执行权 `42501` 等），不算。
 *
 * @remarks
 * 平台的 `SupabaseDataError` 不带 HTTP 状态：网关自己回的 401 / 403（公开密钥配错）、交回的形状不对也没有错误码，与 502 分不开，
 * 同样算没有答上来——重读几次仍然如此就照样抛出，不会当成读到了。
 */
function grantsUnanswered(error: unknown): error is SupabaseDataError {
  return error instanceof SupabaseDataError && /^(?:DATA_ERROR|PGRST0\d\d)$/.test(error.code ?? '');
}

/**
 * 工厂交回的库合不合约定（见 {@link TeamDatabaseFactory}），不合约定抛出 `configuration`。
 * @returns 本地适配器名。
 */
function assertTeamContract(rx: AiaoRx, scope: TeamScope, identity: AiaoRxIdentity): string {
  const { config } = rx;
  const bound = config.identity;
  const local = config.sync.local?.adapter;
  demand(
    !rx.initialized &&
      bound?.scope === identity.scope &&
      bound.subject === identity.subject &&
      config.context?.userId === scope.userId &&
      config.access?.scope === teamAccessScope(scope) &&
      config.sync.type === SyncType.None &&
      config.sync.remote?.adapter === TEAM_GRANTS_ADAPTER &&
      local !== undefined &&
      config.entities.every(entity => isTeamEntity(rx, entity)),
    'configuration',
    '工作台副本配置不正确'
  );
  return local;
}

/** 团队实体：显式只存本地、取库级作用域、增删改都要 `edit`（{@link teamDatabaseOptions} 克隆出的样子）。 */
function isTeamEntity(rx: AiaoRx, entity: EntityType): boolean {
  const metadata = getEntityMetadata(entity);
  return (
    rx.entitySync.resolveType(entity) === 'local' &&
    getEntityAccessScope(metadata)?.kind === 'database' &&
    ENTITY_OPERATIONS.every(operation => getEntityPermissionRule(metadata, operation)?.requires === 'edit')
  );
}

/** 本地写入事件：实体新建、修改与删除成功之后各发一次。 */
const writeEvents = [ENTITY_LOCAL_CREATE_EVENT, ENTITY_LOCAL_UPDATE_EVENT, ENTITY_LOCAL_REMOVE_EVENT] as const;

/**
 * 走到版本图损坏的测试注入点（`commit-graph`，ADMIN-US-236 AC#3、AC#7）：挂了注入点时才读出目标分支、带着它调用；生产页面不读库。
 *
 * @param operation - 要做的操作
 * @param branchId - 读出目标分支（切入时是目标，其余是当前分支）
 */
async function commitGraphPoint(
  operation: CommitGraphTestDetail['operation'],
  branchId: () => Promise<string>
): Promise<void> {
  if (hasTestPoint('commit-graph')) await reachTestPoint('commit-graph', { operation, branchId: await branchId() });
}

/**
 * 这批版本里有没有应用不认识的内容（ADMIN-US-292 AC#5）：实体没有注册，或修改里带着实体没有的字段。有就说明写下它的应用更新，
 * 页面要刷新才能导入。
 *
 * @remarks
 * 平台导入时只拒绝没注册的实体，没有的字段会静默丢掉：副本从此缺这些值，以后导入对它们的修改核对不上。控制器在下载之前已经按编号比对过
 * （`CollaborationController.download`），这里按内容再核对一次，编号读到之后工作台才升级的也拦得住。
 */
function assertKnownContent(rx: AiaoRx, commits: readonly CommitExchangeRecord[]): void {
  const fields = new Map(
    rx.config.entities
      .map(entity => getEntityMetadata(entity))
      .map(metadata => [
        `${metadata.namespace}/${metadata.name}`,
        new Set([...metadata.propertyMap.keys(), ...metadata.foreignKeyNames])
      ])
  );
  const known = commits
    .flatMap(commit => commit.units)
    .every(({ namespace, entity, patch, inversePatch }) => {
      const names = fields.get(`${namespace}/${entity}`);
      return names && Object.keys({ ...patch, ...inversePatch }).every(name => names.has(name));
    });
  demand(known, 'schema-mismatch', staleAppMessage);
}

/**
 * 交给内核的工作树：存版本、放弃与导出版本之前先走版本图损坏的测试注入点（{@link commitGraphPoint}），导入之前先核对内容应用认不认识
 * （{@link assertKnownContent}），放弃与恢复之前先核对副本没有换过更新的应用，其余原样是平台的工作树。
 *
 * @param rx - 工作台副本
 * @param assertCurrent - 更新的应用可写地打开过这份副本时抛出（见 {@link rxTeamDatabase}）
 * @returns 工作树
 */
function guardedTree(rx: AiaoRx, assertCurrent: () => void): TeamWorkingTree {
  const tree = rx.workingTree;
  const current = async () => (await tree.status()).branchId;
  return {
    status: () => tree.status(),
    diff: options => tree.diff(options),
    commit: async (message, options) => {
      await commitGraphPoint('commit', current);
      return tree.commit(message, options);
    },
    discard: async options => {
      assertCurrent();
      await commitGraphPoint('discard', current);
      return tree.discard(options);
    },
    restore: async (target, options) => {
      assertCurrent();
      return tree.restore(target, options);
    },
    importCommits: async (commits, options) => {
      assertKnownContent(rx, commits);
      return tree.importCommits(commits, options);
    },
    importCommitsToBranch: async (branchId, commits, options) => {
      assertKnownContent(rx, commits);
      return tree.importCommitsToBranch(branchId, commits, options);
    },
    exportCommits: async options => {
      await commitGraphPoint('export', current);
      return tree.exportCommits(options);
    },
    createBranchFromCommit: (branchId, commitId, options) => tree.createBranchFromCommit(branchId, commitId, options),
    listCommits: options => tree.listCommits(options),
    branchSummary: baseBranchId => tree.branchSummary(baseBranchId)
  };
}

/**
 * 已连接、已启用 working-tree 的 AiaoRx 包装成 {@link TeamDatabase}。
 * @param remoteConnected 打开时是否已连上授权来源；没连上时第一次在线刷新先连上它。
 * @param assertCurrent 更新的应用可写地打开过这份副本时抛出（ADMIN-US-292 AC#8）。本应用按自己的实体定义读写业务表，不认识新加的字段：
 *   删除时前值里缺它，推送会整批被拒；放弃、恢复与切分支时写不回它，别的取值留在表里。所以这几样之前都先问。存版本与导出原样搬运已记下的
 *   修改，新字段还在，推送因此照常。
 */
function rxTeamDatabase(
  rx: AiaoRx,
  scope: TeamScope,
  session: TeamGrantsSession,
  remoteConnected: boolean,
  search: TeamSearchStatus,
  assertCurrent: () => void
): TeamDatabase {
  const accessScope = teamAccessScope(scope);
  let connected = remoteConnected;
  // 成员通知和主动检查可能交错。上一轮落库后再发起下一次读取，避免旧权限的写入时间晚于新权限的取得时间。
  let pendingGrants = Promise.resolve();
  const refresh = async () => {
    if (!session.online) return;
    if (!connected) {
      connected = await connectGrants(rx);
      return;
    }
    try {
      await rx.grants.refresh();
    } catch (error) {
      if (isNetworkError(error)) return;
      if (grantsUnanswered(error))
        throw new CollaborationError('unavailable', readUnavailableMessage, { detail: error.message });
      throw error;
    }
  };
  return {
    scope,
    rx,
    tree: guardedTree(rx, assertCurrent),
    search,
    // 位置读库里的真实值（工作树摘要），不读本连接的分支缓存：另一个标签页切走之后，这条连接缓存的当前分支可能还是旧值
    // （ADMIN-US-250 AC#2，V3 的补充观测）
    currentBranch: async () => (await rx.workingTree.status()).branchId,
    switchBranch: branchId =>
      retryBusy(async () => {
        // 缓存过期时平台按旧值判断「目标就是当前分支」而原地不动：先切到库里的真实位置把缓存对齐（切换事务里按现场重算增量，
        // 见平台的 switch-actions-freshness），再切到目标
        await commitGraphPoint('switch', async () => branchId);
        const actual = (await rx.workingTree.status()).branchId;
        if (actual !== branchId) assertCurrent();
        if ((await rx.versionManager.getCurrentBranch())?.id !== actual) await rx.versionManager.switchBranch(actual);
        await rx.versionManager.switchBranch(branchId);
      }),
    removeBranch: branchId => retryBusy(() => rx.versionManager.removeBranch(branchId)),
    // 平台的分支列表（US-106 的 `VersionManager.listBranches()`），不自己查分支表
    branchIds: async () => (await rx.versionManager.listBranches()).map(branch => branch.id),
    resetSessionState: () => rx.versionManager.resetSessionState(),
    async readRecords(entity, ids, fields) {
      return asRecords(entity, await findByIds(rx, entityType(rx, entity), ids), fields);
    },
    uniqueRules(entity) {
      const metadata = getEntityMetadata(entityType(rx, entity));
      return uniqueConstraintsOf(metadata).map(({ kind, name, fields }) => {
        const index = kind === 'index' || kind === 'conditional' ? metadata.indexMap.get(name) : undefined;
        return { fields, normalized: index?.normalized === true };
      });
    },
    async writeChanges(changes, order, expected) {
      if (changes.length) assertCurrent();
      demand(
        changes.every(change => order.includes(change.entity)),
        'invalid',
        '实体不受支持'
      );
      const batch: AiaoRxMutationsMap = { create: new Map(), update: new Map(), remove: new Map() };
      for (const entity of order) {
        const own = changes.filter(change => change.entity === entity);
        if (own.length) await stageChanges(rx, batch, entityType(rx, entity), own);
      }
      // 删除按写入顺序的相反顺序：引用方先删，被引用的记录后删
      batch.remove = new Map([...batch.remove].reverse());
      if (changes.length) await rx.entityManager.mutations(batch, expected ? { expectedBranch: expected } : undefined);
    },
    onWrite(listener) {
      // 平台自己的簿记行（授权快照、迁移记录等系统表）不是本页保存的记录：照样通知订阅者重读，但不交出记录，
      // 免得落点核对把一次授权刷新当成「刚保存的那条」（ADMIN-US-250 AC#9）
      const relay = (event: {
        readonly entities: readonly { namespace: string; entity: string; id: unknown; origin?: string }[];
      }) => {
        const system = getSystemEntityIdentities();
        const records = event.entities.filter(item => !system.has(`${item.namespace}:${item.entity}`));
        const [first] = records;
        listener(
          first && {
            own: records.some(item => item.origin !== 'cross-tab'),
            entity: first.entity,
            id: String(first.id)
          }
        );
      };
      for (const type of writeEvents) rx.addEventListener(type, relay);
      return () => {
        for (const type of writeEvents) rx.removeEventListener(type, relay);
      };
    },
    permits: permission => rx.grants.snapshot.has(accessScope, permission),
    grantsStatus: () => rx.grants.snapshot.status,
    refreshGrants() {
      pendingGrants = pendingGrants.then(refresh, refresh);
      return pendingGrants;
    },
    close: () => rx.destroy()
  };
}

/** 团队库里按实体名找实体类（应用注册的克隆）；找不到说明记录不属于这个应用，按请求不合法拒绝。 */
function entityType(rx: AiaoRx, entity: string): EntityType {
  const found = rx.config.entities.find(type => getEntityMetadata(type).name === entity);
  demand(found, 'invalid', '实体不受支持');
  return found;
}

/** 一次按标识读的记录数：SQLite 一条语句的参数个数有上限，标识按批放进 `in` 条件。 */
const idsPerRead = 500;

/** 按标识读出一个实体的记录（实体实例上的取值），标识按批读；不在当前分支上的不出现。 */
async function findByIds(rx: AiaoRx, type: EntityType, ids: readonly string[]): Promise<Record<string, unknown>[]> {
  const found: Record<string, unknown>[] = [];
  for (let start = 0; start < ids.length; start += idsPerRead) {
    const rules = [{ field: 'id', operator: 'in' as const, value: ids.slice(start, start + idsPerRead) }];
    const rows = await firstValueFrom(
      rx.entityManager.getRepository(type).findAll({ where: { combinator: 'and', rules } } as never)
    );
    found.push(...rows.map(row => row as unknown as Record<string, unknown>));
  }
  return found;
}

/** 实体读出的行换成记录：按标识取，只取给定的记录字段。 */
function asRecords(entity: string, rows: readonly Record<string, unknown>[], fields: readonly string[]): Records {
  return Object.fromEntries(
    rows.map(values => [
      String(values['id']),
      { entity, fields: Object.fromEntries(fields.map(field => [field, recordValue(values[field])])) }
    ])
  );
}

/** 实体读出的取值换成记录取值：`Date` 写成 ISO 时刻文本，没有取值记为 null，其余只接受 JSON 原生的标量。 */
function recordValue(value: unknown): Value {
  if (value instanceof Date) {
    demand(!Number.isNaN(value.getTime()), 'invalid', '字段值格式错误');
    return value.toISOString();
  }
  if (value === undefined) return null;
  demand(value === null || ['string', 'number', 'boolean'].includes(typeof value), 'invalid', '字段值格式错误');
  return value as Value;
}

/** 记录取值换回实体取值：日期属性的 ISO 时刻文本换成 `Date`（与用户在表单里保存的写法相同），其余原样。 */
function entityValues(type: EntityType, fields: Readonly<Record<string, Value>>): Record<string, unknown> {
  const properties = getEntityMetadata(type).propertyMap;
  return Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [
      field,
      properties.get(field)?.type === PropertyType.date && typeof value === 'string' ? new Date(value) : value
    ])
  );
}

/**
 * 把一个实体的变更放进批次：新增按给定字段建实体，修改与删除先读出当前分支上的实体（一个都不能少），修改只改给定的字段。
 */
async function stageChanges(
  rx: AiaoRx,
  batch: AiaoRxMutationsMap,
  type: EntityType,
  changes: readonly RecordChange[]
): Promise<void> {
  const existing = changes.filter(change => change.operation !== 'insert').map(change => change.id);
  const found = new Map(
    (await findByIds(rx, type, existing)).map(instance => [String(instance['id']), instance] as const)
  );
  demand(found.size === existing.length, 'missing', '记录不存在');
  const staged = { create: new Set<object>(), update: new Set<object>(), remove: new Set<object>() };
  for (const change of changes) {
    if (change.operation === 'insert')
      staged.create.add(rx.entityManager.instantiate(type, { ...entityValues(type, change.fields), id: change.id }));
    else if (change.operation === 'update')
      staged.update.add(Object.assign(found.get(change.id)!, entityValues(type, change.fields)));
    else staged.remove.add(found.get(change.id)!);
  }
  for (const kind of ['create', 'update', 'remove'] as const)
    if (staged[kind].size) batch[kind].set(type, staged[kind] as Set<never>);
}

/** 撞上另一条连接的写锁时的重试间隔（毫秒），依次用完即放弃。 */
const busyBackoff = [50, 100, 200, 300, 500, 800, 1200] as const;

/**
 * 从第一次算起，超过这么久（毫秒）仍撞锁就放弃，不论间隔用没用完。
 *
 * @remarks
 * 平台自己也退避（写事务与提交；0.0.31 之后的版本连开库途中的语句也是），一轮约 5 秒。锁一直不放时，外面再整体重来 7 次
 * 就要约 41 秒才报错。平台退避过一轮就已超过这个上限，不再重来；平台当场报忙时（0.0.31 的开库、事务之外的读）照旧按间隔重来。
 */
const busyBudget = 4_000;

/**
 * 另一个标签页的连接正在写（同一个空间库两条连接，ADMIN-US-250）：`idb` VFS 拿不到写锁时立即报「database is locked」，
 * 不排队。切换与删除分支在平台的事务里执行，失败即整体回滚，稍后重试是安全的；其余错误原样抛出。
 *
 * 间隔用完，或从第一次算起超过 {@link busyBudget}，就抛出最后一次的错误。
 *
 * @param work - 一次写
 * @param wait - 等待（单测替身）
 * @param now - 当前时刻，毫秒（单测替身）
 * @returns 写的结果
 */
export async function retryBusy<T>(
  work: () => Promise<T>,
  wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
  now: () => number = () => performance.now()
): Promise<T> {
  const deadline = now() + busyBudget;
  for (const delay of busyBackoff) {
    try {
      return await work();
    } catch (error) {
      if (!isBusy(error) || now() >= deadline) throw error;
      await wait(delay);
    }
  }
  return work();
}

/**
 * 另一条连接持有写锁时的报错：SQLite 的「database is locked」，或连接开头系统表迁移拿不到独占锁（核心的
 * `AiaoRxSystemMigrationLockError`：0.0.31 当场抛出，之后的版本退避用尽才抛）。
 */
function isBusy(error: unknown): boolean {
  if (error instanceof Error && error.name === 'AiaoRxSystemMigrationLockError') return true;
  return /database is locked|SQLITE_BUSY/i.test(error instanceof Error ? error.message : String(error));
}
