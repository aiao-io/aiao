# trackWorkingTreeCommand()

```ts
function trackWorkingTreeCommand<T>(emit, run): Promise<T>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:236](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L236)

跑一次命令，沿途发出 loading → success | error。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                                                                                                                                                          | Description |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `emit`    | [`WorkingTreeStateSink`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeStateSink.md)&lt;[`WorkingTreeCommandState`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeCommandState.md)&lt;`T`&gt;&gt; | 状态去处    |
| `run`     | () => `Promise`&lt;`T`&gt;                                                                                                                                                                                    | 真正的调用  |

## Returns

`Promise`&lt;`T`&gt;

`run` 的返回值

## Throws

`run` 抛出的**原样**错误

## Remarks

**`loading` 在 `run()` 之前同步发出**，不是等到第一个 `await` 之后：`commit()` 期间
不得静默（§4），而「等结果回来再补一个 loading」等于整个等待期都没有状态。

**错误照样往上抛**，不吞成一个只有状态没有异常的调用：调用方的 `await commit()`
必须能 reject，否则「提交失败」这件事只有订阅了状态的那部分 UI 知道。
