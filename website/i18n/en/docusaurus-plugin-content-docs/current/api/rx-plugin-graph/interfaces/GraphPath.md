---
sidebar_label: 'GraphPath⟨T⟩'
---

# GraphPath`<T>`

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:304](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L304)

图路径结果

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Properties

### edges \{#edges\}

```ts
edges: object[];
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:314](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L314)

路径上的边数组（按顺序）

#### properties?

```ts
properties?:
  | GraphEdgePropertiesRecord
  | null;
```

#### sourceId

```ts
sourceId: string;
```

#### targetId

```ts
targetId: string;
```

#### weight?

```ts
weight?: number | null;
```

---

### length \{#length\}

```ts
length: number;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:324](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L324)

路径长度（跳数）

---

### nodes \{#nodes\}

```ts
nodes: (InstanceType < T) > [];
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:309](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L309)

路径上的节点数组（按顺序）
包括源节点和目标节点

---

### totalWeight? \{#totalweight\}

```ts
totalWeight?: number;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:329](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L329)

总权重（如果启用了边权重）
