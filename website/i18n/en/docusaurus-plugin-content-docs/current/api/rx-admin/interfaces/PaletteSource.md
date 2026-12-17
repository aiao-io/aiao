# PaletteSource

Defined in: [rx-admin/src/palette/controller.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L24)

结果来源。同步源提供全量候选由面板模糊过滤；异步源自行按查询返回（如全文搜索）。

## Properties

### groupLabel? \{#grouplabel\}

```ts
readonly groupLabel?: string;
```

Defined in: [rx-admin/src/palette/controller.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L30)

分组标题字面量。

---

### groupLabelKey? \{#grouplabelkey\}

```ts
readonly groupLabelKey?: string;
```

Defined in: [rx-admin/src/palette/controller.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L28)

分组标题翻译键。

---

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-admin/src/palette/controller.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L26)

唯一标识。

---

### items? \{#items\}

```ts
readonly items?: () => readonly PaletteItem[];
```

Defined in: [rx-admin/src/palette/controller.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L32)

同步源：返回全量候选。

#### Returns

readonly [`PaletteItem`](/api/rx-admin/interfaces/PaletteItem.md)[]

---

### minQueryLength? \{#minquerylength\}

```ts
readonly minQueryLength?: number;
```

Defined in: [rx-admin/src/palette/controller.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L36)

异步源触发搜索的最短查询长度，缺省 1。

---

### remember? \{#remember\}

```ts
readonly remember?: boolean;
```

Defined in: [rx-admin/src/palette/controller.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L38)

选中后是否记入最近使用；缺省同步源记录、异步源不记录。

---

### search? \{#search\}

```ts
readonly search?: (query, signal) => Promise<readonly PaletteItem[]>;
```

Defined in: [rx-admin/src/palette/controller.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L34)

异步源：按查询搜索，查询变化时 `signal` 会被中止。

#### Parameters

| Parameter | Type          |
| --------- | ------------- |
| `query`   | `string`      |
| `signal`  | `AbortSignal` |

#### Returns

`Promise`&lt;readonly [`PaletteItem`](/api/rx-admin/interfaces/PaletteItem.md)[]&gt;
