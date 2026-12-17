# StorageLike

Defined in: [rx-admin/src/storage.ts:2](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/storage.ts#L2)

键值字符串存储的最小契约，`Storage` 天然满足。

## Methods

### getItem() \{#getitem\}

```ts
getItem(key): string | null;
```

Defined in: [rx-admin/src/storage.ts:4](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/storage.ts#L4)

读取键，不存在返回 `null`。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |

#### Returns

`string` \| `null`

---

### removeItem() \{#removeitem\}

```ts
removeItem(key): void;
```

Defined in: [rx-admin/src/storage.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/storage.ts#L8)

删除键。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |

#### Returns

`void`

---

### setItem() \{#setitem\}

```ts
setItem(key, value): void;
```

Defined in: [rx-admin/src/storage.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/storage.ts#L6)

写入键。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |
| `value`   | `string` |

#### Returns

`void`
