# injectEntityListHeadless

```ts
const injectEntityListHeadless: <T>(options) => InjectEntityListReturn<T> = injectEntityList;
```

Defined in: [rx-model-angular/src/headless/bindings.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/headless/bindings.ts#L133)

injectEntityListHeadless 的等价命名别名。

注入响应式实体列表控制器；查询、排序、分页、记录与能力输入只同步真正变化的项。

## Type Parameters

| Type Parameter                                                                                                             | Default type                                                             |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| <a id="type-parameter-__typet"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) |

## Parameters

| Parameter  | Type                                                                                                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options?` | [`AngularHeadlessOptions`](/api/rx-model-angular/type-aliases/AngularHeadlessOptions.md)&lt;[`EntityListControllerOptions`](/api/rx-model-angular/interfaces/EntityListControllerOptions.md)&lt;`T`&gt;&gt; |

## Returns

[`InjectEntityListReturn`](/api/rx-model-angular/interfaces/InjectEntityListReturn.md)&lt;`T`&gt;
