# createWebStorage()

```ts
function createWebStorage(kind, host?): StorageLike;
```

Defined in: [rx-admin/src/storage.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/storage.ts#L56)

包装浏览器存储。

## Parameters

| Parameter | Type                     | Default value | Description                     |
| --------- | ------------------------ | ------------- | ------------------------------- |
| `kind`    | `"session"` \| `"local"` | `undefined`   | `local` 或 `session`。          |
| `host?`   | `WebStorageHost`         | `globalThis`  | 宿主对象，缺省为 `globalThis`。 |

## Returns

[`StorageLike`](/api/rx-admin/interfaces/StorageLike.md)

存储实现。

## Remarks

宿主没有该存储（SSR / Node）或访问它本身抛错（隐私模式的 SecurityError）时，
退化为内存存储；读写过程中抛错（配额、权限）时读返回 `null`、写入被吞掉。
