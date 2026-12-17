---
sidebar_label: 'EntityInstanceType⟨T⟩'
---

# EntityInstanceType`<T>`

```ts
type EntityInstanceType<T> = T extends new (...args) => infer R ? R : never;
```

Defined in: [rx/src/entity/entity.interface.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity.interface.ts#L129)

实体实例类型

从 [EntityType](/api/rx/type-aliases/EntityType.md) 里取出 `new` 出来的实例形状。

## Type Parameters

| Type Parameter                                                                                 | Description            |
| ---------------------------------------------------------------------------------------------- | ---------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型（构造函数侧） |

## Remarks

**不要**用内置的 `InstanceType<T>` 代替本类型。`InstanceType` 的约束是
`abstract new (...args: any) => any`，而 [EntityType](/api/rx/type-aliases/EntityType.md) 的构造签名是有意写死的
`new (...args: never[])`——逆变位上 `any` 不可赋给 `never`，约束不满足，
于是条件类型落到 `: any` 兜底分支：**`InstanceType<EntityType>` 恒等于 `any`**。

`any` 不会报错，只会静默吞掉它之后的所有类型检查，所以这个塌陷从编译输出上完全看不出来；
唯一的迹象是 `.d.ts` 里冒出来的 `any`。本类型把 `never[]` 原样写进自己的条件分支，
因而能正确推断出 `R`。
