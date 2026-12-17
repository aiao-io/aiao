# PGliteNotificationBatcher

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L60)

把裸 NOTIFY 聚合成 [PGliteChangeEvent](/api/rx-adapter-pglite/interfaces/PGliteChangeEvent.md)。

## Remarks

按 `type + table + id` 去重，按 `type + table` 分组，窗口到期或超限时一次性派发。

## Constructors

### Constructor

```ts
new PGliteNotificationBatcher(options): PGliteNotificationBatcher;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L87)

#### Parameters

| Parameter | Type                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| `options` | [`PGliteNotificationBatcherOptions`](/api/rx-adapter-pglite/interfaces/PGliteNotificationBatcherOptions.md) |

#### Returns

`PGliteNotificationBatcher`

## Accessors

### batchTimeout \{#batchtimeout\}

#### Get Signature

```ts
get batchTimeout(): number;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L73)

trailing 防抖间隔（毫秒）。

##### Returns

`number`

---

### hasScheduledFlush \{#hasscheduledflush\}

#### Get Signature

```ts
get hasScheduledFlush(): boolean;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L83)

当前是否有一个还没到期的防抖定时器。

##### Returns

`boolean`

---

### pendingCount \{#pendingcount\}

#### Get Signature

```ts
get pendingCount(): number;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L78)

尚未分发的行事件数量。

##### Returns

`number`

## Methods

### accept() \{#accept\}

```ts
accept(channel, payload): void;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L100)

收下一条 NOTIFY。

#### Parameters

| Parameter | Type     | Description                   |
| --------- | -------- | ----------------------------- |
| `channel` | `string` | 频道名，形如 `<table>_notify` |
| `payload` | `string` | 触发器写入的 JSON 文本        |

#### Returns

`void`

---

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L166)

丢弃窗口内的全部事件，不派发。用于断开连接。

#### Returns

`void`

---

### flush() \{#flush\}

```ts
flush(): void;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L140)

立即派发窗口内的全部事件并清空窗口；已排的防抖定时器一并取消。

#### Returns

`void`
