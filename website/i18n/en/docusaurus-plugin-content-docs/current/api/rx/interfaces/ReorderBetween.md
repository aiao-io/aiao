---
sidebar_label: 'ReorderBetween⟨Id⟩'
---

# ReorderBetween`<Id>`

Defined in: [rx/src/sortable/sortable.interface.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.interface.ts#L74)

重排目标：移动到两个邻居之间

## Remarks

移到序列首部时 `prevId` 为 `null`，移到尾部时 `nextId` 为 `null`；两侧都为 `null` 不合法，
要移到末尾请用 [ReorderToGroupEnd](/api/rx/interfaces/ReorderToGroupEnd.md)。

## Type Parameters

| Type Parameter                      | Description  |
| ----------------------------------- | ------------ |
| <a id="type-parameter-id"></a> `Id` | 实体主键类型 |

## Properties

### expectedGroup? \{#expectedgroup\}

```ts
expectedGroup?: Readonly<Record<string, unknown>>;
```

Defined in: [rx/src/sortable/sortable.interface.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.interface.ts#L80)

可选的期望目标分组；键集合与分组字段一致，事务内发现邻居已换组时报 staleTarget。

---

### nextId \{#nextid\}

```ts
nextId: Id | null;
```

Defined in: [rx/src/sortable/sortable.interface.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.interface.ts#L78)

目标位置之后的那一行；移到尾部时为 `null`

---

### prevId \{#previd\}

```ts
prevId: Id | null;
```

Defined in: [rx/src/sortable/sortable.interface.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.interface.ts#L76)

目标位置之前的那一行；移到首部时为 `null`
