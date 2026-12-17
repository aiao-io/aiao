# RepositorySyncCompleteEvent

Defined in: [rx/src/rx-events.ts:593](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L593)

Repository 同步完成事件

当 repository 同步操作成功完成时触发

## Constructors

### Constructor

```ts
new RepositorySyncCompleteEvent(
   direction,
   namespace,
   entity,
   result
): RepositorySyncCompleteEvent;
```

Defined in: [rx/src/rx-events.ts:596](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L596)

#### Parameters

| Parameter                   | Type                                                                                                                                                         | Description  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ |
| `direction`                 | [`RepositorySyncDirection`](/api/rx/type-aliases/RepositorySyncDirection.md)                                                                                 | 同步方向     |
| `namespace`                 | `string`                                                                                                                                                     | 命名空间     |
| `entity`                    | `string`                                                                                                                                                     | 实体名称     |
| `result`                    | \{ `compacted?`: `number`; `conflictsDeferred?`: `number`; `conflictsResolved?`: `number`; `failed?`: `number`; `pulled?`: `number`; `pushed?`: `number`; \} | 同步结果统计 |
| `result.compacted?`         | `number`                                                                                                                                                     | -            |
| `result.conflictsDeferred?` | `number`                                                                                                                                                     | -            |
| `result.conflictsResolved?` | `number`                                                                                                                                                     | -            |
| `result.failed?`            | `number`                                                                                                                                                     | -            |
| `result.pulled?`            | `number`                                                                                                                                                     | -            |
| `result.pushed?`            | `number`                                                                                                                                                     | -            |

#### Returns

`RepositorySyncCompleteEvent`

## Properties

### direction \{#direction\}

```ts
readonly direction: RepositorySyncDirection;
```

Defined in: [rx/src/rx-events.ts:598](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L598)

同步方向

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx/src/rx-events.ts:602](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L602)

实体名称

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx/src/rx-events.ts:600](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L600)

命名空间

---

### result \{#result\}

```ts
readonly result: object;
```

Defined in: [rx/src/rx-events.ts:604](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L604)

同步结果统计

#### compacted?

```ts
compacted?: number;
```

#### conflictsDeferred?

```ts
conflictsDeferred?: number;
```

#### conflictsResolved?

```ts
conflictsResolved?: number;
```

#### failed?

```ts
failed?: number;
```

#### pulled?

```ts
pulled?: number;
```

#### pushed?

```ts
pushed?: number;
```

---

### type \{#type\}

```ts
readonly type: "REPOSITORY_SYNC_COMPLETE" = REPOSITORY_SYNC_COMPLETE_EVENT;
```

Defined in: [rx/src/rx-events.ts:594](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L594)
