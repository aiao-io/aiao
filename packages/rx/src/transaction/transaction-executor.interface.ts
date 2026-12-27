import type { EntityType } from '../entity/entity.interface.js';
import type { PropertyType } from '../entity/metadata-options.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import type { IRepository } from '../repository/repository.interface.js';
import type { AiaoRxMutationsMap, RawQueryResult } from '../rx-adapter.js';
import type { SwitchVersionActions } from '../sync-contract/VersionManager.interface.js';
import type { AiaoRxChange } from '../system/change.js';
import type { ColumnDefaults } from '../system/replayed-defaults.js';
import type { WorktreeTableSet } from '../system/worktree-table-set.js';

/**
 * 事务生命周期状态。
 *
 * @remarks
 * 终态（`committed` / `rolled-back`）之后再使用该 executor 必须抛错，不得静默降级成
 * 「开一个新事务」或「直接走队列」—— 那会让调用方以为写入仍在原子边界内。
 */
export type TransactionExecutorState = 'active' | 'committed' | 'rolled-back';

/**
 * 一次事务的作用域句柄。
 *
 * @remarks
 * **持有它 = 有权在该事务内执行；未持有 = 必须重新排队。**
 * 事务入口与正反例见 {@link AiaoRxAdapterLocalBase.transaction}；事务回调不能等待 `entity.save()`。
 * 事务身份由**对象标识**表示，不再由适配器实例上的布尔环境态（`#transaction_lock`）推断。
 *
 * 存在的理由：旧的布尔环境态跨 `await` 无法区分两类调用 —— 当时的事务体内嵌套
 * （`record.save()` → `entityManager.mutations` → `adapter.mutations`）与外部并发写
 * （QueryCache / 远端同步在事务窗口内的独立写入）。两者走同一个入口，一律按「嵌套」处理
 * 会让外部写入被卷进他人事务并跟着 ROLLBACK 一起丢失（`SQLC-001` / `PGL-001`），
 * 一律按「外部」处理又会把启动流程锁死。
 *
 * 设计见 `code-reviews/transaction-executor-design.md` §4。
 *
 * @example
 * ```ts
 * await adapter.transaction(async executor => {
 *   // 走 executor 的读写归属本事务
 *   const repository = executor.getRepository(Todo);
 *   const todos = await repository.find({ where: { combinator: 'and', rules: [] } });
 *   await repository.update(todos[0], { done: true });
 * });
 * ```
 */
export interface TransactionExecutor {
  /**
   * 事务标识，用于日志与断言。
   *
   * @remarks
   * **不要**用它判断两个 executor 是否同一个事务 —— 用对象标识（`a === b`）。
   */
  readonly id: string;

  /** 生命周期状态。 */
  readonly state: TransactionExecutorState;

  /**
   * 本事务落在哪一套业务表上：发起它的实例挂的那一套（US-314 可写检出位）
   *
   * @remarks
   * 事务内要读「当前分支」的代码用它的 `heldBranchWhere`：挂在可写检出位上时，当前分支是那套表持有的分支，
   * 不是主检出位激活的那一条。{@link tableRef} 拼物理名用的也是它。
   */
  readonly tableSet: WorktreeTableSet;

  /**
   * 在本事务内执行原始查询，不再入队。
   *
   * @param sql - SQL 语句
   * @param params - 绑定参数
   */
  query(sql: string, params?: readonly unknown[]): Promise<RawQueryResult>;

  /**
   * 把实体解析成本后端的**物理表引用**，已按方言加好引号，可直接拼进 SQL。
   *
   * @param EntityType - 实体类型
   * @returns 可直接插入 SQL 的表引用
   *
   * @remarks
   * `metadata.tableName` 是**逻辑**表名，不是任何后端的物理表名：PGlite 把 `namespace`
   * 建成 schema（`"rx"."rx_commit_capability"`），SQLite 家族把它拼成表名前缀
   * （`"rx$rx_commit_capability"`）。拿 `tableName` 直接拼 SQL 在**两边都**找不到表。
   *
   * 命名规则属于适配器，不属于本包 —— 所以由 executor 回答，而不是在 `packages/rx`
   * 里按后端分叉再抄一份。只服务 `system/sql-literal.ts` 说的那一类语句（单条、无占位符
   * 的 CAS）；普通读写走 {@link getRepository} / {@link mutations}，那里的表名由适配器
   * 自己解析，调用方不需要知道物理命名。
   */
  tableRef(EntityType: EntityType): string;

  /**
   * 在本事务内执行实体变更。
   *
   * @param options - 批量变更集合
   */
  mutations<T extends EntityType>(options: AiaoRxMutationsMap<T>): Promise<InstanceType<T>[]>;

  /**
   * 在本事务内取仓库。
   *
   * @param EntityType - 实体类型
   *
   * @remarks
   * 由该仓库发出的读写一律归属本事务，**读也一样** —— 事务体内经普通 `adapter.query()`
   * 的读会排在自己这个事务后面，造成挂起（队列并发度为 1）。
   *
   * 归属只跟着**调用入口**走，不跟着实体走：经本仓库读出或建出的实体与别处来的实体没有区别，
   * 它们的 `entity.save()` / `entity.remove()` 一律是外部调用，会重新排队、排在本事务之后——
   * 事务回调里等待它们会挂起（见类级说明）。要在本事务内写，用本仓库的 `create()` / `update()` /
   * `remove()`，或本 executor 的 {@link saveMany} / {@link removeMany} / {@link mutations}。
   *
   * @example
   * ```ts
   * await adapter.transaction(async executor => {
   *   const repository = executor.getRepository(Todo);
   *   const [todo] = await repository.find({ where: { combinator: 'and', rules: [] } });
   *   await repository.update(todo, { done: true }); // ✅ 属于本事务，回滚时一起撤销
   *   // await todo.save(); // ❌ 外部调用：排在本事务之后，回调里等它会挂起
   * });
   * ```
   */
  getRepository<T extends EntityType>(EntityType: T): IRepository<T>;

  /**
   * 在本事务内保存多个实体。
   *
   * @param entities - 待保存的实体
   *
   * @remarks
   * 与 `adapter.saveMany()` 同语义，区别只在归属：这一份属于本事务。
   * 事务体内调 `adapter.saveMany()` 是**外部调用**，会重新排队并排在本事务之后。
   */
  saveMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]>;

  /**
   * 在本事务内删除多个实体。
   *
   * @param entities - 待删除的实体
   */
  removeMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]>;

  /**
   * 在本事务内应用压缩后的变更。
   *
   * @param actions - 压缩后的变更操作集合
   * @param localChanges - 需要一并写入本地 `AiaoRxChange` 表的记录
   * @param disableTriggers - 是否禁用变更触发器（pull 等场景）
   *
   * @remarks
   * 之所以放在 executor 上而不是给 `adapter.mergeChanges()` 加一个 executor 形参：
   * 「持有 executor 才算在本事务内」这条判据必须只有**一处**。散成两处之后，
   * 「传了 executor 形参」与「调的是 executor 的方法」会各自演化出不同的边界。
   *
   * 同步链路里 4 个事务体的主力写就是它（`merge-branch` / `cleanup-expired` /
   * `pull-batch` / `pull-repository`）。
   */
  mergeChanges(
    actions: SwitchVersionActions,
    localChanges?: Omit<AiaoRxChange, 'id'>[],
    disableTriggers?: boolean
  ): Promise<void>;

  /**
   * 给旧库补列时，主表各列会给旧行什么值，从表结构里读（US-045 AC#12）。
   *
   * @param metadata - 实体元数据
   *
   * @remarks
   * 重放加字段之前的新增记录时要用。同一个事务里每张表只读一次，改过表结构之后重读。
   *
   * 适配器不实现它，就是说列上没有默认值。
   */
  columnDefaults?(metadata: EntityMetadata): Promise<ColumnDefaults>;

  /**
   * 嵌套内层工作：复用本事务，不新开，也不入队。
   *
   * @param fun - 内层工作，参数是同一个事务的 executor
   *
   * @remarks
   * 取代旧的 `runInTransaction()` —— 后者靠环境态判断「是否已在事务中」，
   * 拿它开一个语义上独立的并发事务会被静默并进当前事务。
   */
  run<T>(fun: (executor: TransactionExecutor) => Promise<T>): Promise<T>;
}

/**
 * 迁移里写明的一列。
 *
 * @remarks
 * 定义就写在迁移里，不取自当前的实体：后来的版本把这个字段改名、删掉或换了类型，已经发布的这条迁移仍照原样执行。
 * 补出来的列一律可空，旧行为空。实体现在把这一列声明成关系的外键时，按那个关系补，外键约束一起建上；
 * 声明成带常量默认值的字段、类型又没变的，默认值也设到列上，以后重放旧记录按它补，与新装的设备一致。唯一的、用在唯一索引里的不设：
 * 几行旧记录补成同一个值就撞上了。
 */
export interface MigrationColumn {
  /** 数据库里的列名；字段没有单独声明 `columnName` 时就是字段名 */
  readonly name: string;
  /** 字段类型；外键列写对端主键的类型 */
  readonly type: PropertyType;
  /** `type` 是枚举时的取值，写进取值检查；不写就没有检查 */
  readonly enum?: readonly string[];
  /** 加密字段：按密文的类型建列，没有取值检查 */
  readonly encrypted?: boolean;
}

/**
 * 应用迁移的执行器：在 {@link TransactionExecutor} 之外，还能给已有的表补一列、删一列，把还没有的表建出来。
 *
 * @remarks
 * 只有 `migrations` 里的 `up()` 拿得到它。普通事务不该改表结构，所以 {@link TransactionExecutor} 上没有这些方法。
 *
 * 用户可能跳过几个版本再升级，那时旧迁移是和最新的实体一起跑的。所以这里的方法都不拿整张表与当前实体比对，
 * 那一步留到全部迁移跑完之后。
 */
export interface MigrationExecutor extends TransactionExecutor {
  /**
   * 给已有的表补一列，并让变更触发器认得它；之后对它的写入照常进变更日志。
   *
   * @param EntityType - 这一列所在的实体
   * @param column - 列的定义，见 {@link MigrationColumn}
   * @returns 这次补上了就是 `true`；列已经有了、或表还没建时什么都不做，返回 `false`
   *
   * @remarks
   * 能安全补的字段，平台在迁移跑完之后本来就会补。要给旧行回填，或者字段必填又没有默认值时，才用它。
   *
   * 旧行由迁移回填。字段带着常量默认值的，回填就填这个默认值：旧行留空的，切走再切回来会变成默认值；
   * 唯一的可空字段没有这回事，留空的还是空。
   *
   * 按返回值决定要不要回填。有两种情况返回 `false`、旧行却还空着，回填要另外写：字段早一版就发布了，旧行已经自动补成
   * 空；表是这次升级里用 {@link MigrationExecutor.ensureSchema} 建的，后来才加的列一开始就在，前面的迁移却已经写过行。
   *
   * 表按实体现在的名字找。后来的迁移给表改过名的话，从更早的版本直接升级时这里找不到旧表：升级会在最后报错，
   * 点名这条迁移，不会悄悄跳过。实体后来停用了的，照样补列。
   *
   * 外键列也照写明的类型补；与对端主键不同的，全部迁移跑完时换成主键的类型。里面的值到那时都要找得到对端的行，否则
   * 升级失败，报错写明实体、列与行数。引用的表到那时一定有；迁移里要往它写数据，先调用 {@link MigrationExecutor.ensureSchema}。
   * 复合外键的列只补列，不建约束。
   *
   * PGlite 上调用时会先查一遍这个事务里已经写下的外键：引用的行要已经写好。
   *
   * @throws AiaoRxError 点名的是系统实体，或者适配器不支持
   *
   * @example
   * ```typescript
   * const migration: MigrationType = {
   *   name: '0002-todo-priority',
   *   async up(executor) {
   *     if (await executor.addColumn(Todo, { name: 'priority', type: PropertyType.string })) {
   *       await executor.query(`UPDATE ${executor.tableRef(Todo)} SET "priority" = 'low'`);
   *     }
   *   },
   *   async down() {}
   * };
   * ```
   */
  addColumn(EntityType: EntityType, column: MigrationColumn): Promise<boolean>;

  /**
   * 从已有的表里删掉实体不再声明的一列，连同这台设备上用到它的索引与平台的触发器；列里的值就此没了。
   *
   * @param EntityType - 这一列所在的实体；后来停用了的也行
   * @param column - 物理列名：字段写了 `columnName` 的是它，关系是外键列
   * @returns 这次删掉了就是 `true`；没有这一列、或表还没建时什么都不做，返回 `false`。表是这次升级里平台照最新的实体建的，
   * 实体又声明着同名的字段时也一样：那一列是后来的字段的。前面的迁移往这张表写过旧字段的，值会留给新字段，要由应用改
   *
   * @remarks
   * 应用用 `exportCommits()`、`importCommits()` 交换提交的，不要删列，实体里也要留着这个字段：历史里改过它的提交，
   * 全新的设备会导入不了。
   *
   * 用到这一列的索引、触发器，每台设备上可能都不一样：有的用户跳过了几个版本，有的装过全文搜索。所以在每台设备上现查，
   * 不要把别处看到的 `DROP INDEX`、`DROP TRIGGER` 抄进迁移。
   *
   * 删掉的索引里，实体仍用同一个名字声明着的，全部迁移跑完时按现在的声明建回来，唯一约束不会丢。
   * 剩下的列里已经有重复的值时建不回来，整个升级回滚，报错写明实体、索引与重复的组数。带条件的唯一索引与高级索引不建回来：
   * 实体还声明着的，在同一条迁移里删列之后自己建，否则升级以约束漂移失败。
   *
   * 要留着旧值的，先搬到别的列再删。字段只是改了名的，用 `ALTER TABLE … RENAME COLUMN`，不要删了再补。
   *
   * 表按实体现在的名字找。后来的迁移才把表改成这个名字的，从更早的版本直接升级时这里找不到旧表：到最后这一列还在，
   * 升级就报错，点名这条迁移。不补着删，因为迁移里搬旧值的语句也跳过去了。
   *
   * PGlite 上调用时会先查一遍这个事务里已经写下的外键：引用的行要已经写好。
   *
   * 应用自己的触发器（SQLite 上还有视图），建在这张表上的，或者语句里提到这张表、这一列的，不管用没用到这一列，都要在同一条迁移里
   * 先删掉，删完列再照新的结构建回来；没有先删的，报错点名。函数再调用的函数、拼出来的表名看不到，要自己检查。
   *
   * PGlite 上，这张表自己的复合外键用着这一列的，会跟着列一起删掉。实体还声明着的，这里返回 `true` 时，在同一条迁移里照现在的
   * 声明建回来；没有建回来的，全部迁移跑完时报错，整个升级回滚。返回 `false` 时不要建：表还没有，或者刚照现在的声明建好。
   *
   * @throws AiaoRxError 点名的是系统实体，适配器不支持，或者删不掉：应用自己的触发器、视图没有先删掉，生成列（PGlite 上还有视图）
   * 用着它，别的表的外键引用着它；SQLite 上还有表级约束用着的（建表时就有的布尔、枚举、JSON 字段都带着一条，复合外键也是）
   *
   * @example
   * ```typescript
   * const migration: MigrationType = {
   *   name: '0003-drop-todo-legacy',
   *   async up(executor) {
   *     await executor.dropColumn(Todo, 'legacy');
   *   },
   *   async down() {}
   * };
   * ```
   */
  dropColumn(EntityType: EntityType, column: string): Promise<boolean>;

  /**
   * 把这些实体还没有的表建出来，并按表里现有的列重建它们的变更触发器。
   *
   * @param EntityTypes - 本实例注册的业务实体；外键引用到、表还没建的实体会一起建表
   *
   * @remarks
   * 给新实体写第一批数据之前调用它；手写 `ALTER TABLE` 之后调用它，后面的写入才照新结构进变更日志。
   * 已有的表不补列，补列用 {@link MigrationExecutor.addColumn}。
   *
   * 表按最新的实体建。后来的版本给这个实体加了必填字段的话，跳过中间版本的库在这条迁移里新增就会缺值失败，
   * 所以首批数据更适合在 `connect()` 之后写。表后来改过名的，这里会按新名字先建一张空表，改名要提前到它之前。
   *
   * 新表的复合外键引用的列，要在调用之前先用 {@link MigrationExecutor.addColumn} 补到对端的表里。
   *
   * PGlite 上调用时会先查一遍这个事务里已经写下的外键：引用的行要已经写好。
   *
   * @throws AiaoRxError 实体没有在本实例注册（包括已经停用的），复合外键引用的列还没有，或者适配器不支持
   *
   * @example
   * ```typescript
   * await executor.ensureSchema([Tag]);
   * await executor.getRepository(Tag).create(Object.assign(new Tag(), { label: 'inbox' }));
   * ```
   */
  ensureSchema(EntityTypes: EntityType[]): Promise<void>;
}

/**
 * 事务回调：参数是本次事务的 executor。
 */
export type TransactionExecutorFun<T = unknown> = (executor: TransactionExecutor) => Promise<T>;

/**
 * `transaction()` 的可选项。
 */
export interface TransactionOptions {
  /**
   * 是否写事务日志（变更历史用的 transactionId）。默认 `true`。
   */
  readonly transactionLog?: boolean;
}
