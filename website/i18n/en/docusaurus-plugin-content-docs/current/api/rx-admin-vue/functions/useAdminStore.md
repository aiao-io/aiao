# useAdminStore()

```ts
function useAdminStore<T>(store): Readonly<Ref<T>>;
```

Defined in: [rx-admin-vue/src/context.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/context.ts#L24)

订阅一个外壳存储，返回随之更新的只读 ref；组件卸载（作用域释放）时自动退订。
值用 `shallowRef` 承载：存储里的快照是不可变的，不需要也不应该被 Vue 深层代理（菜单图标是组件对象）。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                    | Description              |
| --------- | ----------------------------------------------------------------------- | ------------------------ |
| `store`   | [`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md)&lt;`T`&gt; | 外壳暴露的任一可读存储。 |

## Returns

`Readonly`&lt;`Ref`&lt;`T`&gt;&gt;

当前值的只读 ref。
