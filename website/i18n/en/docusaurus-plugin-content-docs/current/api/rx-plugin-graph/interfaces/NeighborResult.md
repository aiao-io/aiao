---
sidebar_label: 'NeighborResult⟨T, EdgeInfoType⟩'
---

# NeighborResult`<T, EdgeInfoType>`

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L124)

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

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L133)

连接边信息

---

### level \{#level\}

```ts
level: number;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L141)

跳数（从起始节点的距离）

- 1: 直接邻居（1跳）
- 2: 2跳邻居
- 3: 3跳邻居

---

### node \{#node\}

```ts
node: InstanceType<T>;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L128)

邻居节点
