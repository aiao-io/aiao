# Sha256Hasher

Defined in: [rx/src/system/sha256.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sha256.ts#L163)

增量 SHA-256 摘要器。

## Remarks

与 [sha256Hex](/api/rx/functions/sha256Hex.md) 是同一个函数，只是可以分多次喂字节：备份归档（US-217）可能远大于
内存预算，摘要必须随流计算，不能先把整份归档拼进一块缓冲。

## Methods

### digestHex() \{#digesthex\}

```ts
digestHex(): string;
```

Defined in: [rx/src/system/sha256.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sha256.ts#L167)

结束摘要并返回 64 位小写 hex；之后再调用任一方法都会抛错。

#### Returns

`string`

---

### update() \{#update\}

```ts
update(bytes): void;
```

Defined in: [rx/src/system/sha256.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sha256.ts#L165)

追加一段字节；入参不被改动，也不被持有。

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `bytes`   | `Uint8Array` |

#### Returns

`void`
