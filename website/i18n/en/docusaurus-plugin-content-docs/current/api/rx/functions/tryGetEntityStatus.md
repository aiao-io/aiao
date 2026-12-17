# tryGetEntityStatus()

```ts
function tryGetEntityStatus<T>(target): EntityStatus<T> | undefined;
```

Defined in: [rx/src/rx-utils.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-utils.ts#L131)

探测实体状态：查不到返回 `undefined`，不抛错。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter | Type      | Description                      |
| --------- | --------- | -------------------------------- |
| `target`  | `unknown` | 任意对象；不要求它是已挂载的实体 |

## Returns

[`EntityStatus`](/api/rx/interfaces/EntityStatus.md)&lt;`T`&gt; \| `undefined`

实体状态对象，没有则 `undefined`

## Remarks

同 [tryGetEntityMetadata](/api/rx/functions/tryGetEntityMetadata.md)：[getEntityStatus](/api/rx/functions/getEntityStatus.md) 改成 fail-fast 之后，
那些**本来就写了 `if (!status)` 分支**的调用点要显式改用这个入口 ——
它们的守卫此前对类型系统是不可见的（声明说非空），
换过来之后守卫才真正被类型检查覆盖。
