---
sidebar_label: 'SqliteTreeRepository⟨T⟩'
---

# SqliteTreeRepository`<T>`

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts#L27)

树形实体仓库

`findDescendants` / `findAncestors` 一律 `addQueryCache(result, true)`（forcedUpdate）。

这不只是为了刷新 `hasChildren` 等计算属性——非 forced 路径已经会刷新计算属性。
forcedUpdate 同时把 `state.origin` 重置为数据库行，从而抵消 **P0-004**：
迟到的本 tab CREATE/UPDATE 事件经 `QueryManager#serialize` → `createEntityRef`
→ `EntityStatus.replace` 会把活实体与 origin 一起回写成旧值，
之后的 `save()` 因 `patch === {}` 静默丢写。

代价：会覆盖调用方未保存的本地编辑。P0-004 修好之前**不要**改回非 forced，
否则 `findAncestors` 订阅在父级二次变更时不再发射
（见 `shared-tree.suite.ts` 「findAncestors 订阅：父级变更应触发增量更新」）。
与 `PGliteTreeRepository` 保持一致。

## Extends

- [`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md)&lt;`T`&gt;

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Implements

- [`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md)&lt;`T`&gt;

## Constructors

### Constructor

```ts
new SqliteTreeRepository<T>(adapter, EntityType): SqliteTreeRepository<T>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L21)

#### Parameters

| Parameter    | Type                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------- |
| `adapter`    | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |
| `EntityType` | `T`                                                                                         |

#### Returns

`SqliteTreeRepository`&lt;`T`&gt;

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`constructor`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#constructor)

## Properties

### adapter \{#adapter\}

```ts
protected adapter: AiaoRxAdapterSqliteBase;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L22)

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`adapter`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#adapter)

---

### EntityType \{#entitytype\}

```ts
readonly EntityType: T;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:20

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`EntityType`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#entitytype)

---

### metadata \{#metadata\}

```ts
readonly metadata: EntityMetadata;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L19)

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`metadata`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#metadata)

---

### rx \{#rx\}

```ts
protected readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:19

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`rx`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#rx)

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

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`_STATIC_METHODS`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#_static_methods)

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

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`staticMethods`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#staticmethods)

## Methods

### addQueryCache() \{#addquerycache\}

```ts
addQueryCache(
   sqliteSuccessResult,
   forcedUpdate?,
   submissions?
): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L70)

添加缓存

#### Parameters

| Parameter             | Type                                                                                   | Default value | Description                                                                      |
| --------------------- | -------------------------------------------------------------------------------------- | ------------- | -------------------------------------------------------------------------------- |
| `sqliteSuccessResult` | [`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md) | `undefined`   | -                                                                                |
| `forcedUpdate?`       | `boolean`                                                                              | `false`       | 强制刷新，在数据有的情况下也会更新数据，在修改数据的情况下需要                   |
| `submissions?`        | `SqliteWriteSubmissions`&lt;`T`&gt;                                                    | `undefined`   | 写入回执专用：本次写入的提交记录（按被写的实体索引），回填时保留提交之后的新编辑 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`addQueryCache`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#addquerycache)

---

### count() \{#count\}

```ts
count(options): Promise<number>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepository.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepository.ts#L67)

查询实体数量

#### Parameters

| Parameter | Type                                                                                        | Description                                                         |
| --------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `options` | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"countOptions"`&gt; | 查询选项（详见 [CountOptions](/api/rx/interfaces/CountOptions.md)） |

#### Returns

`Promise`&lt;`number`&gt;

满足条件的行数

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`count`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#count)

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`count`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#count)

---

### countAncestors() \{#countancestors\}

```ts
countAncestors(options): Promise<number>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts#L46)

查询祖先节点数量

#### Parameters

| Parameter | Type                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `options` | [`FindTreeOptions`](/api/rx-plugin-tree/interfaces/FindTreeOptions.md)&lt;`T`&gt; |

#### Returns

`Promise`&lt;`number`&gt;

#### Remarks

- 指定 entityId 时：**不包含当前节点**，只统计祖先数量
- 不指定 entityId 时：根节点的数量

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`countAncestors`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#countancestors)

---

### countDescendants() \{#countdescendants\}

```ts
countDescendants(options): Promise<number>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts#L34)

查询子孙实体数量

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

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepository.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepository.ts#L73)

创建实体

#### Parameters

| Parameter | Type                      | Description                                                                                          |
| --------- | ------------------------- | ---------------------------------------------------------------------------------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 实体实例（通常由 [EntityManager.instantiate](/api/rx/interfaces/EntityManager.md#instantiate) 创建） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

持久化完成后的实体；与入参**不是**同一引用（实现可换新实例）

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`create`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#create)

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`create`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#create)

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

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`createEntityRef`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#createentityref)

---

### find() \{#find\}

```ts
find(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepository.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepository.ts#L60)

按查询条件读实体，并把结果行合进身份映射。

#### Parameters

| Parameter | Type                                                                                       | Description |
| --------- | ------------------------------------------------------------------------------------------ | ----------- |
| `options` | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findOptions"`&gt; | 查询条件    |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

结果行对应的实体（命中缓存的返回同一引用）

#### Remarks

回填走 [SqliteRepositoryBase.mergeQueryCache](/api/rx-adapter-sqlite-core/classes/SqliteRepositoryBase.md#mergequerycache) 而不是 `addQueryCache(result)`：
后者在 `forcedUpdate = false` 下**只建新实体、不碰已缓存的**，于是任何绕过 ORM 的写
（提交图的 HEAD CAS、启用提交能力的 CAS）落库之后，本进程再怎么 `find()` 都只读得到
缓存里那份旧值——CAS 明明把 `headRevision` 推到了 1，读回来还是 0，下一次提交因此
永远撞 `head_revision_conflict`。PGlite 那一端每次读都回填，同一段代码在两个后端上
结果不同。

也不用 `addQueryCache(result, true)`：那是整行覆盖 + `modified` 归零，会把用户尚未
保存的编辑写进基线后静默清空（见 `entity-status.ts#applyExternal`）。

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`find`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#find)

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`find`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#find)

---

### findAncestors() \{#findancestors\}

```ts
findAncestors(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts#L40)

查询祖先节点

#### Parameters

| Parameter | Type                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `options` | [`FindTreeOptions`](/api/rx-plugin-tree/interfaces/FindTreeOptions.md)&lt;`T`&gt; |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Remarks

- 指定 entityId 时：包含当前节点 + 祖先节点
- 不指定 entityId 时：所有根节点（起点是全部根，根往上没有祖先）

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`findAncestors`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#findancestors)

---

### findByRowIds() \{#findbyrowids\}

```ts
findByRowIds(rowIds, forceRefresh?): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L29)

#### Parameters

| Parameter       | Type       | Default value |
| --------------- | ---------- | ------------- |
| `rowIds`        | `bigint`[] | `undefined`   |
| `forceRefresh?` | `boolean`  | `false`       |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`findByRowIds`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#findbyrowids)

---

### findDescendants() \{#finddescendants\}

```ts
findDescendants(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteTreeRepository.ts#L28)

查询子孙实体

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

### findOne() \{#findone\}

```ts
findOne(options): Promise<InstanceType<T> | undefined>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepository.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepository.ts#L38)

#### Parameters

| Parameter | Type                                                                                          |
| --------- | --------------------------------------------------------------------------------------------- |
| `options` | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findOneOptions"`&gt; |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt; \| `undefined`&gt;

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`findOne`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#findone)

---

### get() \{#get\}

```ts
get(id): Promise<InstanceType<T>>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepository.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepository.ts#L26)

#### Parameters

| Parameter | Type                                                                                  |
| --------- | ------------------------------------------------------------------------------------- |
| `id`      | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt; |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`get`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#get)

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

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`getEntityRef`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#getentityref)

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

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`hasEntityRef`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#hasentityref)

---

### mergeQueryCache() \{#mergequerycache\}

```ts
protected mergeQueryCache(sqliteSuccessResult, applySaved?): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L96)

把结果行合进身份映射：干净实体整行刷新，脏实体逐字段避让未保存的编辑。

#### Parameters

| Parameter             | Type                                                                                   | Description          |
| --------------------- | -------------------------------------------------------------------------------------- | -------------------- |
| `sqliteSuccessResult` | [`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md) | 查询或更新后的结果集 |
| `applySaved?`         | (`data`) => `void`                                                                     | -                    |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

结果行对应的实体（命中缓存的返回同一引用）

#### Remarks

查询与更新都可能在等待数据库期间收到新编辑；结果行推进基线后，已保存字段自然
收敛为空差异，新编辑继续保留为下一次保存的 patch。

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`mergeQueryCache`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#mergequerycache)

---

### remove() \{#remove\}

```ts
remove(entity): Promise<InstanceType<T>>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepository.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepository.ts#L113)

删除实体

#### Parameters

| Parameter | Type                      | Description                  |
| --------- | ------------------------- | ---------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 待删除的实体（按 `id` 定位） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

删除完成后的实体（字段清空、`local` 置为 `false`）

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`remove`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#remove)

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`remove`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#remove)

---

### update() \{#update\}

```ts
update(entity, patch): Promise<InstanceType<T>>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepository.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepository.ts#L92)

更新实体

#### Parameters

| Parameter | Type                                       | Description                          |
| --------- | ------------------------------------------ | ------------------------------------ |
| `entity`  | `InstanceType`&lt;`T`&gt;                  | 待更新的实体（提供 `id` 与最新字段） |
| `patch`   | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt; | 字段级 patch；未列出的字段不会被改动 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

持久化完成后的实体

#### Remarks

**同一轮更新沿仓储链必须传同一个 `patch` 引用**：门面、验证层与本地适配器各自拿它调
`EntityStatus.prepareUpdate`，按引用共享编辑起点。中间层克隆或重建 `patch`，写入期间的编辑
（含改回原值）在回填时就失去保护。

回填语义随实现而异：本地 SQL 仓储（sqlite-core / PGlite）经 `prepareUpdate().apply` 把 UPDATE 的
回填行合回**入参实体**并返回它，基线前移、已保存字段的差异收敛。远端主端不走这条（既有行为）：
Supabase 返回新建实例，入参实体的基线不前移、`patch` 不清空；QueryCache 主端远端写成功时只把返回
字段赋回入参实体，基线靠本地落地回刷推进，不经 `apply` 的写入期编辑保护（离线降级转给本地 SQL 仓储）。

#### Implementation of

[`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md).[`update`](/api/rx-plugin-tree/interfaces/ITreeRepository.md#update)

#### Inherited from

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`update`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#update)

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

[`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md).[`updateEntity`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md#updateentity)
