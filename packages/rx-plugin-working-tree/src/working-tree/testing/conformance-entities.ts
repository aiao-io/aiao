/**
 * @fileoverview 捕获侧一致性套件自带的业务实体。
 *
 * @remarks
 * 「捕获是否完备」是关于**业务写**的命题，没有业务实体就一条也断言不了。于是实体由套件
 * 自己给出，并经 `@aiao/rx-plugin-working-tree/testing` 导出，6 个调用点原样注册同一份清单。
 *
 * **提交侧只注册 {@link ConformanceNote} 一个，而且一次都不写它。** 它在那边纯粹是一份
 * 「解析得出来的目标元数据」：`writeCommit` 的 FR-038 断言要拿变更单元的 `namespace` /
 * `entity` 去 `schemaManager` 查哪几列是加密列，查不到就 fail-closed 地抛
 * （`commit/commit-codec.ts`）。{@link ConformanceCache} 不去那边，因为它会连带拖上三个插件
 * 与一个远端适配器名，而提交侧一条断言都用不到它。
 *
 * **实体定义不放进 `capture.suite.ts`**：那个文件顶层 `import 'vitest'`，而调用点要在
 * `AiaoRx` 配置里引用这两个类。同一个模块既是测试注册器又是实体来源，调用点就得先把
 * 套件模块整个求值一遍才能拿到类——实体声明因此单独成文件。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { EntityType } from '@aiao/rx';
import { Entity, EntityBase, OnDeleteAction, PropertyType, RelationKind, SyncType } from '@aiao/rx';

/**
 * 调用点必须在**库级** `sync` 上登记的远端适配器名。
 *
 * @remarks
 * 不是给谁去连的——这个名字下永远不会有适配器被注册，也没有任何用例订阅 `remoteAdapter$`。
 * 它存在的唯一原因是 {@link ConformanceCache} 声明了 `SyncType.QueryCache`，而
 * `validateEntityMetadata` 的 `missingQueryCacheAdapter` 规则查的是**库级** `sync` 两侧是否
 * 齐全：缺 `remote` 时 `EntityManager.init()` 直接抛错，整个套件在 `createDatabase()` 里就死了。
 *
 * 取一个自描述的假名而不是复用后端真名（`'pglite'` / `'sqlite'`），是为了让「它没被连过」
 * 这件事在配置里就看得见——写成真名的话，读配置的人会以为这里真有一条远端链路。
 *
 * @public
 */
export const WORKING_TREE_CONFORMANCE_REMOTE_ADAPTER = 'working-tree-conformance-remote';

/**
 * 本地适配器占位名，只出现在**实体级** `sync` 声明里。
 *
 * @remarks
 * `AiaoRx.init()` 只从 `rx.config.sync` 取适配器名去注册，实体装饰器上的 `adapter` 一个字
 * 都不读（见 `metadata-validate.ts` 的 `missingQueryCacheAdapterSides`）。套件要跨 6 个后端
 * 跑，而每个后端的本地注册名都不同，所以这里只能是一个不参与解析的占位符。
 *
 * @public
 */
export const WORKING_TREE_CONFORMANCE_LOCAL_ADAPTER = 'working-tree-conformance-local';

/**
 * 调用点必须写进 `AiaoRxConfig.context.userId` 的审计主体。
 *
 * @remarks
 * **不是可选装饰。** 适配器在生成 INSERT / UPDATE 语句时会用 `context.userId` 覆写
 * `createdBy` / `updatedBy`（sqlite-core 的 `insert_sql` / `update_sql`，PGlite 同名文件），
 * 而这两列按 `UNTRACKED_BOOKKEEPING_FIELDS` 的定义是 **tracked** 的——审计主体属于净变化。
 * 于是「捕获到的 patch 有没有把适配器盖上去的那两列算进来」只有在 `userId` 非空时才成立为一道
 * 判据；不设它的库里两列恒为 `null`，冷重放两边同时是 `null`，这一整类缺陷全程假绿。
 *
 * 取值与 5 个 SQLite 家族 factory 既有的 `context` 同字面量，纯为让六个后端的业务行长得一样；
 * 套件本身不读这个值，只要求它非空（见 `workingTreeCaptureConformanceSuite` 的建库自检）。
 *
 * @public
 */
export const WORKING_TREE_CONFORMANCE_USER_ID = 'userId';

/**
 * 受版本化管辖的业务实体：套件里绝大多数断言的被写对象。
 *
 * @remarks
 * 字段刻意只留两个可写列。`title` 是常规的 tracked 列；`body` 可空，用来构造「一次更新只动
 * 一列」的场景。簿记字段不在这里声明——`createdAt` / `updatedAt` 由 {@link EntityBase} 带来，
 * 它们正是 `UNTRACKED_BOOKKEEPING_FIELDS` 里的两项，§1.2 的「只动簿记字段不产生单元」
 * 就靠它们驱动。
 *
 * @public
 */
@Entity({
  name: 'ConformanceNote',
  tableName: 'conformance_notes',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'body', type: PropertyType.string, nullable: true }
  ],
  checks: [
    {
      name: 'title_differs_from_body',
      rule: { combinator: 'and', rules: [{ field: 'title', operator: '!=', ref: 'body' }] }
    }
  ]
})
export class ConformanceNote extends EntityBase {
  /** tracked 列：改它必然产生工作树单元 */
  title!: string;

  /** 可空的 tracked 列：用来构造「只动一列」的更新 */
  body!: string | null;
}

/**
 * `SyncType.QueryCache` 实体：第一类 untracked 的驱动源。
 *
 * @remarks
 * §1.1 的「`upsertMany` 放行」与 §1.4 的「QueryCache 整体不进版本化域」都需要一个**真在库里
 * 建了表**的 QueryCache 实体，单测里那种 `buildVersionedDomain()` 的纯内存登记证明不了
 * 「生产路径上也这么判」。
 *
 * 套件从不对它调 `getRepository()`：QueryCache 仓储在构造时就要求两侧适配器具备缓存能力，
 * 而这里两侧都是占位名。所有写都走 `adapter.upsertMany()` / `deleteByIds()` 这条裸批量通道，
 * 那正好也是 §1.1 第 4 组要断言的挂载点。
 *
 * @public
 */
@Entity({
  name: 'ConformanceCache',
  tableName: 'conformance_caches',
  properties: [{ name: 'label', type: PropertyType.string }],
  sync: {
    type: SyncType.QueryCache,
    local: { adapter: WORKING_TREE_CONFORMANCE_LOCAL_ADAPTER },
    remote: { adapter: WORKING_TREE_CONFORMANCE_REMOTE_ADAPTER }
  }
})
export class ConformanceCache extends EntityBase {
  /** 缓存行上的唯一业务列 */
  label!: string;
}

/**
 * 被引用的父行：删它时，数据库照外键的删除动作连带改写另外三张表。
 *
 * @remarks
 * 这三张表的改写不在 `SwitchVersionActions` 里，只有数据库知道；捕获漏掉它们，冷重放当场对不上。
 */
@Entity({
  name: 'ConformanceShelf',
  tableName: 'conformance_shelves',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    { name: 'books', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ConformanceBook', mappedProperty: 'shelf' },
    { name: 'boxes', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ConformanceBox', mappedProperty: 'shelf' }
  ]
})
export class ConformanceShelf extends EntityBase {
  /** 唯一的业务列 */
  title!: string;
}

/** 父行删掉时外键被置空的子行 */
@Entity({
  name: 'ConformanceBook',
  tableName: 'conformance_books',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'shelf',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ConformanceShelf',
      mappedProperty: 'books',
      nullable: true,
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
export class ConformanceBook extends EntityBase {
  /** 业务列 */
  title!: string;

  /** 外键 */
  shelfId!: string | null;
}

/** 父行删掉时一起删掉的子行；列类型取齐，整行要从 `inversePatch` 原样插得回来 */
@Entity({
  name: 'ConformanceBox',
  tableName: 'conformance_boxes',
  properties: [
    { name: 'label', type: PropertyType.string, columnName: 'box_label' },
    { name: 'sealed', type: PropertyType.boolean },
    { name: 'packedAt', type: PropertyType.date },
    { name: 'meta', type: PropertyType.json },
    { name: 'tags', type: PropertyType.stringArray },
    { name: 'sizes', type: PropertyType.numberArray },
    { name: 'memo', type: PropertyType.string, nullable: true }
  ],
  relations: [
    {
      name: 'shelf',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ConformanceShelf',
      mappedProperty: 'boxes',
      onDelete: OnDeleteAction.CASCADE
    },
    { name: 'labels', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ConformanceLabel', mappedProperty: 'box' }
  ]
})
export class ConformanceBox extends EntityBase {
  /** 物理列名与属性名不同 */
  label!: string;
  /** 布尔 */
  sealed!: boolean;
  /** 时刻 */
  packedAt!: Date;
  /** JSON */
  meta!: unknown;
  /** 字符串数组 */
  tags!: string[];
  /** 数字数组 */
  sizes!: number[];
  /** 可空列 */
  memo!: string | null;
  /** 外键 */
  shelfId!: string;
}

/** 第三层：上面那一行是被连带删掉的，它跟着再删 */
@Entity({
  name: 'ConformanceLabel',
  tableName: 'conformance_labels',
  properties: [{ name: 'text', type: PropertyType.string }],
  relations: [
    {
      name: 'box',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ConformanceBox',
      mappedProperty: 'labels',
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
export class ConformanceLabel extends EntityBase {
  /** 业务列 */
  text!: string;

  /** 外键 */
  boxId!: string;
}

/**
 * 捕获侧套件要求调用点注册的全部业务实体。
 *
 * @remarks
 * 导出成一个常量而不是让 6 个调用点各写各的数组：少注册一个类不会有编译错误，只会让依赖它的
 * 用例在那一个后端上以「实体未注册」的形态报错，而那种报错读起来像后端缺陷。
 *
 * @public
 */
export const WORKING_TREE_CONFORMANCE_ENTITIES: readonly EntityType[] = [
  ConformanceNote,
  ConformanceCache,
  ConformanceShelf,
  ConformanceBook,
  ConformanceBox,
  ConformanceLabel
];

/**
 * 带 `bigint` 与 `binary` 列的业务实体：两种进不了 JSON 的值，在工作树与提交里都要包成信封。
 *
 * @remarks
 * 单独成一个实体，不往 {@link ConformanceNote} 上加列：别的套件按它的列集断言。只有提交侧的调用点要注册它。
 *
 * @public
 */
@Entity({
  name: 'ConformanceBlob',
  tableName: 'conformance_blobs',
  properties: [
    { name: 'label', type: PropertyType.string },
    { name: 'amount', type: PropertyType.bigint, nullable: true },
    { name: 'bytes', type: PropertyType.binary, nullable: true }
  ]
})
export class ConformanceBlob extends EntityBase {
  /** 普通列，与两种特殊列一起改 */
  label!: string;

  /** 超出安全整数的值也要原样回来 */
  amount!: bigint | null;

  /** 字节 */
  bytes!: Uint8Array | null;
}
