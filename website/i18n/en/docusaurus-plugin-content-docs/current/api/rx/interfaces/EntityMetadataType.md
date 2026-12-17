# EntityMetadataType

Defined in: [rx/src/entity/metadata.interface.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L25)

实体元数据类型
包含实体的所有元数据信息，如属性、关系、索引等

## Extends

- `SetRequired`&lt;[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md), `"namespace"` \| `"displayName"` \| `"tableName"` \| `"repository"` \| `"extends"`&gt;

## Properties

### abstract? \{#abstract\}

```ts
abstract?: boolean;
```

Defined in: [rx/src/entity/entity-options.interface.ts:275](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L275)

是否为抽象实体
抽象类是不能被实例化的

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`abstract`](/api/rx/interfaces/EntityMetadataOptions.md#abstract)

---

### access? \{#access\}

```ts
access?: EntityAccessOptions;
```

Defined in: [rx/src/entity/entity-options.interface.ts:419](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L419)

行所属的作用域，见 [EntityAccessOptions](/api/rx/interfaces/EntityAccessOptions.md)；规则形式的写权限要求声明它

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`access`](/api/rx/interfaces/EntityMetadataOptions.md#access)

---

### checkMap \{#checkmap\}

```ts
checkMap: Map<string, EntityCheckMetadataOptions>;
```

Defined in: [rx/src/entity/metadata.interface.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L111)

实体全部 CHECK 约束的映射（继承合并后的全集，含属性级 `check` 编译出的项）
键为作者给的约束 `name`，值为 CHECK 元数据

---

### checks \{#checks\}

```ts
checks: EntityCheckMetadataOptions[];
```

Defined in: [rx/src/entity/metadata.interface.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L34)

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

#### Overrides

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`checks`](/api/rx/interfaces/EntityMetadataOptions.md#checks)

---

### columnNameToPropertyName \{#columnnametopropertyname\}

```ts
columnNameToPropertyName: Map<string, string>;
```

Defined in: [rx/src/entity/metadata.interface.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L96)

列名到属性名的反向映射
用于将数据库列名映射回 JS 属性名

---

### computedProperties \{#computedproperties\}

```ts
computedProperties: EntityPropertyMetadata[];
```

Defined in: [rx/src/entity/metadata.interface.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L30)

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

#### Overrides

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`computedProperties`](/api/rx/interfaces/EntityMetadataOptions.md#computedproperties)

---

### computedPropertyMap \{#computedpropertymap\}

```ts
computedPropertyMap: Map<string, EntityPropertyMetadata>;
```

Defined in: [rx/src/entity/metadata.interface.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L55)

实体所有计算属性的映射
键为属性名，值为属性元数据

---

### defaultValueProperties \{#defaultvalueproperties\}

```ts
defaultValueProperties: EntityPropertyMetadata[];
```

Defined in: [rx/src/entity/metadata.interface.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L61)

有默认值的属性列表
包含所有设置了默认值的属性元数据

---

### displayName \{#displayname\}

```ts
displayName: string;
```

Defined in: [rx/src/entity/entity-options.interface.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L227)

显示名称

#### Example

```ts
('用户', '订单项');
```

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`displayName`](/api/rx/interfaces/EntityMetadataOptions.md#displayname)

---

### encryptedPropertyMap \{#encryptedpropertymap\}

```ts
encryptedPropertyMap: Map<string, EntityPropertyMetadata>;
```

Defined in: [rx/src/entity/metadata.interface.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L124)

加密属性映射 (新增于 004-local-field-encryption)
仅包含 `encrypted: true` 的 property，键为属性名。
若实体没有加密属性，size 为 0。

---

### exclusionMap \{#exclusionmap\}

```ts
exclusionMap: Map<string, EntityExclusionMetadataOptions>;
```

Defined in: [rx/src/entity/metadata.interface.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L117)

实体全部区间排他约束的映射（继承合并后的全集）
键为作者给的约束 `name`，值为区间排他元数据

---

### exclusions \{#exclusions\}

```ts
exclusions: EntityExclusionMetadataOptions[];
```

Defined in: [rx/src/entity/metadata.interface.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L35)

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

#### Overrides

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`exclusions`](/api/rx/interfaces/EntityMetadataOptions.md#exclusions)

---

### extends \{#extends\}

```ts
extends: string[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L233)

继承的实体名称列表
表示当前实体继承自哪些实体

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`extends`](/api/rx/interfaces/EntityMetadataOptions.md#extends)

---

### features? \{#features\}

```ts
features?: EntityMetadataFeatures;
```

Defined in: [rx/src/entity/entity-options.interface.ts:407](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L407)

功能特性

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`features`](/api/rx/interfaces/EntityMetadataOptions.md#features)

---

### foreignKeyColumnNames \{#foreignkeycolumnnames\}

```ts
foreignKeyColumnNames: string[];
```

Defined in: [rx/src/entity/metadata.interface.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L90)

实体外键列名列表（数据库列名）
包含所有外键字段的数据库列名

---

### foreignKeyNames \{#foreignkeynames\}

```ts
foreignKeyNames: string[];
```

Defined in: [rx/src/entity/metadata.interface.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L84)

实体外键名称列表（JS 属性名）
包含所有外键字段的 JS 属性名

---

### foreignKeyRelationMap \{#foreignkeyrelationmap\}

```ts
foreignKeyRelationMap: Map<string, EntityRelationMetadata>;
```

Defined in: [rx/src/entity/metadata.interface.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L72)

实体外键关系的映射

---

### foreignKeyRelations \{#foreignkeyrelations\}

```ts
foreignKeyRelations: EntityRelationMetadata[];
```

Defined in: [rx/src/entity/metadata.interface.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L78)

实体外键关系列表
包含所有涉及外键的关系元数据

---

### foreignKeys \{#foreignkeys\}

```ts
foreignKeys: object[];
```

Defined in: [rx/src/entity/metadata.interface.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L33)

实体级多列外键约束。

单列关系仍使用 `relations`；只有需要把多列作为一个整体校验时才使用本配置。

#### mappedEntity

```ts
mappedEntity: Capitalize<string>;
```

被引用实体。

#### mappedNamespace

```ts
mappedNamespace: Lowercase<string>;
```

被引用实体命名空间，默认继承当前实体命名空间。

#### mappedProperties

```ts
mappedProperties: [string, ...string[]];
```

被引用实体的属性或关系 ID 字段。

#### name

```ts
name: Uncapitalize<string>;
```

约束名。

#### onDelete?

```ts
onDelete?:
  | "NO ACTION"
  | "RESTRICT"
  | "CASCADE"
  | "SET NULL"
  | "SET DEFAULT"
  | OnDeleteAction;
```

删除时的级联行为
定义删除父表记录时如何处理子表的外键

##### Example

```typescript
// 删除用户时级联删除订单
onDelete: OnDeleteAction.CASCADE;

// 删除分类时将产品的分类ID设为NULL
onDelete: OnDeleteAction.SET_NULL;

// 如果有订单则不允许删除用户
onDelete: OnDeleteAction.RESTRICT;
```

##### Default

```ts
根据关系类型自动推断;
```

#### onUpdate?

```ts
onUpdate?:
  | "NO ACTION"
  | "RESTRICT"
  | "CASCADE"
  | "SET NULL"
  | "SET DEFAULT"
  | OnUpdateAction;
```

更新时的级联行为
定义更新父表主键时如何处理子表的外键

##### Example

```typescript
// 更新用户ID时级联更新订单的user_id
onUpdate: OnUpdateAction.CASCADE;

// 不允许更新主键（推荐）
onUpdate: OnUpdateAction.RESTRICT;
```

##### Default

```ts
OnUpdateAction.RESTRICT（推荐不更新主键）
```

#### properties

```ts
properties: [string, ...string[]];
```

当前实体的属性或关系 ID 字段。

#### Overrides

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`foreignKeys`](/api/rx/interfaces/EntityMetadataOptions.md#foreignkeys)

---

### generatedColumnMap \{#generatedcolumnmap\}

```ts
generatedColumnMap: Map<string, EntityGeneratedColumnMetadataOptions>;
```

Defined in: [rx/src/entity/metadata.interface.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L105)

继承合并后的只读生成列声明，独立于可写属性与日志列。

---

### generatedColumns? \{#generatedcolumns\}

```ts
generatedColumns?: EntityGeneratedColumnMetadataOptions[];
```

Defined in: [rx/src/entity/entity-options.interface.ts:309](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L309)

数据库只读生成列；不进入可写属性、补丁、日志或重放值。

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`generatedColumns`](/api/rx/interfaces/EntityMetadataOptions.md#generatedcolumns)

---

### indexes \{#indexes\}

```ts
indexes: EntityIndexMetadataOptions[];
```

Defined in: [rx/src/entity/metadata.interface.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L32)

实体的索引配置
自己定义的索引，不包括继承的

#### Overrides

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`indexes`](/api/rx/interfaces/EntityMetadataOptions.md#indexes)

---

### indexMap \{#indexmap\}

```ts
indexMap: Map<string, EntityIndexMetadataOptions>;
```

Defined in: [rx/src/entity/metadata.interface.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L102)

实体所有索引的映射
键为索引名，值为索引元数据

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

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`log`](/api/rx/interfaces/EntityMetadataOptions.md#log)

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

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`manualOrder`](/api/rx/interfaces/EntityMetadataOptions.md#manualorder)

---

### name \{#name\}

```ts
name: Capitalize<string>;
```

Defined in: [rx/src/entity/entity-options.interface.ts:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L214)

名称

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`name`](/api/rx/interfaces/EntityMetadataOptions.md#name)

---

### namespace \{#namespace\}

```ts
namespace: Lowercase<string>;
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

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`namespace`](/api/rx/interfaces/EntityMetadataOptions.md#namespace)

---

### permissions? \{#permissions\}

```ts
permissions?: Readonly<Required<EntityPermissionOptions>>;
```

Defined in: [rx/src/entity/metadata.interface.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L43)

沿原型链按操作就近合并后的写操作权限

#### Remarks

链上有任何一层声明过就三键补齐；整条链都没声明时不写这个键，读取一律经 `getEntityPermission()`。

#### Overrides

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`permissions`](/api/rx/interfaces/EntityMetadataOptions.md#permissions)

---

### properties \{#properties\}

```ts
properties: EntityPropertyMetadata[];
```

Defined in: [rx/src/entity/metadata.interface.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L29)

实体的属性表
自己定义的属性，不包括继承的

#### Overrides

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`properties`](/api/rx/interfaces/EntityMetadataOptions.md#properties)

---

### propertyMap \{#propertymap\}

```ts
propertyMap: Map<string, EntityPropertyMetadata>;
```

Defined in: [rx/src/entity/metadata.interface.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L49)

实体所有属性的映射
键为属性名，值为属性元数据

---

### relationMap \{#relationmap\}

```ts
relationMap: Map<string, EntityRelationMetadata>;
```

Defined in: [rx/src/entity/metadata.interface.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L67)

实体所有关系的映射
键为关系属性名，值为关系元数据

---

### relations \{#relations\}

```ts
relations: EntityRelationMetadata[];
```

Defined in: [rx/src/entity/metadata.interface.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L31)

实体的关系配置
自己定义的关系，不包括继承的

定义实体与其他实体之间的关联关系，支持四种关系类型：

- ONE_TO_ONE：一对一关系，如用户和用户资料
- ONE_TO_MANY：一对多关系，如用户和用户的多篇文章
- MANY_TO_ONE：多对一关系，如多篇文章和一个作者
- MANY_TO_MANY：多对多关系，如学生和课程

系统会根据关系配置自动处理外键、查询和关联操作

#### Overrides

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`relations`](/api/rx/interfaces/EntityMetadataOptions.md#relations)

---

### repository \{#repository\}

```ts
repository: AiaoRxRepositoryName;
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

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`repository`](/api/rx/interfaces/EntityMetadataOptions.md#repository)

---

### sync? \{#sync\}

```ts
sync?: SyncOptions;
```

Defined in: [rx/src/entity/entity-options.interface.ts:269](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L269)

实体同步配置

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`sync`](/api/rx/interfaces/EntityMetadataOptions.md#sync)

---

### tableName \{#tablename\}

```ts
tableName: string;
```

Defined in: [rx/src/entity/entity-options.interface.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L221)

表名称
数据库中的表名称
没有填写就是 name 一样

#### Inherited from

[`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md).[`tableName`](/api/rx/interfaces/EntityMetadataOptions.md#tablename)

## Methods

### isForeignKey() \{#isforeignkey\}

```ts
isForeignKey(name): boolean;
```

Defined in: [rx/src/entity/metadata.interface.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata.interface.ts#L131)

判断属性名是否是外键

#### Parameters

| Parameter | Type     | Description    |
| --------- | -------- | -------------- |
| `name`    | `string` | 要检查的属性名 |

#### Returns

`boolean`
