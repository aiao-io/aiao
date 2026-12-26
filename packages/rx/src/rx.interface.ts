import { EntityType } from './entity/entity.interface.js';
import { SyncOptions } from './entity/metadata-options.interface.js';
import type { EntityStorageOverride } from './entity/storage-override.js';
import type { EntitySyncOverride } from './entity/sync-override.js';
import type { AiaoRxIdentity } from './system/identity-binding.js';
import type { MigrationExecutor } from './transaction/transaction-executor.interface.js';

/**
 * @fileoverview AiaoRx 配置层公共契约
 *
 * 本文件只放**类型层**的形状 —— 实现细节（连接、迁移、插件等）由对应
 * 子模块负责。`AiaoRx` 单例（见 `./AiaoRx.ts`）在 `init()` 时消费这些类型；
 * 业务方修改 `context` 也会沿用同样的字段语义。
 */

/**
 * 升级脚本
 *
 * 同一个 `name` 在历史里只能被记录一次；重复执行同名迁移会被跳过。
 * `name` 用作 `AiaoRxMigration` 表的主键，所以**不可改名**。
 */
export interface MigrationType {
  /**
   * 迁移名，全库唯一
   */
  name: string;
  /**
   * 向前迁移。
   *
   * @param executor - 本次迁移所在事务的执行器
   *
   * @remarks
   * `up()` 是**唯一**能在事务体内运行的用户代码。迁移里的所有数据写入必须经
   * `executor.getRepository(X)` / `executor.query()` 发出 —— 直接 `entity.save()` 或
   * `adapter.query()` 会落回适配器队列，而队列的唯一槽位正被本次迁移所在的事务占用，
   * 于是永久挂起（设计见 `code-reviews/transaction-executor-design.md` 裁决④）。
   *
   * 形参可以省略（TS 允许形参更少的实现），不写数据的迁移无需关心它。
   *
   * 要给新字段回填，先调 {@link MigrationExecutor.addColumn} 补上这一列；要给新实体写数据，先调
   * {@link MigrationExecutor.ensureSchema} 建表。
   */
  up(executor: MigrationExecutor): Promise<void>;
  /**
   * 向后回滚
   *
   * @remarks
   * 当前 AiaoRx 暂不主动触发 `down()`；保留它是为未来的"反向迁移"做准备，
   * 业务方应当实现幂等的回滚路径，便于分支合并时撤销未完成的变更。
   */
  down(): Promise<void>;
}

/**
 * AiaoRx 环境上下文
 *
 * 用于把"全局环境变量"在 AiaoRx 单例内共享；字段都是**可选**的——
 * 没填的字段同步代码会以 `undefined` 跳过（典型场景：未登录状态下没有 `userId`）。
 */
export interface AiaoRxContext {
  /**
   * 当前登录用户 ID
   *
   * 适配器写实体行时用它填 `createdBy` / `updatedBy` 审计字段（实体声明了这两列才写）。
   * 同步不按它做行级过滤；只同步一部分行要用 `SyncType.Filter` 的 `remote.filter()`。
   */
  userId?: string;

  /**
   * 客户端唯一 ID
   *
   * @remarks
   * **强烈不建议业务方手动写入**：`AiaoRx.init()` 在 `clientId` 缺省时
   * 自动生成 UUID，之后每次重新连接本地库都换一个新的，与刷新页面后的新实例一样。
   * 要用它时现读 `rx.context.clientId`，不要存下来。手动赋值的字符串若与他
   * tab 冲突，pull/push 的"自己消息过滤"会失效，导致本 tab 把自己刚推送
   * 的变更误判成他人变更再拉回来。
   *
   * 重新连接（或刷新页面）之后，已经推上去但没收到回执的那一批会带着新编号再推一次，服务端认不出是重推，
   * 可能盖掉别人在这期间的修改。重新连接后用 `sync()` 先拉后推，不要直接 `push()`。
   *
   * 应用自己指定的编号不会被改动。服务端按「`clientId` + 本机变更编号」给推送去重，本地库被删掉
   * 或从备份恢复之后变更编号会重新数，应用要在重新连接之前把 `rx.context.clientId` 改成一个没用过的值；
   * 不换的话，新写入会被当成已经推送过，以前推送过的变更也拉不回来。
   */
  clientId?: string;
}

/**
 * 本库所属的作用域（US-039）
 *
 * @remarks
 * 按团队、租户或项目分库时，库里每一行都属于同一个作用域。实体声明 `access: { scope: 'database' }`，
 * 写判定就按这个键查授权快照（`rx.grants`），不必给每个实体加一列只为承载作用域。
 *
 * @example
 * ```typescript
 * new AiaoRx({ dbName, access: { scope: `team:${teamId}` }, entities: [Asset], sync });
 * ```
 */
export interface AiaoRxAccessOptions {
  /** 库级作用域键，非空字符串，如 `'team:<teamId>'`；与授权快照里的作用域键逐字比对 */
  readonly scope: string;
}

/**
 * AiaoRx 顶层配置
 *
 * `AiaoRx` 构造器消费的形状。**dbName + entities** 是初始化前置条件，
 * 其余字段缺省时走合理兜底：没有 `migrations` 等同于空数组；
 * `sync` 必填是因为不同步的 AiaoRx 几乎无业务价值。
 */
export interface AiaoRxOptions {
  /**
   * 数据库名称
   *
   * @remarks
   * 同一物理 SQLite 文件的命名空间。AiaoRx 会自动追加 `@<RX_DB_NAME_SUFFIX>`
   * 后缀以避免版本演进时与旧库冲突 —— 业务方传进来的就是用户可读的"逻辑名"。
   */
  dbName: string;

  /**
   * 所有实体
   *
   * 列表里**同一类型只能出现一次**；装饰器会去重但不保证顺序。
   * 多对多中间表（见 `./entity/many-to-many-entity.ts`）不需要出现在这里，
   * `SchemaManager.init()` 会在解析关系时自动追加。
   */
  entities: EntityType[];

  /**
   * 是否启用多个 JavaScript realm 之间的数据库事件协调。
   *
   * @remarks
   * 默认 `true`，通过 `BroadcastChannel` 与 Web Locks 协调多个浏览器 tab。
   * 微信小程序逻辑层只有单 realm 且没有这些 Web API，必须显式设为 `false`。
   */
  multiInstance?: boolean;

  /**
   * 别的上下文要移除本库的存储时（US-042 `removeAiaoRxIdentityData()`），本实例放不放开连接。
   *
   * @returns `true`（或不给本回调）：本实例随即断开（`disconnectAll()`），移除方等所有上下文都断开后才删；
   *   `false`：不放开，移除方整次拒绝并说明是哪个库，一个库都不删。回调抛错按 `false` 处理
   *
   * @remarks
   * 只在连着的时候、且 {@link AiaoRxOptions.multiInstance} 不为 `false` 时应答。应用在这里拦下未保存的输入，
   * 或在放开之前把页面切到「数据已从此设备移除」的说明。断开之后再连，连上的是一个新建的空库。
   */
  onStorageReleaseRequest?: () => boolean | Promise<boolean>;

  /**
   * 只读实例
   *
   * @remarks
   * 为 `true` 时，公开写入口（`Repository.create/update/remove/reorder`、`EntityManager` 的批量写与
   * `notifyExternalUpdate`、实体实例的 `save()` / `remove()`）在写权限判定之前抛 {@link AiaoRxReadOnlyError}。
   * 与 US-027 的权限一样只是快速失败：适配器与执行器层不判定。默认 `false`。
   *
   * 只读实例被当作可写实例旁边的视图：一个实体类同时登记在两者上时（核心系统实体每个实例都登记），
   * `AiaoRxBranch.find()` 这类静态调用落到可写的那个，不再报多实例。
   *
   * 无上下文的裸构造走同一条解析：在只读实例的代码里 `new AiaoRxBranch()` 再 `save()`，实体归的是可写实例，
   * 写会落进**它的**库，只读实例的写防线看不见这一笔。要在只读实例上建实体，经它的
   * `entityManager.instantiate()` / `createEntityRef()`。
   */
  readOnly?: boolean;

  /**
   * 升级脚本
   *
   * 按 `name.localeCompare` 顺序执行，已存在的会被跳过；
   * 与 `AiaoRxMigration` 表的记录做幂等控制。
   */
  migrations?: MigrationType[];

  /**
   * 默认的同步配置
   *
   * 各仓库的 {@link SyncType} 会从这里继承，未声明的字段落到全局兜底。
   */
  sync: SyncOptions;

  /**
   * 本实例对指定实体的同步配置覆盖
   *
   * @remarks
   * 生效优先级：**本条覆盖 > 实体装饰器的 `sync` > 上面的默认 `sync`**。每条覆盖提供完整的
   * `SyncOptions`，选中后整体替换，不做字段合并。覆盖只属于本实例，不修改实体元数据，
   * 同一实体类可以在不同实例里走不同策略（如浏览器 QueryCache、服务端纯本地）。
   *
   * 构造时校验并快照：目标必须是 `entities` 里的业务实体（系统表、自动生成的中间实体、
   * 未注册实体都拒绝），同一实体不能出现两次，`sync` 必须满足所选 `type` 的必填项（Full /
   * Filter / QueryCache 两侧都要，Filter 要 `remote.filter` 函数）；违规抛
   * {@link AiaoRxSyncOverrideError}。之后改动传入的对象不影响本实例。
   *
   * 覆盖不创建适配器、不安装插件：适配器仍只从默认 `sync` 注册，覆盖里某侧的适配器名
   * 必须与默认 `sync` 同侧一致；覆盖里的 QueryCache 等策略照常要求库级两侧适配器与对应插件。
   */
  syncOverrides?: readonly EntitySyncOverride[];

  /** 本实例的只读生成列与非唯一加速索引；构造时校验快照，不改实体类元数据。 */
  entityStorage?: readonly EntityStorageOverride[];

  /**
   * 本地库所属的身份（US-035）
   *
   * @remarks
   * 声明之后，本库绑定这个身份：
   *
   * - **打开时核对**：库里记着它属于谁，对不上就拒绝连接并抛 `AiaoRxIdentityMismatchError`，一行数据都不动，
   *   离线同样生效。新库在建库时记下身份；本功能之前建的库没有绑定，第一次带身份打开时就地绑定；
   * - **与远端交换数据前核对**：同步与 QueryCache 每次碰远端之前都问远端适配器当前调用者是谁
   *   （`AiaoRxAdapterRemoteBase.callerIdentity()`），对不上就停下，一个请求都不发。
   *
   * 不声明时不启用这套机制，行为与没有这个功能时一致，包括打开一个已经绑定了某个身份的库。
   * 不提供自动改绑：身份不匹配只有一种处置，就是换到该身份自己的库，库名用
   * `getAiaoRxIdentityDatabaseName()` 按身份算。
   *
   * 构造时校验并取自有副本；两个字段都必须是非空字符串，未登录要显式写 `RX_ANONYMOUS_SUBJECT`。
   * 防的是误混，不是保密：本地库不加密时，能读浏览器存储的人仍然读得到每个身份的库。
   */
  identity?: AiaoRxIdentity;

  /**
   * 本库所属的作用域（US-039），见 {@link AiaoRxAccessOptions}
   *
   * @remarks
   * 构造时校验并取自有副本：只有 `scope` 一个键、是非空字符串，否则抛 `AiaoRxError`；之后改调用方的对象影响不到本实例。
   * 不随运行时改变，换作用域就是换库。实体声明了 `access: { scope: 'database' }` 而这里没给时，`AiaoRx.init()` 报元数据校验错误。
   */
  access?: AiaoRxAccessOptions;

  /**
   * 环境上下文
   *
   * `userId` 用来填 `createdBy` / `updatedBy` 审计字段，`clientId` 用来在同步时认出本端发出的变更。
   * 运行时可通过 `AiaoRx.context` setter 整体替换（`clientId` 会被合并保留；要换它，直接给 `rx.context.clientId` 赋值）。
   */
  context?: AiaoRxContext;
}
