---
sidebar_label: 'GraphRepository⟨T, U, V, RepositoryType⟩'
---

# GraphRepository`<T, U, V, RepositoryType>`

Defined in: [rx-plugin-graph/src/GraphRepository.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L33)

图结构实体仓库
提供图查询能力：邻居节点查询、路径查询等

## Extends

- [`Repository`](/api/rx/classes/Repository.md)&lt;`T`, `RepositoryType`&gt;

## Type Parameters

| Type Parameter                                                                                                                                                                            | Default type                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) & (new (...`args`) => [`IGraphEntity`](/api/rx-plugin-graph/type-aliases/IGraphEntity.md)) | -                                                                                              |
| <a id="type-parameter-u"></a> `U` _extends_ [`EdgeFilterOptions`](/api/rx-plugin-graph/type-aliases/EdgeFilterOptions.md)                                                                 | [`EdgeFilterOptionsFull`](/api/rx-plugin-graph/interfaces/EdgeFilterOptionsFull.md)            |
| <a id="type-parameter-v"></a> `V`                                                                                                                                                         | [`GraphEdgeInfoType`](/api/rx-plugin-graph/type-aliases/GraphEdgeInfoType.md)&lt;`U`&gt;       |
| <a id="type-parameter-repositorytype"></a> `RepositoryType` _extends_ [`IGraphRepository`](/api/rx-plugin-graph/interfaces/IGraphRepository.md)&lt;`T`, `U`, `V`&gt;                      | [`IGraphRepository`](/api/rx-plugin-graph/interfaces/IGraphRepository.md)&lt;`T`, `U`, `V`&gt; |

## Constructors

### Constructor

```ts
new GraphRepository<T, U, V, RepositoryType>(rx, EntityType): GraphRepository<T, U, V, RepositoryType>;
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L51)

#### Parameters

| Parameter    | Type                                  |
| ------------ | ------------------------------------- |
| `rx`         | [`AiaoRx`](/api/rx/classes/AiaoRx.md) |
| `EntityType` | `T`                                   |

#### Returns

`GraphRepository`&lt;`T`, `U`, `V`, `RepositoryType`&gt;

#### Overrides

[`Repository`](/api/rx/classes/Repository.md).[`constructor`](/api/rx/classes/Repository.md#constructor)

## Properties

### \_setLocal \{#_setlocal\}

```ts
protected _setLocal: (entity) => void;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:212

设置状态 local

#### Parameters

| Parameter | Type                      |
| --------- | ------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; |

#### Returns

`void`

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`_setLocal`](/api/rx/classes/Repository.md#_setlocal)

---

### \_setLocals \{#_setlocals\}

```ts
protected _setLocals: (entities) => void;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:213

#### Parameters

| Parameter  | Type                        |
| ---------- | --------------------------- |
| `entities` | `InstanceType`&lt;`T`&gt;[] |

#### Returns

`void`

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`_setLocals`](/api/rx/classes/Repository.md#_setlocals)

---

### EntityType \{#entitytype\}

```ts
readonly EntityType: T;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:20

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`EntityType`](/api/rx/classes/Repository.md#entitytype)

---

### local$ \{#local\}

```ts
protected readonly local$: Observable<RepositoryType>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:23

本地仓库

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`local$`](/api/rx/classes/Repository.md#local)

---

### primary$ \{#primary\}

```ts
protected readonly primary$: Observable<RepositoryType>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:33

主仓库（根据 SyncOptions 选择 local 或 remote）

- SyncType.None + 只有 remote：使用 remote$
- 其他情况：使用 local$

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`primary$`](/api/rx/classes/Repository.md#primary)

---

### queryManager \{#querymanager\}

```ts
protected readonly queryManager: QueryManager<T>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:37

查询缓存管理器

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`queryManager`](/api/rx/classes/Repository.md#querymanager)

---

### remote$ \{#remote\}

```ts
protected readonly remote$: Observable<IRepository<T>>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:27

远程仓库

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`remote$`](/api/rx/classes/Repository.md#remote)

---

### rx \{#rx\}

```ts
protected readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:19

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`rx`](/api/rx/classes/Repository.md#rx)

---

### sync \{#sync\}

```ts
readonly sync: SyncOptions;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:45

本实例对该实体的生效同步配置（经 `rx.entitySync.resolve` 解析）

#### Remarks

只读：被 `syncOverrides` 覆盖的实体拿到的是实例冻结的快照，运行时改它的字段会抛 `TypeError`。
未覆盖实体这里恰好是装饰器或库级配置原对象，同样不要改 —— 其他实例也在读它。

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`sync`](/api/rx/classes/Repository.md#sync)

---

### \_STATIC\_METHODS \{#_static_methods\}

```ts
protected static _STATIC_METHODS: string[];
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L39)

子类声明的"静态方法名"清单，用于把 `User.findOne(...)` 这样的方法
注入到实体类上（[EntityManager.init](/api/rx/interfaces/EntityManager.md#init) 时挂）。

#### Remarks

用类字段 `static` 而非构造器里赋值 —— 字段初始化在 `extends` 链上是**自底向上**
合并的，所以子类定义的 `_STATIC_METHODS` 不会丢；运行时反射取的是当前类的字段。

#### Overrides

[`Repository`](/api/rx/classes/Repository.md).[`_STATIC_METHODS`](/api/rx/classes/Repository.md#_static_methods)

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

[`Repository`](/api/rx/classes/Repository.md).[`staticMethods`](/api/rx/classes/Repository.md#staticmethods)

## Methods

### addEdge() \{#addedge\}

```ts
addEdge(
   from,
   to,
   weight?,
   properties?
): Promise<void>;
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:162](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L162)

添加边

#### Parameters

| Parameter     | Type                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `from`        | `InstanceType`&lt;`T`&gt;                                                                                 |
| `to`          | `InstanceType`&lt;`T`&gt;                                                                                 |
| `weight?`     | `number` \| `null`                                                                                        |
| `properties?` | \| [`GraphEdgeProperties`](/api/rx-plugin-graph/type-aliases/GraphEdgeProperties.md)&lt;`U`&gt; \| `null` |

#### Returns

`Promise`&lt;`void`&gt;

---

### count() \{#count\}

```ts
count(options): Observable<number>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:109

查询实体数量

#### Parameters

| Parameter | Type                                                            | Description               |
| --------- | --------------------------------------------------------------- | ------------------------- |
| `options` | [`CountOptions`](/api/rx/interfaces/CountOptions.md)&lt;`T`&gt; | 查询选项，包含 where 条件 |

#### Returns

`Observable`&lt;`number`&gt;

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`count`](/api/rx/classes/Repository.md#count)

---

### countNeighbors() \{#countneighbors\}

```ts
countNeighbors(options): Promise<number>;
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L119)

#### Parameters

| Parameter | Type                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindNeighborsOptions`](/api/rx-plugin-graph/interfaces/FindNeighborsOptions.md)&lt;`T`, [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;, `U`&gt; |

#### Returns

`Promise`&lt;`number`&gt;

---

### countNeighbors$() \{#countneighbors-1\}

```ts
countNeighbors$(options): Observable<number>;
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L113)

查询邻居节点数量

#### Parameters

| Parameter | Type                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindNeighborsOptions`](/api/rx-plugin-graph/interfaces/FindNeighborsOptions.md)&lt;`T`, [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;, `U`&gt; |

#### Returns

`Observable`&lt;`number`&gt;

#### Remarks

- 指定 entityId 时：**不包含起始节点**，只统计邻居数量
- 统计规则与 findNeighbors 一致

#### Example

```typescript
// 统计好友数量
const friendCount = await repo.countNeighbors({ entityId: 'alice-id', level: 1 });
```

---

### create() \{#create\}

```ts
create(entity, preconditions?): Promise<InstanceType<T>>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:121

创建实体

#### Parameters

| Parameter        | Type                                                                                   | Description                                                                                |
| ---------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `entity`         | `InstanceType`&lt;`T`&gt;                                                              | 要创建的实体实例                                                                           |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）；不给时与今天逐字节一致。给了就只走本地主端、在一个事务里先核对再写 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

#### Throws

[AiaoRxReadOnlyError](/api/rx/classes/AiaoRxReadOnlyError.md) 只读实例（以 rejected Promise 给出）

#### Throws

[PermissionDeniedError](/api/rx/classes/PermissionDeniedError.md) 实体声明 `create: 'system'`；或 create 是规则形式、新行的作用域上没有所需权限
（授权快照未取到时一律拒绝，US-029）（以 rejected Promise 给出）

#### Throws

[WorktreeTableSetMismatchError](/api/rx/classes/WorktreeTableSetMismatchError.md) 实体不是在本实例此刻挂的那套表上建出的（以 rejected Promise 给出）

#### Throws

带了前置条件时：预期分支对不上，由能力插件抛出（`StaleActiveBranchError`）；一条都不写（US-333）

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`create`](/api/rx/classes/Repository.md#create)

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

[`Repository`](/api/rx/classes/Repository.md).[`createEntityRef`](/api/rx/classes/Repository.md#createentityref)

---

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:63

#### Returns

`void`

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`destroy`](/api/rx/classes/Repository.md#destroy)

---

### find() \{#find\}

```ts
find(options): Observable<InstanceType<T>[]>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:83

查询多个实体

#### Parameters

| Parameter | Type                                                          | Description                                 |
| --------- | ------------------------------------------------------------- | ------------------------------------------- |
| `options` | [`FindOptions`](/api/rx/interfaces/FindOptions.md)&lt;`T`&gt; | 查询选项，包含 where 条件、limit、offset 等 |

#### Returns

`Observable`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`find`](/api/rx/classes/Repository.md#find)

---

### findAll() \{#findall\}

```ts
findAll(options): Observable<InstanceType<T>[]>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:89

查询所有实体

#### Parameters

| Parameter | Type                                                                | Description                                   |
| --------- | ------------------------------------------------------------------- | --------------------------------------------- |
| `options` | [`FindAllOptions`](/api/rx/interfaces/FindAllOptions.md)&lt;`T`&gt; | 查询选项，包含 where 条件和排序（不限制数量） |

#### Returns

`Observable`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`findAll`](/api/rx/classes/Repository.md#findall)

---

### findByCursor() \{#findbycursor\}

```ts
findByCursor(options): Observable<InstanceType<T>[]>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:104

通过游标进行分页查询

#### Parameters

| Parameter | Type                                                                          | Description                                   |
| --------- | ----------------------------------------------------------------------------- | --------------------------------------------- |
| `options` | [`FindByCursorOptions`](/api/rx/interfaces/FindByCursorOptions.md)&lt;`T`&gt; | 游标分页选项，包含 orderBy、before/after 游标 |

#### Returns

`Observable`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Remarks

`before`（反向翻页）需要**反转排序后再查**：`limit` 在 SQL 里永远从结果集开头截取，
保持调用方的正向排序就只会拿到整个集合最靠前的那一页，而不是紧挨游标之前的一页。
因此下发适配器时反转 `orderBy`，返回调用方之前再把数组还原成调用方要求的顺序 ——
增量合并（`merge_create.ts` 的 findByCursor 分支）也按 `options.orderBy` 排序后切片，
两侧必须同序。

游标锚定的是 `after` / `before` 这一**行**，不是调用那一刻它的取值：每次执行都按这一行此刻
已持久化的排序键切窗口，锚点行的排序键被编辑后，相邻页随它移动而不必重开。

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`findByCursor`](/api/rx/classes/Repository.md#findbycursor)

---

### findNeighbors() \{#findneighbors\}

```ts
findNeighbors(options): Promise<GraphQueryResult<NeighborResult<T, V>>>;
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L96)

#### Parameters

| Parameter | Type                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindNeighborsOptions`](/api/rx-plugin-graph/interfaces/FindNeighborsOptions.md)&lt;`T`, [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;, `U`&gt; |

#### Returns

`Promise`&lt;[`GraphQueryResult`](/api/rx-plugin-graph/type-aliases/GraphQueryResult.md)&lt;[`NeighborResult`](/api/rx-plugin-graph/interfaces/NeighborResult.md)&lt;`T`, `V`&gt;&gt;&gt;

---

### findNeighbors$() \{#findneighbors-1\}

```ts
findNeighbors$(options): Observable<GraphQueryResult<NeighborResult<T, V>>>;
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L74)

查询邻居节点

#### Parameters

| Parameter | Type                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindNeighborsOptions`](/api/rx-plugin-graph/interfaces/FindNeighborsOptions.md)&lt;`T`, [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;, `U`&gt; |

#### Returns

`Observable`&lt;[`GraphQueryResult`](/api/rx-plugin-graph/type-aliases/GraphQueryResult.md)&lt;[`NeighborResult`](/api/rx-plugin-graph/interfaces/NeighborResult.md)&lt;`T`, `V`&gt;&gt;&gt;

#### Remarks

- 指定 entityId 时：根据 level 返回 N 跳邻居
- direction 控制查询方向（入边/出边/双向）
- level=0 时直接返回空数组（不查询邻居）

#### Example

```typescript
// 查询直接好友
const friends = await repo.findNeighbors({ entityId: 'alice-id', level: 1 });
```

---

### findOne() \{#findone\}

```ts
findOne(options): Observable<InstanceType<T> | null>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:73

查找一个实体

#### Parameters

| Parameter | Type                                                                | Description               |
| --------- | ------------------------------------------------------------------- | ------------------------- |
| `options` | [`FindOneOptions`](/api/rx/interfaces/FindOneOptions.md)&lt;`T`&gt; | 查询选项，包含 where 条件 |

#### Returns

`Observable`&lt;`InstanceType`&lt;`T`&gt; \| `null`&gt;

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`findOne`](/api/rx/classes/Repository.md#findone)

---

### findOneOrFail() \{#findoneorfail\}

```ts
findOneOrFail(options): Observable<InstanceType<T>>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:78

查找一个实体，查不到就抛出错误

#### Parameters

| Parameter | Type                                                                            | Description               |
| --------- | ------------------------------------------------------------------------------- | ------------------------- |
| `options` | [`FindOneOrFailOptions`](/api/rx/interfaces/FindOneOrFailOptions.md)&lt;`T`&gt; | 查询选项，包含 where 条件 |

#### Returns

`Observable`&lt;`InstanceType`&lt;`T`&gt;&gt;

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`findOneOrFail`](/api/rx/classes/Repository.md#findoneorfail)

---

### findPaths() \{#findpaths\}

```ts
findPaths(options): Promise<GraphQueryResult<GraphPath<T>>>;
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L155)

#### Parameters

| Parameter | Type                                                                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindPathsOptions`](/api/rx-plugin-graph/interfaces/FindPathsOptions.md)&lt;`T`, [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;, `U`&gt; |

#### Returns

`Promise`&lt;[`GraphQueryResult`](/api/rx-plugin-graph/type-aliases/GraphQueryResult.md)&lt;[`GraphPath`](/api/rx-plugin-graph/interfaces/GraphPath.md)&lt;`T`&gt;&gt;&gt;

---

### findPaths$() \{#findpaths-1\}

```ts
findPaths$(options): Observable<GraphQueryResult<GraphPath<T>>>;
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:137](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L137)

查询两个节点之间的所有路径

#### Parameters

| Parameter | Type                                                                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindPathsOptions`](/api/rx-plugin-graph/interfaces/FindPathsOptions.md)&lt;`T`, [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;, `U`&gt; |

#### Returns

`Observable`&lt;[`GraphQueryResult`](/api/rx-plugin-graph/type-aliases/GraphQueryResult.md)&lt;[`GraphPath`](/api/rx-plugin-graph/interfaces/GraphPath.md)&lt;`T`&gt;&gt;&gt;

#### Remarks

- 返回所有非循环路径（节点不重复）
- 排序规则：首先按路径长度升序，长度相同时按总权重升序（权重越小优先）
- maxDepth 限制搜索深度，防止指数级爆炸

#### Example

```typescript
// 查询 Alice 到 Bob 的所有路径
const paths = await repo.findPaths({ fromId: 'alice-id', toId: 'bob-id', maxDepth: 5 });
```

---

### get() \{#get\}

```ts
get(id): Observable<InstanceType<T>>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:68

根据 id 获取实体

#### Parameters

| Parameter | Type                                                                                  | Description      |
| --------- | ------------------------------------------------------------------------------------- | ---------------- |
| `id`      | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt; | 实体的唯一标识符 |

#### Returns

`Observable`&lt;`InstanceType`&lt;`T`&gt;&gt;

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`get`](/api/rx/classes/Repository.md#get)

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

[`Repository`](/api/rx/classes/Repository.md).[`getEntityRef`](/api/rx/classes/Repository.md#getentityref)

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

[`Repository`](/api/rx/classes/Repository.md).[`hasEntityRef`](/api/rx/classes/Repository.md#hasentityref)

---

### rawQuery() \{#rawquery\}

```ts
protected rawQuery(sql, params?): Promise<RawQueryResult>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:208

执行原始 SQL 查询
用于条件 UPDATE 等需要绕过 ORM 的场景

#### Parameters

| Parameter | Type        | Description |
| --------- | ----------- | ----------- |
| `sql`     | `string`    | SQL 语句    |
| `params?` | `unknown`[] | 绑定参数    |

#### Returns

`Promise`&lt;[`RawQueryResult`](/api/rx/interfaces/RawQueryResult.md)&gt;

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`rawQuery`](/api/rx/classes/Repository.md#rawquery)

---

### refreshAllQueries() \{#refreshallqueries\}

```ts
refreshAllQueries(): void;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:62

**`Internal`**

重跑本仓储的全部活查询（US-314 B1.4）：本实例换挂了表集，订阅原样保留，发出的是新那套表里的结果。

#### Returns

`void`

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`refreshAllQueries`](/api/rx/classes/Repository.md#refreshallqueries)

---

### remove() \{#remove\}

```ts
remove(entity, preconditions?): Promise<InstanceType<T>>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:156

删除实体

#### Parameters

| Parameter        | Type                                                                                   | Description                                    |
| ---------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `entity`         | `InstanceType`&lt;`T`&gt;                                                              | 要删除的实体实例                               |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）；不给时与今天逐字节一致 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

#### Throws

[AiaoRxReadOnlyError](/api/rx/classes/AiaoRxReadOnlyError.md) 只读实例（以 rejected Promise 给出）

#### Throws

[PermissionDeniedError](/api/rx/classes/PermissionDeniedError.md) 实体声明 `delete: 'system'`；或 delete 是规则形式、持久化前像的作用域上没有
所需权限（授权快照未取到时一律拒绝，US-029）（以 rejected Promise 给出）

#### Throws

[WorktreeTableSetMismatchError](/api/rx/classes/WorktreeTableSetMismatchError.md) 实体不是在本实例此刻挂的那套表上读出的（以 rejected Promise 给出）

#### Throws

带了前置条件时：预期分支对不上，或基线之后这条记录被改过、已不存在，由能力插件抛出；一条都不写（US-333）

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`remove`](/api/rx/classes/Repository.md#remove)

---

### removeEdge() \{#removeedge\}

```ts
removeEdge(from, to): Promise<void>;
```

Defined in: [rx-plugin-graph/src/GraphRepository.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/GraphRepository.ts#L174)

移除边

#### Parameters

| Parameter | Type                      |
| --------- | ------------------------- |
| `from`    | `InstanceType`&lt;`T`&gt; |
| `to`      | `InstanceType`&lt;`T`&gt; |

#### Returns

`Promise`&lt;`void`&gt;

---

### reorder() \{#reorder\}

```ts
reorder(id, target): Promise<InstanceType<T>>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:201

把一行移到目标位置（仅限启用了 `manualOrder` 的实体）

#### Parameters

| Parameter | Type                                                                                                                                                  | Description                                                                                                                                                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`      | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt;                                                                 | 被移动行的 id                                                                                                                                                                                                                                      |
| `target`  | [`ReorderTarget`](/api/rx/type-aliases/ReorderTarget.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt;&gt; | 目标位置：前后邻居 `{ prevId, nextId }`，或追加到某组末尾 `{ group }` （键恰好是分组字段，整表排序为 `{}`）；邻居目标可带 `expectedGroup`，在事务内拒绝已换组的邻居。 两种目标的字段不能混写（`{ group, expectedGroup }` 以 `invalidTarget` 拒绝） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

移动后的实体；已在目标位置时原样返回、零写

#### Throws

[AiaoRxReadOnlyError](/api/rx/classes/AiaoRxReadOnlyError.md) 只读实例，在开事务前抛出

#### Throws

[PermissionDeniedError](/api/rx/classes/PermissionDeniedError.md) 实体声明 `update: 'system'`，在开事务前抛出；或 update 是规则形式、要移动的行
移动前后的作用域上没有所需权限（US-029），在事务里算出落点之后、写入之前抛出

#### Throws

[SortOrderError](/api/rx/classes/SortOrderError.md) 见 [SortOrderErrorReason](/api/rx/type-aliases/SortOrderErrorReason.md)（邻居已不在 `expectedGroup` 为 `'staleTarget'`）；
抛出时一条写都没有提交

#### Remarks

输入是移动意图而不是最终排列：读邻居、复核相邻、算键、写入都在主适配器的同一个事务内，
组内移动只写 `sortOrder`，跨组移动只写分组字段与 `sortOrder`，不连带保存实例上其他未提交的改动。
主端是 remote-only 或 QueryCache 时拒绝——本地只有序列的子集，拿它算键会与远端不一致。

#### Example

```typescript
const repository = rx.entityManager.getRepository(Category);
await repository.reorder(movedId, { prevId: aboveId, nextId: belowId });
await repository.reorder(movedId, { group: {} }); // 整表排序：移到末尾
await todos.reorder(todoId, { group: { completed: true } }); // 分组排序：移到「已完成」组末尾
```

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`reorder`](/api/rx/classes/Repository.md#reorder)

---

### update() \{#update\}

```ts
update(
   entity,
   patch,
   preconditions?
): Promise<InstanceType<T>>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:144

更新实体

#### Parameters

| Parameter        | Type                                                                                   | Description                                    |
| ---------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `entity`         | `InstanceType`&lt;`T`&gt;                                                              | 要更新的实体实例                               |
| `patch`          | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt;                                             | 部分更新数据                                   |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）；不给时与今天逐字节一致 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

#### Throws

[AiaoRxReadOnlyError](/api/rx/classes/AiaoRxReadOnlyError.md) 只读实例（以 rejected Promise 给出）

#### Throws

[PermissionDeniedError](/api/rx/classes/PermissionDeniedError.md) 实体声明 `update: 'system'`；或 update 是规则形式、持久化前像或写后的作用域上
没有所需权限（授权快照未取到时一律拒绝，US-029）（以 rejected Promise 给出）

#### Throws

[SortOrderError](/api/rx/classes/SortOrderError.md) 手动排序键不合法；改分组字段落在 remote-only / QueryCache 主端

#### Throws

[WorktreeTableSetMismatchError](/api/rx/classes/WorktreeTableSetMismatchError.md) 实体不是在本实例此刻挂的那套表上读出的（以 rejected Promise 给出）

#### Throws

带了前置条件时：预期分支对不上（`StaleActiveBranchError`），或要写的字段在基线之后被改成了别的值
（`WorkingTreeRecordBaselineChangedError`），由能力插件抛出；一条都不写（US-333）

#### Remarks

分组手动排序实体改了分组字段而没给 `sortOrder` 时，在主适配器事务内追加到新组末尾（US-028 AC#16）。
update 是规则形式时，读前像、判定与写入同在本地主适配器的一个事务里（US-029）。
带前置条件时同样如此：核对排在规则判定与写入之前，三者同一个事务。

门面在进主端之前先 `prepareUpdate(patch)` 占住编辑起点、结束时释放，自己不回填：回填由主端决定，
`patch` 引用与回填语义的契约见 [IRepository.update](/api/rx/interfaces/IRepository.md#update)。

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`update`](/api/rx/classes/Repository.md#update)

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

[`Repository`](/api/rx/classes/Repository.md).[`updateEntity`](/api/rx/classes/Repository.md#updateentity)

---

### writeMutations()? \{#writemutations\}

```ts
writeMutations ? <M>(executor, mutations, next) : Promise<InstanceType<M>[]>;
```

Defined in: packages/rx/dist/repository/Repository.d.ts:173

批量写入钩子（可选）：本地主适配器执行批量写入（`saveMany` / `mutations` / 多实体 `save()`）时，
在批次所在的同一个写事务里包住 `executor.mutations`。

#### Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-m"></a> `M` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter   | Type                                                                        | Description                                                            |
| ----------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `executor`  | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)          | 本批写事务的执行器                                                     |
| `mutations` | [`AiaoRxMutationsMap`](/api/rx/interfaces/AiaoRxMutationsMap.md)&lt;`M`&gt; | 整批的创建 / 更新 / 删除（含其他实体类型）                             |
| `next`      | () => `Promise`&lt;`InstanceType`&lt;`M`&gt;[]&gt;                          | 执行本批写入及其余门面的钩子；实现必须调用且只调用一次，并返回它的结果 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`M`&gt;[]&gt;

本批写入的实体

#### Remarks

门面仓储覆写单条 `create` / `update` 做保存期校验时，批量写入不经过它们——实现本钩子才能让批量写入
同口径。`next` 之前可原地规范化本批实体；`next` 之后读到的是本批写入后的库状态（同批内互相依赖的行
可见），抛错即整批回滚。内存里已由 `next` 推进的实体状态不随回滚恢复，与批内存储层约束拒绝同一语义。
remote-only 与 QueryCache 主端的批次不调用本钩子（后者逐条经门面，已走单条路径）；持有 executor 的
事务内写入属适配器轴，同样不经过门面。

#### Inherited from

[`Repository`](/api/rx/classes/Repository.md).[`writeMutations`](/api/rx/classes/Repository.md#writemutations)
