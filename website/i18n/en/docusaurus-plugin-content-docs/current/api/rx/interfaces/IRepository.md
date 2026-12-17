---
sidebar_label: 'IRepository⟨T⟩'
---

# IRepository`<T>`

Defined in: [rx/src/repository/repository.interface.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/repository.interface.ts#L16)

数据仓库管理接口

一个 IRepository 对应**一个**实体的所有 CRUD + 查询能力。
适配器（`rx-adapter-sqlite` / `-pglite` / `-supabase` / `-sqliteai`）
通过 [AdapterRepositoryConstructor](/api/rx/type-aliases/AdapterRepositoryConstructor.md) 提供本接口的实现，
`Repository`（[Repository](/api/rx/classes/Repository.md)）则把"同步 + 事务 + 缓存"叠加上去。

## Remarks

**不做合并**：写入是逐实体的，调用方需要事务时走 [TransactionExecutor](/api/rx/interfaces/TransactionExecutor.md)；
**不做订阅**：本接口只承诺 `Promise` 形式的拉取结果，实时通知由 [QueryManager](/api/rx/interfaces/QueryManager.md)
的 `Observable` 单独承担 —— 让两套 API 各司其职，调用方按需挑选。

## Extended by

- [`QueryCachePrimary`](/api/rx/interfaces/QueryCachePrimary.md)
- [`IGraphRepository`](/api/rx-plugin-graph/interfaces/IGraphRepository.md)
- [`ITreeRepository`](/api/rx-plugin-tree/interfaces/ITreeRepository.md)

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Methods

### count() \{#count\}

```ts
count(options): Promise<number>;
```

Defined in: [rx/src/repository/repository.interface.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/repository.interface.ts#L35)

查询实体数量

#### Parameters

| Parameter | Type                                                                                        | Description                                                         |
| --------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `options` | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"countOptions"`&gt; | 查询选项（详见 [CountOptions](/api/rx/interfaces/CountOptions.md)） |

#### Returns

`Promise`&lt;`number`&gt;

满足条件的行数

---

### create() \{#create\}

```ts
create(entity): Promise<InstanceType<T>>;
```

Defined in: [rx/src/repository/repository.interface.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/repository.interface.ts#L43)

创建实体

#### Parameters

| Parameter | Type                      | Description                                                                                          |
| --------- | ------------------------- | ---------------------------------------------------------------------------------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 实体实例（通常由 [EntityManager.instantiate](/api/rx/interfaces/EntityManager.md#instantiate) 创建） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

持久化完成后的实体；与入参**不是**同一引用（实现可换新实例）

---

### find() \{#find\}

```ts
find(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx/src/repository/repository.interface.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/repository.interface.ts#L27)

查询多个实体

#### Parameters

| Parameter | Type                                                                                       | Description                                                       |
| --------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `options` | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findOptions"`&gt; | 查询选项（详见 [FindOptions](/api/rx/interfaces/FindOptions.md)） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

满足条件的实体数组；无匹配返回空数组（**不**抛错）

#### Remarks

返回的是实体实例（带状态机），不是裸数据 —— 调用方后续 `save()` / `remove()`
等操作会沿用同一个状态对象，避免"查询回来就丢上下文"。

---

### remove() \{#remove\}

```ts
remove(entity): Promise<InstanceType<T>>;
```

Defined in: [rx/src/repository/repository.interface.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/repository.interface.ts#L70)

删除实体

#### Parameters

| Parameter | Type                      | Description                  |
| --------- | ------------------------- | ---------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 待删除的实体（按 `id` 定位） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

删除完成后的实体（字段清空、`local` 置为 `false`）

---

### update() \{#update\}

```ts
update(entity, patch): Promise<InstanceType<T>>;
```

Defined in: [rx/src/repository/repository.interface.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/repository.interface.ts#L62)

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
