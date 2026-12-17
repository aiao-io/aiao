# RemoteMergeOptions

Defined in: [rx/src/rx-adapter.ts:985](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L985)

[AiaoRxAdapterRemoteBase.mergeChanges](/api/rx/classes/AiaoRxAdapterRemoteBase.md#mergechanges) 的可选项

## Properties

### deferredForeignKeys? \{#deferredforeignkeys\}

```ts
readonly deferredForeignKeys?: readonly RemoteDeferredForeignKey[];
```

Defined in: [rx/src/rx-adapter.ts:992](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L992)

先写空、同一请求里再补写的外键属性

#### Remarks

只发给声明了 [AiaoRxAdapterRemoteBase.supportsDeferredForeignKeys](/api/rx/classes/AiaoRxAdapterRemoteBase.md#supportsdeferredforeignkeys) 的适配器，且只在本批确有要补写的值时才带。
