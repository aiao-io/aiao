/**
 * @fileoverview 版本化域（tracked / untracked）的**唯一**一份清单（epic-006「版本化域」、FR-046）。
 *
 * @remarks
 * raw 通道的 4 步判定、批量写门禁、四个捕获挂载点问的都是这一份。散成两份的代价不是不一致
 * 的编译错误，而是某个实体在一条写入口上进版本控制、在另一条上不进——而 epic-006「版本化域」
 * 第二条硬规则恰恰禁止这件事。
 *
 * **默认 tracked。** 判据是「净变化能否由 HEAD + `WorkingTreeEntry` 重放」，一个没被登记过的
 * 新实体当然能重放。反过来的默认值会让任何人新加一个实体时，它的改动悄悄不进提交——这种漏
 * 没有报错形态，只表现为「我明明改了，commit 说没有变更」。
 *
 * **untracked 只有四类**（spec.md 把「新增一类必须先改 epic-006 该节」写成了硬规则）：
 * QueryCache 实体、簿记字段、插件登记的派生索引列、关闭变更日志（`log: false`）的实体。粒度各不相同——
 * 第一、四类是**整实体**，第二类是**全域字段**，第三类是**按表登记的字段**——所以它们不能压成一个集合。
 *
 * 第四类不是新开的豁免，而是把既成事实写进清单：`log: false` 的实体不写 `rx_change`，挂载点 1 读的
 * 变更日志增量里本来就没有它，分支投影与历史也看不见它。清单判它 tracked 的话，批量写与 raw 写按版本化表
 * 被拦，事务写却静默放行——正是上面那条硬规则禁止的形态。
 *
 * **判定看不见来源。** 两个判定函数都只收实体名（与字段名），收不到入口、意图或 `origin`。
 * `origin='remote_sync'` 因此**不是** untracked：它是 tracked 实体的一次净变化，只是作者不是
 * 本地用户。把它当豁免最省事，代价是一次 pull 之后 HEAD 与工作树永久对不上，且不可见、不可恢复。
 */

import { AiaoRxError, AiaoRxMixedVersionedCacheTransactionError, ENTITY_BOOKKEEPING_FIELDS, SyncType } from '@aiao/rx';

/**
 * 第二类 untracked：实体行上的簿记字段，**全域**豁免
 *
 * @remarks
 * 豁免依据是「这个列不表达用户意图」，与实体有没有被登记无关——所以它是一个全域集合，
 * 而不是按表登记的。回填它们是对实体行的 UPDATE，但不构成业务净变化。
 *
 * **为什么没有「同步水位」那一项**：spec.md 的三元组写作「`remoteId`、同步水位、审计时间」，
 * 但本仓库里同步水位存在 `rx_sync`（系统表，按目标类别就已经不进版本化域），**业务实体行上
 * 没有任何水位列**。给一个不存在的列名（`syncedAt` 之类）占位不是保守而是开洞：它今天豁免不了
 * 任何东西，却在有人把这个名字用作业务字段的那一天让该字段静默退出版本控制。真出现按行水位时，
 * 在这里补一项并补一条用例即可——那时它才有可豁免的对象。
 *
 * **为什么不含 `createdBy` / `updatedBy`**：spec.md 写的是审计**时间**。审计主体是谁写的，
 * 与「写了什么」同属一次真实的净变化；把它并进来等于让「换个人改同一个值」不进提交。
 *
 * **为什么不含 `id`**：主键是行的身份不是它的簿记。豁免它意味着改主键不算变化。
 *
 * 清单本身是核心的 `ENTITY_BOOKKEEPING_FIELDS`（同一个引用）：历史插件的分支对比与合并预览按同一份
 * 不把这些列算作差异，两处各写一份迟早会分叉。
 */
export const UNTRACKED_BOOKKEEPING_FIELDS: readonly string[] = ENTITY_BOOKKEEPING_FIELDS;

/** {@link UNTRACKED_BOOKKEEPING_FIELDS} 的查表形态，避免每次判定都线性扫一遍。 */
const BOOKKEEPING_FIELD_SET: ReadonlySet<string> = new Set(UNTRACKED_BOOKKEEPING_FIELDS);

/**
 * 实体在版本化域中的归类
 *
 * @remarks
 * 只有两个取值，因为「部分 tracked」表达不了：一个实体要么它的净变化能被重放，要么不能。
 * 字段粒度的豁免由 {@link VersionedDomain.isUntrackedField} 负责，不在这一层。
 */
export type VersionedEntityClass = 'tracked' | 'untracked';

/**
 * 构造版本化域所需的单个实体登记
 *
 * @remarks
 * 四个必填项分别对应判定的三个平面：`entityName` 与 `namespace` 合起来是调用方在实体层问的
 * 身份，`physicalTableNames` 是 raw 判定在 SQL 里看到的名字，`syncType` 决定第一类 untracked。
 * 少任何一个都会逼下游自己去元数据里再查一次，而那正是「第二份清单」的开始。可选的 `log` 决定第四类，
 * `derivedIndexColumns` 是第三类的登记口。
 */
export interface VersionedDomainEntityInput {
  /** 实体名（`@Entity({ name })`），大小写敏感 */
  readonly entityName: string;

  /**
   * 该实体的命名空间（`@Entity({ namespace })`）
   *
   * @remarks
   * 必填而不是省略时当 `'public'`：它是登记的身份键的一半（`public:Post`），与核心
   * `isSystemEntity()` 用的那把键同形。留个默认值的话，两个命名空间下的同名实体会撞成一条登记。
   */
  readonly namespace: string;

  /**
   * 这张表在**本后端**发出的 SQL 里可能被写成的全部名字
   *
   * @remarks
   * 由 {@link AiaoRxAdapterLocalBase.physicalTableNames} 给出，域一个字都不猜。SQLite 家族没有
   * schema，命名空间被折进名字本身（`public$post`），而那是它们**唯一**能用的表名；PGlite 有真
   * schema，`"public"."post"` 在 raw 判定的限定剥离一步里已经回到逻辑名。让域按 `'$'` 自己拼一份
   * 的话，规则就有了第二份——第二份不会因为原件改了而报错，只会开始认不出某张受版本控制的表，
   * 于是 raw 门禁对它**静默放行**。
   *
   * 构造时归一化成小写并去重；空清单（或只有空白名）直接抛，见 {@link buildVersionedDomain}。
   */
  readonly physicalTableNames: readonly string[];

  /** 该实体的同步策略；{@link SyncType.QueryCache} 即第一类 untracked */
  readonly syncType: SyncType;

  /**
   * 该实体写不写变更日志（`@Entity({ log })`）；`false` 即第四类 untracked
   *
   * @remarks
   * 缺省按 `true`，与核心实体元数据的默认值一致：判据是**显式声明**的 `log: false`，不是「没写 log」。
   * 关掉变更日志的实体不产生 `rx_change`，捕获、分支投影、历史与同步推送都建在它上面，一个也看不见这张表。
   */
  readonly log?: boolean;

  /**
   * 插件在**这张业务表上**静态声明的派生索引列（第三类 untracked）
   *
   * @remarks
   * 按表登记而不是并进全域集合：压成一个集合会让登记在 A 表上的列名在 B 表上一并豁免，
   * 而这个集合是插件可以往里写东西的。
   */
  readonly derivedIndexColumns?: readonly string[];
}

/**
 * 版本化域在**表 / 列**平面上的投影，也就是 raw 写判定消费的那个端口
 *
 * @remarks
 * 成员刻意只有两个：raw 判定拿到的是一条 SQL，它认得的只有表名和列名，不认得实体名，
 * 更不认得「QueryCache」这个概念——它只看表在不在集合里。端口开宽了，判定就会开始按实体
 * 语义分支，于是同一件事在实体平面与表平面各有一套判据。
 */
export interface VersionedDomainView {
  /**
   * 全部 tracked 实体的**可寻址表名**集合，小写、无引号、无点号 schema 限定
   *
   * @remarks
   * 放实体名的话，`UPDATE post` 永远命不中 `Post`，整条 raw 防线静默失效。
   *
   * 名字来自适配器（{@link VersionedDomainEntityInput.physicalTableNames}），一张表通常有两个：
   * 逻辑表名（`post`）与 SQLite 家族折叠命名空间之后的物理表名（`public$post`）。两个都要，
   * 因为 6 个 v1 后端分两种物理形态——PGlite 有真 schema，表引用是 `"public"."post"`，判定切掉
   * 点号限定之后回到 `post`；另外 5 个 SQLite 家族后端**没有** schema，命名空间被折进名字本身，
   * 而那是它们**唯一**能用的表名。只登记逻辑名的话，raw 门禁在 5/6 的后端上整条失效：用户用后端
   * 唯一可用的表名就能把版本化业务表写穿，捕获链一无所知，冷重放从此对不上。
   *
   * 登记别名而不是让判定按 `$` 切一刀：`_fts_public$post`（rx-plugin-search 的影子表，
   * spec.md 明列的域外目标）切完正好等于 `post`，于是一条本该放行的写开始报错。
   * 判定那一侧继续只做集合成员判定，多一种物理形态由**写表的那个适配器**多报一个名字。
   */
  readonly versionedTables: ReadonlySet<string>;

  /**
   * 取某张表上不构成业务净变化的列集合
   *
   * @param table - 表名；大小写不敏感
   * @returns 该表的全域簿记字段 ∪ 它自己登记的派生索引列
   */
  untrackedFieldsOf(table: string): ReadonlySet<string>;
}

/**
 * 一个事务单元内的 QueryCache / 其余实体混用守卫
 *
 * @remarks
 * 只分两边：QueryCache 实体，与其余全部实体（版本化实体与关闭变更日志的实体）。拒绝混用的理由是写路径
 * 不可调和——QueryCache 先写远端再落可丢弃的缓存，其余实体写本地事务——而关闭变更日志的实体与版本化
 * 实体同走本地事务、同提交同回滚，混在一起没有这个问题。核心的 `isQueryCacheBatch` 按同一条线分两边。
 *
 * **流式的，不预知未来**：第 5 次操作才暴露混用就在第 5 次抛，前 4 次正常返回。
 * 要求守卫提前知道后面会写缓存实体，就等于要求调用方预先声明整个事务的操作集——
 * spec.md 场景 7 明确排除了这个前提。
 */
export interface VersionedTransactionGuard {
  /**
   * 登记本事务内的一次实体操作
   *
   * @param entityName - 被操作实体的名字
   * @throws {@link MixedVersionedCacheTransactionError} 本次登记使事务同时含 QueryCache 与其余实体时
   */
  record(entityName: string): void;
}

/**
 * 版本化域的完整视图：表 / 列平面（继承自 {@link VersionedDomainView}）加上实体平面
 *
 * @remarks
 * 继承而不是并列两个接口：两者形状分叉时，把 {@link VersionedDomain} 当
 * {@link VersionedDomainView} 传的那一行先编译失败，而不是等到有人在 raw 判定那边照抄出第二份清单。
 */
export interface VersionedDomain extends VersionedDomainView {
  /**
   * 这个库登记过这个实体吗
   *
   * @param entityName - 实体名
   * @param namespace - 已知时按身份精确匹配；省略时按裸名匹配任意一条登记
   * @returns 至少命中一条登记时为 `true`
   *
   * @remarks
   * 与 {@link classifyEntity} 分开一个成员，是因为两者回答的不是同一个问题：归类对未登记的
   * 实体给的是**默认值**（`'tracked'`），分辨不出「登记过且是 tracked」与「压根没登记」。
   * 而捕获那一侧恰恰要靠这个差别判系统表——域认得的名字必定是业务实体（建域时系统表已被摘出去），
   * 于是「域里有」本身就是「它不是系统表」的证明，系统表名单只对域不认得的名字才有发言权。
   */
  hasEntity(entityName: string, namespace?: string): boolean;

  /**
   * 这个实体进不进版本控制
   *
   * @param entityName - 实体名
   * @param namespace - 已知时按身份精确匹配；省略时按裸名匹配（见 remarks）
   * @returns 登记为 {@link SyncType.QueryCache} 或关闭变更日志（`log: false`）时为 `'untracked'`，其余一律 `'tracked'`
   *
   * @remarks
   * 未登记的实体是 `'tracked'`——这是「四类之外一律版本化」的落地形态。**命名空间对不上也算未登记**，
   * 不退回裸名那一条：退回去等于把 `namespace` 降格成提示，于是另一个命名空间下的同名实体
   * 会继承一份与它毫无关系的归类。
   *
   * 裸名（挂载点 4 只有实体名，`AiaoRxAdapter.upsertMany()` 的契约里就没有命名空间）撞上多条
   * 登记时，只有它们**一致**才作数；给出不同答案就回落到 `'tracked'`。含糊时判 untracked
   * 会让其中那张业务表静默退出版本控制，而 tracked 是可发现、可修的那个方向。
   */
  classifyEntity(entityName: string, namespace?: string): VersionedEntityClass;

  /**
   * 这个字段的变化构不构成业务净变化
   *
   * @param entityName - 实体名
   * @param field - 实体属性名
   * @param namespace - 已知时按身份精确匹配；省略时按裸名匹配，口径同 {@link classifyEntity}
   * @returns 命中四类 untracked 中任意一类时为 `true`
   */
  isUntrackedField(entityName: string, field: string, namespace?: string): boolean;

  /**
   * 开一个事务级的混用守卫
   *
   * @returns 与其他守卫互不影响的新实例
   *
   * @remarks
   * 每次调用都给新实例：守卫持有的是**某一个事务**的已见类别，共享一个实例会让一个事务的
   * 混用污染下一个。
   */
  createTransactionGuard(): VersionedTransactionGuard;
}

/**
 * QueryCache 实体与其余实体混进了同一个事务单元
 *
 * @remarks
 * 继承既有的 {@link AiaoRxMixedVersionedCacheTransactionError} 而不是另起一个类：spec.md 指定
 * 承载者就是它，既有的 `catch` 分支与 `instanceof` 判断因此继续命中，`cacheEntities` /
 * `versionedEntities` 两个数组照常可读。这里加的是**流式守卫才知道的东西**——撞上的是哪两个
 * 实体。父类的数组形态服务于「整批扫一遍再报」的批量路径，那条路径上没有「第几次操作撞的」
 * 这个概念。两个字段沿用父类的两边命名：「versioned」一边是 QueryCache 之外的全部实体，
 * 与核心 `isQueryCacheBatch` 的分法一致。
 *
 * 抛出即回滚整个事务：两者写语义不可调和（其余实体写本地事务，QueryCache 实体
 * 先写远端再落可丢弃缓存），同批只会得到「一半进了本地事务、一半先去了远端」。回滚由适配器保证
 * （throw ⇒ rollback），不由本类负责。
 */
export class MixedVersionedCacheTransactionError extends AiaoRxMixedVersionedCacheTransactionError {
  /**
   * 只由 `createTransactionGuard()` 在**另一边的实体刚出现**的那一刻构造。
   *
   * @remarks
   * 两个参数取的是各自**先撞上的那一个**，不是全集（理由见 `createTransactionGuard`）。
   * 转交父类时各自包成单元素数组：父类那两个数组的形状服务于「整批扫一遍再报」的批量路径，
   * 而流式守卫这边根本没有全集可交。
   */
  constructor(
    /** 本事务内先撞上的非 QueryCache 实体名 */
    readonly versionedEntityName: string,
    /** 本事务内先撞上的 QueryCache 实体名 */
    readonly cacheEntityName: string
  ) {
    super([cacheEntityName], [versionedEntityName]);
    this.name = 'MixedVersionedCacheTransactionError';
    Object.setPrototypeOf(this, MixedVersionedCacheTransactionError.prototype);
  }
}

/** 归一化表名：raw 判定对**语句**做词法归一，域这边只负责让自己的拼写唯一。 */
const normalizeTable = (table: string): string => table.toLowerCase();

/**
 * 把适配器报的物理表名归一化、去重，并拒绝空答案
 *
 * @param input - 单条登记
 * @returns 归一化、去重后的物理表名；至少一个
 * @throws AiaoRxError 清单为空，或归一化之后一个非空名字都不剩时
 *
 * @remarks
 * **一个字都不替适配器猜。** 折叠命名空间是 SQLite 家族的规则，属于写表的那一方；在这里按
 * `'$'` 重拼一遍就是第二份规则，而第二份不会因为原件改了而报错，只会开始认不出某张受版本控制
 * 的表——raw 门禁于是对它静默放行。
 *
 * **空清单抛而不是当成「这张表没有物理形态」。** 空清单会让一张 tracked 表在
 * {@link VersionedDomainView.versionedTables} 里一个名字都没有，于是 raw 判定对它的每一条写都落
 * `out_of_domain` 放行——正是这次改动要堵的那个洞，只是换了个来路。交空清单的适配器是坏的，
 * 但坏在它那一侧；这里的责任只是**不把它的空答案当成结论**。
 */
function normalizePhysicalTableNames(input: VersionedDomainEntityInput): readonly string[] {
  const names = [...new Set(input.physicalTableNames.map(name => normalizeTable(name.trim())).filter(Boolean))];
  if (names.length === 0) {
    throw new AiaoRxError(
      `实体 ${identityKey(input.namespace, input.entityName)} 没有报出任何物理表名，` +
        `无法判定针对它的 raw 写是否绕过捕获。请检查适配器的 physicalTableNames() 实现。`
    );
  }
  return names;
}

/**
 * 实体身份键，形如 `public:Post`
 *
 * @remarks
 * 与核心 `isSystemEntity()` 用的那把键同形（`namespace:name`）：两处判的是同一件事的两面，
 * 键形分叉会让「域里的 `public:Commit`」与「系统表里的 `rx:Commit`」需要各自的比对写法。
 */
const identityKey = (namespace: string, entityName: string): string => `${namespace}:${entityName}`;

/** 构造期算好的每实体信息，三个判定函数共用，避免在判定里重复查两张表。 */
interface EntityRecord {
  readonly entityName: string;
  readonly entityClass: VersionedEntityClass;
  /** 第一类：混用守卫只按它分两边，第四类与版本化实体同在本地写那一边。 */
  readonly queryCache: boolean;
  readonly tableNames: readonly string[];
  readonly derivedIndexColumns: ReadonlySet<string>;
}

/** 把一条登记折成 {@link EntityRecord}。 */
function toEntityRecord(input: VersionedDomainEntityInput): EntityRecord {
  const queryCache = input.syncType === SyncType.QueryCache;
  return {
    entityName: input.entityName,
    entityClass: queryCache || input.log === false ? 'untracked' : 'tracked',
    queryCache,
    tableNames: normalizePhysicalTableNames(input),
    derivedIndexColumns: new Set(input.derivedIndexColumns ?? [])
  };
}

/**
 * 按裸名聚合登记：同一个实体名可能被多个命名空间各登记一条。
 *
 * @param records - 按身份键控的全部登记
 * @returns 实体名 → 该名字下的全部登记（通常只有一条）
 *
 * @remarks
 * 建成「名字 → 一条登记」的话，后登记的那条会把先登记的覆盖掉，于是「谁先登记」决定了另一个
 * 实体进不进版本控制——顺序敏感，且没有报错形态。留成数组，含糊由判定那一侧显式处理。
 */
function collectRecordsByEntityName(records: ReadonlyMap<string, EntityRecord>): ReadonlyMap<string, EntityRecord[]> {
  const byEntityName = new Map<string, EntityRecord[]>();
  for (const record of records.values()) {
    const bucket = byEntityName.get(record.entityName) ?? [];
    bucket.push(record);
    byEntityName.set(record.entityName, bucket);
  }
  return byEntityName;
}

/**
 * 按表聚合派生索引列：同一张表可能由多条登记（或多个插件）各加一批。
 *
 * @remarks
 * 逐个别名都建一份索引，否则列级豁免只在逻辑表名上成立——SQLite 家族上一条只改审计时间的
 * 簿记写会被第 4 步拦成 `commit_capability_mismatch`，而那是在**拦错了人**。
 */
function collectDerivedColumnsByTable(records: ReadonlyMap<string, EntityRecord>): ReadonlyMap<string, Set<string>> {
  const byTable = new Map<string, Set<string>>();
  for (const record of records.values()) {
    for (const tableName of record.tableNames) {
      const columns = byTable.get(tableName) ?? new Set<string>();
      for (const column of record.derivedIndexColumns) columns.add(column);
      byTable.set(tableName, columns);
    }
  }
  return byTable;
}

/**
 * 从实体登记算出版本化域
 *
 * @param entities - 全部已登记实体；**不会被修改**
 * @returns 一份与输入顺序无关、可重复构造出逐项相等结果的域视图
 * @throws AiaoRxError 某条登记报不出任何物理表名时
 *
 * @remarks
 * 纯函数：同一份输入构造两次，两份清单逐项相等，且传进来的数组与其中的对象都不被改动——
 * 下游判定拿到的是域的**视图**，域自己在构造之后也不再变。
 *
 * 表名在这里统一归一化成小写，于是「归一化」这件事在整条链上只有两处：域构造（对登记）
 * 与 raw 判定（对语句）。交给六个适配器各自归一化的话，它们只需要有一份写松，整条防线就有洞。
 *
 * 每张 tracked 表的可寻址名字由**适配器**报（见 {@link VersionedDomainEntityInput.physicalTableNames}），
 * 通常两个：逻辑名与 SQLite 家族的物理名。域不猜、判定也不猜——判定那一侧没有命名空间可比对，
 * 只能按前缀猜，猜宽了误伤 FTS 影子表，猜窄了就是那个洞；而域这边猜出来的是第二份规则，
 * 原件改了它不会报错，只会开始算错。
 *
 * 一条登记报不出任何名字时**抛**，见 {@link normalizePhysicalTableNames}。
 *
 * 登记按**身份**（`namespace:entityName`）索引，另建一份裸名索引供只有实体名的调用点用
 * （`AiaoRxAdapter.upsertMany()` 这一层的契约里没有命名空间）。裸名撞车时不挑一条当代表——
 * 挑哪条都得靠登记顺序，而顺序是 `config.entities` 的书写顺序，改一行无关代码就会换答案。
 * 撞车交由判定那一侧显式按「全体一致才作数」处理。
 *
 * @example
 * ```ts
 * const domain = buildVersionedDomain([
 *   { entityName: 'Post', namespace: 'public', physicalTableNames: ['post', 'public$post'],
 *     syncType: SyncType.Full, derivedIndexColumns: ['title_norm'] },
 *   { entityName: 'ProductCache', namespace: 'public', physicalTableNames: ['productcache'],
 *     syncType: SyncType.QueryCache },
 *   { entityName: 'FileMeta', namespace: 'storage', physicalTableNames: ['file_meta'],
 *     syncType: SyncType.None, log: false }
 * ]);
 *
 * domain.classifyEntity('Post');                     // 'tracked'
 * domain.classifyEntity('ProductCache');             // 'untracked'
 * domain.classifyEntity('FileMeta');                 // 'untracked' —— 关闭了变更日志
 * domain.classifyEntity('Post', 'shop');             // 'tracked' —— 没这条登记，按默认值
 * domain.hasEntity('Post', 'shop');                  // false —— 与上一行的区别就在这里
 * domain.isUntrackedField('Post', 'title_norm');     // true —— 登记过的派生列
 * domain.isUntrackedField('Comment', 'title_norm');  // false —— 别的表的同名列不跟着豁免
 * ```
 */
export function buildVersionedDomain(entities: readonly VersionedDomainEntityInput[]): VersionedDomain {
  const records = new Map<string, EntityRecord>(
    entities.map(input => [identityKey(input.namespace, input.entityName), toEntityRecord(input)])
  );
  const byEntityName = collectRecordsByEntityName(records);
  const derivedByTable = collectDerivedColumnsByTable(records);
  const versionedTables = new Set(
    [...records.values()].filter(record => record.entityClass === 'tracked').flatMap(record => record.tableNames)
  );

  /** 命中的登记：带命名空间时精确一条（不中就是空），裸名时是该名字下的全部登记。 */
  const recordsFor = (entityName: string, namespace?: string): readonly EntityRecord[] => {
    if (namespace === undefined) return byEntityName.get(entityName) ?? [];
    const record = records.get(identityKey(namespace, entityName));
    return record ? [record] : [];
  };

  const hasEntity = (entityName: string, namespace?: string): boolean => recordsFor(entityName, namespace).length > 0;

  const classifyEntity = (entityName: string, namespace?: string): VersionedEntityClass => {
    const matches = recordsFor(entityName, namespace);
    if (matches.length === 0) return 'tracked';
    return matches.every(record => record.entityClass === 'untracked') ? 'untracked' : 'tracked';
  };

  const untrackedFieldsOf = (table: string): ReadonlySet<string> =>
    new Set([...UNTRACKED_BOOKKEEPING_FIELDS, ...(derivedByTable.get(normalizeTable(table)) ?? [])]);

  const isUntrackedField = (entityName: string, field: string, namespace?: string): boolean => {
    if (classifyEntity(entityName, namespace) === 'untracked') return true;
    if (BOOKKEEPING_FIELD_SET.has(field)) return true;
    const matches = recordsFor(entityName, namespace);
    return matches.length > 0 && matches.every(record => record.derivedIndexColumns.has(field));
  };

  // 裸名口径同 classifyEntity：撞上的登记全体都是 QueryCache 才算，含糊就站在本地写那一边。
  const isQueryCache = (entityName: string): boolean => {
    const matches = recordsFor(entityName);
    return matches.length > 0 && matches.every(record => record.queryCache);
  };

  return {
    versionedTables,
    untrackedFieldsOf,
    hasEntity,
    classifyEntity,
    isUntrackedField,
    createTransactionGuard: () => createTransactionGuard(isQueryCache)
  };
}

/**
 * 造一个流式混用守卫
 *
 * @param isQueryCache - 按裸名判一个实体是不是 QueryCache
 * @returns 只记住「已见的第一个非 QueryCache 实体」与「已见的第一个 QueryCache 实体」的守卫
 *
 * @remarks
 * 只记第一个而不是两份全集：错误要回答的是「哪两个实体撞上的」，而不是「这个事务碰过哪些
 * 实体」。攒全集意味着守卫的内存随事务长度增长，却不会让错误信息更有定位价值。
 */
function createTransactionGuard(isQueryCache: (entityName: string) => boolean): VersionedTransactionGuard {
  let versioned: string | undefined;
  let cache: string | undefined;

  return {
    record(entityName: string): void {
      if (isQueryCache(entityName)) cache ??= entityName;
      else versioned ??= entityName;
      if (versioned !== undefined && cache !== undefined) {
        throw new MixedVersionedCacheTransactionError(versioned, cache);
      }
    }
  };
}
