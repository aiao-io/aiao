# SyncBeginEvent

Defined in: [rx/src/rx-events.ts:490](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L490)

同步开始事件

当开始执行 pull() 或 push() 操作时触发

## Constructors

### Constructor

```ts
new SyncBeginEvent(direction): SyncBeginEvent;
```

Defined in: [rx/src/rx-events.ts:493](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L493)

#### Parameters

| Parameter   | Type                                                     | Description |
| ----------- | -------------------------------------------------------- | ----------- |
| `direction` | [`SyncDirection`](/api/rx/type-aliases/SyncDirection.md) | 同步方向    |

#### Returns

`SyncBeginEvent`

## Properties

### direction \{#direction\}

```ts
readonly direction: SyncDirection;
```

Defined in: [rx/src/rx-events.ts:495](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L495)

同步方向

---

### type \{#type\}

```ts
readonly type: "SYNC_BEGIN" = SYNC_BEGIN_EVENT;
```

Defined in: [rx/src/rx-events.ts:491](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L491)
