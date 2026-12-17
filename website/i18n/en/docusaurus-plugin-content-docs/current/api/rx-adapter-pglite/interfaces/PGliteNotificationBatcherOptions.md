# PGliteNotificationBatcherOptions

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L39)

[PGliteNotificationBatcher](/api/rx-adapter-pglite/classes/PGliteNotificationBatcher.md) 的入参。

## Properties

### batchTimeout? \{#batchtimeout\}

```ts
readonly batchTimeout?: number;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L45)

trailing 防抖间隔（毫秒），默认 [DEFAULT\_NOTIFY\_BATCH\_TIMEOUT\_MS](/api/rx-adapter-pglite/variables/DEFAULT_NOTIFY_BATCH_TIMEOUT_MS.md)。

---

### emit \{#emit\}

```ts
readonly emit: (event) => void;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L43)

冲刷时派发一条聚合后的变更事件。

#### Parameters

| Parameter | Type                                                                          |
| --------- | ----------------------------------------------------------------------------- |
| `event`   | [`PGliteChangeEvent`](/api/rx-adapter-pglite/interfaces/PGliteChangeEvent.md) |

#### Returns

`void`

---

### maxBatchWait? \{#maxbatchwait\}

```ts
readonly maxBatchWait?: number;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L47)

窗口硬上限（毫秒），默认 [DEFAULT\_NOTIFY\_MAX\_BATCH\_WAIT\_MS](/api/rx-adapter-pglite/variables/DEFAULT_NOTIFY_MAX_BATCH_WAIT_MS.md)。

---

### maxPendingEvents? \{#maxpendingevents\}

```ts
readonly maxPendingEvents?: number;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L49)

窗口容量上限，默认 [DEFAULT\_NOTIFY\_MAX\_PENDING\_EVENTS](/api/rx-adapter-pglite/variables/DEFAULT_NOTIFY_MAX_PENDING_EVENTS.md)。

---

### onParseError? \{#onparseerror\}

```ts
readonly onParseError?: (error) => void;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L51)

解析 payload 失败时的上报口；不传则丢弃。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `error`   | `unknown` |

#### Returns

`void`

---

### resolveDbName \{#resolvedbname\}

```ts
readonly resolveDbName: () => string;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L41)

取当前数据库名；用 getter 而不是值，是因为 `init()` 之后它才确定。

#### Returns

`string`
