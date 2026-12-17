---
sidebar_label: 'UpdateDataCache⟨T⟩'
---

# UpdateDataCache`<T>`

Defined in: [rx/src/query/merge-update.utils.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/merge-update.utils.ts#L123)

更新数据的缓存管理器
用于缓存序列化后的实体数据,避免重复序列化

## Remarks

同 id 的多条事件在构造时按 foldUpdate 合成一条，`getData` / `getSerializedUpdate` /
`getSerializedBefore` 看到的都是合并后的那一条。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Constructors

### Constructor

```ts
new UpdateDataCache<T>(data, serialize): UpdateDataCache<T>;
```

Defined in: [rx/src/query/merge-update.utils.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/merge-update.utils.ts#L128)

#### Parameters

| Parameter   | Type                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------- |
| `data`      | [`AiaoRxEntityLocalUpdatedEventData`](/api/rx/interfaces/AiaoRxEntityLocalUpdatedEventData.md)&lt;`T`&gt;[] |
| `serialize` | (`event`) => `InstanceType`&lt;`T`&gt;                                                                      |

#### Returns

`UpdateDataCache`&lt;`T`&gt;

## Methods

### getData() \{#getdata\}

```ts
getData(id):
  | AiaoRxEntityLocalUpdatedEventData<T>
  | undefined;
```

Defined in: [rx/src/query/merge-update.utils.ts:183](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/merge-update.utils.ts#L183)

获取原始更新数据

#### Parameters

| Parameter | Type                                                       |
| --------- | ---------------------------------------------------------- |
| `id`      | [`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md) |

#### Returns

\| [`AiaoRxEntityLocalUpdatedEventData`](/api/rx/interfaces/AiaoRxEntityLocalUpdatedEventData.md)&lt;`T`&gt;
\| `undefined`

---

### getSerializedBefore() \{#getserializedbefore\}

```ts
getSerializedBefore(id): InstanceType<T> | undefined;
```

Defined in: [rx/src/query/merge-update.utils.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/merge-update.utils.ts#L169)

获取序列化后的更新前数据

inversePatch 只含被改字段的旧值，单独重建会丢失所有未变字段，导致复合
where 判定错误。这里以更新后实体为底叠加本批合并后的 inversePatch，补足没改的字段。
返回的是全新的普通对象，不会改写共享的实体缓存实例。

更新后实体取自身份缓存：缓存未命中时它只有补丁里的字段，叠加出来的前态同样残缺。
补不齐的情形由 UPDATE 门控拦在增量合并之前（见 `need_refresh_update.ts`）。

前态按 id 缓存、只有一份，所以不收调用方给的旧值：给了也只会拿到先算出来的那一份。

#### Parameters

| Parameter | Type                                                       | Description |
| --------- | ---------------------------------------------------------- | ----------- |
| `id`      | [`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md) | 实体 id     |

#### Returns

`InstanceType`&lt;`T`&gt; \| `undefined`

---

### getSerializedUpdate() \{#getserializedupdate\}

```ts
getSerializedUpdate(id): InstanceType<T> | undefined;
```

Defined in: [rx/src/query/merge-update.utils.ts:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/merge-update.utils.ts#L142)

获取序列化后的更新数据

#### Parameters

| Parameter | Type                                                       |
| --------- | ---------------------------------------------------------- |
| `id`      | [`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md) |

#### Returns

`InstanceType`&lt;`T`&gt; \| `undefined`
