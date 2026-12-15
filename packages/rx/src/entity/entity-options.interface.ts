/**
 * @fileoverview 实体级元数据选项
 *
 * 实体名称、显示名、属性 / 关系 / 索引 / 外键引用入口，以及特性开关。
 * 本文件不重新声明任何属性/关系类型——它们从 property-types、relation-types、
 * sync-options 导入，避免重复定义。
 *
 * @remarks
 * 这是「实体本身」的元数据；具体「字段」/「关系」/「同步」分别见对应子文件。
 */

import type { AiaoRxRepositoryName } from '../rx-adapter.js';
import type { ManualOrderOptions } from '../sortable/sortable.interface.js';
import type { EntityCheckMetadataOptions } from './check-constraint.js';
import type { EntityExclusionMetadataOptions } from './exclusion-constraint.js';
import type { EntityGeneratedColumnMetadataOptions } from './generated-column.js';
import type {
  EntityForeignKeyMetadataOptions,
  EntityIndexMetadataOptions,
  EntityPropertyMetadataOptions
} from './property-types.interface.js';
import type { EntityRelationMetadataOptions } from './relation-types.interface.js';
import type { SyncOptions } from './sync-options.interface.js';

/**
 * EntityMetadata 扩展特性
 *
 * @remarks
 * 核心不内置任何具体特性——`tree` 由 `@aiao/rx-plugin-tree`、`graph` 由
 * `@aiao/rx-plugin-graph` 各自经 `declare module '@aiao/rx'` 挂上来。
 * 索引签名是这条扩展路径的落点：没装对应插件的应用，元数据上连字段名都不该出现。
 */
export interface EntityMetadataFeatures {
  [name: string]: unknown;
}

/**
 * 受权限约束的写操作
 *
 * @remarks
 * 只有这三种：读不在模型里——本地库的读权限没有可执行的意义，数据已经在用户手里了。
 */
export type EntityOperation = 'create' | 'update' | 'delete';

/**
 * 规则形式的写权限：调用者在**这一行所属的作用域**上要有 `requires` 这项成员权限（US-029）
 *
 * @remarks
 * 作用域由实体的 {@link EntityAccessOptions.scope} 声明，调用者在各作用域上的权限来自授权快照
 * （`rx.grants`）。权限名只校验结构（非空字符串），不建注册表，语义归应用：Supabase 参考实现用
 * epic-015 的六项（`read` / `edit` / `comment` / `review` / `merge` / `manage`）。
 *
 * 判定点与 `'system'` 相同，是门面的公开写入口；适配器 / 执行器层的系统写（同步合并、撤销重做回放、
 * 外键级联、迁移）不判定。它是**快速失败**，不是安全边界：越权的写在本机当场被拒，不留一条注定被
 * 远端 RLS 拒绝的待推修改。
 *
 * @example
 * ```typescript
 * permissions: { update: { requires: 'edit' } }
 * ```
 */
export interface EntityOperationRule {
  /** 所需的成员权限名，非空字符串 */
  readonly requires: string;
}

/**
 * 单个写操作对谁开放
 *
 * - `'both'`：用户与系统都可以（默认）
 * - `'system'`：只许系统写，用户经门面 `Repository` 写会被拦下
 * - {@link EntityOperationRule}：用户要在行的作用域上有所需权限（US-029），要求实体声明 {@link EntityAccessOptions.scope}
 *
 * @remarks
 * 不支持 `'none'`（谁都不许写）：真正的不可变要靠 SQL 触发器兜底，门面一层挡不住同步、
 * 迁移与适配器直写，声明了也只是假象。不支持 `'user'`（只许用户、不许系统）：在分层模型里
 * 「系统」就是门面之下的适配器与执行器路径，这一层无从判断某次直写是不是「用户的意思」。
 */
export type EntityOperationPermission = 'both' | 'system' | EntityOperationRule;

/**
 * 行所属的作用域：作用域键 = `prefix` + 属性值（US-029）
 *
 * @remarks
 * `property` 必须是实体（含继承）上已声明的普通属性：`string` 或 `uuid` 类型、不可空、不加密、不是计算属性，
 * 也不是关系生成的外键列。不满足就在 `AiaoRx.init()` 报错，引擎不自动补列。
 *
 * 审计字段（`createdBy` / `updatedBy`）不能当作用域：它们可空，推送时还会被推送那一刻的身份覆盖。
 * 「仅所有者」就是作用域的特例：作用域取所有者属性、前缀 `user:`。
 */
export interface EntityAccessScopeOptions {
  /** 作用域属性名，如 `'tenantId'` */
  readonly property: string;
  /**
   * 作用域键前缀，如 `'tenant:'`
   *
   * @default ''
   */
  readonly prefix?: string;
}

/**
 * 实体的访问声明（US-029、US-039）
 *
 * @remarks
 * 只声明「一行属于哪个作用域」；每个写操作要哪项权限由 {@link EntityPermissionOptions} 的规则形式声明。
 * 沿原型链就近继承：子类不声明时沿用父类的整份声明，声明了就整体覆盖。
 * 不影响读：读授权按分区（US-033），本地不按作用域隐藏已经同步下来的行。
 *
 * @example
 * ```typescript
 * // 按行的属性取作用域：一行属于 tenant:<tenantId>
 * @Entity({
 *   name: 'CatalogItem',
 *   access: { scope: { property: 'tenantId', prefix: 'tenant:' } },
 *   permissions: {
 *     create: { requires: 'edit' },
 *     update: { requires: 'edit' },
 *     delete: { requires: 'edit' }
 *   }
 * })
 * class CatalogItem extends EntityBase {}
 *
 * // 整库一个作用域：库里每一行都属于实例的 AiaoRxOptions.access.scope（如 team:<teamId>）
 * @Entity({ name: 'Asset', access: { scope: 'database' }, permissions: { update: { requires: 'edit' } } })
 * class Asset extends EntityBase {}
 * ```
 */
export interface EntityAccessOptions {
  /**
   * 行所属的作用域
   *
   * - {@link EntityAccessScopeOptions}：按行的属性取（US-029），作用域键 = `prefix` + 属性值；
   * - `'database'`：取库级作用域（US-039）。库里每一行都属于实例的 `AiaoRxOptions.access.scope`，实体上不必有承载作用域的列；
   *   判定不读前像（作用域不随行变化）。实例没给作用域键时 `AiaoRx.init()` 报元数据校验错误。
   */
  readonly scope: EntityAccessScopeOptions | 'database';
}

/**
 * 实体的写操作权限声明
 *
 * @remarks
 * 这是**快速失败**，不是安全边界：它在用户写入的入口处早报错，并让 UI 据此隐藏新增 / 编辑 / 删除，
 * 但它挡不住绕过门面的写入。
 *
 * - 检查点：门面 `Repository` 的 `create()` / `update()` / `remove()`，
 *   `EntityManager.mutations()` 整批预检，以及 `Repository.reorder()`（读邻居与写入走执行器，
 *   所以在开事务前自己按 `update` 判定）；
 * - 不检查：适配器与执行器层（同步拉取、迁移、历史回放、工作树物化都走这里），这是系统写入的通道。
 *
 * 规则形式（{@link EntityOperationRule}）按行判定：create 看新行的作用域，update 看持久化前像与写后的行
 * （改了作用域属性就两边都要有权限），delete 看持久化前像；前像与写入在本地主适配器的同一个事务里。
 * 授权快照还没取到时一律拒绝。只支持本地主端：remote-only 与 QueryCache 的写不经本地事务。
 *
 * 按操作就近继承：子类只写 `{ delete: 'system' }` 时，父类收紧的 `update` 照样传下来；
 * 整条原型链都没声明的操作取 `'both'`。
 *
 * @example
 * ```typescript
 * @Entity({ name: 'ExchangeRate', permissions: { create: 'system', update: 'system', delete: 'system' } })
 * class ExchangeRate extends EntityBase {}
 * ```
 */
export interface EntityPermissionOptions {
  /** 新增 */
  create?: EntityOperationPermission;
  /** 修改 */
  update?: EntityOperationPermission;
  /** 删除 */
  delete?: EntityOperationPermission;
}

/**
 * 实体定义元数据选项接口
 * 用于配置 `@Entity` 装饰器的完整选项，定义实体的结构和行为
 *
 * 这个接口是实体定义的核心，包含了实体的所有配置信息：
 * - 基本信息：名称、命名空间、显示名称
 * - 结构信息：属性、关系、索引
 * - 行为信息：抽象类标记、日志配置、同步策略
 *
 * @example
 * ```typescript
 * @Entity({
 *   name: 'User',
 *   displayName: '用户',
 *   properties: [
 *     { name: 'name', type: PropertyType.string, displayName: '姓名' },
 *     { name: 'age', type: PropertyType.number, displayName: '年龄' }
 *   ],
 *   relations: [
 *     { name: 'profile', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'Profile', mappedProperty: 'user' },
 *     { name: 'posts', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Post', mappedProperty: 'author' }
 *   ]
 * })
 * class User extends EntityBase {}
 * ```
 */
export interface EntityMetadataOptions {
  /**
   * 命名空间
   * 只能包含小写的英文字母
   * 在 postgres 里会变成 schema
   * 在 sqlite 会变成 table 的前缀
   * @example "app", "system"
   * @default "public"
   */
  namespace?: Lowercase<string>;

  /**
   * 名称
   */
  name: Capitalize<string>;

  /**
   * 表名称
   * 数据库中的表名称
   * 没有填写就是 name 一样
   */
  tableName?: string;

  /**
   * 显示名称
   * @example "用户", "订单项"
   */
  displayName?: string;

  /**
   * 继承的实体名称列表
   * 表示当前实体继承自哪些实体
   */
  extends?: string[];

  /**
   * 自定义 repository
   *
   * @remarks
   * 取值来自门面轴注册表 {@link AiaoRxRepositoryName}：核心的 `Repository`
   * 与插件经 `declare module` 注册的门面（如 `TreeRepository` / `GraphRepository`）
   * 在补全里同为一等公民。
   * 名字没经 `AiaoRx.repository()` 登记过时，`EntityManager.init()` 仍会抛错拦下。
   *
   * @default "Repository"
   */
  repository?: AiaoRxRepositoryName;

  /**
   * 是否写变更日志（`rx_change`）
   *
   * @remarks
   * 关掉之后这张表的写不产生变更日志，于是建在它上面的能力一个也看不见这个实体：
   *
   * - 历史与撤销 / 重做不记录它的改动；
   * - 切换分支不投影它的行，所有分支看到同一份数据；
   * - 同步推送不推它的本地改动；
   * - 保存不派发实体的 CREATE / UPDATE 事件，活查询看不到新增与修改、要自己重读；删除照常派发 REMOVE（构造时的 NEW 也照常派发）；
   * - 草稿缓存插件不收它的草稿；装了工作树插件时它不进版本控制（status / diff / commit / restore 都不含它）。
   *
   * 适合库自己维护、不需要回溯的数据（如 storage 插件的文件元数据），不是业务实体的性能开关。
   *
   * @default true
   */
  log?: boolean;

  /**
   * 实体同步配置
   */
  sync?: SyncOptions;

  /**
   * 是否为抽象实体
   * 抽象类是不能被实例化的
   */
  abstract?: boolean;

  /**
   * 实体的属性表
   * 自己定义的属性，不包括继承的
   */
  properties?: EntityPropertyMetadataOptions[];

  /**
   * 计算属性
   * 动态计算的只读属性，不存储在数据库中
   *
   * ## 使用条件
   * - 必须在 `features` 中启用对应功能（如 `tree:{ hasChildren: true }`）
   * - 仅在实体上可读，不可修改
   *
   * ## 计算来源
   * 1. **数据库查询**：例如树结构的 `hasChildren` 属性
   * 2. **类方法**：通过 getter 方法计算，如 `fullName = firstName + lastName`
   * 3. **复杂逻辑**：基于业务规则动态生成（待实现）
   *
   * @example
   * ```typescript
   * // 树结构中的计算属性
   * computedProperties: [
   *   { name: 'hasChildren', type: PropertyType.boolean }
   * ]
   * ```
   *
   * **注意：** 当前仅在树结构（`tree` feature）中使用
   */
  computedProperties?: EntityPropertyMetadataOptions[];

  /** 数据库只读生成列；不进入可写属性、补丁、日志或重放值。 */
  generatedColumns?: EntityGeneratedColumnMetadataOptions[];

  /**
   * 实体的关系配置
   * 自己定义的关系，不包括继承的
   *
   * 定义实体与其他实体之间的关联关系，支持四种关系类型：
   * - ONE_TO_ONE：一对一关系，如用户和用户资料
   * - ONE_TO_MANY：一对多关系，如用户和用户的多篇文章
   * - MANY_TO_ONE：多对一关系，如多篇文章和一个作者
   * - MANY_TO_MANY：多对多关系，如学生和课程
   *
   * 系统会根据关系配置自动处理外键、查询和关联操作
   */
  relations?: EntityRelationMetadataOptions[];

  /**
   * 实体的索引配置
   * 自己定义的索引，不包括继承的
   */
  indexes?: EntityIndexMetadataOptions[];

  /**
   * 实体级多列外键约束。
   *
   * 单列关系仍使用 `relations`；只有需要把多列作为一个整体校验时才使用本配置。
   */
  foreignKeys?: EntityForeignKeyMetadataOptions[];

  /**
   * 实体级 CHECK 约束（单行不变量，落在存储层）。
   *
   * 属性级 `check` 是它的语法糖；两者按 `name` 一起进继承合并——子实体同名项覆盖
   * 父实体的，异名项全部生效。约束名由前缀 `ck_` + 表名 + `name` + 规范化表达式
   * 8 位哈希确定性生成，改表达式不改名即判为漂移（US-030 AC#11）。
   *
   * 已有表与声明不一致时 `init()` 抛 `AiaoRxConstraintDriftError`，不自动补建；
   * 补建由用户写进 `migrations`，它恰好排在漂移检查之前执行。
   *
   * @example
   * ```typescript
   * @Entity({
   *   checks: [
   *     {
   *       name: 'qty_xor_formula',
   *       rule: {
   *         combinator: 'or',
   *         rules: [
   *           { combinator: 'and', rules: [{ field: 'qty', operator: 'notNull' }, { field: 'qtyFormula', operator: 'null' }] },
   *           { combinator: 'and', rules: [{ field: 'qty', operator: 'null' }, { field: 'qtyFormula', operator: 'notNull' }] }
   *         ]
   *       }
   *     },
   *     {
   *       name: 'unit_range',
   *       rule: { combinator: 'and', rules: [{ field: 'unitFrom', operator: '<=', ref: 'unitTo' }] }
   *     }
   *   ]
   * })
   * class Item extends EntityBase {}
   * ```
   */
  checks?: EntityCheckMetadataOptions[];

  /**
   * 实体级区间排他约束：相等列全部相等、且每一维区间都相交的两行互斥（US-030 阶段 C）。
   *
   * PG 落成 `EXCLUDE USING gist`（`btree_gist` 由适配器加载），SQLite 落成插入 / 更新两个触发器，
   * 违约在两后端都归一成 `AiaoRxExclusionViolationError`，携带双方区间。按 `name` 进继承合并——
   * 子实体同名项覆盖父实体的，异名项全部生效。约束名由 `ex_` + 表名 + `name` + 规范化定义哈希
   * 确定性生成；已有表与声明不一致时 `init()` 抛 `AiaoRxConstraintDriftError`，不自动补建。
   *
   * 端点 NULL 即该侧无界；空区间与倒置区间不与任何行冲突，要拒绝倒置区间请另加 CHECK。
   * 检查按行即时进行（不提供延迟检查）：两行**互换**区间这类终态合法、却无论顺序都经过重叠的
   * 写入不支持，须经中间值分两步写。
   *
   * @example
   * ```typescript
   * @Entity({
   *   exclusions: [
   *     {
   *       name: 'occurrence_no_overlap',
   *       equal: ['lineId'],
   *       ranges: [
   *         { from: 'effectiveFrom', to: 'effectiveTo', bounds: '[)' },
   *         { from: 'unitFrom', to: 'unitTo', bounds: '[]' }
   *       ]
   *     }
   *   ]
   * })
   * class LineOccurrence extends EntityBase {}
   * ```
   */
  exclusions?: EntityExclusionMetadataOptions[];

  /**
   * 功能特性
   */
  features?: EntityMetadataFeatures;

  /**
   * 写操作权限，见 {@link EntityPermissionOptions}
   *
   * @default 三操作都是 `'both'`
   */
  permissions?: EntityPermissionOptions;

  /**
   * 行所属的作用域，见 {@link EntityAccessOptions}；规则形式的写权限要求声明它
   */
  access?: EntityAccessOptions;

  /**
   * 手动排序：`true` 为整表一条序列，`{ groupBy }` 为按分组字段各自一条序列
   *
   * @remarks
   * 显式 opt-in：只有声明了才启用，恰好有 `sortOrder` 字段的实体行为不变。
   * 启用后实体必须自己声明 `sortOrder`：string、可写、非计算、非加密、非空（`nullable` 为假，建表即 `NOT NULL`），
   * 违反在注册期报 `invalidManualOrder`。沿原型链就近继承，子类可写 `false` 关掉、或改写分组字段。
   *
   * 分组字段只能是实体自身的标量列（含多对一外键列），非计算、可写、非加密，见 {@link ManualOrderOptions}。
   * 未给 `orderBy` 的查询默认按 `[分组字段… asc, sortOrder asc, id asc]` 排；
   * 改了分组字段而没给 `sortOrder` 的写入在事务内追加到新组末尾。
   *
   * 不叫 `sortable`：属性级 / 关系级的 `sortable` 已表示「列头可排序」。
   *
   * @default false
   *
   * @example
   * ```typescript
   * @Entity({
   *   name: 'Todo',
   *   manualOrder: { groupBy: ['completed'] },
   *   properties: [
   *     { name: 'title', type: PropertyType.string },
   *     { name: 'completed', type: PropertyType.boolean },
   *     { name: 'sortOrder', type: PropertyType.string }
   *   ]
   * })
   * class Todo extends EntityBase implements ISortableEntity {
   *   title!: string;
   *   completed!: boolean;
   *   sortOrder!: SortOrderKey;
   * }
   * ```
   */
  manualOrder?: boolean | ManualOrderOptions;
}
