# SyncErrorEvent

Defined in: [rx/src/rx-events.ts:520](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L520)

同步错误事件

当 pull() 或 push() 操作失败时触发

## Constructors

### Constructor

```ts
new SyncErrorEvent(direction, error): SyncErrorEvent;
```

Defined in: [rx/src/rx-events.ts:523](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L523)

#### Parameters

| Parameter   | Type                                                     | Description |
| ----------- | -------------------------------------------------------- | ----------- |
| `direction` | [`SyncDirection`](/api/rx/type-aliases/SyncDirection.md) | 同步方向    |
| `error`     | `Error`                                                  | 错误信息    |

#### Returns

`SyncErrorEvent`

## Properties

### direction \{#direction\}

```ts
readonly direction: SyncDirection;
```

Defined in: [rx/src/rx-events.ts:525](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L525)

同步方向

---

### error \{#error\}

```ts
readonly error: Error;
```

Defined in: [rx/src/rx-events.ts:527](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L527)

错误信息

---

### type \{#type\}

```ts
readonly type: "SYNC_ERROR" = SYNC_ERROR_EVENT;
```

Defined in: [rx/src/rx-events.ts:521](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L521)
