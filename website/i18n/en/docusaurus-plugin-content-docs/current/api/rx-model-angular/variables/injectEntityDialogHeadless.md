# injectEntityDialogHeadless

```ts
const injectEntityDialogHeadless: <TResult, TData>(options) => InjectEntityDialogReturn<TResult, TData> =
  injectEntityDialog;
```

Defined in: [rx-model-angular/src/headless/bindings.ts:184](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/headless/bindings.ts#L184)

injectEntityDialogHeadless 的等价命名别名。

注入响应式对话框生命周期控制器。

## Type Parameters

| Type Parameter                                      | Default type |
| --------------------------------------------------- | ------------ |
| <a id="type-parameter-__typetresult"></a> `TResult` | `unknown`    |
| <a id="type-parameter-__typetdata"></a> `TData`     | `unknown`    |

## Parameters

| Parameter  | Type                                                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options?` | [`AngularHeadlessOptions`](/api/rx-model-angular/type-aliases/AngularHeadlessOptions.md)&lt;[`EntityDialogControllerOptions`](/api/rx-model-angular/interfaces/EntityDialogControllerOptions.md)&lt;`TData`&gt;&gt; |

## Returns

[`InjectEntityDialogReturn`](/api/rx-model-angular/interfaces/InjectEntityDialogReturn.md)&lt;`TResult`, `TData`&gt;
