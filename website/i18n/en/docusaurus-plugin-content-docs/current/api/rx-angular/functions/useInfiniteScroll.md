# useInfiniteScroll()

```ts
function useInfiniteScroll<T>(EntityType, options): InfiniteScrollResource<InstanceType<T>>;
```

Defined in: [rx-angular/src/use-infinite-scroll.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-infinite-scroll.ts#L50)

从当前 Angular 注入上下文创建无限滚动资源。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                                                                                        | Description                                      |
| ------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `EntityType` | `T`                                                                                         | 实体构造器                                       |
| `options`    | [`InfiniteScrollOptions`](/api/rx-angular/type-aliases/InfiniteScrollOptions.md)&lt;`T`&gt; | 游标分页选项（`limit` / `orderBy` / `where` 等） |

## Returns

[`InfiniteScrollResource`](/api/rx-angular/interfaces/InfiniteScrollResource.md)&lt;`InstanceType`&lt;`T`&gt;&gt;

随注入上下文自动释放的 [InfiniteScrollResource](/api/rx-angular/interfaces/InfiniteScrollResource.md)

## Remarks

**必须在注入上下文中调用**（组件/指令构造器或 `runInInjectionContext` 内）——
它经 `inject(DestroyRef)` 注册销毁钩子，宿主销毁时自动退订，调用方无需手动清理。
