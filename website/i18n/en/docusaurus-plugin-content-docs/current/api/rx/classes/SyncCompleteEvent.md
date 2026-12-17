# SyncCompleteEvent

Defined in: [rx/src/rx-events.ts:504](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L504)

同步完成事件

当 pull() 或 push() 操作成功完成时触发

## Constructors

### Constructor

```ts
new SyncCompleteEvent(direction, result): SyncCompleteEvent;
```

Defined in: [rx/src/rx-events.ts:507](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L507)

#### Parameters

| Parameter   | Type                                                                                                    | Description |
| ----------- | ------------------------------------------------------------------------------------------------------- | ----------- |
| `direction` | [`SyncDirection`](/api/rx/type-aliases/SyncDirection.md)                                                | 同步方向    |
| `result`    | \| [`PullResult`](/api/rx/interfaces/PullResult.md) \| [`PushResult`](/api/rx/interfaces/PushResult.md) | 同步结果    |

#### Returns

`SyncCompleteEvent`

## Properties

### direction \{#direction\}

```ts
readonly direction: SyncDirection;
```

Defined in: [rx/src/rx-events.ts:509](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L509)

同步方向

---

### result \{#result\}

```ts
readonly result:
  | PullResult
  | PushResult;
```

Defined in: [rx/src/rx-events.ts:511](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L511)

同步结果

---

### type \{#type\}

```ts
readonly type: "SYNC_COMPLETE" = SYNC_COMPLETE_EVENT;
```

Defined in: [rx/src/rx-events.ts:505](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L505)
