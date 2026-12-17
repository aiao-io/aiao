# DevToolsSnapshotStore

Defined in: [rx-devtools/src/provider/snapshot.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L88)

一个 session 的快照仓库；**同时最多持有一份**活跃快照。

## Properties

### active \{#active\}

```ts
readonly active: boolean;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L90)

当前是否持有一份可分页的快照。

## Methods

### cancel() \{#cancel\}

```ts
cancel(): void;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L116)

中止在途物化并释放活跃快照。幂等。

#### Returns

`void`

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L119)

拆除仓库：中止在途物化、释放快照，此后 [open](#open) 恒返回 `snapshot_expired`。

#### Returns

`void`

---

### open() \{#open\}

```ts
open(pageSize?): Promise<DevToolsSnapshotResult>;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L102)

物化一份新快照并返回它的第一页。

#### Parameters

| Parameter   | Type     | Description                   |
| ----------- | -------- | ----------------------------- |
| `pageSize?` | `number` | 每页记录数，1–500，默认 100。 |

#### Returns

`Promise`&lt;[`DevToolsSnapshotResult`](/api/rx-devtools/type-aliases/DevToolsSnapshotResult.md)&gt;

第一页、取消，或 `invalid_message` / `snapshot_busy` / `snapshot_too_large`。

#### Remarks

已有的活跃快照会先被释放——它的 cursor 之后只会得到 `snapshot_expired`，
而不会读到新快照的数据。

---

### page() \{#page\}

```ts
page(cursor): DevToolsSnapshotResult;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L110)

读取活跃快照的后续页。

#### Parameters

| Parameter | Type                                                                              | Description                      |
| --------- | --------------------------------------------------------------------------------- | -------------------------------- |
| `cursor`  | [`DevToolsSnapshotCursor`](/api/rx-devtools/interfaces/DevToolsSnapshotCursor.md) | 必须绑定当前快照且落在页边界上。 |

#### Returns

[`DevToolsSnapshotResult`](/api/rx-devtools/type-aliases/DevToolsSnapshotResult.md)

该页，或 `snapshot_expired` / `invalid_message`。被拒时**不**刷新 idle。

---

### release() \{#release\}

```ts
release(): void;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L113)

释放活跃快照与它的 idle 计时器。幂等。

#### Returns

`void`
