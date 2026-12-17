---
sidebar_label: 'Ranked⟨T⟩'
---

# Ranked`<T>`

Defined in: [rx-admin/src/palette/fuzzy.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/fuzzy.ts#L121)

排序后的候选。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`Rankable`](/api/rx-admin/interfaces/Rankable.md) |

## Properties

### item \{#item\}

```ts
readonly item: T;
```

Defined in: [rx-admin/src/palette/fuzzy.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/fuzzy.ts#L123)

原候选。

---

### labelRanges \{#labelranges\}

```ts
readonly labelRanges: readonly MatchRange[];
```

Defined in: [rx-admin/src/palette/fuzzy.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/fuzzy.ts#L127)

主文本的命中区间；仅在次要文本命中时为空。

---

### score \{#score\}

```ts
readonly score: number;
```

Defined in: [rx-admin/src/palette/fuzzy.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/fuzzy.ts#L125)

综合分。
