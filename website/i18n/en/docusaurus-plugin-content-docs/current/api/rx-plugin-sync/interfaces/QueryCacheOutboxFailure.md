# QueryCacheOutboxFailure

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L83)

一次重放失败。

## Remarks

出现在 [QueryCacheOutboxResult.failures](/api/rx-plugin-sync/interfaces/QueryCacheOutboxResult.md#failures) 里：一轮重放**不因单行失败而中止**，
失败的行留在队列里等下一轮，成功的行照常推进水位线。

## Properties

### entityId \{#entityid\}

```ts
entityId: string | null;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L85)

失败的实体 id；整批性失败（例如元数据探测失败）时为 `null`

---

### error \{#error\}

```ts
error: Error;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L87)

失败原因，原样透传，不包装
