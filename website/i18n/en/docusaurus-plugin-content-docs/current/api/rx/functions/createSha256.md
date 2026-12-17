# createSha256()

```ts
function createSha256(): Sha256Hasher;
```

Defined in: [rx/src/system/sha256.ts:179](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sha256.ts#L179)

创建增量 SHA-256 摘要器。

## Returns

[`Sha256Hasher`](/api/rx/interfaces/Sha256Hasher.md)

新的摘要器，状态与其他实例互不影响

## Remarks

结果与 [sha256Hex](/api/rx/functions/sha256Hex.md) 对同一段拼接字节的结果逐位相同；内部只缓存不足 64 字节的尾块，
常驻内存与输入总长无关。
