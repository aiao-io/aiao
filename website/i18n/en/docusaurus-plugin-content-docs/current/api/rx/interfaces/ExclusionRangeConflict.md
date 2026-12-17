# ExclusionRangeConflict

Defined in: [rx/src/AiaoRxError.ts:363](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L363)

区间排他冲突里一维区间的双方取值（见 [AiaoRxExclusionViolationError](/api/rx/classes/AiaoRxExclusionViolationError.md)）。

## Properties

### bounds \{#bounds\}

```ts
readonly bounds: "[)" | "[]";
```

Defined in: [rx/src/AiaoRxError.ts:369](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L369)

区间边界：`[)` 左闭右开、`[]` 两端闭合

---

### existing \{#existing\}

```ts
readonly existing: readonly [unknown, unknown];
```

Defined in: [rx/src/AiaoRxError.ts:373](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L373)

已有冲突行在该维的 `[起点, 终点]`；`null` 即该侧无界

---

### from \{#from\}

```ts
readonly from: string;
```

Defined in: [rx/src/AiaoRxError.ts:365](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L365)

区间起点列（属性名）

---

### incoming \{#incoming\}

```ts
readonly incoming: readonly [unknown, unknown];
```

Defined in: [rx/src/AiaoRxError.ts:371](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L371)

本次写入行在该维的 `[起点, 终点]`；`null` 即该侧无界

---

### to \{#to\}

```ts
readonly to: string;
```

Defined in: [rx/src/AiaoRxError.ts:367](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L367)

区间终点列（属性名）
