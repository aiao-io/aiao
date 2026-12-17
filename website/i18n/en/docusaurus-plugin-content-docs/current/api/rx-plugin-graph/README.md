# rx-plugin-graph

> Implements: [US-503 图数据插件](https://github.com/aiao-io/aiao/blob/main/requirements/stories/plugin/US-503-graph-data.md)

AiaoRX 图数据插件，提供有向/无向图、可选边权重与属性、邻居查询和路径查询。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-adapter-wa-sqlite @aiao/rx-plugin-graph
```

## 使用

```typescript
import { PropertyType, AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { GraphEntity, GraphEntityBase, aiaoRxPluginGraph } from '@aiao/rx-plugin-graph';
// SQLite 实现从子路径导入 —— 根入口不再强制拉入它，
// 只用 PGlite / Supabase 时不会为此付出打包体积（GRAPH-010）
import { SqliteGraphRepository } from '@aiao/rx-plugin-graph/sqlite';

@GraphEntity({
  name: 'Person',
  properties: [{ name: 'name', type: PropertyType.string }],
  features: `{ graph: { type: 'directed-graph', weight: true } }`
})
class Person extends GraphEntityBase {
  name!: string;
}

const rx = new AiaoRx({
  dbName: 'social',
  entities: [Person],
  sync: `{ type: SyncType.None, local: { adapter: 'wa-sqlite' } }`
});

rx.use(aiaoRxPluginGraph).adapter(
  'wa-sqlite',
  db =>
    new AiaoRxAdapterWaSqlite(db, {
      vfs: 'MemoryAsyncVFS',
      async: true,
      wasmPath: '/wa-sqlite/wa-sqlite-async.wasm',
      repositories: `{ GraphRepository: SqliteGraphRepository }`
    })
);

await rx.connect('wa-sqlite');
rx.init();

const alice = new Person({ name: 'Alice' });
const bob = new Person({ name: 'Bob' });
await rx.entityManager.saveMany([alice, bob]);
await Person.addEdge(alice, bob, 1);

Person.findNeighbors$({ entityId: alice.id, direction: 'out', level: 1 }).subscribe(neighbors => {
  console.log(neighbors[0]?.node.name);
});
```

`level=0` 不返回邻居。`findNeighbors()`、`countNeighbors()` 和 `findPaths()` 保留 Promise API；对应的
`findNeighbors$()`、`countNeighbors$()` 和 `findPaths$()` 返回会随节点或边变更刷新的 Observable。
邻居查询不包含起始节点，路径查询返回非循环路径及对应边信息。邻居与路径结果默认最多返回
1000 条，调用方可通过 `limit` 调低或提高，上限为 10000；结果超过 `limit` 或路径搜索触及内部资源上限时，数组的 `truncated` 为 `true`。

## 边表与可写检出位

边表是插件为每个图实体单独登记的实体（`<节点名>_edges`），节点删了边跟着级联删。节点不写变更日志（`log: false`）时边也不写，
与多对多中间表同一条规则。实例挂在工作树插件的可写检出位上时，节点与边都进那套影子表，邻居与路径查询只看这套表；
节点与边只有一个进影子表时（例如节点走 QueryCache 同步、边没有），图查询直接拒绝，不把两个检出位的数据接成一张图。

## 连接纪元

插件声明 `lifecycle: 'scoped'`，唯一的宿主改动——注册 `GraphRepository`——登记在 `install(scope)`
收到的作用域上，`disconnectAll()` 时随作用域一起撤销，宿主不会调用 `destroy()`。重新 `connect()`
会重新注册。改造前这条注册没人管，断连后仓库仍挂在 `rx` 上、指向的却是一个已经拆掉的纪元。

## Fileoverview

AiaoRx Graph 插件
图数据库插件，提供图结构数据存储和查询能力

主要功能：

- 图结构实体支持（GraphEntity）
- 邻居节点查询（findNeighbors）
- 路径查询（findPaths）
- 边管理（addEdge/removeEdge）

## Classes

| Class                                                                  | Description                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------- |
| [AiaoRxPluginGraph](/api/rx-plugin-graph/classes/AiaoRxPluginGraph.md) | AiaoRx 插件接口                                         |
| [GraphEntityBase](/api/rx-plugin-graph/classes/GraphEntityBase.md)     | 图实体装饰器配置 定义了图结构所需的边关系和遍历能力     |
| [GraphRepository](/api/rx-plugin-graph/classes/GraphRepository.md)     | 图结构实体仓库 提供图查询能力：邻居节点查询、路径查询等 |

## Interfaces

| Interface                                                                                             | Description                                        |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| [CountNeighborsQuery](/api/rx-plugin-graph/interfaces/CountNeighborsQuery.md)                         | CountNeighbors 查询任务 统计指定节点的邻居节点数量 |
| [EdgeFilterOptionsFull](/api/rx-plugin-graph/interfaces/EdgeFilterOptionsFull.md)                     | 边过滤条件（权重 + 属性）                          |
| [EdgeFilterOptionsWithProperties](/api/rx-plugin-graph/interfaces/EdgeFilterOptionsWithProperties.md) | 边过滤条件（带属性）                               |
| [EdgeFilterOptionsWithWeight](/api/rx-plugin-graph/interfaces/EdgeFilterOptionsWithWeight.md)         | 边过滤条件（带权重）                               |
| [EdgeInfo](/api/rx-plugin-graph/interfaces/EdgeInfo.md)                                               | 边信息（基础）                                     |
| [EdgeInfoFull](/api/rx-plugin-graph/interfaces/EdgeInfoFull.md)                                       | 边信息（权重 + 属性）                              |
| [EdgeInfoWithProperties](/api/rx-plugin-graph/interfaces/EdgeInfoWithProperties.md)                   | 边信息（带属性）                                   |
| [EdgeInfoWithWeight](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md)                           | 边信息（带权重）                                   |
| [FindNeighborsOptions](/api/rx-plugin-graph/interfaces/FindNeighborsOptions.md)                       | 图邻居查询选项（基础）                             |
| [FindNeighborsQuery](/api/rx-plugin-graph/interfaces/FindNeighborsQuery.md)                           | FindNeighbors 查询任务 查找指定节点的邻居节点      |
| [FindPathsOptions](/api/rx-plugin-graph/interfaces/FindPathsOptions.md)                               | 图路径查询选项（基础）                             |
| [FindPathsQuery](/api/rx-plugin-graph/interfaces/FindPathsQuery.md)                                   | FindPaths 查询任务 查找两个节点之间的所有路径      |
| [GraphPath](/api/rx-plugin-graph/interfaces/GraphPath.md)                                             | 图路径结果                                         |
| [IGraphRepository](/api/rx-plugin-graph/interfaces/IGraphRepository.md)                               | 图结构仓库接口（基础）                             |
| [NeighborResult](/api/rx-plugin-graph/interfaces/NeighborResult.md)                                   | 图邻居查询结果（基础）                             |

## Type Aliases

| Type Alias                                                                                  | Description                                                     |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [EdgeFilterOptions](/api/rx-plugin-graph/type-aliases/EdgeFilterOptions.md)                 | 边过滤条件基础接口(无权重、无属性)                              |
| [GraphEdgeInfoType](/api/rx-plugin-graph/type-aliases/GraphEdgeInfoType.md)                 | -                                                               |
| [GraphEdgeProperties](/api/rx-plugin-graph/type-aliases/GraphEdgeProperties.md)             | -                                                               |
| [GraphEdgePropertiesRecord](/api/rx-plugin-graph/type-aliases/GraphEdgePropertiesRecord.md) | -                                                               |
| [GraphEdgePropertyValue](/api/rx-plugin-graph/type-aliases/GraphEdgePropertyValue.md)       | 边属性值类型                                                    |
| [GraphEntityType](/api/rx-plugin-graph/type-aliases/GraphEntityType.md)                     | 图实体类型 扩展了基础实体静态类型，支持图结构操作的构造函数类型 |
| [GraphQueryResult](/api/rx-plugin-graph/type-aliases/GraphQueryResult.md)                   | 带资源截断状态的图查询数组。                                    |
| [GraphWhere](/api/rx-plugin-graph/type-aliases/GraphWhere.md)                               | 图查询的节点过滤条件                                            |
| [IGraphEntity](/api/rx-plugin-graph/type-aliases/IGraphEntity.md)                           | 图实体接口 表示支持图结构操作的实体类型                         |

## Variables

| Variable                                                                                      | Description                                                  |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [aiaoRxPluginGraph](/api/rx-plugin-graph/variables/aiaoRxPluginGraph.md)                      | -                                                            |
| [GRAPH\_DEFAULT\_MAX\_DEPTH](/api/rx-plugin-graph/variables/GRAPH_DEFAULT_MAX_DEPTH.md)       | 路径查询默认最大深度                                         |
| [GRAPH\_DEFAULT\_RESULT\_LIMIT](/api/rx-plugin-graph/variables/GRAPH_DEFAULT_RESULT_LIMIT.md) | 图查询默认最多返回的结果数。                                 |
| [GRAPH\_ENTITY\_BASE\_OPTIONS](/api/rx-plugin-graph/variables/GRAPH_ENTITY_BASE_OPTIONS.md)   | 图实体基类的元数据选项                                       |
| [GRAPH\_MAX\_DEPTH](/api/rx-plugin-graph/variables/GRAPH_MAX_DEPTH.md)                        | 路径查询最大深度限制                                         |
| [GRAPH\_MAX\_LEVEL](/api/rx-plugin-graph/variables/GRAPH_MAX_LEVEL.md)                        | 图查询最大层级 防止递归查询层级过深导致性能问题              |
| [GRAPH\_MAX\_PATH\_EXPANSIONS](/api/rx-plugin-graph/variables/GRAPH_MAX_PATH_EXPANSIONS.md)   | 单次路径查询允许加入递归 CTE 的最大行数。                    |
| [GRAPH\_MAX\_RESULT\_LIMIT](/api/rx-plugin-graph/variables/GRAPH_MAX_RESULT_LIMIT.md)         | 图查询允许调用方请求的结果数硬上限。                         |
| [GRAPH\_QUERY\_TYPES](/api/rx-plugin-graph/variables/GRAPH_QUERY_TYPES.md)                    | 图查询任务类型集合 用于 merge 操作中快速判断是否为图相关查询 |

## Functions

| Function                                                                                 | Description                                                                  |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [createGraphQueryResult](/api/rx-plugin-graph/functions/createGraphQueryResult.md)       | 给数组附加不可枚举的截断状态，保持既有数组比较与序列化行为。                 |
| [GraphEntity](/api/rx-plugin-graph/functions/GraphEntity.md)                             | 图实体装饰器 用于将类标记为图结构实体，并处理图特定的元数据, 生成 edges 表等 |
| [normalizeNeighborsOptions](/api/rx-plugin-graph/functions/normalizeNeighborsOptions.md) | 规范化邻居查询选项                                                           |
| [normalizePathsOptions](/api/rx-plugin-graph/functions/normalizePathsOptions.md)         | 规范化路径查询选项                                                           |
