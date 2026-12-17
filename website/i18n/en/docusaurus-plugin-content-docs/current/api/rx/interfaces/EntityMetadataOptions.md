# EntityMetadataOptions

Defined in: [rx/src/entity/entity-options.interface.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L200)

实体定义元数据选项接口
用于配置 `@Entity` 装饰器的完整选项，定义实体的结构和行为

这个接口是实体定义的核心，包含了实体的所有配置信息：

- 基本信息：名称、命名空间、显示名称
- 结构信息：属性、关系、索引
- 行为信息：抽象类标记、日志配置、同步策略

## Example

```typescript
@Entity({
  name: 'User',
  displayName: '用户',
  properties: [
    { name: 'name', type: PropertyType.string, displayName: '姓名' },
    `{ name: 'age', type: PropertyType.number, displayName: '年龄' }`
  ],
  relations: [
    { name: 'profile', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'Profile', mappedProperty: 'user' },
    `{ name: 'posts', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Post', mappedProperty: 'author' }`
  ]
})
class User extends EntityBase {}
```

## Properties

### abstract? \{#abstract\}

```ts
abstract?: boolean;
```

Defined in: [rx/src/entity/entity-options.interface.ts:275](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L275)

是否为抽象实体
抽象类是不能被实例化的

---

### access? \{#access\}

```ts
access?: EntityAccessOptions;
```

Defined in: [rx/src/entity/entity-options.interface.ts:419](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L419)

行所属的作用域，见 [EntityAccessOptions](/api/rx/interfaces/EntityAccessOptions.md)；规则形式的写权限要求声明它

---

### checks? \{#checks\}

```ts
checks?: EntityCheckMetadataOptions[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:371](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L371)

实体级 CHECK 约束（单行不变量，落在存储层）。

属性级 `check` 是它的语法糖；两者按 `name` 一起进继承合并——子实体同名项覆盖
父实体的，异名项全部生效。约束名由前缀 `ck_` + 表名 + `name` + 规范化表达式
8 位哈希确定性生成，改表达式不改名即判为漂移（US-030 AC#11）。

已有表与声明不一致时 `init()` 抛 `AiaoRxConstraintDriftError`，不自动补建；
补建由用户写进 `migrations`，它恰好排在漂移检查之前执行。

#### Example

```typescript
@Entity({
  checks: [
    {
      name: 'qty_xor_formula',
      rule: {
        combinator: 'or',
        rules: [
          {
            combinator: 'and',
            rules: [
              { field: 'qty', operator: 'notNull' },
              { field: 'qtyFormula', operator: 'null' }
            ]
          },
          `{ combinator: 'and', rules: [{ field: 'qty', operator: 'null' }, { field: 'qtyFormula', operator: 'notNull' }] }`
        ]
      }
    },
    {
      name: 'unit_range',
      rule: `{ combinator: 'and', rules: [{ field: 'unitFrom', operator: '<=', ref: 'unitTo' }] }`
    }
  ]
})
class Item extends EntityBase {}
```

---

### computedProperties? \{#computedproperties\}

```ts
computedProperties?: EntityPropertyMetadataOptions[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:306](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L306)

计算属性
动态计算的只读属性，不存储在数据库中

## 使用条件

- 必须在 `features` 中启用对应功能（如 `tree:{ hasChildren: true }`）
- 仅在实体上可读，不可修改

## 计算来源

1. **数据库查询**：例如树结构的 `hasChildren` 属性
2. **类方法**：通过 getter 方法计算，如 `fullName = firstName + lastName`
3. **复杂逻辑**：基于业务规则动态生成（待实现）

#### Example

```typescript
// 树结构中的计算属性
computedProperties: [`{ name: 'hasChildren', type: PropertyType.boolean }`];
```

**注意：** 当前仅在树结构（`tree` feature）中使用

---

### displayName? \{#displayname\}

```ts
displayName?: string;
```

Defined in: [rx/src/entity/entity-options.interface.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L227)

显示名称

#### Example

```ts
('用户', '订单项');
```

---

### exclusions? \{#exclusions\}

```ts
exclusions?: EntityExclusionMetadataOptions[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:402](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L402)

实体级区间排他约束：相等列全部相等、且每一维区间都相交的两行互斥（US-030 阶段 C）。

PG 落成 `EXCLUDE USING gist`（`btree_gist` 由适配器加载），SQLite 落成插入 / 更新两个触发器，
违约在两后端都归一成 `AiaoRxExclusionViolationError`，携带双方区间。按 `name` 进继承合并——
子实体同名项覆盖父实体的，异名项全部生效。约束名由 `ex_` + 表名 + `name` + 规范化定义哈希
确定性生成；已有表与声明不一致时 `init()` 抛 `AiaoRxConstraintDriftError`，不自动补建。

端点 NULL 即该侧无界；空区间与倒置区间不与任何行冲突，要拒绝倒置区间请另加 CHECK。
检查按行即时进行（不提供延迟检查）：两行**互换**区间这类终态合法、却无论顺序都经过重叠的
写入不支持，须经中间值分两步写。

#### Example

```typescript
@Entity({
  exclusions: [
    {
      name: 'occurrence_no_overlap',
      equal: ['lineId'],
      ranges: [
        { from: 'effectiveFrom', to: 'effectiveTo', bounds: '[)' },
        `{ from: 'unitFrom', to: 'unitTo', bounds: '[]' }`
      ]
    }
  ]
})
class LineOccurrence extends EntityBase {}
```

---

### extends? \{#extends\}

```ts
extends?: string[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L233)

继承的实体名称列表
表示当前实体继承自哪些实体

---

### features? \{#features\}

```ts
features?: EntityMetadataFeatures;
```

Defined in: [rx/src/entity/entity-options.interface.ts:407](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L407)

功能特性

---

### foreignKeys? \{#foreignkeys\}

```ts
foreignKeys?: EntityForeignKeyMetadataOptions[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:336](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L336)

实体级多列外键约束。

单列关系仍使用 `relations`；只有需要把多列作为一个整体校验时才使用本配置。

---

### generatedColumns? \{#generatedcolumns\}

```ts
generatedColumns?: EntityGeneratedColumnMetadataOptions[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:309](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L309)

数据库只读生成列；不进入可写属性、补丁、日志或重放值。

---

### indexes? \{#indexes\}

```ts
indexes?: EntityIndexMetadataOptions[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:329](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L329)

实体的索引配置
自己定义的索引，不包括继承的

---

### log? \{#log\}

```ts
log?: boolean;
```

Defined in: [rx/src/entity/entity-options.interface.ts:264](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L264)

是否写变更日志（`rx_change`）

#### Remarks

关掉之后这张表的写不产生变更日志，于是建在它上面的能力一个也看不见这个实体：

- 历史与撤销 / 重做不记录它的改动；
- 切换分支不投影它的行，所有分支看到同一份数据；
- 同步推送不推它的本地改动；
- 保存不派发实体的 CREATE / UPDATE 事件，活查询看不到新增与修改、要自己重读；删除照常派发 REMOVE（构造时的 NEW 也照常派发）；
- 草稿缓存插件不收它的草稿；装了工作树插件时它不进版本控制（status / diff / commit / restore 都不含它）。

适合库自己维护、不需要回溯的数据（如 storage 插件的文件元数据），不是业务实体的性能开关。

#### Default

```ts
true;
```

---

### manualOrder? \{#manualorder\}

```ts
manualOrder?: boolean | ManualOrderOptions;
```

Defined in: [rx/src/entity/entity-options.interface.ts:455](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L455)

手动排序：`true` 为整表一条序列，`{ groupBy }` 为按分组字段各自一条序列

#### Remarks

显式 opt-in：只有声明了才启用，恰好有 `sortOrder` 字段的实体行为不变。
启用后实体必须自己声明 `sortOrder`：string、可写、非计算、非加密、非空（`nullable` 为假，建表即 `NOT NULL`），
违反在注册期报 `invalidManualOrder`。沿原型链就近继承，子类可写 `false` 关掉、或改写分组字段。

分组字段只能是实体自身的标量列（含多对一外键列），非计算、可写、非加密，见 [ManualOrderOptions](/api/rx/interfaces/ManualOrderOptions.md)。
未给 `orderBy` 的查询默认按 `[分组字段… asc, sortOrder asc, id asc]` 排；
改了分组字段而没给 `sortOrder` 的写入在事务内追加到新组末尾。

不叫 `sortable`：属性级 / 关系级的 `sortable` 已表示「列头可排序」。

#### Default

```ts
false;
```

#### Example

```typescript
@Entity({
  name: 'Todo',
  manualOrder: { groupBy: ['completed'] },
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'completed', type: PropertyType.boolean },
    `{ name: 'sortOrder', type: PropertyType.string }`
  ]
})
class Todo extends EntityBase implements ISortableEntity {
  title!: string;
  completed!: boolean;
  sortOrder!: SortOrderKey;
}
```

---

### name \{#name\}

```ts
name: Capitalize<string>;
```

Defined in: [rx/src/entity/entity-options.interface.ts:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L214)

名称

---

### namespace? \{#namespace\}

```ts
namespace?: Lowercase<string>;
```

Defined in: [rx/src/entity/entity-options.interface.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L209)

命名空间
只能包含小写的英文字母
在 postgres 里会变成 schema
在 sqlite 会变成 table 的前缀

#### Example

```ts
('app', 'system');
```

#### Default

```ts
'public';
```

---

### permissions? \{#permissions\}

```ts
permissions?: EntityPermissionOptions;
```

Defined in: [rx/src/entity/entity-options.interface.ts:414](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L414)

写操作权限，见 [EntityPermissionOptions](/api/rx/interfaces/EntityPermissionOptions.md)

#### Default

三操作都是 `'both'`

---

### properties? \{#properties\}

```ts
properties?: EntityPropertyMetadataOptions[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:281](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L281)

实体的属性表
自己定义的属性，不包括继承的

---

### relations? \{#relations\}

```ts
relations?: EntityRelationMetadataOptions[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:323](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L323)

实体的关系配置
自己定义的关系，不包括继承的

定义实体与其他实体之间的关联关系，支持四种关系类型：

- ONE_TO_ONE：一对一关系，如用户和用户资料
- ONE_TO_MANY：一对多关系，如用户和用户的多篇文章
- MANY_TO_ONE：多对一关系，如多篇文章和一个作者
- MANY_TO_MANY：多对多关系，如学生和课程

系统会根据关系配置自动处理外键、查询和关联操作

---

### repository? \{#repository\}

```ts
repository?: AiaoRxRepositoryName;
```

Defined in: [rx/src/entity/entity-options.interface.ts:246](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L246)

自定义 repository

#### Remarks

取值来自门面轴注册表 [AiaoRxRepositoryName](/api/rx/type-aliases/AiaoRxRepositoryName.md)：核心的 `Repository`
与插件经 `declare module` 注册的门面（如 `TreeRepository` / `GraphRepository`）
在补全里同为一等公民。
名字没经 `AiaoRx.repository()` 登记过时，`EntityManager.init()` 仍会抛错拦下。

#### Default

```ts
'Repository';
```

---

### sync? \{#sync\}

```ts
sync?: SyncOptions;
```

Defined in: [rx/src/entity/entity-options.interface.ts:269](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L269)

实体同步配置

---

### tableName? \{#tablename\}

```ts
tableName?: string;
```

Defined in: [rx/src/entity/entity-options.interface.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L221)

表名称
数据库中的表名称
没有填写就是 name 一样
