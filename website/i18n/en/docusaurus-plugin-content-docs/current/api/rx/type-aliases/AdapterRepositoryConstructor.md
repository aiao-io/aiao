---
sidebar_label: 'AdapterRepositoryConstructor⟨Adapter, RT⟩'
---

# AdapterRepositoryConstructor`<Adapter, RT>`

```ts
type AdapterRepositoryConstructor<Adapter, RT> = new (adapter, EntityType) => RT;
```

Defined in: [rx/src/rx-adapter.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L135)

适配器仓储的构造器类型（由 `AiaoRxAdapterBase.repository()` 登记）

## Type Parameters

| Type Parameter                                                                                                 | Default type                                                     |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| <a id="type-parameter-adapter"></a> `Adapter` _extends_ `object`                                               | [`AiaoRxAdapterBase`](/api/rx/classes/AiaoRxAdapterBase.md)      |
| <a id="type-parameter-rt"></a> `RT` _extends_ [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md) | [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md) |

## Parameters

| Parameter    | Type                                               |
| ------------ | -------------------------------------------------- |
| `adapter`    | `Adapter`                                          |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Returns

`RT`

## Remarks

与 [RepositoryConstructor](/api/rx/interfaces/RepositoryConstructor.md) 是**两条平行的轴**：门面轴决定 `getRepository(E)` 返回什么类，
适配器轴决定那个类底下由谁执行 SQL。`Adapter` 形参默认 `AiaoRxAdapterBase`，
适配器包传自己的类进来，于是自定义仓储能直接用到该适配器的私有能力而不必向下转型。
