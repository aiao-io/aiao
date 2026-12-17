# ReplayCommitMarker

Defined in: [rx-plugin-replay/src/types.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L80)

录像里的一个 commit 标记（`listCommitMarkers()`）。

## Properties

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx-plugin-replay/src/types.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L85)

---

### commitId \{#commitid\}

```ts
readonly commitId: string;
```

Defined in: [rx-plugin-replay/src/types.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L84)

---

### seq \{#seq\}

```ts
readonly seq: number;
```

Defined in: [rx-plugin-replay/src/types.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L81)

---

### timestamp \{#timestamp\}

```ts
readonly timestamp: number;
```

Defined in: [rx-plugin-replay/src/types.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L83)

标记事件的时间戳（epoch ms），即回放时间轴上的位置。
