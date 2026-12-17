---
sidebar_label: 'SupabaseTreeRepository⟨T⟩'
---

# SupabaseTreeRepository`<T>`

Defined in: [rx-adapter-supabase/src/SupabaseTreeRepository.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseTreeRepository.ts#L36)

Supabase Tree Repository（Supabase 树形仓库）
提供树形结构的查询操作

## Remarks

**不使用**递归 CTE，也不依赖 `get_descendants` / `get_ancestors` 之类的数据库函数 ——
实现是按层发 `select`（每层一次 `in('parentId', ...)`）逐级展开。
因此遍历深度 N 的子树需要 N 次往返，深树上要留意延迟；
祖先链同理是自底向上逐跳查询。

此处此前的注释写的是「使用 PostgreSQL 的递归 CTE」，与实现不符（SUPA-023）。

## Extends

- [`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md)&lt;`T`&gt;

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Implements

- [`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md)&lt;`T`&gt;

## Constructors

### Constructor

```ts
new SupabaseTreeRepository<T>(adapter, EntityType): SupabaseTreeRepository<T>;
```

Defined in: [rx-adapter-supabase/src/SupabaseTreeRepository.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseTreeRepository.ts#L37)

#### Parameters

| Parameter    | Type                                                                                 |
| ------------ | ------------------------------------------------------------------------------------ |
| `adapter`    | [`AiaoRxAdapterSupabase`](/api/rx-adapter-supabase/classes/AiaoRxAdapterSupabase.md) |
| `EntityType` | `T`                                                                                  |

#### Returns

`SupabaseTreeRepository`&lt;`T`&gt;

#### Overrides

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`constructor`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#constructor)

## Properties

### adapter \{#adapter\}

```ts
protected readonly adapter: AiaoRxAdapterSupabase;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L103)

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`adapter`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#adapter)

---

### EntityType \{#entitytype\}

```ts
readonly EntityType: T;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:20

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`EntityType`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#entitytype)

---

### metadata \{#metadata\}

```ts
protected readonly metadata: EntityMetadata;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L100)

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`metadata`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#metadata)

---

### rx \{#rx\}

```ts
protected readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:19

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`rx`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#rx)

---

### \_STATIC\_METHODS \{#_static_methods\}

```ts
protected static _STATIC_METHODS: string[];
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:29

子类声明的"静态方法名"清单，用于把 `User.findOne(...)` 这样的方法
注入到实体类上（[EntityManager.init](/api/rx/interfaces/EntityManager.md#init) 时挂）。

#### Remarks

用类字段 `static` 而非构造器里赋值 —— 字段初始化在 `extends` 链上是**自底向上**
合并的，所以子类定义的 `_STATIC_METHODS` 不会丢；运行时反射取的是当前类的字段。

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`_STATIC_METHODS`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#_static_methods)

## Accessors

### staticMethods \{#staticmethods\}

#### Get Signature

```ts
get static staticMethods(): string[];
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:37

当前类（含继承链上各层）声明的全部静态方法名

##### Remarks

**没有**沿原型链累加：每个子类自己写一份 `_STATIC_METHODS`，避免运行时
反射出祖先的 `get` / `findOne` 这类名字后，再被后代意外覆盖一次。

##### Returns

`string`[]

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`staticMethods`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#staticmethods)

## Methods

### buildSelectFields() \{#buildselectfields\}

```ts
buildSelectFields(where, fields?): string;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:301](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L301)

构建包含关系条件所需嵌入的 SELECT 字段。

#### Parameters

| Parameter | Type                                 | Default value | Description        |
| --------- | ------------------------------------ | ------------- | ------------------ |
| `where`   | `RepositoryRuleGroup` \| `undefined` | `undefined`   | 查询条件           |
| `fields?` | `string`                             | `'*'`         | 根实体需要返回的列 |

#### Returns

`string`

含关系嵌入的 PostgREST SELECT 表达式

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`buildSelectFields`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#buildselectfields)

---

### column\_name() \{#column_name\}

```ts
protected column_name(field): string;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:313](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L313)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `field`   | `string` |

#### Returns

`string`

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`column_name`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#column_name)

---

### count() \{#count\}

```ts
count(options): Promise<number>;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:196](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L196)

统计满足条件的实体数量。

使用 PostgREST 的 `count=exact` + `head=true`，仅返回计数不下载行数据。
暂不支持 groupBy。

#### Parameters

| Parameter | Type                                                                                        | Description                 |
| --------- | ------------------------------------------------------------------------------------------- | --------------------------- |
| `options` | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"countOptions"`&gt; | 查询条件（where / groupBy） |

#### Returns

`Promise`&lt;`number`&gt;

实体总数（无匹配时返回 0）

#### Throws

传入 groupBy（暂未实现）

#### Throws

`NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）

#### Throws

远端拒绝（RLS / 约束 / 语法等）

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`count`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#count)

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`count`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#count)

---

### countAncestors() \{#countancestors\}

```ts
countAncestors(options): Promise<number>;
```

Defined in: [rx-adapter-supabase/src/SupabaseTreeRepository.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseTreeRepository.ts#L81)

查询祖先节点数量

#### Parameters

| Parameter | Type                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `options` | [`FindTreeOptions`](/api/rx-plugin-tree/interfaces/FindTreeOptions.md)&lt;`T`&gt; |

#### Returns

`Promise`&lt;`number`&gt;

#### Remarks

- 指定 entityId 时：**不包含当前节点**，只统计祖先数量
- 不指定 entityId 时：统计所有根节点的数量

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`countAncestors`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#countancestors)

---

### countDescendants() \{#countdescendants\}

```ts
countDescendants(options): Promise<number>;
```

Defined in: [rx-adapter-supabase/src/SupabaseTreeRepository.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseTreeRepository.ts#L59)

查询子孙节点数量

#### Parameters

| Parameter | Type                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `options` | [`FindTreeOptions`](/api/rx-plugin-tree/interfaces/FindTreeOptions.md)&lt;`T`&gt; |

#### Returns

`Promise`&lt;`number`&gt;

#### Remarks

- 指定 entityId 时：**不包含当前节点**，只统计后代数量
- 不指定 entityId 时：统计所有根节点及其后代的总数

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`countDescendants`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#countdescendants)

---

### create() \{#create\}

```ts
create(entity): Promise<InstanceType<T>>;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L221)

创建实体并落库。

若 rx.context.userId 存在，会自动注入 createdBy / updatedBy 审计字段。

#### Parameters

| Parameter | Type                      | Description                     |
| --------- | ------------------------- | ------------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 待创建的实体（必须包含主键 id） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

创建后的实体（含数据库回填字段如 createdAt，已通过 `transform_row_to_entity` 还原为类型实例）

#### Throws

`NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）

#### Throws

远端拒绝插入（主键冲突 / RLS / 约束等）

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`create`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#create)

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`create`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#create)

---

### createEntityRef() \{#createentityref\}

```ts
createEntityRef(data): EntityInstanceType<T>;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:50

创建（或复用）一个实体引用

#### Parameters

| Parameter | Type                                                                      | Description                            |
| --------- | ------------------------------------------------------------------------- | -------------------------------------- |
| `data`    | [`EntityUpdateData`](/api/rx/type-aliases/EntityUpdateData.md)&lt;`T`&gt; | 字段初始值；其中 `id` 缺省时会自动生成 |

#### Returns

[`EntityInstanceType`](/api/rx/type-aliases/EntityInstanceType.md)&lt;`T`&gt;

已挂到 [EntityManager](/api/rx/interfaces/EntityManager.md) 缓存里的实体实例

#### Remarks

不管入参 `id` 是否已存在于缓存，都会**优先**返回缓存里的实例（覆盖式刷新）；
走 `rx.entityManager.createEntityRef` 是为了复用同一份引用语义，避免
不同调用栈里拿到的是两个状态不同步的克隆。

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`createEntityRef`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#createentityref)

---

### find() \{#find\}

```ts
find(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L121)

查询多个实体。

自动按 1000 行分页拉取直到 limit 满足或数据耗尽，避免单次请求超过 PostgREST 的默认上限。
当 where 含跨表条件时会附加 `!inner` 关系 SELECT，确保关联过滤生效。

#### Parameters

| Parameter | Type                                                                                       | Description                                  |
| --------- | ------------------------------------------------------------------------------------------ | -------------------------------------------- |
| `options` | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findOptions"`&gt; | 查询条件（where / orderBy / limit / offset） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

满足条件的实体数组（已通过 transform_row_to_entity 还原为类型实例）

#### Throws

`NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）

#### Throws

远端拒绝（RLS / 约束 / 语法等）

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`find`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#find)

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`find`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#find)

---

### findAncestors() \{#findancestors\}

```ts
findAncestors(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-supabase/src/SupabaseTreeRepository.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseTreeRepository.ts#L70)

查询祖先节点

#### Parameters

| Parameter | Type                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `options` | [`FindTreeOptions`](/api/rx-plugin-tree/interfaces/FindTreeOptions.md)&lt;`T`&gt; |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Remarks

- 指定 entityId 时：包含当前节点 + 祖先节点
- 不指定 entityId 时：返回所有根节点（起点就是全部根，往上没有祖先）

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`findAncestors`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#findancestors)

---

### findDescendants() \{#finddescendants\}

```ts
findDescendants(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-supabase/src/SupabaseTreeRepository.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseTreeRepository.ts#L48)

查询子孙节点

#### Parameters

| Parameter | Type                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `options` | [`FindTreeOptions`](/api/rx-plugin-tree/interfaces/FindTreeOptions.md)&lt;`T`&gt; |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Remarks

- 指定 entityId 时：包含当前节点 + 子孙节点
- 不指定 entityId 时：返回所有根节点及其子孙

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`findDescendants`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#finddescendants)

---

### getEntityRef() \{#getentityref\}

```ts
getEntityRef(id):
  | EntityInstanceType<T>
  | undefined;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:57

按 ID 在当前进程的实体缓存中查找实体

#### Parameters

| Parameter | Type                                                                                  | Description |
| --------- | ------------------------------------------------------------------------------------- | ----------- |
| `id`      | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt; | 实体主键    |

#### Returns

\| [`EntityInstanceType`](/api/rx/type-aliases/EntityInstanceType.md)&lt;`T`&gt;
\| `undefined`

缓存命中则返回实例，未命中返回 `undefined`（**不**触发数据库查询）

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`getEntityRef`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#getentityref)

---

### hasEntityRef() \{#hasentityref\}

```ts
hasEntityRef(id): boolean;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:68

判定当前进程的实体缓存里是否有指定 ID

#### Parameters

| Parameter | Type                                                                                  | Description |
| --------- | ------------------------------------------------------------------------------------- | ----------- |
| `id`      | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt; | 实体主键    |

#### Returns

`boolean`

缓存命中返回 `true`，否则 `false`

#### Remarks

等价于 `getEntityRef(id) !== undefined`，单独提供是为了让"批量预热"和
"差异同步"等热点路径省掉一次引用创建 / 取状态的开销。

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`hasEntityRef`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#hasentityref)

---

### primary\_key\_column() \{#primary_key_column\}

```ts
protected primary_key_column(): string;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:309](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L309)

#### Returns

`string`

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`primary_key_column`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#primary_key_column)

---

### remove() \{#remove\}

```ts
remove(entity): Promise<InstanceType<T>>;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:280](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L280)

按 id 硬删除实体（无软删 / tombstone）。

返回原始 entity 引用方便链式处理；如需服务端回填字段请改用 find/update。

#### Parameters

| Parameter | Type                      | Description                    |
| --------- | ------------------------- | ------------------------------ |
| `entity`  | `InstanceType`&lt;`T`&gt; | 目标实体（仅取 id 用于定位行） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

传入的 entity（删除成功后原样返回）

#### Throws

`NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）

#### Throws

RLS 拒绝，或删除的行与目标 id 不符

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`remove`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#remove)

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`remove`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#remove)

---

### update() \{#update\}

```ts
update(entity, patch): Promise<InstanceType<T>>;
```

Defined in: [rx-adapter-supabase/src/SupabaseRepository.ts:256](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/SupabaseRepository.ts#L256)

按 id 部分更新实体。

若 rx.context.userId 存在，会自动注入 updatedBy 审计字段。
服务端的触发器/默认值会回填到返回结果。

用户 patch 先由 `normalizeUpdateEntity` 过滤 readonly 字段，系统审计字段随后单独注入。

#### Parameters

| Parameter | Type                                       | Description                    |
| --------- | ------------------------------------------ | ------------------------------ |
| `entity`  | `InstanceType`&lt;`T`&gt;                  | 目标实体（仅取 id 用于定位行） |
| `patch`   | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt; | 增量字段（不含 id）            |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

更新后的实体（已通过 `transform_row_to_entity` 还原为类型实例）

#### Throws

`NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）

#### Throws

行不存在 / RLS 拒绝

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`update`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#update)

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`update`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#update)

---

### updateEntity() \{#updateentity\}

```ts
updateEntity(entity, update): void;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:80

用 `update` 覆盖实体字段

#### Parameters

| Parameter | Type                      | Description                                             |
| --------- | ------------------------- | ------------------------------------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 目标实体                                                |
| `update`  | `InstanceType`&lt;`T`&gt; | 待写入的字段；主键 `id` 也会被赋值（用于 hydrate 场景） |

#### Returns

`void`

#### Remarks

走 [EntityStatus.applyExternal](/api/rx/interfaces/EntityStatus.md#applyexternal)，保证 dirty tracking 与 patch 生成走的是同一条路径，
且实体有未保存编辑时逐字段避让而不是整行覆盖 —— 活查询整批回填会命中已被用户改过的实体，
无条件 `replace` 会静默吃掉那些编辑。

#### Inherited from

[`SupabaseRepository`](/api/rx-adapter-supabase/classes/SupabaseRepository.md).[`updateEntity`](/api/rx-adapter-supabase/classes/SupabaseRepository.md#updateentity)
