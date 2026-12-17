# VersionedTransactionGuard

Defined in: [rx-plugin-working-tree/src/working-tree/versioned-domain.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/versioned-domain.ts#L170)

一个事务单元内的 QueryCache / 其余实体混用守卫

## Remarks

只分两边：QueryCache 实体，与其余全部实体（版本化实体与关闭变更日志的实体）。拒绝混用的理由是写路径
不可调和——QueryCache 先写远端再落可丢弃的缓存，其余实体写本地事务——而关闭变更日志的实体与版本化
实体同走本地事务、同提交同回滚，混在一起没有这个问题。核心的 `isQueryCacheBatch` 按同一条线分两边。

**流式的，不预知未来**：第 5 次操作才暴露混用就在第 5 次抛，前 4 次正常返回。
要求守卫提前知道后面会写缓存实体，就等于要求调用方预先声明整个事务的操作集——
spec.md 场景 7 明确排除了这个前提。

## Methods

### record() \{#record\}

```ts
record(entityName): void;
```

Defined in: [rx-plugin-working-tree/src/working-tree/versioned-domain.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/versioned-domain.ts#L177)

登记本事务内的一次实体操作

#### Parameters

| Parameter    | Type     | Description      |
| ------------ | -------- | ---------------- |
| `entityName` | `string` | 被操作实体的名字 |

#### Returns

`void`

#### Throws

[MixedVersionedCacheTransactionError](/api/rx-plugin-working-tree/classes/MixedVersionedCacheTransactionError.md) 本次登记使事务同时含 QueryCache 与其余实体时
