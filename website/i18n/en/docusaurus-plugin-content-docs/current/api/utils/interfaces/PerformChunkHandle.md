# PerformChunkHandle

Defined in: [utils/src/@browser/perform-chunk.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/perform-chunk.ts#L21)

[performChunk](/api/utils/functions/performChunk.md) 的控制句柄。

## Properties

### done \{#done\}

```ts
done: Promise<void>;
```

Defined in: [utils/src/@browser/perform-chunk.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/perform-chunk.ts#L25)

全部消费完成后 resolve；`consumer` 抛错时 reject，取消时也 resolve。

## Methods

### cancel() \{#cancel\}

```ts
cancel(): void;
```

Defined in: [utils/src/@browser/perform-chunk.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/perform-chunk.ts#L23)

停止后续分片；已消费的项不会回滚。

#### Returns

`void`
