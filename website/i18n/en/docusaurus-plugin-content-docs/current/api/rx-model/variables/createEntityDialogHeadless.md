# createEntityDialogHeadless

```ts
const createEntityDialogHeadless: <TResult, TData>(options) => EntityDialogController<TResult, TData> =
  createEntityDialogController;
```

Defined in: [rx-model/src/entity-dialog/headless.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-dialog/headless.ts#L107)

对话框控制器工厂的 headless 别名。

创建独立于具体弹窗实现的生命周期控制器。

## Type Parameters

| Type Parameter                                      | Default type |
| --------------------------------------------------- | ------------ |
| <a id="type-parameter-__typetresult"></a> `TResult` | `unknown`    |
| <a id="type-parameter-__typetdata"></a> `TData`     | `unknown`    |

## Parameters

| Parameter  | Type                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| `options?` | [`EntityDialogControllerOptions`](/api/rx-model/interfaces/EntityDialogControllerOptions.md)&lt;`TData`&gt; |

## Returns

[`EntityDialogController`](/api/rx-model/classes/EntityDialogController.md)&lt;`TResult`, `TData`&gt;
