# SyncHistoryBridge

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L33)

**`Internal`**

同步插件可见的历史侧能力。

## Remarks

由 `VersionManager.syncBridge` 提供，`SyncManager` 在构造时接过去。

## Properties

### pushInFlight \{#pushinflight\}

```ts
readonly pushInFlight: PushInFlightRegistry;
```

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L42)

「哪些变更此刻正在飞往远端」的登记处。

#### Remarks

push 与 undo 唯一的会合点，主人是 [VersionManager](/api/rx-plugin-history/interfaces/VersionManager.md) —— undo 侧经
`rx.versionManager.pushInFlight` 读它，push 侧经本桥认领区间。
两边读的必须是同一个实例，见 [PushInFlightRegistry](/api/rx-plugin-history/classes/PushInFlightRegistry.md)。

## Methods

### beginPullableSettlement() \{#beginpullablesettlement\}

```ts
beginPullableSettlement(): number;
```

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L72)

pull 开始前签发结算令牌。

#### Returns

`number`

令牌，交回 [settlePull](#settlepull) / [settleAbortedPull](#settleabortedpull) /
[reconcilePullableCount](#reconcilepullablecount)

#### Remarks

必须在真正发起 pull **之前**取：拉取期间到达的远端事件描述的是快照之后的新变更，
结算时要能看出来，否则「完整同步」的归零会把它们一起吞掉。

---

### captureUndoHistory() \{#captureundohistory\}

```ts
captureUndoHistory(branchId): () => void;
```

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L60)

捕获来源分支当前撤销会话；回调在换挂后仍只使该代会话失效。

#### Parameters

| Parameter  | Type     | Description        |
| ---------- | -------- | ------------------ |
| `branchId` | `string` | 同步读取的来源分支 |

#### Returns

来源分支的失效回调

() => `void`

---

### clearUndoHistory() \{#clearundohistory\}

```ts
clearUndoHistory(): void;
```

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L52)

与远端合并之后清空当前分支的 undo/redo —— 合并前的内容已经 undo 不回去了

#### Returns

`void`

---

### incrementPullableCount() \{#incrementpullablecount\}

```ts
incrementPullableCount(count): void;
```

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L109)

远端事件到达时累加待拉计数。

#### Parameters

| Parameter | Type     | Description                      |
| --------- | -------- | -------------------------------- |
| `count`   | `number` | 本次事件里属于当前激活分支的条数 |

#### Returns

`void`

---

### reconcilePullableCount() \{#reconcilepullablecount\}

```ts
reconcilePullableCount(token, count): boolean;
```

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L102)

用远端水位线校准待拉计数。

#### Parameters

| Parameter | Type     | Description                                                    |
| --------- | -------- | -------------------------------------------------------------- |
| `token`   | `number` | [beginPullableSettlement](#beginpullablesettlement) 签发的令牌 |
| `count`   | `number` | 按各仓库持久化水位线算出的待拉总数                             |

#### Returns

`boolean`

用上了为 `true`；令牌签发之后有 pull 结算过（或会话重置）时为 `false`：
这次数的是拉取之前的游标，计数不动，调用方该重算（US-233）

---

### settleAbortedPull() \{#settleabortedpull\}

```ts
settleAbortedPull(token, pulled): void;
```

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L92)

按一次抛错 pull 已落库的部分结算待拉计数。

#### Parameters

| Parameter | Type     | Description                                                    |
| --------- | -------- | -------------------------------------------------------------- |
| `token`   | `number` | [beginPullableSettlement](#beginpullablesettlement) 签发的令牌 |
| `pulled`  | `number` | 抛错前已经真实落库的条数，一条都没落时传 0                     |

#### Returns

`void`

#### Remarks

令牌必须收回，否则代次永远停在旧值，后续结算全被判成「并发」。

---

### settlePull() \{#settlepull\}

```ts
settlePull(
   token,
   options,
   result
): void;
```

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L81)

按一次成功 pull 的实际覆盖范围结算待拉计数。

#### Parameters

| Parameter | Type                                                              | Description                                                    |
| --------- | ----------------------------------------------------------------- | -------------------------------------------------------------- |
| `token`   | `number`                                                          | [beginPullableSettlement](#beginpullablesettlement) 签发的令牌 |
| `options` | [`PullOptions`](/api/rx/interfaces/PullOptions.md) \| `undefined` | 发起 pull 时的选项                                             |
| `result`  | [`PullResult`](/api/rx/interfaces/PullResult.md)                  | pull 的结果                                                    |

#### Returns

`void`

---

### syncing() \{#syncing\}

```ts
syncing<T>(fn): Promise<T>;
```

Defined in: [rx-plugin-history/src/sync-history-bridge.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/sync-history-bridge.ts#L49)

在可重入同步上下文中执行：期间产生的本地写入不进 undo/redo 栈。

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter | Type                       | Description |
| --------- | -------------------------- | ----------- |
| `fn`      | () => `Promise`&lt;`T`&gt; | 同步动作    |

#### Returns

`Promise`&lt;`T`&gt;
