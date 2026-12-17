# withGlobalOo1LoadLock()

```ts
function withGlobalOo1LoadLock<T>(run): Promise<T>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:172](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L172)

将一次完整的 oo1 模块加载串行化到全局唯一通道。

调用方应在最外层包裹整个加载（含 [withPatchedOpfsProxyWorker](/api/rx-adapter-sqlite-core/functions/withPatchedOpfsProxyWorker.md) 与 `withSqliteApiConfig`），
使所有改写全局状态的步骤都落在锁内，杜绝跨实例并发覆盖。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                       | Description            |
| --------- | -------------------------- | ---------------------- |
| `run`     | () => `Promise`&lt;`T`&gt; | 执行实际加载的异步函数 |

## Returns

`Promise`&lt;`T`&gt;

`run` 的返回值
