---
sidebar_label: 'IGraphRepository⟨T, V, EdgeInfoType⟩'
---

# IGraphRepository`<T, V, EdgeInfoType>`

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:335](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L335)

图结构仓库接口（基础）

## Extends

- [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt;

## Type Parameters

| Type Parameter                                                                                                            | Default type                                                                             |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md)                            | -                                                                                        |
| <a id="type-parameter-v"></a> `V` _extends_ [`EdgeFilterOptions`](/api/rx-plugin-graph/type-aliases/EdgeFilterOptions.md) | [`EdgeFilterOptionsFull`](/api/rx-plugin-graph/interfaces/EdgeFilterOptionsFull.md)      |
| <a id="type-parameter-edgeinfotype"></a> `EdgeInfoType`                                                                   | [`GraphEdgeInfoType`](/api/rx-plugin-graph/type-aliases/GraphEdgeInfoType.md)&lt;`V`&gt; |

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

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:443](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L443)

添加边

#### Parameters

| Parameter     | Type                                                                                                      | Description                                            |
| ------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `from`        | `InstanceType`&lt;`T`&gt;                                                                                 | 起始节点                                               |
| `to`          | `InstanceType`&lt;`T`&gt;                                                                                 | 目标节点                                               |
| `weight?`     | `number` \| `null`                                                                                        | 边权重（需要在元数据中启用 features.graph.weight）     |
| `properties?` | \| [`GraphEdgeProperties`](/api/rx-plugin-graph/type-aliases/GraphEdgeProperties.md)&lt;`V`&gt; \| `null` | 边属性（需要在元数据中启用 features.graph.properties） |

#### Returns

`Promise`&lt;`void`&gt;

#### Example

```typescript
await User.addEdge(userA, userB, 8, {
  category: 'colleague',
  since: '2024-01-01'
});
```

---

### count() \{#count\}

```ts
count(options): Promise<number>;
```

Defined in: packages/rx/dist/repository/repository.interface.d.ts:33

查询实体数量

#### Parameters

| Parameter | Type                                                                                        | Description                                                         |
| --------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `options` | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"countOptions"`&gt; | 查询选项（详见 [CountOptions](/api/rx/interfaces/CountOptions.md)） |

#### Returns

`Promise`&lt;`number`&gt;

满足条件的行数

#### Inherited from

[`IRepository`](/api/rx/interfaces/IRepository.md).[`count`](/api/rx/interfaces/IRepository.md#count)

---

### countNeighbors() \{#countneighbors\}

```ts
countNeighbors(options): Promise<number>;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:394](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L394)

统计邻居节点数量

#### Parameters

| Parameter | Type                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindNeighborsOptions`](/api/rx-plugin-graph/interfaces/FindNeighborsOptions.md)&lt;`T`, [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;, `V`&gt; |

#### Returns

`Promise`&lt;`number`&gt;

邻居数量（不包含起始节点）

#### Remarks

统计规则与 findNeighbors 一致，但性能更高（无需返回完整节点数据）

#### Example

```typescript
// 统计好友数量
const count = await User.countNeighbors({
  entityId: 'user1',
  level: 1
});
```

---

### create() \{#create\}

```ts
create(entity): Promise<InstanceType<T>>;
```

Defined in: packages/rx/dist/repository/repository.interface.d.ts:40

创建实体

#### Parameters

| Parameter | Type                      | Description                                                                                          |
| --------- | ------------------------- | ---------------------------------------------------------------------------------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 实体实例（通常由 [EntityManager.instantiate](/api/rx/interfaces/EntityManager.md#instantiate) 创建） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

持久化完成后的实体；与入参**不是**同一引用（实现可换新实例）

#### Inherited from

[`IRepository`](/api/rx/interfaces/IRepository.md).[`create`](/api/rx/interfaces/IRepository.md#create)

---

### find() \{#find\}

```ts
find(options): Promise<InstanceType<T>[]>;
```

Defined in: packages/rx/dist/repository/repository.interface.d.ts:26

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

#### Inherited from

[`IRepository`](/api/rx/interfaces/IRepository.md).[`find`](/api/rx/interfaces/IRepository.md#find)

---

### findNeighbors() \{#findneighbors\}

```ts
findNeighbors(options): Promise<GraphQueryResult<NeighborResult<T, EdgeInfoType>>>;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:373](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L373)

查询邻居节点（带边信息）

#### Parameters

| Parameter | Type                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindNeighborsOptions`](/api/rx-plugin-graph/interfaces/FindNeighborsOptions.md)&lt;`T`, [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;, `V`&gt; |

#### Returns

`Promise`&lt;[`GraphQueryResult`](/api/rx-plugin-graph/type-aliases/GraphQueryResult.md)&lt;[`NeighborResult`](/api/rx-plugin-graph/interfaces/NeighborResult.md)&lt;`T`, `EdgeInfoType`&gt;&gt;&gt;

邻居节点数组，每个元素包含节点和边信息

#### Remarks

- 返回结果**不包含起始节点**（遍历携带 visited path，存在环/回边时也不会回流）
- 结果按节点去重：同一节点通过不同路径到达时只保留最小 level；
  同一最短层级存在多条边时，返回 weight 最小的边（无权图按边端点 id 稳定选取）
- 默认按 level 升序、weight 升序、节点 id 升序排序

#### Example

```typescript
// 查询直接好友
const neighbors = await User.findNeighbors({
  entityId: 'user1',
  level: 1
});
// neighbors[0].node => 邻居节点
// neighbors[0].edge => `{ sourceId, targetId, direction, weight, properties }`
// neighbors[0].level => 1

// 查询高权重的商业伙伴（2度人脉）
const partners = await User.findNeighbors({
  entityId: 'user1',
  level: 2,
  edgeWhere: {
    weight: { min: 5 },
    properties: `{ category: 'business' }`
  }
});
```

---

### findPaths() \{#findpaths\}

```ts
findPaths(options): Promise<GraphQueryResult<GraphPath<T>>>;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:425](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L425)

查询两个节点之间的所有路径

#### Parameters

| Parameter | Type                                                                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindPathsOptions`](/api/rx-plugin-graph/interfaces/FindPathsOptions.md)&lt;`T`, [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;, `V`&gt; |

#### Returns

`Promise`&lt;[`GraphQueryResult`](/api/rx-plugin-graph/type-aliases/GraphQueryResult.md)&lt;[`GraphPath`](/api/rx-plugin-graph/interfaces/GraphPath.md)&lt;`T`&gt;&gt;&gt;

路径数组，按长度和权重排序

#### Remarks

- 返回所有非循环路径（节点不重复）
- `fromId === toId` 时返回的是**真实环路**（如 `A→B→A`），不含 0 长度的退化路径；
  起点自身不构成一条路径，因此该场景下每条结果的 `length` 都 ≥ 1
- 排序规则：首先按路径长度升序，长度相同时按总权重升序（权重越小优先）
- maxDepth 限制搜索深度，防止指数级爆炸
- 边数组包含完整的边信息（方向、权重、属性）

#### Example

```typescript
// 查找城市间的最短路径
const paths = await City.findPaths({
  fromId: 'beijing',
  toId: 'shanghai',
  maxDepth: 5,
  edgeWhere: `{ properties: { roadType: 'highway' } }`
});
// paths[0] => 最短路径
// paths[0].nodes => [北京, 天津, 上海]
// paths[0].edges => [{ sourceId, targetId, weight, properties }, ...]
// paths[0].length => 2（经过2条边）
// paths[0].totalWeight => 500（总权重）
```

---

### remove() \{#remove\}

```ts
remove(entity): Promise<InstanceType<T>>;
```

Defined in: packages/rx/dist/repository/repository.interface.d.ts:65

删除实体

#### Parameters

| Parameter | Type                      | Description                  |
| --------- | ------------------------- | ---------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 待删除的实体（按 `id` 定位） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

删除完成后的实体（字段清空、`local` 置为 `false`）

#### Inherited from

[`IRepository`](/api/rx/interfaces/IRepository.md).[`remove`](/api/rx/interfaces/IRepository.md#remove)

---

### removeEdge() \{#removeedge\}

```ts
removeEdge(from, to): Promise<void>;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:459](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L459)

移除边

#### Parameters

| Parameter | Type                      | Description |
| --------- | ------------------------- | ----------- |
| `from`    | `InstanceType`&lt;`T`&gt; | 起始节点    |
| `to`      | `InstanceType`&lt;`T`&gt; | 目标节点    |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

对于无向图，会同时删除双向边

---

### update() \{#update\}

```ts
update(entity, patch): Promise<InstanceType<T>>;
```

Defined in: packages/rx/dist/repository/repository.interface.d.ts:58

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

#### Inherited from

[`IRepository`](/api/rx/interfaces/IRepository.md).[`update`](/api/rx/interfaces/IRepository.md#update)
