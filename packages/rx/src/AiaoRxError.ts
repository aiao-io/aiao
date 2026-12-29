export class AiaoRxError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AiaoRxError';
    Object.setPrototypeOf(this, AiaoRxError.prototype);
  }
}

/**
 * 部分同步错误 —— 同步在中途失败，但**已经应用的部分不会被撤销**。
 *
 * @typeParam T - 该次同步的结果类型（如 `PullResult`）
 *
 * @remarks
 * pull 按仓库逐个应用变更并逐个推进水位线，中途失败时前面若干仓库已落库、
 * 水位线也已前移。此前这种情况直接上抛原始错误，调用方**无从得知已应用了多少**，
 * 重试会从新水位线继续，中间那段既不重放也不告警。
 *
 * 收到本错误时：
 * - `result` 是失败前已完成部分的真实统计，可直接用于展示/记账；
 * - `cause` 是中断同步的原始错误；
 * - **不要**假设数据回到了同步前的状态。
 *
 * @example
 * ```typescript
 * try {
 *   await rx.syncManager.pull({ fetchAll: true });
 * } catch (error) {
 *   if (error instanceof AiaoRxPartialSyncError) {
 *     console.warn(`已应用 ${error.result.applied} 条后中断`, error.cause);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class AiaoRxPartialSyncError<T = unknown> extends AiaoRxError {
  readonly code = 'RX_PARTIAL_SYNC' as const;

  constructor(
    /** 失败前已完成部分的统计 */
    readonly result: T,
    /** 中断同步的原始错误 */
    override readonly cause: Error
  ) {
    super(`Sync stopped partway: ${cause.message}. Applied work is NOT rolled back; see error.result.`);
    this.name = 'AiaoRxPartialSyncError';
    Object.setPrototypeOf(this, AiaoRxPartialSyncError.prototype);
  }
}

/**
 * QueryCache 必需能力缺失 —— 适配器没有提供 QueryCache 同步流程所需的 duck。
 *
 * @remarks
 * 继承 `AiaoRxAdapterLocalBase` / `AiaoRxAdapterRemoteBase` 的适配器由 `abstract` 成员在**编译期**
 * 保证这些 duck 存在，永远走不到这条错误；它只服务于不继承 base 的自定义适配器对象。
 *
 * 之所以抛而不是降级：`QueryCacheEngine` 此前缺 duck 时返回空数组，
 * 调用方看到的是「远端没有数据」而不是「本地读不出来」—— 缓存故障被伪装成业务结果。
 *
 * @example
 * ```typescript
 * try {
 *   await firstValueFrom(rx.getRepository(Product).find({ where }));
 * } catch (error) {
 *   if (error instanceof AiaoRxQueryCacheCapabilityError) {
 *     console.error(`${error.side} adapter is missing: ${error.missing.join(', ')}`);
 *   }
 * }
 * ```
 */
export class AiaoRxQueryCacheCapabilityError extends AiaoRxError {
  readonly code = 'RX_QUERY_CACHE_CAPABILITY_MISSING' as const;

  constructor(
    /** 实体名（元数据里的 `name`） */
    readonly entity: string,
    /** 缺能力的是哪一侧适配器 */
    readonly side: 'local' | 'remote',
    /** 缺失的 duck 名，按声明顺序 */
    readonly missing: readonly string[]
  ) {
    super(
      `The ${side} adapter for '${entity}' cannot serve SyncType.QueryCache: ` +
        `missing ${missing.join(', ')}. ` +
        `Extend AiaoRxAdapter${side === 'local' ? 'Local' : 'Remote'}Base, or implement these members.`
    );
    this.name = 'AiaoRxQueryCacheCapabilityError';
    Object.setPrototypeOf(this, AiaoRxQueryCacheCapabilityError.prototype);
  }
}

/**
 * 被配置为 `sync.local` 的适配器跑不了系统引导 —— 缺 `AiaoRx.connect()` 本地分支要调的成员。
 *
 * @remarks
 * 继承 `AiaoRxAdapterLocalBase` 的适配器永远走不到这条错误：`migrateSystemSchema()` 与
 * `completeBootstrap()`、`upgradeEntityTables()` 在基类上是**有实现的具体方法**，子类不写也继承得到。
 * 它只服务于不继承基类的自定义适配器对象 —— 那里没有编译期约束。
 *
 * 之所以抛而不是跳过：这两步做的是**系统表升级与引导窗收尾**。此前 `connect()` 用
 * `?.()` 调它们，缺失时静默略过，`connect()` 照常 resolve；故障要等到第一次读写才以
 * 「列不存在」之类的面目出现，离根因隔着整个引导流程。
 *
 * `reconcileEntityIndexes` 不在校验之列 —— 它在基类上就是**可选**成员（`?:`），
 * 缺席是契约允许的形态，不是缺陷。
 *
 * @example
 * ```typescript
 * try {
 *   await rx.connect('local');
 * } catch (error) {
 *   if (error instanceof AiaoRxLocalAdapterCapabilityError) {
 *     console.error(`${error.adapterName} is missing: ${error.missing.join(', ')}`);
 *   }
 * }
 * ```
 */
export class AiaoRxLocalAdapterCapabilityError extends AiaoRxError {
  readonly code = 'RX_LOCAL_ADAPTER_CAPABILITY_MISSING' as const;

  constructor(
    /** 配置里 `sync.local.adapter` 的名字 */
    readonly adapterName: string,
    /** 缺失的成员名，按声明顺序 */
    readonly missing: readonly string[]
  ) {
    super(
      `The local adapter '${adapterName}' cannot run the system bootstrap: ` +
        `missing ${missing.join(', ')}. ` +
        `Extend AiaoRxAdapterLocalBase, or implement these members.`
    );
    this.name = 'AiaoRxLocalAdapterCapabilityError';
    Object.setPrototypeOf(this, AiaoRxLocalAdapterCapabilityError.prototype);
  }
}

/**
 * 声明了某个策略、却没装提供它的插件。
 *
 * @remarks
 * US-025 阶段 B 把 QueryCache 读引擎搬进 `@aiao/rx-plugin-querycache`，但
 * `SyncType.QueryCache` 这个取值留在核心（策略轴闭合，`Repository` 的分支要靠它判定）。
 * 缺口因此是结构性的：配置写得出来，实现可能不在。
 *
 * 阶段 D 之后同一个实体有**两个**这样的缺口：读引擎在 querycache 插件，出站队列在
 * `@aiao/rx-plugin-sync`。两处各抛各的，靠 {@link AiaoRxMissingPluginError.subject} 区分 ——
 * 装了一个没装另一个的人，读到的必须是还缺哪一半，而不是一句对他已经不成立的
 * 「引擎没装」。
 *
 * 抛在 `connect()` 里而不是等到第一次 `find()`：配置错误要在启动时响。也**不降级为本地读**
 * —— 降级之后调用方看到的是「远端没有数据」，与 {@link AiaoRxQueryCacheCapabilityError}
 * 拒绝降级是同一条理由。
 *
 * @example
 * ```typescript
 * import { aiaoRxPluginQueryCache } from '@aiao/rx-plugin-querycache';
 *
 * rx.use(aiaoRxPluginQueryCache);
 * await rx.connect('sqlite');
 * ```
 */
export class AiaoRxMissingPluginError extends AiaoRxError {
  readonly code = 'RX_PLUGIN_MISSING' as const;

  constructor(
    /** 触发这条错误的实体名（元数据里的 `name`） */
    readonly entity: string,
    /** 该实体声明的、需要插件支撑的能力 */
    readonly capability: string,
    /** 要安装的包名 */
    readonly packageName: string,
    /** 装上之后的注册写法 */
    readonly registration: string,
    /**
     * 缺的那一半叫什么，嵌进 `no ${subject} is installed`。
     *
     * @defaultValue `'engine'`
     */
    readonly subject: string = 'engine'
  ) {
    super(
      `Entity '${entity}' declares ${capability} but no ${subject} is installed. ` +
        `Install '${packageName}' and register it via ${registration}.`
    );
    this.name = 'AiaoRxMissingPluginError';
    Object.setPrototypeOf(this, AiaoRxMissingPluginError.prototype);
  }
}

/**
 * 一次批量修改混入了 QueryCache 实体与版本化（Full / Filter）实体。
 *
 * @remarks
 * 两者的写语义不可调和：版本化实体写本地并进 changelog，QueryCache 实体先写远端再落可丢弃缓存。
 * 同批执行只会得到「一半进了变更历史、一半没有」，因此在入口拒绝，由调用方分批。
 *
 * `code` 而非 `name` 是本类的判别位：该字符串由 `US-306 FR-046` 指定，跨故事复用，
 * 不得改名。它也是 `@aiao/rx-plugin-working-tree` 那张 `CommitErrorCode` 码表里的一条——
 * 但**本类先于那张表存在**，而且本类属于核心：核心为了一个字符串反向依赖插件，等于把
 * 「不装插件」这件事变成不可能。所以这里写字面量，不从码表取。
 *
 * 两边不会漂：那张码表是 const 对象不是 `enum`（它的 @fileoverview 自陈，正是为了迁就本类
 * 早就在用的裸字面量），成员的静态类型就是普通字符串字面量，于是两侧逐值兼容；且码表那侧
 * 有一条钉死键值逐字相同的测试。
 *
 * 其余各包的新错误仍按「类名主判别」，不要照抄本类。
 */
export class AiaoRxMixedVersionedCacheTransactionError extends AiaoRxError {
  /** US-306 FR-046 指定的稳定错误码；写字面量而非取自码表的理由见本类 @remarks */
  readonly code = 'mixed_versioned_cache_transaction';

  constructor(
    /** 本批中走 QueryCache 的实体名 */
    readonly cacheEntities: readonly string[],
    /** 本批中走版本化同步的实体名 */
    readonly versionedEntities: readonly string[]
  ) {
    super(
      `Batch mutations cannot mix QueryCache entities (${cacheEntities.join(', ')}) with ` +
        `versioned entities (${versionedEntities.join(', ')}): the former write remote-first into a ` +
        `discardable cache, the latter write local and enter the changelog. Split the batch.`
    );
    this.name = 'AiaoRxMixedVersionedCacheTransactionError';
    Object.setPrototypeOf(this, AiaoRxMixedVersionedCacheTransactionError.prototype);
  }
}

/**
 * 只读实例上调用了公开写入口（US-313）
 *
 * @remarks
 * 在写权限判定与选主端之前抛出：只读实例上任何写都不该开始，与实体声明的写权限无关。
 * 与 US-027 的权限一样只是快速失败——适配器与执行器层不判定，直接打到适配器的写要由适配器自己拦
 * （工作树插件的只读检出位在快照库上另装只读钩子与引擎封印）。
 */
export class AiaoRxReadOnlyError extends AiaoRxError {
  readonly code = 'RX_READ_ONLY' as const;

  constructor(
    /** 被拒的写入口，如 `create`、`update`、`delete`、`reorder`、`mutations`、`notifyExternalUpdate` */
    readonly operation: string,
    /** 被写的实体名；批量写入口不止一个实体时为 `undefined` */
    readonly entity?: string
  ) {
    super(`This AiaoRX instance is read-only: ${operation}${entity === undefined ? '' : ` on ${entity}`} rejected`);
    this.name = 'AiaoRxReadOnlyError';
    Object.setPrototypeOf(this, AiaoRxReadOnlyError.prototype);
  }
}

/**
 * 网络离线错误 —— 启用 `offlineFallback` 但无本地缓存可用时抛出
 */
export class NetworkOfflineError extends AiaoRxError {
  readonly code = 'RX_NETWORK_OFFLINE' as const;

  readonly originalError: Error;

  constructor(originalError: Error) {
    super(`NetworkOfflineError: ${originalError.message}`);
    this.name = 'NetworkOfflineError';
    this.originalError = originalError;
    Object.setPrototypeOf(this, NetworkOfflineError.prototype);
  }
}

/**
 * 插件依赖成环 —— 在**安装规划阶段**抛出（US-015 AC#16）。
 *
 * @remarks
 * 环不能留到运行期发现：`inject` 的语义是「依赖就绪后才安装」，成环意味着环上每个插件都在
 * 等下一个进入 `active`，谁都不会开工。那种形态在外部看是「插件静默不装」，与依赖缺失
 * （AC#15）完全同形，却要用完全不同的办法修。因此在 `reconcile()` 之前就拒绝，
 * 此时一个 `install()` 都还没跑过，不存在半装状态。
 *
 * `message` 给出**完整环路径**而不只是「检测到环」：N 个插件的依赖图靠人工重建的成本，
 * 正是这条错误要替调用方省掉的。
 */
export class AiaoRxPluginDependencyCycleError extends AiaoRxError {
  readonly code = 'RX_PLUGIN_DEPENDENCY_CYCLE' as const;

  constructor(
    /** 环路径上的插件名，首尾为同一个插件（如 `['a', 'b', 'a']`） */
    readonly cycle: readonly string[]
  ) {
    super(
      `Plugin dependency cycle detected: ${cycle.join(' → ')}. ` +
        `Every plugin on the cycle waits for the next one to become active, so none of them installs. ` +
        `Break the cycle by removing one of the 'inject' declarations.`
    );
    this.name = 'AiaoRxPluginDependencyCycleError';
    Object.setPrototypeOf(this, AiaoRxPluginDependencyCycleError.prototype);
  }
}

/**
 * 一次写入违反了实体元数据声明的 CHECK 约束（US-030 阶段 A）。
 *
 * @remarks
 * 两个后端归一为**同一个错误类**（按类名主判别，不另立码表）：PG 识别 SQLSTATE
 * `23514`，SQLite 识别原生 `CHECK constraint failed: <约束名>`；直连 SQL 的写入
 * 拿不到本类，只拿到原生消息。
 *
 * 原生 CHECK 消息不带冲突值，所以 `conflicts` 取自适配器**自己发出的那一行**：
 * 约束声明里引用的每个列（含 `ref` 目标）与该行送出的值。批量写入命中多条候选行时
 * 逐行并列。
 *
 * @example
 * ```typescript
 * try {
 *   await rx.entityManager.save(newItem);
 * } catch (error) {
 *   if (error instanceof AiaoRxCheckViolationError) {
 *     console.error(`${error.entity} 违反约束 ${error.constraint}:`, error.conflicts);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class AiaoRxCheckViolationError extends AiaoRxError {
  readonly code = 'RX_CHECK_VIOLATION' as const;

  constructor(
    /** 违反约束的实体名（元数据里的 `name`） */
    readonly entity: string,
    /** 约束名（`ck_` 起头的确定性名） */
    readonly constraint: string,
    /** 约束引用的列与该行送出的值（列名是物理列名） */
    readonly conflicts: ReadonlyArray<{ column: string; value: unknown }>,
    /** 适配器抛出的原始违约错误（仓库 `cause` 惯例，见 {@link AiaoRxPartialSyncError}） */
    override readonly cause?: unknown
  ) {
    super(
      `Entity '${entity}' violates CHECK constraint '${constraint}': ` +
        conflicts.map(c => `${c.column} = ${String(c.value)}`).join(', '),
      { cause }
    );
    this.name = 'AiaoRxCheckViolationError';
    Object.setPrototypeOf(this, AiaoRxCheckViolationError.prototype);
  }
}

/**
 * 写入违反了实体的唯一约束：某个字段的值，或几个字段合起来，与已有记录（或同一批里的另一条）重复。
 *
 * @remarks
 * 两个后端归一为**同一个错误类**，单条与批量写入相同；只归一实体自己声明的唯一约束
 * （见 `uniqueConstraintsOf`），主键冲突与高级索引的冲突仍是适配器的原始错误。
 * 批量写入时数据库不说是哪一条记录，错误里也没有。`message` 沿用原始错误的消息。
 * 一次写入同时撞上多条约束时，数据库只报一条，先报哪条两个后端不同，不要据此推断其余约束没有冲突。
 *
 * @example
 * ```typescript
 * try {
 *   await rx.entityManager.save(category);
 * } catch (error) {
 *   if (error instanceof AiaoRxUniqueViolationError && error.fields.length === 1) {
 *     console.error(`${error.entity} 的 ${error.field} 已存在`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class AiaoRxUniqueViolationError extends AiaoRxError {
  constructor(
    /** 实体的命名空间 */
    readonly namespace: string,
    /** 实体名（元数据里的 `name`） */
    readonly entity: string,
    /** 约束的第一个字段；联合唯一时重复的是 {@link fields} 的组合，不是这一个字段 */
    readonly field: string,
    /** 适配器抛出的原始错误 */
    override readonly cause: Error,
    /** 约束涉及的全部字段，按声明顺序；外键是 `${关系名}Id` */
    readonly fields: readonly string[] = [field]
  ) {
    super(cause.message, { cause });
    this.name = 'AiaoRxUniqueViolationError';
    Object.setPrototypeOf(this, AiaoRxUniqueViolationError.prototype);
  }
}

const TEMPORARY_VALUE_ADVICE =
  '如果是几条记录之间交接取值，先把涉及的几条都改成临时值并保存，停在这一步重新切换、合并或拉取' +
  '（拉取的，在改动它们的设备上改并推送），成功之后再改成最终的值；如果真有重复，改掉重复的值';

/**
 * 切分支、合并、撤销重做、导入、恢复或拉取时，几条记录之间要换手唯一值，而平台写不进去。
 *
 * @remarks
 * 改名后把旧名给另一条、接力改名、互换，平台通常都会自己排好，或在写入期间暂时拆开唯一索引；索引被外键引用着、
 * 拆不得的，先占一个临时值。落到这里的都整批不写：
 *
 * - 互换的值所在的唯一索引被外键引用着，平台又不能替你占临时值：
 *   - 几列都给不出合法的临时值，例如都是枚举、布尔，或者 CHECK 不收；
 *   - 占临时值的那一列还在另一条被引用的唯一索引里，而那条索引上的值这次不变；
 *   - 换手的几条里有要删掉的；
 *   - 外键引用的是同一张表，例如部门按编号记上级；
 *   - 跟着它们改的别的记录过不了自己的约束，例如下级的 CHECK 不收临时值；
 *   - 同一批里又有下级挂到换了手的编号上，而这一批的级联改动没有记齐（见 `SwitchVersionActions.includesCascades`），
 *     说不清它该跟着原来的上级，还是挂到接手编号的那一条下面；
 *   - PGlite 上还有别的记录以 `onUpdate: RESTRICT` 引用着它们原来的值。这一种 SQLite 写得进去；
 * - 几条记录换了被引用的值，照哪个次序写都会让数据库的级联带歪别的记录：外键引用的是同一张表，或者要接手的值还由
 *   一条等下级离开才能删的记录占着；
 * - 平台写完核对，库里的样子与要写的不一致；
 * - 用表达式、生成列、`method` 或 `dialects` 声明的唯一索引上**真有重复**，数据库的原始错误在 `cause` 里。
 *   别的唯一索引上真有重复，抛的是 {@link AiaoRxUniqueViolationError}。
 *
 * 互换的，把涉及的几条都改成临时值并保存，停在这一步重新切换、合并或拉取，成功之后再改成最终的值。
 * 先改回最终的值再做没有用：只看每条记录最后的样子，中间那一步不算。拉取时撞上的，要在改动它们的设备上改并推送。
 * 被 `RESTRICT` 挡住的改不了临时值：先让引用着它们的记录清空或改挂到别处，成功之后再改回来，消息里写着是哪条外键。
 *
 * 切换分支时，只要两个分支上的取值仍是互换的，改回最终的值之后再切换还会撞上。两个分支都改成最终的值才算完：
 * 在这个分支上改成临时值，切到另一个分支（要合并的这时合并），在那边改成最终的值，再切回来也改成最终的值。
 *
 * 单条与批量保存不抛这个错误，它们的唯一冲突是 {@link AiaoRxUniqueViolationError}。
 *
 * @example
 * ```typescript
 * try {
 *   await rx.versionManager.switchBranch('draft');
 * } catch (error) {
 *   if (error instanceof AiaoRxUniqueHandoverError) {
 *     console.error(`${error.entity} 的索引 ${error.index} 上有 ${error.entityIds.length} 条记录要换手`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class AiaoRxUniqueHandoverError extends AiaoRxError {
  constructor(
    /** 实体的命名空间 */
    readonly namespace: string,
    /** 实体名（元数据里的 `name`） */
    readonly entity: string,
    /** 声明时的索引名；唯一属性与唯一关系是属性名、关系名 */
    readonly index: string,
    /** 涉及的记录的主键 */
    readonly entityIds: readonly (string | number | bigint)[],
    /** 为什么排不开 */
    reason: string,
    /** 数据库报出来时适配器抛出的原始错误；`advice` 是消息末尾教使用者怎么做，不给就是「先都改成临时值」那一套 */
    { advice = TEMPORARY_VALUE_ADVICE, ...options }: ErrorOptions & { readonly advice?: string } = {}
  ) {
    const more = entityIds.length > 5 ? ` 等 ${entityIds.length} 条` : '';
    super(
      `表 ${namespace}.${entity} 的记录 ${entityIds.slice(0, 5).join('、')}${more} 写不进去：` +
        `唯一索引 ${index} 冲突，${reason}。${advice}。`,
      options
    );
    this.name = 'AiaoRxUniqueHandoverError';
    Object.setPrototypeOf(this, AiaoRxUniqueHandoverError.prototype);
  }
}

/**
 * 区间排他冲突里一维区间的双方取值（见 {@link AiaoRxExclusionViolationError}）。
 */
export interface ExclusionRangeConflict {
  /** 区间起点列（属性名） */
  readonly from: string;
  /** 区间终点列（属性名） */
  readonly to: string;
  /** 区间边界：`[)` 左闭右开、`[]` 两端闭合 */
  readonly bounds: '[)' | '[]';
  /** 本次写入行在该维的 `[起点, 终点]`；`null` 即该侧无界 */
  readonly incoming: readonly [unknown, unknown];
  /** 已有冲突行在该维的 `[起点, 终点]`；`null` 即该侧无界 */
  readonly existing: readonly [unknown, unknown];
}

const formatRangeEndpoint = (value: unknown): string =>
  value === null ? '∞'
  : value instanceof Date ? value.toISOString()
  : String(value);

const formatRange = (bounds: '[)' | '[]', [from, to]: readonly [unknown, unknown]): string =>
  `${bounds[0]}${from === null ? '-∞' : formatRangeEndpoint(from)}, ${formatRangeEndpoint(to)}${bounds[1]}`;

const formatExclusionRangeConflict = (conflict: ExclusionRangeConflict): string =>
  `${conflict.from}..${conflict.to} ${formatRange(conflict.bounds, conflict.incoming)} overlaps existing ` +
  formatRange(conflict.bounds, conflict.existing);

/**
 * 一次写入与已有行违反了实体元数据声明的区间排他约束（US-030 阶段 C）。
 *
 * @remarks
 * 两个后端归一为**同一个错误类**：PG 识别 SQLSTATE `23P01`（`EXCLUDE USING gist`），
 * SQLite 识别排他触发器的 `rx:exclusion_violation:<约束名>:` 消息；直连 SQL 的写入
 * 拿不到本类，只拿到原生消息。
 *
 * `ranges` 逐维给出**双方**区间：本次写入行（`incoming`）与已有冲突行（`existing`），端点取自
 * PG 的 `DETAIL` 或触发器消息，`null` 即该侧无界。后端没有回报冲突键时（PGlite 的 worker
 * 模式只回传错误消息文本）`ranges` 为空，约束名仍然准确。
 *
 * @example
 * ```typescript
 * try {
 *   await rx.entityManager.save(occurrence);
 * } catch (error) {
 *   if (error instanceof AiaoRxExclusionViolationError) {
 *     console.error(`${error.entity} 违反排他约束 ${error.constraint}:`, error.ranges);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class AiaoRxExclusionViolationError extends AiaoRxError {
  readonly code = 'RX_EXCLUSION_VIOLATION' as const;

  constructor(
    /** 违反约束的实体名（元数据里的 `name`） */
    readonly entity: string,
    /** 约束名（`ex_` 起头的确定性名） */
    readonly constraint: string,
    /** 逐维的双方区间；后端没有回报冲突键时为空 */
    readonly ranges: ReadonlyArray<ExclusionRangeConflict>,
    /** 适配器抛出的原始违约错误（仓库 `cause` 惯例，见 {@link AiaoRxPartialSyncError}） */
    override readonly cause?: unknown
  ) {
    super(
      `Entity '${entity}' violates exclusion constraint '${constraint}': ` +
        (ranges.length > 0 ?
          ranges.map(formatExclusionRangeConflict).join('; ')
        : 'the backend did not report the conflicting key'),
      { cause }
    );
    this.name = 'AiaoRxExclusionViolationError';
    Object.setPrototypeOf(this, AiaoRxExclusionViolationError.prototype);
  }
}

/** 多余对象的可操作说明：点名其中出现的托管保留前缀；没有前缀形态的名字不加说明。 */
const reservedPrefixHint = (extra: readonly string[]): string => {
  const prefixes = [...new Set(extra.flatMap(name => /^[a-z]{2}_/.exec(name)?.[0] ?? []))].sort();
  if (prefixes.length === 0) return '';
  return (
    `Names prefixed ${prefixes.join(' / ')} are reserved for AiaoRx-managed storage objects: ` +
    `rename or drop an undeclared object with such a name in a migration, or declare it in entity metadata / entityStorage. `
  );
};

/**
 * 已有表上的存储约束与实体元数据声明不一致（US-030，`init()` 时抛出）。
 *
 * @remarks
 * 漂移检查是只读比对：元数据确定性生成的约束名集合与数据库目录里实际的同类对象集合，
 * 缺失与多余分别列出。比对纳入：`ck_` CHECK、`uq_` 条件唯一索引、`ex_` 区间排他
 * （PG 是 `EXCLUDE` 约束，SQLite 是它的 `_i` / `_u` 两个触发器）、`gc_` 生成列与 `sx_` 高级索引。
 * 不自动补建——补建由用户写进 `migrations`，它恰好排在漂移检查之前执行；用户迁移补上后再
 * `init()` 即通过（AC#10）。这些前缀是托管对象的保留命名空间：库里未声明的同前缀对象（包括
 * 用户自建的存量列 / 索引）一律算多余，消息会点名前缀并给出改名、删除或补声明的处理方式。
 *
 * 外键约束、`idx_` 普通索引、系统 CRUD 触发器与 FTS 触发器都不在比对范围（AC#16）。
 *
 * @example
 * ```typescript
 * try {
 *   await rx.connect('local');
 * } catch (error) {
 *   if (error instanceof AiaoRxConstraintDriftError) {
 *     console.error('缺失:', error.missing, '多余:', error.extra);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class AiaoRxConstraintDriftError extends AiaoRxError {
  readonly code = 'RX_CONSTRAINT_DRIFT' as const;

  constructor(
    /** 发生漂移的实体名（元数据里的 `name`） */
    readonly entity: string,
    /** 发生漂移的表名（元数据里的 `tableName`） */
    readonly tableName: string,
    /** 元数据声明了、库里没有的约束名 */
    readonly missing: readonly string[],
    /** 库里存在、元数据没声明的约束名 */
    readonly extra: readonly string[],
    /** 表本身在目录里不存在（缺表），与「有表但约束不一致」分开点名 */
    readonly tableMissing: boolean = false,
    /** 名称相同但实际列、表达式、方法或生成模式不符的存储对象 */
    readonly changed: readonly string[] = []
  ) {
    super(
      tableMissing ?
        `Entity '${entity}' table '${tableName}' is missing from the database catalog. ` +
          `Expected constraints: [${missing.join(', ')}]. ` +
          `Restore the table (or a migration creating it) before init.`
      : `Entity '${entity}' (table '${tableName}') storage constraints drifted. ` +
          `Missing: [${missing.join(', ')}]. Extra: [${extra.join(', ')}]. ` +
          (changed.length > 0 ? `Changed definitions: [${changed.join(', ')}]. ` : '') +
          reservedPrefixHint(extra) +
          `Apply a migration to add/drop the listed constraints before init.`
    );
    this.name = 'AiaoRxConstraintDriftError';
    Object.setPrototypeOf(this, AiaoRxConstraintDriftError.prototype);
  }
}

/**
 * 缺的列为什么不能自动补。
 *
 * @remarks
 * - `required`：非空，没有常量默认值
 * - `function-default`：非空，默认值是函数或二进制，写不进建表语句
 * - `current-time-default`：非空，默认值是当前时间；旧行没有值可填，升级的时刻不是它们的时间
 * - `encrypted-required`：非空的加密字段；默认值写进建表语句会留下明文
 * - `unique-default`：唯一或属于一个唯一索引，又有默认值，旧行会得到同一个值
 * - `unique-normalized`：属于一个 `normalized` 的唯一索引；这种索引把空值当作相同的值，旧行补出来都是空
 * - `relation-default`：有默认值的关系；SQLite 加外键列时默认值必须为空
 * - `composite-foreign-key`：属于一条复合外键；SQLite 不能给已有的表加表级约束
 * - `primary-key`：主键列；多半是主键改了名，补一个空列会丢掉全部行的标识，所以没有语句
 */
export type AiaoRxColumnDriftReason =
  | 'required'
  | 'function-default'
  | 'current-time-default'
  | 'encrypted-required'
  | 'unique-default'
  | 'unique-normalized'
  | 'relation-default'
  | 'composite-foreign-key'
  | 'primary-key';

/** 实体声明了、表里没有的一列，以及在迁移里怎么处理。 */
export interface AiaoRxColumnDriftColumn {
  /** 声明里的物理列名 */
  readonly column: string;
  /**
   * 不能自动补的原因；没有这一项的会自动补，不用写进迁移。
   * 只说列本身：字段另外声明了 `check` 一类存储约束的，约束仍要写迁移（见 {@link AiaoRxConstraintDriftError}）
   */
  readonly reason?: AiaoRxColumnDriftReason;
  /**
   * 本后端可以放进迁移的语句，按顺序执行；补出来的是可空列，回填由应用自己写。
   * 主键列没有语句。唯一的列、用在唯一索引里的列也没有，只能用 `executor.addColumn()`：索引要用的名字在有的库里
   * 可能还被改过名的旧列占着
   *
   * 别的用户的库里表可能还没建，列可能早就在，所以执行之前先查；执行之后先调用 `executor.ensureSchema([实体])`，
   * 再写这张表，写入才进变更日志。用 `executor.addColumn()` 更省事，这两件事它都会做
   */
  readonly statements: readonly string[];
  /**
   * 缺的是外键列、引用着另一个业务实体时，它的 `命名空间/名字`。跳过了几个版本的库里，它的表可能还没建，
   * 执行语句之前先对它调用 `executor.ensureSchema()`；表已经有了的，什么也不会做
   */
  readonly requiresTable?: string;
}

/** 表里有、实体没有声明的一列；在迁移里用 `executor.dropColumn()` 删掉。 */
export interface AiaoRxColumnDriftExtraColumn {
  /** 库里的列名 */
  readonly column: string;
  /**
   * 这个库删不掉它的原因；删得掉的没有这一项。应用自己的触发器（SQLite 上还有视图）建在这张表上，或者语句里提到这张表、这一列的，
   * 不管用没用到都算，同一条迁移里先删掉它、删完列再建回来。生成列用到的，先删掉那个生成列；PGlite 上视图用到的也是。别的表的外键
   * 引用着的，SQLite 上还有表级约束用到的，只能把字段声明回来，或者重建那张表
   */
  readonly blockedBy?: string;
}

/** 一张已有的表与实体声明对不上的列。 */
export interface AiaoRxColumnDrift {
  /** 实体名（元数据里的 `name`） */
  readonly entity: string;
  /** 命名空间（元数据里的 `namespace`） */
  readonly namespace: string;
  /** 表名（元数据里的 `tableName`） */
  readonly tableName: string;
  /** 实体声明了、表里没有的列 */
  readonly missing: readonly AiaoRxColumnDriftColumn[];
  /** 表里有、实体没声明，又非空且没有默认值的列：每次新增都会被它拒绝 */
  readonly extra: readonly AiaoRxColumnDriftExtraColumn[];
}

const COLUMN_DRIFT_REASONS: Readonly<Record<AiaoRxColumnDriftReason, string>> = {
  required: 'required, without a constant default',
  'function-default': 'required, and its default cannot be written into the table definition',
  'current-time-default': 'required, and defaults to the current time',
  'encrypted-required': 'required and encrypted',
  'unique-default': 'unique, or part of a unique index, with a default, so existing rows can collide',
  'unique-normalized': 'part of a normalized unique index, which treats the empty values of existing rows as equal',
  'relation-default': 'a relation with a default',
  'composite-foreign-key': 'part of a composite foreign key',
  'primary-key':
    'the primary key; adding an empty column would lose the identity of every row: ' +
    'set columnName back to the existing column, or declare a new entity'
};

const describeMissingColumn = (missing: AiaoRxColumnDriftColumn): readonly string[] => {
  const { column, reason, requiresTable, statements } = missing;
  if (reason === undefined) return [`missing column "${column}" (added automatically once the others are resolved)`];
  const problem = `missing column "${column}" (${COLUMN_DRIFT_REASONS[reason]})`;
  if (reason !== 'primary-key' && statements.length === 0) {
    return [`${problem}; it is unique, so add it with executor.addColumn(): no statement is right for every database`];
  }
  if (requiresTable === undefined) return [problem, ...statements];
  const target = requiresTable.slice(requiresTable.lastIndexOf('/') + 1);
  return [
    `${problem}; databases that skipped a version may have no table for ${requiresTable} yet, ` +
      `so call executor.ensureSchema([${target}]) before the statements`,
    ...statements
  ];
};

const describeUndeclaredColumn = (
  entity: string,
  { column, blockedBy }: AiaoRxColumnDriftExtraColumn
): readonly string[] => {
  const problem = `undeclared column "${column}" is NOT NULL without a default`;
  if (blockedBy === undefined) return [problem, `executor.dropColumn(${entity}, ${JSON.stringify(column)})`];
  return [
    `${problem}, and this database cannot drop it (${blockedBy}): drop the triggers and views it names first, ` +
      `in the same migration, and create them again after dropping the column;` +
      ' if a generated column uses the column, drop the generated column first;' +
      ' if a table constraint or a foreign key of another table uses the column, declare the field again,' +
      ' or rebuild that table'
  ];
};

/** 又缺列又多列时，多半是字段改了名：先补后删会把数据丢掉。 */
const RENAME_HINT =
  'if a field was renamed, use ALTER TABLE … RENAME COLUMN "old" TO "new" instead: adding and dropping loses its data';

const describeColumnDrift = ({ entity, namespace, missing, extra }: AiaoRxColumnDrift): string =>
  [
    ...missing.map(describeMissingColumn),
    ...extra.map(column => describeUndeclaredColumn(entity, column)),
    ...(missing.length > 0 && extra.length > 0 ? [[RENAME_HINT]] : [])
  ]
    .map(([problem, ...statements]) => [`- ${namespace}/${entity}: ${problem}`, ...statements].join('\n    '))
    .join('\n');

/**
 * 已有表的列与实体声明对不上，平台不能替应用处理（US-045，`connect()` 时抛出）。
 *
 * @remarks
 * 缺的列能安全补的自动补，不会抛；只要有一列补不了，就一次列出全部实体与列，能补的那些没有 `reason`。
 * 抛出时整个升级已经回滚，库停在升级之前，旧数据原样可读；照报错写好 `migrations` 再连接即可。
 * 只比列在不在，不比类型与可空性。
 *
 * @example
 * ```typescript
 * try {
 *   await rx.connect('local');
 * } catch (error) {
 *   if (error instanceof AiaoRxColumnDriftError) {
 *     for (const { entity, missing } of error.drifts) {
 *       const blocked = missing.filter(({ reason }) => reason !== undefined);
 *       console.error(entity, blocked.map(({ column, reason }) => `${column}: ${reason}`));
 *     }
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class AiaoRxColumnDriftError extends AiaoRxError {
  readonly code = 'RX_COLUMN_DRIFT' as const;

  constructor(
    /** 对不上的表，每张一项 */
    readonly drifts: readonly AiaoRxColumnDrift[]
  ) {
    super(
      `Existing tables do not match their entities, and the database was left as it was before this upgrade.\n` +
        `${drifts.map(describeColumnDrift).join('\n')}\n` +
        `Fix them in a migration, then connect again. executor.dropColumn() looks up the indexes and the triggers ` +
        `of this library on each database, so one call fits all of them; where the app has a trigger or, on SQLite, ` +
        `a view of its own that is on this table or mentions the table or the column, or a foreign key of another ` +
        `table or a table constraint uses the column, it fails and that database stays as it was. For missing columns prefer executor.addColumn(). To run the statements ` +
        `instead, first check that the table exists and the column is still missing: databases that skipped a ` +
        `version, or were created by a newer one, differ from this one. After the statements, call ` +
        `executor.ensureSchema([Entity]) before writing to the table, or the writes, backfills included, are not ` +
        `recorded for sync and branches.`
    );
    this.name = 'AiaoRxColumnDriftError';
    Object.setPrototypeOf(this, AiaoRxColumnDriftError.prototype);
  }
}

/**
 * `plugin:*` 依赖指向了多个同名插件 —— 无法裁决该注入哪一个（US-015 AC#14 / D4）。
 *
 * @remarks
 * 重名**本身**不是错误，宿主只 `console.warn` 一次：两个插件恰好取了同一个名字、
 * 而谁都没被依赖时，报错只会把一个能正常跑的应用拦在门外。歧义只在该名字**真的被
 * `inject`** 的那一刻成立——此时必须停下，因为「随便挑一个」会让依赖方在两次运行里
 * 拿到不同的提供方，而且不报错。
 *
 * `candidates` 用构造来源（`constructor.name`）区分：候选的 `name` 按定义是相同的，
 * 只报名字等于什么都没说。
 */
export class AiaoRxPluginAmbiguousDependencyError extends AiaoRxError {
  readonly code = 'RX_PLUGIN_AMBIGUOUS_DEPENDENCY' as const;

  constructor(
    /** 触发歧义的依赖键（如 `'plugin:search'`） */
    readonly dependency: string,
    /** 全部同名候选的构造来源名 */
    readonly candidates: readonly string[]
  ) {
    super(
      `Dependency '${dependency}' is ambiguous: ${candidates.length} registered plugins share that name ` +
        `(${candidates.join(', ')}). Rename one of them or drop the duplicate registration.`
    );
    this.name = 'AiaoRxPluginAmbiguousDependencyError';
    Object.setPrototypeOf(this, AiaoRxPluginAmbiguousDependencyError.prototype);
  }
}
