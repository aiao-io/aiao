# MatchResult

Defined in: [rx-admin/src/palette/fuzzy.ts:5](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/fuzzy.ts#L5)

一次匹配的结果。

## Properties

### ranges \{#ranges\}

```ts
readonly ranges: readonly MatchRange[];
```

Defined in: [rx-admin/src/palette/fuzzy.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/fuzzy.ts#L9)

命中区间，已排序合并。

---

### score \{#score\}

```ts
readonly score: number;
```

Defined in: [rx-admin/src/palette/fuzzy.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/fuzzy.ts#L7)

分数，越大越相关。
