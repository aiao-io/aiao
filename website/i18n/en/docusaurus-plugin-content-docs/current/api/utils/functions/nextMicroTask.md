# nextMicroTask()

```ts
function nextMicroTask<T, R>(fn?): Promise<void | R>;
```

Defined in: [utils/src/async/nextMicroTask.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/async/nextMicroTask.ts#L11)

将函数推迟到下一个微任务队列执行

## Type Parameters

| Type Parameter                    | Default type | Description            |
| --------------------------------- | ------------ | ---------------------- |
| <a id="type-parameter-t"></a> `T` | `void`       | 回调函数中 this 的类型 |
| <a id="type-parameter-r"></a> `R` | `void`       | 回调函数的返回值类型   |

## Parameters

| Parameter | Type            | Description            |
| --------- | --------------- | ---------------------- |
| `fn?`     | (`this`) => `R` | 要推迟执行的函数，可选 |

## Returns

`Promise`&lt;`void` \| `R`&gt;

解析为回调结果的 Promise；未传回调时在下一微任务解析
