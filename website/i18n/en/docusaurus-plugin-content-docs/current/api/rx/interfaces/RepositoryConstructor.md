---
sidebar_label: 'RepositoryConstructor⟨RT⟩'
---

# RepositoryConstructor`<RT>`

Defined in: [rx/src/rx-adapter.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L122)

门面仓储的构造器类型（由 `AiaoRx.repository()` 登记）

## Remarks

两条构造签名不是重载而是**放宽手段**：第一条 `new (...args: never[])` 让带额外泛型形参的
仓储子类也能赋值进来（那些子类的构造参数与第二条并不精确相同），第二条声明真正的调用形态。
参数是 `never[]` 而不是 `any[]`，因此它只放宽赋值、不放宽调用——没人能真的按第一条构造。

与 [AdapterRepositoryConstructor](/api/rx/type-aliases/AdapterRepositoryConstructor.md) 的区别在于**第一个参数**：门面仓储拿 [AiaoRx](/api/rx/classes/AiaoRx.md)，
适配器仓储拿适配器实例。两条轴各自注册，不要混用。

## Type Parameters

| Type Parameter                                                                                                 | Default type                                                     |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| <a id="type-parameter-rt"></a> `RT` _extends_ [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md) | [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md) |

## Constructors

### Constructor

```ts
new RepositoryConstructor(...args): RT;
```

Defined in: [rx/src/rx-adapter.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L123)

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| ...`args` | `never`[] |

#### Returns

`RT`

### Constructor

```ts
new RepositoryConstructor(rx, EntityType): RT;
```

Defined in: [rx/src/rx-adapter.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L124)

#### Parameters

| Parameter    | Type                                  |
| ------------ | ------------------------------------- |
| `rx`         | [`AiaoRx`](/api/rx/classes/AiaoRx.md) |
| `EntityType` | `RT`\[`"EntityType"`\]                |

#### Returns

`RT`
