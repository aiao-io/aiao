---
sidebar_label: 'FindPathsOptions⟨T, U, V⟩'
---

# FindPathsOptions`<T, U, V>`

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:237](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L237)

图路径查询选项（基础）

## Type Parameters

| Type Parameter                                                                                                            | Default type                                                                  |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md)                            | [`EntityType`](/api/rx/type-aliases/EntityType.md)                            |
| <a id="type-parameter-u"></a> `U`                                                                                         | [`GraphWhere`](/api/rx-plugin-graph/type-aliases/GraphWhere.md)&lt;`T`&gt;    |
| <a id="type-parameter-v"></a> `V` _extends_ [`EdgeFilterOptions`](/api/rx-plugin-graph/type-aliases/EdgeFilterOptions.md) | [`EdgeFilterOptions`](/api/rx-plugin-graph/type-aliases/EdgeFilterOptions.md) |

## Properties

### direction? \{#direction\}

```ts
direction?: "in" | "out" | "both";
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:259](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L259)

查询方向

- 'in': 入边路径
- 'out': 出边路径
- 'both': 双向路径（默认）

#### Default

```ts
'both';
```

---

### edgeWhere? \{#edgewhere\}

```ts
edgeWhere?: V;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:291](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L291)

边约束条件
应用于路径上的所有边

#### Example

```typescript
// 只走高速公路
edgeWhere: `{ properties: { roadType: 'highway' } }`;

// 避免拥堵路段（需要启用 weight）
edgeWhere: `{ weight: { max: 10 } }`;
```

---

### fromId \{#fromid\}

```ts
fromId: EntityStaticType<T, 'idType'>;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:245](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L245)

源节点 ID

---

### limit? \{#limit\}

```ts
limit?: number;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:298](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L298)

最多返回的路径数。

#### Default

```ts
1000;
```

#### Maximum

10000

---

### maxDepth? \{#maxdepth\}

```ts
maxDepth?: number;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:270](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L270)

最大搜索深度（防止过度搜索）

#### Default

```ts
10;
```

#### Maximum

100

#### Remarks

路径搜索的复杂度随深度指数增长
建议根据实际图的密度调整此值

---

### toId \{#toid\}

```ts
toId: EntityStaticType<T, 'idType'>;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:250](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L250)

目标节点 ID

---

### where? \{#where\}

```ts
where?: U;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:276](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L276)

节点约束条件
应用于路径上的所有中间节点
