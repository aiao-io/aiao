---
sidebar_label: 'AiaoRxEntityRemoteEventData⟨T⟩'
---

# AiaoRxEntityRemoteEventData`<T>`

```ts
type AiaoRxEntityRemoteEventData<T> =
  AiaoRxEntityRemoteCreatedEventData<T> | AiaoRxEntityRemoteUpdatedEventData<T> | AiaoRxEntityRemoteRemovedEventData<T>;
```

Defined in: [rx/src/rx-events.ts:322](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L322)

AiaoRx 实体远程事件数据联合类型

## Type Parameters

| Type Parameter                                                                                 | Default type                                       |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md) |
