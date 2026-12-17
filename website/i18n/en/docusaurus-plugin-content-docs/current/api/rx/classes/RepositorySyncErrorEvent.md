# RepositorySyncErrorEvent

Defined in: [rx/src/rx-events.ts:620](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L620)

Repository 同步错误事件

当 repository 同步操作失败时触发

## Constructors

### Constructor

```ts
new RepositorySyncErrorEvent(
   direction,
   namespace,
   entity,
   error
): RepositorySyncErrorEvent;
```

Defined in: [rx/src/rx-events.ts:623](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L623)

#### Parameters

| Parameter   | Type                                                                         | Description |
| ----------- | ---------------------------------------------------------------------------- | ----------- |
| `direction` | [`RepositorySyncDirection`](/api/rx/type-aliases/RepositorySyncDirection.md) | 同步方向    |
| `namespace` | `string`                                                                     | 命名空间    |
| `entity`    | `string`                                                                     | 实体名称    |
| `error`     | `Error`                                                                      | 错误信息    |

#### Returns

`RepositorySyncErrorEvent`

## Properties

### direction \{#direction\}

```ts
readonly direction: RepositorySyncDirection;
```

Defined in: [rx/src/rx-events.ts:625](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L625)

同步方向

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx/src/rx-events.ts:629](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L629)

实体名称

---

### error \{#error\}

```ts
readonly error: Error;
```

Defined in: [rx/src/rx-events.ts:631](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L631)

错误信息

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx/src/rx-events.ts:627](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L627)

命名空间

---

### type \{#type\}

```ts
readonly type: "REPOSITORY_SYNC_ERROR" = REPOSITORY_SYNC_ERROR_EVENT;
```

Defined in: [rx/src/rx-events.ts:621](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L621)
