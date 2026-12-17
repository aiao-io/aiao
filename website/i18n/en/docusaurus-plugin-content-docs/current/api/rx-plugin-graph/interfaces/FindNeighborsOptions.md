---
sidebar_label: 'FindNeighborsOptions⟨T, U, V⟩'
---

# FindNeighborsOptions`<T, U, V>`

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L153)

图邻居查询选项（基础）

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

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L170)

查询方向

- 'in': 入边邻居（指向当前节点的节点）
- 'out': 出边邻居（从当前节点指出的节点）
- 'both': 双向邻居（默认）

#### Default

```ts
'both';
```

---

### edgeWhere? \{#edgewhere\}

```ts
edgeWhere?: V;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L224)

边过滤条件
应用于连接边的属性（权重、自定义属性等）

#### Example

```typescript
// 只查询高权重的邻居（需要启用 weight）
edgeWhere: `{ weight: { min: 5 } }`;

// 只查询特定类别的关系
edgeWhere: `{ properties: { category: 'business' } }`;
```

---

### entityId \{#entityid\}

```ts
entityId: EntityStaticType<T, 'idType'>;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:161](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L161)

起始节点 ID

---

### level? \{#level\}

```ts
level?: number;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:203](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L203)

最大跳数（不包含起始节点）

- 0: 不查询任何邻居（findNeighbors 返回空数组，countNeighbors 返回 0）
- 1: 仅直接邻居（1跳）
- 2: 1跳 + 2跳邻居
- 3: 1跳 + 2跳 + 3跳邻居

#### Default

```ts
1;
```

#### Minimum

0

#### Maximum

100

#### Remarks

- **返回结果不包含起始节点本身**
- 当 level \< 0 时，会被规范化为 1
- 当 level \> 100 时，会被限制为 100（防止性能问题）
- 结果自动去重（同一节点通过不同路径到达时只返回最短路径）

#### Example

```typescript
// 查询直接好友（1跳）
findNeighbors({ entityId: 'user1', level: 1 });
// 返回: [{ node: friend1, edge: {...}, level: 1 }, ...]

// 查询好友的好友（2度人脉，1跳+2跳）
findNeighbors({ entityId: 'user1', level: 2 });
// 返回: [
//   { node: friend1, edge: {...}, level: 1 },      // 1跳
//   { node: friendOfFriend, edge: {...}, level: 2 } // 2跳
// ]
```

---

### limit? \{#limit\}

```ts
limit?: number;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:231](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L231)

findNeighbors 最多返回的节点数；countNeighbors 忽略此字段。

#### Default

```ts
1000;
```

#### Maximum

10000

---

### where? \{#where\}

```ts
where?: U;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L209)

节点过滤条件
应用于邻居节点的属性
