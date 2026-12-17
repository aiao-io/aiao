# injectAdminStore()

```ts
function injectAdminStore<T>(store): Signal<T>;
```

Defined in: [rx-admin-angular/src/context.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/context.ts#L61)

把外壳的可读存储桥接为 signal：值变化时依赖它的模板 / `computed` 重新计算；随当前注入上下文销毁而退订。
须在注入上下文（构造函数或字段初始化器）中调用。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                    | Description              |
| --------- | ----------------------------------------------------------------------- | ------------------------ |
| `store`   | [`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md)&lt;`T`&gt; | 外壳暴露的任一可读存储。 |

## Returns

`Signal`&lt;`T`&gt;

只读 signal，初值是存储的当前快照。
