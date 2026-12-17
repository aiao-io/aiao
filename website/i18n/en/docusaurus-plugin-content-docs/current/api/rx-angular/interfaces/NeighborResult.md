---
sidebar_label: 'NeighborResult⟨T, EdgeInfoType⟩'
---

# NeighborResult`<T, EdgeInfoType>`

Defined in: packages/rx-plugin-graph/dist/graph-repository.interface.d.ts:100

图邻居查询结果（基础）

## Type Parameters

| Type Parameter                                                                                 | Default type                                              |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | -                                                         |
| <a id="type-parameter-edgeinfotype"></a> `EdgeInfoType`                                        | [`EdgeInfo`](/api/rx-plugin-graph/interfaces/EdgeInfo.md) |

## Properties

### edge \{#edge\}

```ts
edge: EdgeInfoType;
```

Defined in: packages/rx-plugin-graph/dist/graph-repository.interface.d.ts:108

连接边信息

---

### level \{#level\}

```ts
level: number;
```

Defined in: packages/rx-plugin-graph/dist/graph-repository.interface.d.ts:115

跳数（从起始节点的距离）

- 1: 直接邻居（1跳）
- 2: 2跳邻居
- 3: 3跳邻居

---

### node \{#node\}

```ts
node: InstanceType<T>;
```

Defined in: packages/rx-plugin-graph/dist/graph-repository.interface.d.ts:104

邻居节点
