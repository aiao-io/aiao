---
sidebar_label: 'EdgeInfoFull⟨EdgeProperties⟩'
---

# EdgeInfoFull`<EdgeProperties>`

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L95)

边信息（权重 + 属性）

## Extends

- [`EdgeInfoWithWeight`](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md)
- [`EdgeInfoWithProperties`](/api/rx-plugin-graph/interfaces/EdgeInfoWithProperties.md)&lt;`EdgeProperties`&gt;

## Type Parameters

| Type Parameter                                              | Default type                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| <a id="type-parameter-edgeproperties"></a> `EdgeProperties` | [`GraphEdgePropertiesRecord`](/api/rx-plugin-graph/type-aliases/GraphEdgePropertiesRecord.md) |

## Properties

### direction \{#direction\}

```ts
direction: 'in' | 'out';
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L75)

#### Inherited from

[`EdgeInfoWithWeight`](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md).[`direction`](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md#direction)

---

### properties \{#properties\}

```ts
properties: EdgeProperties | null;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L89)

#### Inherited from

[`EdgeInfoWithProperties`](/api/rx-plugin-graph/interfaces/EdgeInfoWithProperties.md).[`properties`](/api/rx-plugin-graph/interfaces/EdgeInfoWithProperties.md#properties)

---

### sourceId \{#sourceid\}

```ts
sourceId: string;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L73)

#### Inherited from

[`EdgeInfoWithWeight`](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md).[`sourceId`](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md#sourceid)

---

### targetId \{#targetid\}

```ts
targetId: string;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L74)

#### Inherited from

[`EdgeInfoWithWeight`](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md).[`targetId`](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md#targetid)

---

### weight \{#weight\}

```ts
weight: number | null;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L82)

#### Inherited from

[`EdgeInfoWithWeight`](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md).[`weight`](/api/rx-plugin-graph/interfaces/EdgeInfoWithWeight.md#weight)
