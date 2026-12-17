# createEntityDialogController()

```ts
function createEntityDialogController<TResult, TData>(options?): EntityDialogController<TResult, TData>;
```

Defined in: [rx-model/src/entity-dialog/headless.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-dialog/headless.ts#L101)

创建独立于具体弹窗实现的生命周期控制器。

## Type Parameters

| Type Parameter                                | Default type |
| --------------------------------------------- | ------------ |
| <a id="type-parameter-tresult"></a> `TResult` | `unknown`    |
| <a id="type-parameter-tdata"></a> `TData`     | `unknown`    |

## Parameters

| Parameter  | Type                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| `options?` | [`EntityDialogControllerOptions`](/api/rx-model/interfaces/EntityDialogControllerOptions.md)&lt;`TData`&gt; |

## Returns

[`EntityDialogController`](/api/rx-model/classes/EntityDialogController.md)&lt;`TResult`, `TData`&gt;
