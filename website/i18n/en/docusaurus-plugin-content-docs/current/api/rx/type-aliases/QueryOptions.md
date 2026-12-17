---
sidebar_label: 'QueryOptions⟨T⟩'
---

# QueryOptions`<T>`

```ts
type QueryOptions<T> =
  | GetQuery<T>
  | FindOneQuery<T>
  | FindOneOrFailQuery<T>
  | FindQuery<T>
  | FindAllQuery<T>
  | FindByCursorQuery<T>
  | CountQuery<T>
  | RepositoryQueryExtensions<T>[keyof RepositoryQueryExtensions<T>];
```

Defined in: [rx/src/repository/QueryManager.interface.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryManager.interface.ts#L91)

一次查询任务的选项联合

## Type Parameters

| Type Parameter                                                                                 | Description      |
| ---------------------------------------------------------------------------------------------- | ---------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 查询针对的实体类 |

## Remarks

`QueryManager.createTask()` 的入参类型，也是任务去重指纹的原料：同一个 `QueryOptions`
结构序列化后相等的两次订阅会并到同一条任务上。

末尾那一支来自 [RepositoryQueryExtensions](/api/rx/interfaces/RepositoryQueryExtensions.md) 的模块扩展——插件包自定义的查询任务
由此并进联合，因此实现 Repository 或替换 QueryManager 的插件需要这个类型。
